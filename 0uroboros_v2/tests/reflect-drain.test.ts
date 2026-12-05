import { describe, expect, it } from 'vitest';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeEvent, type RuntimeSession } from '@0uroboros/engine/runtime';

const card = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });

function finishEvents(game: RuntimeSession) {
  const events: RuntimeEvent[] = [];
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    const event = game.state.choice
      ? game.choose((game.state.choice.options.find(option => !option.disabled) ?? game.state.choice.options[0]!).id, game.state.choice.owner)
      : game.step()!.event;
    events.push(event);
    if (++n > 500) throw new Error(`reflect Drain stalled: ${events.slice(-8).map(item => item.text).join(' | ')}`);
  }
  return events;
}

function finish(game: RuntimeSession) {
  return finishEvents(game).map(event => event.text);
}

function session(): RuntimeSession {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(23), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
    serverPower: { primary: 2000, backup: 2000 },
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = Array.from({ length: 8 }, (_, i) => card(`pad-${seat}-${i}`));
    player.discard = [];
    player.wallet = 0;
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

  it('does not reflect a killing blow that destroys the last Server during Runtime', () => {
    const game = session();
    play(game, card('oni', {
      power: 1,
      triggers: [{ kind: 'reflectDrain', percent: 50, random: false }],
    }), 1, 1);
    game.state.players[1].servers = { primary: 0, backup: 100 };
    const beforeA = { ...game.state.players[0].servers };
    const texts = play(game, card('drainer', {
      power: 1,
      onReveal: [{ action: 'damageServer', amount: 100, target: { type: 'server', who: 'opponent', server: 'auto' } }],
    }), 2, 0);
    expect(game.state.phase).toBe('gameover');
    expect(game.state.players[1].servers).toEqual({ primary: 0, backup: 0 });
    expect(game.state.players[0].servers).toEqual(beforeA);
    expect(texts.some(text => /reflected/.test(text))).toBe(false);
  });

  it('ends Effect Bank resolution on the first lethal kill and skips later Bank entries', () => {
    const game = session();
    game.state.turn = 3;
    game.state.players[1].servers = { primary: 0, backup: 125 };
    game.state.players[0].bank = [
      {
        card: card('bank-killer', {
          onCollapse: [{ action: 'damageServer', amount: 125, target: { type: 'server', who: 'opponent', server: 'auto' } }],
        }),
        owner: 0, enteredCycle: 1, expiresCycle: 2, order: 0,
      },
      {
        card: card('bank-later', {
          onCollapse: [{ action: 'gainCrypto', amount: 3, target: { type: 'player', who: 'self' } }],
        }),
        owner: 0, enteredCycle: 1, expiresCycle: 2, order: 1,
      },
    ];
    game.endTurn(0);
    game.endTurn(1);
    const events = finishEvents(game);
    expect(game.state.phase).toBe('gameover');
    expect(game.state.players[1].servers).toEqual({ primary: 0, backup: 0 });
    expect(events.some(event => event.cardId === 'bank-killer' && event.kind === 'drain')).toBe(true);
    expect(events.some(event => event.cardId === 'bank-later')).toBe(false);
  });
});
