import { describe, expect, it } from 'vitest';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom } from '@0uroboros/engine/runtime';
import { liveContent as live } from '../fixtures/liveContent';

const orobas = (): Card => ({ ...structuredClone(live.cards.find(card => card.name === 'Orobas Fulminate')!), id: 'orobas' });
const pad = (id: string): Card => ({ ...starterCards[0], id, definitionId: id, name: id, type: 'Character', power: 2, onReveal: [] } as Card);

const attacker = (id: string, amount: number): Card => ({
  ...pad(id), onReveal: [{ action: 'damageServer', target: { type: 'server', who: 'opponent', server: 'auto' }, amount }],
} as Card);

/** AI seat 1 holds a revealed Orobas plus `allies` revealed cards on Node 1; the enemy Primary sits at `primary`. */
function turn(primary: number, allies = 3, hand: Card[] = []) {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true, content: live,
    random: seededRandom(4), aiSeats: [1], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach(player => { player.hand = []; player.discard = []; player.draw = [pad(`${player.wallet}-d`)]; });
  game.state.players[1].hand = hand;
  game.state.turn = 2;
  game.state.phase = 'runtime';
  const lane = game.state.nodes[0].cards[1];
  lane.push({ card: orobas(), owner: 1, node: 0, order: 1, revealed: true });
  for (let index = 0; index < allies; index++) lane.push({ card: pad(`ally-${index}`), owner: 1, node: 0, order: 2 + index, revealed: true });
  game.state.players[0].servers = { primary, backup: 1000 };
  game.endTurn(0);
  for (let n = 0; (game.pendingCount || game.state.choice) && n < 400; n++) {
    if (game.state.choice) game.choose(game.state.choice.options[0].id, game.state.choice.owner);
    else game.step();
  }
  return {
    servers: game.state.players[0].servers, destructionVP: game.state.players[1].destructionVP, destroyed: game.state.players[1].destroyed.length,
    played: game.state.nodes.flatMap(node => node.cards[1]).map(entry => entry.card.id),
  };
}

describe('AI Orobas Fulminate kill shot', () => {
  it('Activates when the 700 Drain destroys the enemy Primary', () => {
    const out = turn(650);
    expect(out.servers.primary).toBe(0);
    expect(out.destructionVP).toBeGreaterThan(0);
    expect(out.destroyed).toBe(4);
  });

  it('holds the Activate when 700 would not finish the Server', () => {
    const out = turn(1200);
    expect(out.servers.primary).toBe(1200);
    expect(out.destroyed).toBe(0);
  });

  it('plays an attack card from hand to bring an 800 Server into reach, then Activates', () => {
    const out = turn(800, 3, [attacker('jab', 100)]);
    expect(out.played).toContain('jab');
    expect(out.servers.primary).toBe(0);
    expect(out.destructionVP).toBeGreaterThan(0);
    expect(out.destroyed).toBe(4);
  });

  it('combines several attack cards when one is not enough', () => {
    const out = turn(900, 3, [attacker('jab', 100), attacker('hook', 100)]);
    expect(out.played).toEqual(expect.arrayContaining(['jab', 'hook']));
    expect(out.servers.primary).toBe(0);
    expect(out.destroyed).toBe(4);
  });

  it('holds the Activate when the hand cannot close the gap', () => {
    const out = turn(900, 3, [attacker('jab', 100)]);
    expect(out.destroyed).toBe(0);
    expect(out.servers.primary).toBeGreaterThan(0);
  });

  it('holds the Activate without four revealed cards to destroy', () => {
    const out = turn(650, 2);
    expect(out.servers.primary).toBe(650);
    expect(out.destroyed).toBe(0);
  });
});
