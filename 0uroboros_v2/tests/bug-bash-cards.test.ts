import { describe, expect, it } from 'vitest';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import authored from '../content/authored-content.json';
import { destroyPreviewIds } from '../src/destroyPreview';

const card = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });

function drain(game: RuntimeSession): string[] {
  const texts: string[] = [];
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    const event = game.state.choice
      ? game.choose((game.state.choice.options.find(option => !option.disabled) ?? game.state.choice.options[0]!).id, game.state.choice.owner)
      : game.step()!.event;
    texts.push(event.text);
    if (++n > 500) throw new Error(`stalled: ${texts.slice(-6).join(' | ')}`);
  }
  return texts;
}

function play(game: RuntimeSession, source: Card, node = 0, owner: 0 | 1 = 0): string[] {
  game.state.players[owner].hand.unshift(source);
  game.deploy(source.id, node, owner);
  game.endTurn(0);
  try { game.endTurn(1); } catch { /* */ }
  return drain(game);
}

function session(): RuntimeSession {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(11), aiSeats: [], midCycleDraw: false,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = Array.from({ length: 12 }, (_, i) => card(`pad-${seat}-${i}`));
    player.discard = [];
    player.wallet = 0;
  });
  game.state.turn = 1;
  game.state.phase = 'runtime';
  return game;
}

const authoredCard = (name: string) => (authored as { document: { cards: { name: string }[] } }).document.cards.find(entry => entry.name === name) as Record<string, unknown> & { onReveal?: { target?: { where?: string } }[]; triggers?: { actor?: string }[] };

describe('bug bash: card Ongoing nuances', () => {
  it('Packet Sniffer stays silent once its Node has closed in Collapse', () => {
    const game = session();
    play(game, card('sniffer', {
      power: 1,
      triggers: [{ kind: 'when', event: 'enemyDrainsYou', then: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }] }],
    }));
    const emit = (game as unknown as { emitCardTriggers: (event: string, detail: object) => void }).emitCardTriggers.bind(game);
    const closed = (game as unknown as { collapseResolvedNodes: Set<number> }).collapseResolvedNodes;
    emit('enemyDrainsYou', { actor: 1, victim: 0, amount: 50 });
    expect(game.pendingCount).toBeGreaterThan(0);
    drain(game);
    closed.add(0);
    emit('enemyDrainsYou', { actor: 1, victim: 0, amount: 50 });
    expect(game.pendingCount).toBe(0);
  });

  it('Crypto-Drone with actor self ignores enemy Crypto played at its Location', () => {
    const game = session();
    const drone = card('drone', {
      type: 'Crypto', power: 1,
      triggers: [{ kind: 'whenPlayed', match: { cardType: 'Crypto' }, scope: 'thisNode', actor: 'self', then: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }] }],
    });
    play(game, drone);
    const enemy = play(game, card('enemy-coin', { type: 'Crypto', power: 1 }), 0, 1);
    expect(enemy.some(text => /^drone:/.test(text))).toBe(false);
    const own = play(game, card('own-coin', { type: 'Crypto', power: 1 }), 0, 0);
    expect(own.some(text => /^drone: \+1 Crypto/.test(text))).toBe(true);
  });

  it('two opposing Dot-Slashes do not trigger each other forever', () => {
    const game = session();
    const dot = (id: string): Card => card(id, {
      definitionId: 'dot-slash', power: 1,
      triggers: [{ kind: 'when', event: 'enemyDraws', then: [{ action: 'draw', amount: 1, target: { type: 'player', who: 'self' } }] }],
    });
    play(game, dot('dot-a'), 0, 0);
    play(game, dot('dot-b'), 1, 1);
    const texts = play(game, card('drawer', { power: 1, onReveal: [{ action: 'draw', amount: 1, target: { type: 'player', who: 'self' } }] }), 2, 0);
    expect(texts.filter(text => /^dot-b: draw 1/.test(text))).toHaveLength(1);
    expect(texts.filter(text => /^dot-a: draw/.test(text))).toHaveLength(0);
  });

  it('Power steals skip enemy cards that have no Power left to lose', () => {
    const game = session();
    play(game, card('empty', { power: 0 }), 0, 1);
    play(game, card('strong', { power: 3 }), 0, 1);
    const texts = play(game, card('thief', {
      power: 1,
      onReveal: [{ action: 'changePower', amount: -2, target: { type: 'card', who: 'opponent', where: 'thisNode' }, pick: { mode: 'random' } }],
    }));
    const steal = texts.filter(text => /^thief:/.test(text));
    expect(steal.some(text => /strong/.test(text))).toBe(true);
    expect(steal.some(text => /empty/.test(text))).toBe(false);
  });

  it('Marlie Murder preview lists only revealed enemy cards here within its cost filter', () => {
    const game = session();
    play(game, card('cheap', { power: 1, cost: 3 }), 0, 1);
    play(game, card('pricey', { power: 1, cost: 6 }), 0, 1);
    const marlie = card('marlie', { power: 1, onReveal: [{ action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'thisNode', filter: { maxCost: 4 } }, pick: { mode: 'random' } }] });
    expect([...destroyPreviewIds(game.view(), marlie, 0)]).toEqual(['cheap']);
    expect(destroyPreviewIds(game.view(), marlie, 1).size).toBe(0);
    expect(destroyPreviewIds(game.view(), card('plain'), 0).size).toBe(0);
  });

  it('authored content: Doom Loop, Not a Total Loss and Crypto-Drone target correctly', () => {
    expect(authoredCard('Doom Loop').onReveal?.[0]?.target?.where).toBe('thisNode');
    expect(authoredCard('Not a Total Loss').onReveal?.[0]?.target?.where).toBe('thisNode');
    expect(authoredCard('Crypto-Drone').triggers?.[0]?.actor).toBe('self');
  });
});

describe('view additions', () => {
  it('lists only the viewing seat’s own cards, by name, and carries the Server VP', () => {
    const game = createSession({ carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true, random: seededRandom(5), aiSeats: [], serverVP: { primary: 9, backup: 14 } });
    for (const seat of [0, 1] as const) {
      const deck = game.view(seat).deck;
      const own = new Set([...game.state.players[seat].draw, ...game.state.players[seat].hand, ...game.state.players[seat].discard].map(entry => entry.id));
      expect(deck.length).toBe(own.size);
      expect(deck.every(entry => own.has(entry.id))).toBe(true);
      expect(deck.map(entry => entry.name)).toEqual([...deck.map(entry => entry.name)].sort((a, b) => a.localeCompare(b)));
      expect(game.view(seat).serverVP).toEqual({ primary: 9, backup: 14 });
    }
  });

  it('marks whose cards a choice offers, mirrored for seat 1', () => {
    const game = session();
    play(game, card('one', { power: 3 }), 0, 1);
    play(game, card('two', { power: 3 }), 0, 1);
    const thief = card('thief', { onReveal: [{ action: 'changePower', amount: -1, target: { type: 'card', who: 'opponent', where: 'thisNode' }, pick: { mode: 'choose' } }] });
    game.state.players[0].hand.unshift(thief);
    game.deploy('thief', 0, 0);
    game.endTurn(0);
    game.endTurn(1);
    for (let n = 0; n < 200 && !game.state.choice && game.pendingCount; n++) game.step();
    expect(game.state.choice?.owner).toBe(0);
    expect(game.state.choice?.targetOwner).toBe(1);
    expect(game.view(1).choice?.targetOwner).toBe(0);
  });
});
