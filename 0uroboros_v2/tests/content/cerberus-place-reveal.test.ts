import { describe, expect, it } from 'vitest';
import { compileContent, normalizeDocument, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import authored from '../../content/authored-content.json';

const CERBERUS = 'card-p2epw88t';
const BARK = 'card-qtkm41ea';
const BITE = 'card-s7qigw3f';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 1, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner);
    } else game.step();
    if (++n > 1000) throw new Error('Cerberus resolution stalled.');
  }
}

describe('Cerberus placeCard On Reveal', () => {
  it('Bark draws and Bite drains when placed', () => {
    const content = compileContent(normalizeDocument((authored as { document: ContentDocument }).document));
    const game = createSession({
      carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
      random: seededRandom(23), content, aiSeats: [], midCycleDraw: false, noLocations: true,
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

    const def = content.cards.find(card => (card.definitionId ?? card.id) === CERBERUS)!;
    const host = { ...structuredClone(def), id: 'copy-cerberus' };
    game.state.players[0].hand = [host];
    const serverBefore = game.state.players[1].servers.primary;

    game.deploy(host.id, 0);
    game.endTurn(0);
    game.endTurn(1);
    finish(game);

    const placed = game.state.nodes.flatMap(node => node.cards[0]);
    expect(placed.some(p => (p.card.definitionId ?? p.card.id) === BARK)).toBe(true);
    expect(placed.some(p => (p.card.definitionId ?? p.card.id) === BITE)).toBe(true);
    // Bark On Reveal: +2 Cards into hand (Cerberus already left hand on deploy).
    expect(game.state.players[0].hand.length).toBe(2);
    // Cerberus drains 100, then Bite drains another 100 when placed.
    expect(game.state.players[1].servers.primary).toBe(serverBefore - 200);
  });
});

