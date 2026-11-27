import { describe, expect, it } from 'vitest';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 1, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner);
    } else game.step();
    if (++n > 2000) throw new Error('Node threshold resolution stalled.');
  }
}

function collapseOneNode(options: {
  localPower: number; enemyPower: number;
  nodeWinVP?: number;
  tiers?: { exceedsPower: number; vp: number }[];
  margin?: { minMargin: number; vp: number } | null;
}) {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(3), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
    nodeWinVP: options.nodeWinVP ?? 0,
    nodePowerVPTiers: options.tiers ?? [],
    nodeWinMarginVP: options.margin ?? null,
    middleNodesOnly: false,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  // Force a single open Node with known powers by placing revealed cards and jumping to collapse.
  const local = pad('local', { power: options.localPower });
  const enemy = pad('enemy', { power: options.enemyPower });
  game.state.players[0].hand = [local];
  game.state.players[1].hand = [enemy];
  game.state.players.forEach((player, seat) => {
    player.draw = [pad(`d-${seat}-a`), pad(`d-${seat}-b`), pad(`d-${seat}-c`)];
    player.discard = [];
    player.wallet = 0;
  });
  game.deploy(local.id, 0, 0);
  game.deploy(enemy.id, 0, 1);
  game.endTurn(0);
  game.endTurn(1);
  finish(game);
  // Skip remaining turns into collapse.
  while (game.state.phase === 'runtime') {
    game.endTurn(0);
    if (game.state.phase === 'runtime') game.endTurn(1);
    finish(game);
  }
  while (game.state.phase === 'collapse' && (game.pendingCount || game.state.choice)) finish(game);
  return game;
}

describe('Node threshold VP', () => {
  it('awards only the highest matching power tier (tiers do not stack)', () => {
    const game = collapseOneNode({
      localPower: 16, enemyPower: 1,
      nodeWinVP: 1,
      tiers: [{ exceedsPower: 10, vp: 1 }, { exceedsPower: 15, vp: 2 }],
    });
    // Control 1 + highest tier (>15 → 2), not 1+2 stacked
    expect(game.state.players[0].rewardVP).toBe(3);
    expect(game.state.players[1].rewardVP).toBe(0);
    game.endSessionNow();
    const score = game.view(0).finalScore![0];
    expect(score.locationVP).toBe(1);
    expect(score.circuitVP).toBe(2);
    expect(score.achievements).toEqual({
      margin: 0,
      powerTiers: [{ exceedsPower: 10, vp: 0 }, { exceedsPower: 15, vp: 2 }],
    });
  });

  it('awards the lower tier when Power is between thresholds', () => {
    const game = collapseOneNode({
      localPower: 12, enemyPower: 1,
      nodeWinVP: 0,
      tiers: [{ exceedsPower: 10, vp: 1 }, { exceedsPower: 15, vp: 2 }],
    });
    expect(game.state.players[0].rewardVP).toBe(1);
    game.endSessionNow();
    expect(game.view(0).finalScore![0].achievements?.powerTiers).toEqual([
      { exceedsPower: 10, vp: 1 }, { exceedsPower: 15, vp: 0 },
    ]);
  });

  it('does not award a tier when Power equals the threshold', () => {
    const game = collapseOneNode({
      localPower: 5, enemyPower: 1,
      nodeWinVP: 0,
      tiers: [{ exceedsPower: 5, vp: 3 }],
    });
    expect(game.state.players[0].rewardVP).toBe(0);
  });

  it('credits margin under achievements and control under locations', () => {
    const game = collapseOneNode({
      localPower: 8, enemyPower: 5,
      nodeWinVP: 2,
      margin: { minMargin: 3, vp: 5 },
    });
    expect(game.state.players[0].rewardVP).toBe(7);
    game.endSessionNow();
    const score = game.view(0).finalScore![0];
    expect(score.locationVP).toBe(2);
    expect(score.circuitVP).toBe(5);
    expect(score.achievements).toEqual({ margin: 5, powerTiers: [] });
  });

  it('splits the 16-vs-4 example across locations and achievements', () => {
    const game = collapseOneNode({
      localPower: 16, enemyPower: 4,
      nodeWinVP: 1,
      tiers: [{ exceedsPower: 10, vp: 1 }, { exceedsPower: 15, vp: 2 }],
      margin: { minMargin: 7, vp: 1 },
    });
    // Control 1 + margin 1 + power>15 2 = 4
    expect(game.state.players[0].rewardVP).toBe(4);
    game.endSessionNow();
    const score = game.view(0).finalScore![0];
    expect(score.locationVP).toBe(1);
    expect(score.circuitVP).toBe(3);
    expect(score.achievements).toEqual({
      margin: 1,
      powerTiers: [{ exceedsPower: 10, vp: 0 }, { exceedsPower: 15, vp: 2 }],
    });
  });

  it('awards nothing on a tie', () => {
    const game = collapseOneNode({
      localPower: 4, enemyPower: 4,
      nodeWinVP: 3,
      tiers: [{ exceedsPower: 1, vp: 9 }],
      margin: { minMargin: 1, vp: 9 },
    });
    expect(game.state.players[0].rewardVP).toBe(0);
    expect(game.state.players[1].rewardVP).toBe(0);
  });
});
