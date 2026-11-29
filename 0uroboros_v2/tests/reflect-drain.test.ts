import { describe, expect, it } from 'vitest';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';

const card = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  const texts: string[] = [];
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    const event = game.state.choice
      ? game.choose((game.state.choice.options.find(option => !option.disabled) ?? game.state.choice.options[0]!).id, game.state.choice.owner)
      : game.step()!.event;
    texts.push(event.text);
    if (++n > 500) throw new Error(`reflect Drain stalled: ${texts.slice(-8).join(' | ')}`);
  }
  return texts;
}

function session(): RuntimeSession {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(23), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = Array.from({ length: 8 }, (_, i) => card(`pad-${seat}-${i}`));
    player.discard = [];
    player.wallet = 0;
    player.servers = { primary: 2000, backup: 2000 };
  });
  game.state.turn = 1;
  game.state.phase = 'runtime';
  return game;
}

function play(game: RuntimeSession, source: Card, node = 0, owner: 0 | 1 = 0) {
  game.state.players[owner].hand.unshift(source);
  game.deploy(source.id, node, owner);
  game.endTurn(0);
  try { game.endTurn(1); } catch { /* */ }
  return finish(game);
}

describe('reflectDrain', () => {
  it('reflects a portion of enemy Drain once and does not bounce between two reflect hosts', () => {
    const game = session();
    play(game, card('wax', {
      power: 1,
      triggers: [{ kind: 'reflectDrain', percent: 50, random: false }],
    }), 0, 0);
    play(game, card('oni', {
      power: 1,
      triggers: [{ kind: 'reflectDrain', percent: 50, random: false }],
    }), 1, 1);

    const beforeA = { ...game.state.players[0].servers };
    const beforeB = { ...game.state.players[1].servers };
    const texts = play(game, card('drainer', {
      power: 1,
      onReveal: [{
        action: 'damageServer',
        amount: 100,
        target: { type: 'server', who: 'opponent', server: 'auto' },
      }],
    }), 2, 0);

    const drainedA = (beforeA.primary + beforeA.backup) - (game.state.players[0].servers.primary + game.state.players[0].servers.backup);
    const drainedB = (beforeB.primary + beforeB.backup) - (game.state.players[1].servers.primary + game.state.players[1].servers.backup);
    // Seat 0 Drains 100 into seat 1; seat 1's 0ni reflects 50 back once. Seat 0's Wax must not bounce that 50.
    expect(drainedB).toBe(100);
    expect(drainedA).toBe(50);
    expect(texts.filter(text => /reflected/.test(text))).toHaveLength(1);
    expect(texts.some(text => /Drain 50.*reflected/.test(text))).toBe(true);
  });
});
