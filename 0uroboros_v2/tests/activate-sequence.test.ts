import { describe, expect, it } from 'vitest';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });
const gain = (amount: number) => [{ action: 'gainCrypto' as const, amount, target: { type: 'player' as const, who: 'self' as const } }];

/** Runs everything queued, returning seat 0's wallet each time it changes. */
function finish(game: RuntimeSession): number[] {
  const wallets: number[] = [];
  let last = game.state.players[0].wallet;
  for (let n = 0; game.pendingCount || game.state.choice; n++) {
    if (n > 1000) throw new Error('Resolution stalled.');
    if (game.state.choice) game.choose(game.state.choice.options[0].id, game.state.choice.owner);
    else game.step();
    const wallet = game.state.players[0].wallet;
    if (wallet !== last) wallets.push(last = wallet);
  }
  return wallets;
}

/** Seat 0 has a revealed Activate card (+3 Crypto) on Node 1 and a +1 Crypto card in hand. */
function setup() {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(11), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  const activator = pad('activator', { activate: gain(3) });
  const coin = pad('coin', { onReveal: gain(1) });
  game.state.players.forEach((player, seat) => {
    player.hand = seat === 0 ? [activator, coin] : [];
    player.draw = [pad(`pad-${seat}-a`), pad(`pad-${seat}-b`)];
    player.discard = [];
  });
  game.deploy(activator.id, 0);
  game.endTurn(0); game.endTurn(1);
  finish(game);
  game.state.players[0].wallet = 0;
  return game;
}

function resolveTurn(game: RuntimeSession) {
  game.endTurn(0); game.endTurn(1);
  return finish(game);
}

describe('Activate in the turn action sequence', () => {
  it('resolves after a card placed before it', () => {
    const game = setup();
    game.deploy('coin', 1);
    game.activate('activator', 0); finish(game);
    expect(resolveTurn(game).slice(0, 2)).toEqual([1, 4]);
  });

  it('resolves before a card placed after it', () => {
    const game = setup();
    game.activate('activator', 0); finish(game);
    game.deploy('coin', 1);
    expect(resolveTurn(game).slice(0, 2)).toEqual([3, 4]);
  });

  it('Undo takes back the Activate, not the card placed before it', () => {
    const game = setup();
    game.deploy('coin', 1);
    game.activate('activator', 0); finish(game);
    expect(game.view(0).activatedCardIds).toContain('activator');
    game.undoLastPlanning(0);
    expect(game.view(0).activatedCardIds).not.toContain('activator');
    expect(game.view(0).activatableCardIds).toContain('activator');
    expect(game.state.nodes[1].cards[0].map(entry => entry.card.id)).toEqual(['coin']);
    resolveTurn(game);
    expect(game.state.players[0].wallet).toBe(1);
  });

  it('an undone Activate can be used again', () => {
    const game = setup();
    game.activate('activator', 0); finish(game);
    game.undoLastPlanning(0);
    game.activate('activator', 0); finish(game);
    resolveTurn(game);
    expect(game.state.players[0].wallet).toBe(3);
  });

  it('Undo all takes back placements and Activates together', () => {
    const game = setup();
    game.deploy('coin', 1);
    game.activate('activator', 0); finish(game);
    game.undoAllPlanning(0);
    expect(game.view(0).activatableCardIds).toContain('activator');
    expect(game.state.players[0].hand.map(card => card.id)).toEqual(['coin']);
    resolveTurn(game);
    expect(game.state.players[0].wallet).toBe(0);
  });
});
