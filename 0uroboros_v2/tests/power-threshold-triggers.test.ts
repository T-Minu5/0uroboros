import { describe, expect, it } from 'vitest';
import { describeTrigger } from '@0uroboros/engine/effects/triggers';
import type { EffectStep } from '@0uroboros/engine/effects/types';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 3, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner);
    } else game.step();
    if (++n > 1000) throw new Error('Power-threshold resolution stalled.');
  }
}

function make(card: Card) {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(7), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = seat === 0 ? [card] : [];
    player.draw = [pad(`pad-${seat}-a`), pad(`pad-${seat}-b`), pad(`pad-${seat}-c`)];
    player.discard = [];
    player.wallet = 0;
  });
  return game;
}

const boostAllHere = (amount: number): EffectStep => ({
  action: 'changePower',
  amount,
  transfer: false,
  target: { type: 'card', who: 'self', where: 'thisNode' },
  pick: { mode: 'all' },
});

function placeAndBoost(game: RuntimeSession, amount: number) {
  const card = game.state.players[0].hand[0]!;
  game.deploy(card.id, 0);
  game.endTurn(0);
  game.endTurn(1);
  finish(game);
  game.state.players[0].hand = [pad(`booster-${amount}`, { power: 1, onReveal: [boostAllHere(amount)] })];
  game.deploy(game.state.players[0].hand[0]!.id, 0);
  game.endTurn(0);
  game.endTurn(1);
  finish(game);
  return game.state.nodes[0].cards[0].find(entry => entry.card.definitionId === card.definitionId)!;
}

describe('power threshold Ongoing reactions', () => {
  it('describes the four power kinds', () => {
    expect(describeTrigger({ kind: 'powerDoubled', then: [] })).toMatch(/doubles/i);
    expect(describeTrigger({ kind: 'powerTripled', then: [] })).toMatch(/triples/i);
    expect(describeTrigger({ kind: 'powerLost', amount: 2, then: [] })).toMatch(/loses 2/i);
    expect(describeTrigger({ kind: 'powerReached', power: 6, then: [] })).toMatch(/reaches 6/i);
  });

  it('fires powerDoubled when crossing printed × 2', () => {
    const host = pad('double-host', {
      power: 3,
      triggers: [{ kind: 'powerDoubled', then: [{ action: 'gainCrypto', amount: 2, target: { type: 'player', who: 'self' } }] }],
    });
    const game = make(host);
    placeAndBoost(game, 3); // 3 → 6
    expect(game.state.players[0].wallet).toBe(2);
  });

  it('fires a Power-threshold When through suppressOngoing', () => {
    const host = pad('quiet-double-host', {
      power: 3,
      triggers: [{ kind: 'powerDoubled', then: [{ action: 'gainCrypto', amount: 2, target: { type: 'player', who: 'self' } }] }],
    });
    const game = make(host);
    game.state.nodes[0].location = { id: 'quiet', name: 'Quiet', rule: '', reward: '', passives: { suppressOngoing: true } };
    placeAndBoost(game, 3);
    expect(game.state.players[0].wallet).toBe(2);
  });

  it('fires both double and triple when a jump skips across both', () => {
    const host = pad('skip-host', {
      power: 2,
      triggers: [
        { kind: 'powerDoubled', then: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }] },
        { kind: 'powerTripled', then: [{ action: 'gainCrypto', amount: 3, target: { type: 'player', who: 'self' } }] },
      ],
    });
    const game = make(host);
    placeAndBoost(game, 5); // 2 → 7 crosses 4 and 6
    expect(game.state.players[0].wallet).toBe(4);
  });

  it('does not refire while remaining above the threshold', () => {
    const host = pad('hold-host', {
      power: 3,
      triggers: [{ kind: 'powerDoubled', then: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }] }],
    });
    const game = make(host);
    placeAndBoost(game, 3); // 3 → 6 fires once
    expect(game.state.players[0].wallet).toBe(1);
    game.state.players[0].hand = [pad('again', { power: 1, onReveal: [boostAllHere(1)] })];
    game.deploy(game.state.players[0].hand[0]!.id, 0);
    game.endTurn(0); game.endTurn(1); finish(game);
    expect(game.state.players[0].wallet).toBe(1);
  });

  it('rearms after falling below then crossing again', () => {
    const host = pad('rearm-host', {
      power: 4,
      triggers: [{ kind: 'powerDoubled', then: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }] }],
    });
    const game = make(host);
    placeAndBoost(game, 4); // 4 → 8 on turn 2
    expect(game.state.players[0].wallet).toBe(1);
    // Turn 3: drop below the double threshold, then climb back across it in one reveal.
    game.state.players[0].hand = [pad('cut-up', {
      power: 1,
      onReveal: [{
        ...boostAllHere(-5),
        then: [boostAllHere(6)],
      }],
    })];
    game.deploy(game.state.players[0].hand[0]!.id, 0);
    game.endTurn(0); game.endTurn(1); finish(game);
    expect(game.state.players[0].wallet).toBe(2);
  });

  it('powerLost is relative to printed Power', () => {
    const host = pad('lost-host', {
      power: 5,
      triggers: [{ kind: 'powerLost', amount: 2, then: [{ action: 'gainCrypto', amount: 4, target: { type: 'player', who: 'self' } }] }],
    });
    const game = make(host);
    placeAndBoost(game, -2); // 5 → 3
    expect(game.state.players[0].wallet).toBe(4);
  });

  it('powerReached fires on crossing the target', () => {
    const host = pad('reach-host', {
      power: 2,
      triggers: [{ kind: 'powerReached', power: 5, then: [{ action: 'gainCrypto', amount: 7, target: { type: 'player', who: 'self' } }] }],
    });
    const game = make(host);
    placeAndBoost(game, 4); // 2 → 6
    expect(game.state.players[0].wallet).toBe(7);
  });

  it('relation trigger targets the threshold host itself (Dama de Ícaro)', () => {
    const host = pad('dama-icaro', {
      power: 1,
      triggers: [{
        kind: 'powerReached',
        power: 6,
        then: [{
          action: 'destroyCard',
          target: { type: 'card', who: 'self', where: 'board', relation: 'trigger' },
          pick: { mode: 'choose' },
          then: [{ action: 'gainVP', amount: 5, target: { type: 'player', who: 'self' } }],
        }],
      }],
    });
    const game = make(host);
    placeAndBoost(game, 5);
    expect(game.state.nodes.flatMap(node => node.cards[0]).some(entry => entry.card.id === host.id)).toBe(false);
    expect(game.state.players[0].destroyed.some(card => card.id === host.id)).toBe(true);
    expect(game.state.players[0].rewardVP).toBe(5);
  });

  it('zero printed Power skips ratio triggers', () => {
    const host = pad('zero-host', {
      power: 0,
      triggers: [{ kind: 'powerDoubled', then: [{ action: 'gainCrypto', amount: 9, target: { type: 'player', who: 'self' } }] }],
    });
    const game = make(host);
    placeAndBoost(game, 5);
    expect(game.state.players[0].wallet).toBe(0);
  });
});
