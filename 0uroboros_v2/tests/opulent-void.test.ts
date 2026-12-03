import { describe, expect, it } from 'vitest';
import { compileContent, normalizeDocument, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import authored from '../content/authored-content.json';

const liveContent = compileContent(normalizeDocument((authored as { document: ContentDocument }).document));
const opulentVoid = (): Card => structuredClone(liveContent.cards.find(card => card.name === 'Opulent Void')!);
const pad = (id: string): Card => ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [] });

function session(hand: Card[]): RuntimeSession {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true, content: liveContent,
    random: seededRandom(5), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = seat === 0 ? hand : [];
    player.draw = [pad(`draw-${seat}-a`), pad(`draw-${seat}-b`)];
    player.discard = [];
    player.wallet = 0;
  });
  game.state.turn = 1;
  game.state.phase = 'runtime';
  return game;
}

function revealUntilChoice(game: RuntimeSession, card: Card) {
  game.state.players[0].hand.unshift(card);
  game.deploy(card.id, 0, 0);
  game.endTurn(0);
  try { game.endTurn(1); } catch { /* */ }
  for (let n = 0; game.pendingCount && !game.state.choice; n++) {
    game.step();
    if (n > 1000) throw new Error('Reveal stalled.');
  }
}

function drain(game: RuntimeSession) {
  for (let n = 0; game.pendingCount && !game.state.choice; n++) {
    game.step();
    if (n > 1000) throw new Error('Resolution stalled.');
  }
}

describe('Opulent Void', () => {
  it.each([1, 3])('lets the player trash nothing with %i card(s) in hand and still gain 2 Crypto', size => {
    const hand = Array.from({ length: size }, (_, index) => pad(`keep-${index}`));
    const game = session([...hand]);
    revealUntilChoice(game, opulentVoid());
    const choice = game.state.choice!;
    expect(choice.owner).toBe(0);
    expect(choice.select?.min).toBe(0);
    game.choose([], 0);
    drain(game);
    expect(game.state.players[0].hand.map(card => card.id)).toEqual(hand.map(card => card.id));
    expect(game.state.trash).toHaveLength(0);
    expect(game.state.players[0].wallet).toBe(2);
  });

  it('still trashes the cards the player picks', () => {
    const game = session([pad('a'), pad('b'), pad('c')]);
    revealUntilChoice(game, opulentVoid());
    game.choose(['a', 'b'], 0);
    drain(game);
    expect(game.state.trash.map(card => card.id)).toEqual(['a', 'b']);
    expect(game.state.players[0].wallet).toBe(2);
  });
});
