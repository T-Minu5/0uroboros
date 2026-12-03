import { describe, expect, it } from 'vitest';
import { describeCardIf } from '@0uroboros/engine/effects/cardIfs';
import { compileContent, normalizeDocument, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import authored from '../../content/authored-content.json';

const PITT_BOSS = 'card-uva6c8bo';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 1, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner);
    } else game.step();
    if (++n > 1000) throw new Error('Pitt Boss resolution stalled.');
  }
}

function catalog() {
  return compileContent(normalizeDocument((authored as { document: ContentDocument }).document)).cards;
}

function make() {
  const content = compileContent(normalizeDocument((authored as { document: ContentDocument }).document));
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(41), content, aiSeats: [], midCycleDraw: false, noLocations: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = [
      pad(`pad-${seat}-a`), pad(`pad-${seat}-b`), pad(`pad-${seat}-c`),
      pad(`pad-${seat}-d`), pad(`pad-${seat}-e`), pad(`pad-${seat}-f`),
    ];
    player.discard = [];
    player.wallet = 0;
  });
  return game;
}

function take(definitionId: string): Card {
  const def = catalog().find(card => (card.definitionId ?? card.id) === definitionId);
  if (!def) throw new Error(`Missing ${definitionId}`);
  return { ...structuredClone(def), id: `copy-${definitionId}` };
}

describe('The Pitt Boss', () => {
  it('describes enemyPlayedHereThisTurn', () => {
    expect(describeCardIf({ kind: 'enemyPlayedHereThisTurn', match: {}, then: [] }))
      .toMatch(/Enemy played a card here this turn/);
  });

  it('Else: no enemy play here → +2 Cards and +1 Crypto', () => {
    const game = make();
    const boss = take(PITT_BOSS);
    game.state.players[0].hand = [boss];
    const walletBefore = game.state.players[0].wallet;

    game.deploy(boss.id, 0);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);

    expect(game.state.players[0].hand.length).toBe(2);
    expect(game.state.players[0].wallet).toBe(walletBefore + 1);
  });

  it('Then: enemy play here this turn → no draw / crypto', () => {
    const game = make();
    const boss = take(PITT_BOSS);
    game.state.players[0].hand = [boss];
    const enemy = pad('enemy-here', { power: 3, cardClass: 'Attack' });
    game.state.players[1].hand = [enemy];
    const walletBefore = game.state.players[0].wallet;

    game.deploy(boss.id, 0);
    game.deploy(enemy.id, 0, 1);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);

    expect(game.state.players[0].hand.length).toBe(0);
    expect(game.state.players[0].wallet).toBe(walletBefore);
  });
});
