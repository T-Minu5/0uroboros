import { describe, expect, it } from 'vitest';
import { describeCard } from '@0uroboros/engine/effects/catalog';
import { scoreCard } from '@0uroboros/engine/authoring/cardBudget';
import { compileContent, normalizeDocument, validateContent, createDefaultContent, type AuthoredCard, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import authored from '../content/authored-content.json';

const liveContent = compileContent(normalizeDocument((authored as { document: ContentDocument }).document));
const liveCard = (name: string): Card =>
  structuredClone(liveContent.cards.find(card => card.name === name)!);

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  let n = 0;
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner);
    } else game.step();
    if (++n > 1000) throw new Error('Deathrattle resolution stalled.');
  }
}

function session(content?: typeof liveContent): RuntimeSession {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(11), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
    ...(content ? { content } : {}),
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = [pad(`pad-${seat}-a`), pad(`pad-${seat}-b`), pad(`pad-${seat}-c`)];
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
  finish(game);
}

const deathPay = (amount = 3): Card['deathrattle'] => ({
  cause: 'destroy',
  effects: [{ action: 'gainCrypto', amount, target: { type: 'player', who: 'self' } }],
});

describe('Deathrattle', () => {
  it('prints cause-specific wording', () => {
    expect(describeCard({
      deathrattle: {
        cause: 'destroy',
        effects: [{ action: 'gainCrypto', amount: 2, target: { type: 'player', who: 'self' } }],
      },
    })).toMatch(/Deathrattle \(destroyed\):.*\+2 Crypto/);
    expect(describeCard({
      deathrattle: {
        cause: 'trash',
        effects: [{ action: 'draw', amount: 1, target: { type: 'player', who: 'self' } }],
      },
    })).toMatch(/Deathrattle \(trashed\):/);
    expect(describeCard({
      deathrattle: {
        cause: 'either',
        effects: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
      },
    })).toMatch(/Deathrattle \(destroyed or trashed\):/);
  });

  it('scores Deathrattle at a low expect and soft flag', () => {
    const score = scoreCard(pad('budget-dr', {
      cost: 3,
      deathrattle: deathPay(4),
    }));
    expect(score.soft.some(flag => flag.id === 'deathrattle')).toBe(true);
    expect(score.parts.some(part => part.credit > 0)).toBe(true);
  });

  it('authoring accepts deathrattle cause + effects', () => {
    const document = createDefaultContent() as ContentDocument;
    document.cards.push({
      ...pad('authored-dr', {
        deathrattle: {
          cause: 'either',
          effects: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
        },
      }),
      pool: 'Chaos',
      enabled: true,
      effect: '',
    } as unknown as AuthoredCard);
    expect(validateContent(document)).toEqual([]);
  });

  it('fires on destroy when cause is destroy', () => {
    const game = session();
    play(game, pad('victim', { deathrattle: deathPay(3) }), 0, 1);
    const before = game.state.players[1].wallet;
    play(game, pad('bomber', {
      onReveal: [{
        action: 'destroyCard',
        target: { type: 'card', who: 'opponent', where: 'board' },
        pick: { mode: 'first' },
      }],
    }));
    expect(game.state.players[1].wallet).toBe(before + 3);
    expect(game.state.players[1].destroyed.some(card => card.id === 'victim')).toBe(true);
  });

  it('does not fire destroy-cause Deathrattle when trashed', () => {
    const game = session();
    play(game, pad('victim', { deathrattle: deathPay(5) }), 0, 1);
    const before = game.state.players[1].wallet;
    play(game, pad('trasher', {
      onReveal: [{
        action: 'trashCard',
        target: { type: 'card', who: 'opponent', where: 'board' },
        pick: { mode: 'first' },
      }],
    }));
    expect(game.state.players[1].wallet).toBe(before);
    expect(game.state.trash.some(card => card.id === 'victim')).toBe(true);
  });

  it('fires on trash when cause is trash', () => {
    const game = session();
    play(game, pad('victim', {
      deathrattle: {
        cause: 'trash',
        effects: [{ action: 'gainCrypto', amount: 2, target: { type: 'player', who: 'self' } }],
      },
    }), 0, 1);
    const before = game.state.players[1].wallet;
    play(game, pad('trasher', {
      onReveal: [{
        action: 'trashCard',
        target: { type: 'card', who: 'opponent', where: 'board' },
        pick: { mode: 'first' },
      }],
    }));
    expect(game.state.players[1].wallet).toBe(before + 2);
  });

  it('either-cause fires for destroy and trash', () => {
    const game = session();
    play(game, pad('victim-a', {
      deathrattle: {
        cause: 'either',
        effects: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
      },
    }), 0, 1);
    play(game, pad('bomber', {
      onReveal: [{
        action: 'destroyCard',
        target: { type: 'card', who: 'opponent', where: 'board' },
        pick: { mode: 'first' },
      }],
    }));
    expect(game.state.players[1].wallet).toBe(1);

    const again = session();
    play(again, pad('victim-b', {
      deathrattle: {
        cause: 'either',
        effects: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
      },
    }), 0, 1);
    play(again, pad('trasher', {
      onReveal: [{
        action: 'trashCard',
        target: { type: 'card', who: 'opponent', where: 'board' },
        pick: { mode: 'first' },
      }],
    }));
    expect(again.state.players[1].wallet).toBe(1);
  });

  it('fires when destroyed from hand', () => {
    const game = session();
    game.state.players[1].hand = [pad('hand-victim', { deathrattle: deathPay(9) })];
    const before = game.state.players[1].wallet;
    play(game, pad('bomber', {
      onReveal: [{
        action: 'destroyCard',
        target: { type: 'card', who: 'opponent', where: 'hand' },
        pick: { mode: 'first' },
      }],
    }));
    expect(game.state.players[1].wallet).toBe(before + 9);
    expect(game.state.players[1].destroyed.some(card => card.id === 'hand-victim')).toBe(true);
  });

  it('fires when trashed from hand', () => {
    const game = session();
    game.state.players[1].hand = [pad('hand-victim', {
      deathrattle: {
        cause: 'trash',
        effects: [{ action: 'gainCrypto', amount: 4, target: { type: 'player', who: 'self' } }],
      },
    })];
    play(game, pad('trasher', {
      onReveal: [{
        action: 'trashCards',
        amount: 1,
        target: { type: 'card', who: 'opponent', where: 'hand' },
      }],
    }));
    expect(game.state.players[1].wallet).toBe(4);
    expect(game.state.trash.some(card => card.id === 'hand-victim')).toBe(true);
  });

  it.each(['hand', 'board'] as const)('resolves every Recycle Bot effect when trashed from %s', origin => {
    const game = session(liveContent);
    const recycleBot = liveCard('Recycle Bot');
    if (origin === 'hand') {
      game.state.players[1].hand = [recycleBot];
    } else {
      play(game, recycleBot, 0, 1);
    }

    play(game, pad(`recycle-trasher-${origin}`, {
      onReveal: [origin === 'hand'
        ? {
          action: 'trashCards',
          amount: 1,
          target: { type: 'card', who: 'opponent', where: 'hand' },
        }
        : {
          action: 'trashCard',
          target: { type: 'card', who: 'opponent', where: 'board' },
          pick: { mode: 'first' },
        }],
    }));

    expect(game.state.trash).toContain(recycleBot);
    expect(recycleBot.powerDelta).toBe(1);
    expect(game.state.players[1].wallet).toBe(2);
    expect(game.state.players[1].discard.some(card => card.definitionId === 'card-h8pio21e')).toBe(true);
  });

  it.each(['hand', 'board'] as const)('lets Shyte-Scraper react when trashed from %s', origin => {
    const game = session(liveContent);
    const ally = pad(`scraper-ally-${origin}`, { power: 2 });
    play(game, ally, 0, 1);
    const scraper = liveCard('Shyte-Scraper');
    if (origin === 'hand') {
      game.state.players[1].hand = [scraper];
    } else {
      play(game, scraper, 1, 1);
    }

    play(game, pad(`scraper-trasher-${origin}`, {
      onReveal: [origin === 'hand'
        ? {
          action: 'trashCards',
          amount: 1,
          target: { type: 'card', who: 'opponent', where: 'hand' },
        }
        : {
          action: 'trashCard',
          target: { type: 'card', who: 'opponent', where: 'board' },
          pick: { mode: 'weakest' },
        }],
    }));

    expect(game.state.trash).toContain(scraper);
    expect(ally.powerDelta).toBe(1);
  });

  it('fires when destroyed or trashed from Discard', () => {
    const destroyed = session();
    destroyed.state.players[1].discard = [pad('discard-destroyed', { deathrattle: deathPay(6) })];
    play(destroyed, pad('destroyer', {
      onReveal: [{
        action: 'destroyCard',
        target: { type: 'card', who: 'opponent', where: 'discard' },
        pick: { mode: 'first' },
      }],
    }));
    expect(destroyed.state.players[1].wallet).toBe(6);
    expect(destroyed.state.players[1].destroyed.some(card => card.id === 'discard-destroyed')).toBe(true);

    const trashed = session();
    trashed.state.players[1].discard = [pad('discard-trashed', {
      deathrattle: {
        cause: 'trash',
        effects: [{ action: 'gainCrypto', amount: 7, target: { type: 'player', who: 'self' } }],
      },
    })];
    play(trashed, pad('trasher', {
      onReveal: [{
        action: 'trashCards',
        amount: 1,
        target: { type: 'card', who: 'opponent', where: 'discard' },
      }],
    }));
    expect(trashed.state.players[1].wallet).toBe(7);
    expect(trashed.state.trash.some(card => card.id === 'discard-trashed')).toBe(true);
  });

  it('does not fire when an unrevealed board card leaves', () => {
    const game = session();
    const victim = pad('face-down', { deathrattle: deathPay(7) });
    const bomber = pad('bomber');
    game.state.nodes[0].cards[1].push({ card: victim, owner: 1, node: 0, order: 1, revealed: false });
    game.state.nodes[0].cards[0].push({ card: bomber, owner: 0, node: 0, order: 2, revealed: true });
    const before = game.state.players[1].wallet;
    (game as unknown as {
      removePlacement: (source: unknown, target: unknown, zone: 'destroyed' | 'trash') => void;
    }).removePlacement(
      game.state.nodes[0].cards[0].find(entry => entry.card.id === 'bomber'),
      game.state.nodes[0].cards[1].find(entry => entry.card.id === 'face-down'),
      'destroyed',
    );
    finish(game);
    expect(game.state.players[1].wallet).toBe(before);
  });

  it('resolves Deathrattle before Ongoing anyCardDestroyed hosts', () => {
    const game = session();
    play(game, pad('mosquito', {
      triggers: [{
        kind: 'when',
        event: 'anyCardDestroyed',
        then: [{ action: 'gainCrypto', amount: 1, target: { type: 'player', who: 'self' } }],
      }],
    }));
    play(game, pad('victim', {
      deathrattle: {
        cause: 'destroy',
        effects: [{ action: 'gainCrypto', amount: 5, target: { type: 'player', who: 'self' } }],
      },
    }), 0, 1);

    game.state.players[0].hand.unshift(pad('bomber', {
      onReveal: [{
        action: 'destroyCard',
        target: { type: 'card', who: 'opponent', where: 'board' },
        pick: { mode: 'first' },
      }],
    }));
    game.deploy('bomber', 0, 0);
    game.endTurn(0);
    try { game.endTurn(1); } catch { /* */ }

    const texts: string[] = [];
    let n = 0;
    while (game.pendingCount || game.state.choice) {
      const event = game.state.choice
        ? game.choose((game.state.choice.options.find(option => !option.disabled) ?? game.state.choice.options[0]!).id, game.state.choice.owner)
        : game.step()!.event;
      texts.push(event.text);
      if (++n > 1000) throw new Error('stalled');
    }

    const deathIdx = texts.findIndex(text => /victim: \+5 Crypto/.test(text));
    const ongoingIdx = texts.findIndex(text => /mosquito: \+1 Crypto/.test(text));
    expect(deathIdx).toBeGreaterThanOrEqual(0);
    expect(ongoingIdx).toBeGreaterThanOrEqual(0);
    expect(deathIdx).toBeLessThan(ongoingIdx);
    expect(game.state.players[1].wallet).toBeGreaterThanOrEqual(5);
    expect(game.state.players[0].wallet).toBeGreaterThanOrEqual(1);
  });
});
