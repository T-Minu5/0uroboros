import { describe, expect, it } from 'vitest';
import { describeCard } from '@0uroboros/engine/effects/catalog';
import { normalizeDocument } from '@0uroboros/engine/authoring/contentModel';
import { createSession, seededRandom } from '@0uroboros/engine/runtime';
import { fixtureCard as pad, liveCard, liveContent as live, liveDocument } from '../fixtures/liveContent';

describe('Apollo Ascii', () => {
  it('buffs only the other allies here and resets enemy Power changes', () => {
    const apollo = liveCard('Apollo Ascii');
    const game = createSession({
      carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true, content: live,
      random: seededRandom(3), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
    });
    game.state.nodeOrder = [0, 1, 2, 3, 4];
    game.state.players.forEach(player => { player.hand = []; player.draw = [pad('d1'), pad('d2')]; player.discard = []; });
    game.state.turn = 1;
    game.state.phase = 'runtime';
    const ally = pad('ally'), buffed = pad('enemy-buffed', { powerDelta: 3 }), hurt = pad('enemy-hurt', { powerDelta: -1 });
    game.state.nodes[0].cards[0].push({ card: ally, owner: 0, node: 0, order: 1, revealed: true });
    game.state.nodes[0].cards[1].push({ card: buffed, owner: 1, node: 0, order: 2, revealed: true }, { card: hurt, owner: 1, node: 0, order: 3, revealed: true });
    game.state.players[0].hand.push(apollo);
    game.deploy(apollo.id, 0, 0);
    game.endTurn(0);
    game.endTurn(1);
    for (let n = 0; game.pendingCount && n < 200; n++) game.step();

    expect(apollo.powerDelta).toBeUndefined();
    expect(ally.powerDelta).toBe(1);
    expect(buffed.powerDelta).toBeUndefined();
    expect(hurt.powerDelta).toBeUndefined();
    expect(describeCard(normalizeDocument(liveDocument()).cards.find(card => card.name === 'Apollo Ascii')!)).toContain('all your other cards');
  });
});
