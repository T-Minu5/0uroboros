import { describe, expect, it } from 'vitest';
import { describeCardIf } from '@0uroboros/engine/effects/cardIfs';
import { compileContent, normalizeDocument, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import authored from '../../content/authored-content.json';

const ARACHNID = 'card-tnat5oln';
const WIDOW = 'card-qdv3299k';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 1, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner);
    } else game.step();
    if (++n > 1000) throw new Error('Arachnid resolution stalled.');
  }
}

function make() {
  const content = compileContent(normalizeDocument((authored as { document: ContentDocument }).document));
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(19), content, aiSeats: [], midCycleDraw: false, noLocations: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = [pad(`pad-${seat}-a`), pad(`pad-${seat}-b`), pad(`pad-${seat}-c`), pad(`pad-${seat}-d`), pad(`pad-${seat}-e`)];
    player.discard = [];
    player.wallet = 0;
  });
  return game;
}

function take(definitionId: string): Card {
  const def = compileContent(normalizeDocument((authored as { document: ContentDocument }).document))
    .cards.find(card => (card.definitionId ?? card.id) === definitionId);
  if (!def) throw new Error(`Missing ${definitionId}`);
  return { ...structuredClone(def), id: `copy-${definitionId}` };
}

function findWidow(game: RuntimeSession) {
  for (const node of game.state.nodes) for (const side of node.cards) for (const placement of side) {
    if ((placement.card.definitionId ?? placement.card.id) === WIDOW) return placement;
  }
  return undefined;
}

describe('Arachnid + Widow Maker', () => {
  it('describes selfPlayedHere', () => {
    expect(describeCardIf({ kind: 'selfPlayedHere', match: {}, then: [] })).toMatch(/You play a card here/);
  });

  it('places Widow on the enemy side of this Node', () => {
    const game = make();
    const arachnid = take(ARACHNID);
    game.state.players[0].hand = [arachnid];
    game.deploy(arachnid.id, 0);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);
    const widow = findWidow(game);
    expect(widow).toBeTruthy();
    expect(widow!.owner).toBe(1);
    expect(widow!.node).toBe(0);
    expect(widow!.card.power).toBe(-2);
  });

  it('same-side play absorbs Widow and loses 2 Power', () => {
    const game = make();
    const arachnid = take(ARACHNID);
    game.state.players[0].hand = [arachnid];
    game.deploy(arachnid.id, 0);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);
    expect(findWidow(game)).toBeTruthy();

    // Same side as Widow (enemy seat) plays the next card at that Node.
    const next = pad('next-play', { power: 4, cardClass: 'Attack' });
    game.state.players[1].hand.unshift(next);
    game.deploy(next.id, 0, 1);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);

    expect(findWidow(game)).toBeUndefined();
    const absorber = game.state.nodes[0].cards[1].find(p => p.card.id === next.id);
    expect(absorber).toBeTruthy();
    expect(absorber!.card.powerDelta ?? 0).toBe(-2);
  });

  it('friendly play on the other side leaves Widow alone', () => {
    const game = make();
    const arachnid = take(ARACHNID);
    game.state.players[0].hand = [arachnid];
    game.deploy(arachnid.id, 0);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);
    expect(findWidow(game)).toBeTruthy();

    const friendly = pad('friendly-here', { power: 5, cardClass: 'Attack' });
    game.state.players[0].hand.unshift(friendly);
    game.deploy(friendly.id, 0, 0);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);

    const widow = findWidow(game);
    expect(widow).toBeTruthy();
    expect(widow!.card.power).toBe(-2);
    const friend = game.state.nodes[0].cards[0].find(p => p.card.id === friendly.id);
    expect(friend).toBeTruthy();
    expect(friend!.card.powerDelta ?? 0).toBe(0);
  });
});
