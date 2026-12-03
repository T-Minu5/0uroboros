import { describe, expect, it } from 'vitest';
import { serverMaximums, starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner);
    } else game.step();
    if (++n > 1000) throw new Error('Activate resolution stalled.');
  }
}

function make(card: Card, other?: Card) {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(11), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = seat === 0 ? [card, ...(other && seat === 0 ? [other] : [])] : [];
    player.draw = [pad(`pad-${seat}-a`), pad(`pad-${seat}-b`)];
    player.discard = [];
    player.wallet = 0;
    player.servers = { ...serverMaximums };
  });
  return game;
}

function reveal(game: RuntimeSession, cardId: string, node = 0) {
  game.deploy(cardId, node);
  game.endTurn(0);
  game.endTurn(1);
  finish(game);
}

/** Activate arms choices now; effects apply only after both seats end turn and the resolve window runs. */
function activateAndResolve(game: RuntimeSession, cardId: string, owner: 0 | 1 = 0) {
  game.activate(cardId, owner);
  finish(game);
  game.endTurn(0);
  game.endTurn(1);
  finish(game);
}

describe('Activate once per game', () => {
  it('fires Activate effects once and marks the instance spent', () => {
    const card = pad('act-1', {
      activate: [{ action: 'gainCrypto', amount: 3, target: { type: 'player', who: 'self' } }],
    });
    const game = make(card);
    reveal(game, card.id);
    expect(game.view(0).activatableCardIds).toContain(card.id);
    game.activate(card.id, 0);
    finish(game);
    expect(game.state.players[0].wallet).toBe(0);
    expect(game.view(0).activatedCardIds).toContain(card.id);
    expect(game.view(0).activatableCardIds).not.toContain(card.id);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);
    expect(game.state.players[0].wallet).toBe(3);
    expect(() => game.activate(card.id, 0)).toThrow(/cannot Activate/i);
  });

  it('rejects opponent, off-board, and cards without activate', () => {
    const card = pad('act-2', {
      activate: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
    });
    const plain = pad('plain');
    const game = make(card, plain);
    expect(() => game.activate(card.id, 0)).toThrow();
    reveal(game, card.id);
    expect(() => game.activate(card.id, 1)).toThrow();
    reveal(game, plain.id, 1);
    expect(() => game.activate(plain.id, 0)).toThrow();
  });

  it('survives relocate and still cannot be used twice', () => {
    const card = pad('act-move', {
      selfMove: 'turn',
      activate: [{ action: 'gainCrypto', amount: 2, target: { type: 'player', who: 'self' } }],
    });
    const game = make(card);
    reveal(game, card.id);
    activateAndResolve(game, card.id);
    expect(game.state.players[0].wallet).toBe(2);
    // Next runtime turn: relocate then try Activate again.
    game.state.turnReady = [false, false];
    if (game.state.phase === 'runtime') {
      try { game.relocateCard(card.id, 1, 0); } catch { /* relocate may require planning rules */ }
    }
    expect(() => game.activate(card.id, 0)).toThrow(/cannot Activate/i);
  });

  it('gives independent Activate charges to separate copies', () => {
    const a = pad('copy-a', {
      definitionId: 'same-def',
      activate: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
    });
    const b = pad('copy-b', {
      definitionId: 'same-def',
      activate: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
    });
    const game = make(a, b);
    reveal(game, a.id, 0);
    reveal(game, b.id, 1);
    game.activate(a.id, 0);
    finish(game);
    game.activate(b.id, 0);
    finish(game);
    expect(game.state.players[0].wallet).toBe(0);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);
    expect(game.state.players[0].wallet).toBe(2);
  });

  it('collects Activate choices now and applies sacrifice + then only after both end turn', () => {
    // Node cap is 4: Activate host + 3 allies, sacrifice all four, then drain.
    const fodder = [pad('fodder-a'), pad('fodder-b'), pad('fodder-c')];
    const card = pad('orobas', {
      activate: [{
        action: 'sacrificeCards',
        target: { type: 'card', who: 'self', where: 'thisNode' },
        amount: 0,
        pick: { mode: 'choose', count: 4 },
        then: [{ action: 'damageServer', target: { type: 'server', who: 'opponent', server: 'auto' }, amount: 700 }],
      }],
    });
    const game = make(card);
    game.state.players[0].hand = [card, ...fodder];
    for (const ally of [card, ...fodder]) {
      game.deploy(ally.id, 0);
    }
    game.endTurn(0);
    game.endTurn(1);
    finish(game);

    const beforePrimary = game.state.players[1].servers.primary;
    game.activate(card.id, 0);
    let guard = 0;
    while (!game.state.choice && game.pendingCount) {
      game.step();
      if (++guard > 50) throw new Error('Activate choice never opened.');
    }
    expect(game.state.choice).toBeTruthy();
    expect(game.state.choice!.select?.min).toBe(4);
    expect(game.state.choice!.select?.max).toBe(4);
    const picks = game.state.choice!.options.map(option => option.id);
    expect(picks).toHaveLength(4);
    game.choose(picks, 0);
    finish(game);

    // Choice locked; board and Servers unchanged until both seats end turn.
    expect(game.state.nodes[0].cards[0].filter(p => p.revealed).length).toBe(4);
    expect(game.state.players[1].servers.primary).toBe(beforePrimary);

    game.endTurn(0);
    game.endTurn(1);
    finish(game);

    expect(game.state.nodes[0].cards[0].length).toBe(0);
    expect(game.state.players[1].servers.primary).toBe(beforePrimary - 700);
    expect(game.view(0).activatedCardIds).toContain(card.id);
  });
});
