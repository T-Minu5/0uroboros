import { describe, expect, it } from 'vitest';
import { compileContent, createDefaultContent } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card, type EvaluationEffect } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeEvent, type RuntimeSession } from '@0uroboros/engine/runtime';

const card = (id: string, extra: Partial<Card> = {}): Card => ({
  ...starterCards[0], id, definitionId: id, name: id, art: `/forms/${id}.png`, effect: id,
  onReveal: [], ...extra,
});

function make(forms: Card[], random = seededRandom(19)) {
  const content = compileContent(createDefaultContent());
  content.cards.push(...forms);
  const game = createSession({ carryover: true, priorityPreference: 'higher', strategicMarket: true, random, content });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach(player => { player.hand = []; player.draw = []; player.discard = []; });
  return { game, content };
}

function finish(game: RuntimeSession) {
  const events: RuntimeEvent[] = [];
  while (game.pendingCount) {
    events.push(game.step()!.event);
    if (events.length > 400) throw new Error('Morph resolution stalled.');
  }
  return events;
}

function deploy(game: RuntimeSession, source: Card) {
  game.state.players[0].hand.unshift(source);
  game.deploy(source.id, 0);
  game.endTurn();
}

describe('Morph recipes', () => {
  it('evolves a recurring physical card through its ordered forms, holds the last, and continues from the Bank', () => {
    const a = card('form-a', { power: 4, duration: 2, durationPeriod: 'runtime', recurring: [{ kind: 'crypto', amount: 1 }] });
    const b = card('form-b', { type: 'VP', power: 1, vp: 6, duration: 2, durationPeriod: 'runtime', recurring: [{ kind: 'crypto', amount: 2 }] });
    const { game, content } = make([a, b]);
    const morph: EvaluationEffect = { kind: 'morph', formIds: ['form-a', 'form-b'] };
    const source = card('evolver', { power: 2, duration: 5, durationPeriod: 'runtime', recurring: [morph] });
    game.state.players[0].hand.push(source);
    game.deploy(source.id, 0);
    const placement = game.state.nodes[0].cards[0][0];
    placement.card.powerDelta = 3;
    game.endTurn();
    let first: RuntimeEvent | undefined;
    while (game.pendingCount && !first) { const event = game.step()!.event; if (event.kind === 'morph') first = event; }
    expect(first).toMatchObject({ owner: 0, cardId: 'evolver', targetCardId: 'evolver', targetOwner: 0, node: 0, sourceName: 'evolver', before: 5, after: 7, definitionId: 'form-a' });
    expect(placement).toMatchObject({ card: { id: 'evolver', definitionId: 'form-a', name: 'form-a', art: '/forms/form-a.png', powerDelta: 3 }, node: 0, revealed: true });
    expect(game.state.nodes[0].powers[0]).toBe(7);
    const secondTurn = finish(game);
    expect(secondTurn.filter(event => event.kind === 'crypto' || event.kind === 'morph').map(event => [event.kind, event.amount, event.definitionId])).toEqual([
      ['crypto', 1, undefined], ['morph', undefined, 'form-b'],
    ]);
    expect(placement.card).toMatchObject({ id: 'evolver', definitionId: 'form-b', type: 'VP', vp: 6 });
    expect(placement.card.powerDelta).toBe(3);
    expect(game.state.nodes[0].powers[0]).toBe(4);
    expect(game.view().players[0].totalVP).toBe(6);
    expect(game.state.players[0].wallet).toBe(1);
    expect(content.cards.find(item => item.definitionId === 'form-a')).toEqual(a);
    expect(content.cards.find(item => item.definitionId === 'form-b')).toEqual(b);
    game.endTurn();
    const thirdTurn = finish(game);
    expect(thirdTurn.filter(event => event.kind === 'crypto' || event.kind === 'morph').map(event => [event.kind, event.definitionId])).toEqual([
      ['crypto', undefined], ['morph', 'form-b'],
    ]);
    game.endTurn(); finish(game);
    expect(game.state.players[0].bank.map(entry => entry.card.id)).toContain('evolver');
    expect(game.state.players[0].bank.find(entry => entry.card.id === 'evolver')?.card.definitionId).toBe('form-b');
    game.endDraft(0); game.endDraft(1); game.nextCycle();
    const nextCycle = finish(game);
    expect(nextCycle).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'morph', cardId: 'evolver', definitionId: 'form-b', targetOwner: 0 })]));
    expect(game.state.players[0].bank.find(entry => entry.card.id === 'evolver')?.card.definitionId).toBe('form-b');
    expect(game.view().players[0].totalVP).toBe(6);
  });

  it('random morph runs the new form On Reveal immediately, then continues the original reveal list', () => {
    const morph: EvaluationEffect = { kind: 'morph', formIds: ['form-a', 'form-b'], selection: 'random' };
    const a = card('form-a', { onReveal: [{ kind: 'crypto', amount: 99 }] });
    const b = card('form-b', { onReveal: [{ kind: 'crypto', amount: 7 }] });
    const { game } = make([a, b], () => 0.1);
    deploy(game, card('evolver', { onReveal: [{ kind: 'crypto', amount: 1 }, morph, { kind: 'crypto', amount: 2 }] }));
    const first = finish(game);
    expect(first.filter(event => event.cardId === 'evolver' && ['crypto', 'morph'].includes(event.kind)).map(event => [event.kind, event.amount, event.definitionId])).toEqual([
      ['crypto', 1, undefined], ['morph', undefined, 'form-a'], ['crypto', 99, undefined], ['crypto', 2, undefined],
    ]);
    expect(game.state.players[0].wallet).toBe(102);
    expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe('form-a');
  });

  it('sequential evolve from a generator becomes the first form immediately and runs its On Reveal', () => {
    const morph: EvaluationEffect = { kind: 'morph', formIds: ['form-a', 'form-b'], selection: 'sequential' };
    const a = card('form-a', { onReveal: [{ kind: 'crypto', amount: 11 }] });
    const b = card('form-b', { onReveal: [{ kind: 'crypto', amount: 22 }] });
    const { game } = make([a, b]);
    deploy(game, card('evolver', { onReveal: [{ kind: 'crypto', amount: 1 }, morph] }));
    const reveal = finish(game);
    expect(reveal.filter(event => event.cardId === 'evolver' && ['crypto', 'morph'].includes(event.kind)).map(event => [event.kind, event.amount, event.definitionId])).toEqual([
      ['crypto', 1, undefined], ['morph', undefined, 'form-a'], ['crypto', 11, undefined],
    ]);
    expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe('form-a');
    expect(game.state.players[0].wallet).toBe(12);
    game.endTurn(); finish(game);
    game.endTurn(); finish(game);
    // Same-Cycle cleanup must not advance again after the generator's first transform.
    expect(game.state.players[0].discard.find(item => item.id === 'evolver')?.definitionId).toBe('form-a');
    game.endDraft(0); game.endDraft(1); game.nextCycle(); finish(game);
    game.state.nodeOrder = [0, 1, 2, 3, 4];
    const returned = game.state.players[0].hand.find(item => item.id === 'evolver')!;
    expect(returned.definitionId).toBe('form-a');
    game.deploy(returned.id, 0); game.endTurn();
    expect(finish(game).some(event => event.kind === 'crypto' && event.amount === 11)).toBe(true);
    game.endTurn(); finish(game);
    game.endTurn(); finish(game);
    expect(game.state.players[0].discard.find(item => item.id === 'evolver')?.definitionId).toBe('form-b');
  });

  it('sequential evolve defers when the live card is already a form', () => {
    const morph: EvaluationEffect = { kind: 'morph', formIds: ['form-a', 'form-b'], selection: 'sequential' };
    const a = card('form-a', { onReveal: [{ kind: 'crypto', amount: 11 }, morph] });
    const b = card('form-b', { onReveal: [{ kind: 'crypto', amount: 22 }] });
    const { game } = make([a, b]);
    deploy(game, card('form-a', { onReveal: [{ kind: 'crypto', amount: 11 }, morph] }));
    const reveal = finish(game);
    expect(reveal.filter(event => event.kind === 'morph').map(event => event.amount)).toEqual([0]);
    expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe('form-a');
    expect(game.state.players[0].wallet).toBe(11);
    game.endTurn(); finish(game);
    game.endTurn(); finish(game);
    expect(game.state.players[0].discard.find(item => item.id === 'form-a')?.definitionId).toBe('form-b');
  });

  it('cycleForms wraps sequential evolution back to the first form', () => {
    const morph: EvaluationEffect = { kind: 'morph', formIds: ['alpha', 'bravo', 'charlie'], selection: 'sequential', cycleForms: true };
    const forms = [
      card('alpha', { onReveal: [{ kind: 'crypto', amount: 1 }] }),
      card('bravo', { onReveal: [{ kind: 'crypto', amount: 2 }] }),
      card('charlie', { onReveal: [{ kind: 'crypto', amount: 3 }] }),
    ];
    const { game } = make(forms);
    deploy(game, card('infantry', { onReveal: [morph] }));
    const playThrough = () => {
      finish(game);
      game.endTurn(); finish(game);
      game.endTurn(); finish(game);
      game.endDraft(0); game.endDraft(1); game.nextCycle(); finish(game);
      game.state.nodeOrder = [0, 1, 2, 3, 4];
    };
    playThrough();
    expect(game.state.players[0].hand.find(item => item.id === 'infantry')?.definitionId).toBe('alpha');
    game.deploy('infantry', 0); game.endTurn(); playThrough();
    expect(game.state.players[0].hand.find(item => item.id === 'infantry')?.definitionId).toBe('bravo');
    game.deploy('infantry', 0); game.endTurn(); playThrough();
    expect(game.state.players[0].hand.find(item => item.id === 'infantry')?.definitionId).toBe('charlie');
    game.deploy('infantry', 0); game.endTurn(); playThrough();
    expect(game.state.players[0].hand.find(item => item.id === 'infantry')?.definitionId).toBe('alpha');
  });

  it('resetAfterCycle restores the original form during end-of-Cycle cleanup', () => {
    const morph: EvaluationEffect = { kind: 'morph', formIds: ['form-a'], selection: 'sequential', resetAfterCycle: true };
    const a = card('form-a', { power: 4, onReveal: [{ kind: 'crypto', amount: 5 }] });
    const { game } = make([a]);
    deploy(game, card('evolver', { power: 2, onReveal: [morph] }));
    finish(game);
    // Generator first play transforms immediately; resetAfterCycle restores at cleanup.
    expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe('form-a');
    expect(game.state.players[0].wallet).toBe(5);
    game.endTurn(); finish(game);
    game.endTurn(); finish(game);
    // Evolve applies, then reset restores the original form before banking/discard.
    expect(game.state.players[0].discard.find(item => item.id === 'evolver')?.definitionId).toBe('evolver');
    expect(game.state.players[0].discard.find(item => item.id === 'evolver')?.power).toBe(2);
  });

  it('uses session RNG for random forms and keeps ordered progress separate per list and card instance', () => {
    const forms = [card('form-a'), card('form-b')];
    const high = make(forms, () => 0.9).game;
    deploy(high, card('random-source', { onReveal: [{ kind: 'morph', formIds: ['form-a', 'form-b'], selection: 'random' }] }));
    expect(finish(high)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'morph', definitionId: 'form-b' })]));
    const low = make(forms, () => 0.1).game;
    deploy(low, card('random-source', { onReveal: [{ kind: 'morph', formIds: ['form-a', 'form-b'], selection: 'random' }] }));
    expect(finish(low)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'morph', definitionId: 'form-a' })]));
    const game = make(forms).game;
    // Runtime-scheduled Morph still advances immediately (nextTurn), so progress stays per list.
    const first = card('first', { duration: 2, durationPeriod: 'runtime', schedule: [{ at: 1, effects: [
      { kind: 'morph', formIds: ['form-a', 'form-b'] },
      { kind: 'morph', formIds: ['form-b', 'form-a'] },
      { kind: 'morph', formIds: ['form-a', 'form-b'] },
    ] }] });
    const second = card('second', { duration: 2, durationPeriod: 'runtime', schedule: [{ at: 1, effects: [{ kind: 'morph', formIds: ['form-a', 'form-b'] }] }] });
    game.state.players[0].hand.push(first, second);
    game.deploy('first', 0); game.deploy('second', 0); game.endTurn();
    const events = finish(game).filter(event => event.kind === 'morph');
    expect(events.filter(event => event.cardId === 'first').map(event => event.definitionId)).toEqual(['form-a', 'form-b', 'form-b']);
    expect(events.filter(event => event.cardId === 'second').map(event => event.definitionId)).toEqual(['form-a']);
  });

  it('runs a duration-one form exactly once after a random Morph from a source without a timer', () => {
    const form=card('timed-form',{duration:1,durationPeriod:'runtime',onReveal:[{kind:'crypto',amount:99}],schedule:[{at:1,effects:[{kind:'crypto',amount:4}]}]});
    const {game}=make([form]);
    deploy(game,card('source',{onReveal:[{kind:'morph',formIds:['timed-form'],selection:'random'}]}));
    while(game.pendingCount){const event=game.step()!.event;if(event.kind==='morph')break;}
    expect(game.state.players[0].wallet).toBe(0);
    const later=finish(game);
    // Random Morph queues the form On Reveal, then the form's opening schedule fires once.
    expect(later.filter(event=>event.kind==='crypto').map(event=>event.amount)).toEqual([99,4]);
    expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe('timed-form');
    game.endTurn();
    expect(finish(game).filter(event=>event.kind==='crypto')).toHaveLength(0);
    expect(game.state.nodes[0].cards[0].find(item=>item.card.id==='source')?.card.definitionId).toBe('timed-form');
  });

  it('retains one-shot source Morph while each entered form uses its own relative schedule', () => {
    const morph: EvaluationEffect = { kind: 'morph', formIds: ['form-a', 'form-b'] };
    const a = card('form-a', { duration: 2, durationPeriod: 'runtime', schedule: [
      { at: 1, effects: [{ kind: 'crypto', amount: 11 }] },
      { at: 2, effects: [{ kind: 'crypto', amount: 22 }] },
    ] });
    const b = card('form-b', { duration: 2, durationPeriod: 'runtime', schedule: [
      { at: 1, effects: [{ kind: 'crypto', amount: 33 }] },
      { at: 2, effects: [{ kind: 'crypto', amount: 44 }] },
    ] });
    const { game } = make([a, b]);
    // Scheduled Morph advances immediately (nextTurn). finish() drains through the next turn's opening window.
    deploy(game, card('scheduled-source', { duration: 4, durationPeriod: 'runtime', schedule: [
      { at: 1, effects: [morph] },
      { at: 2, effects: [morph] },
    ] }));
    const first = finish(game);
    expect(first.filter(event => event.kind === 'morph').map(event => event.definitionId)).toEqual(['form-a', 'form-b']);
    expect(first.filter(event => event.kind === 'crypto').map(event => event.amount)).toEqual([11]);
    game.endTurn();
    const third = finish(game);
    // nextTurn Morph shifts formStartAge, so form-a's at:2 is skipped when the at:2 Morph replaces it.
    expect(third.filter(event => event.kind === 'crypto').map(event => event.amount)).toEqual([33]);
    game.endTurn(); finish(game);
    expect(game.state.players[0].bank.find(entry => entry.card.id === 'scheduled-source')?.card.definitionId).toBe('form-b');
    game.endDraft(0); game.endDraft(1); game.nextCycle();
    const fourth = finish(game);
    expect(fourth.filter(event => event.kind === 'crypto').map(event => event.amount)).toEqual([44]);
    expect(fourth.some(event => event.kind === 'morph')).toBe(false);
  });

  it('retains a later form scheduled Morph at its absolute due turn after another form replaces it', () => {
    const a = card('form-a', { duration: 3, durationPeriod: 'runtime', schedule: [{ at: 2, effects: [
      { kind: 'morph', formIds: ['form-c'] },
    ] }] });
    const b = card('form-b');
    const c = card('form-c');
    const { game } = make([a, b, c]);
    const source = card('source', { duration: 5, durationPeriod: 'runtime', schedule: [
      { at: 2, timing: 'start', effects: [{ kind: 'morph', formIds: ['form-a'] }] },
      { at: 2, timing: 'end', effects: [{ kind: 'morph', formIds: ['form-b'] }] },
    ] });
    deploy(game, source);
    const secondStart = finish(game);
    expect(secondStart.filter(event => event.kind === 'morph').map(event => event.definitionId)).toEqual(['form-a']);
    game.endTurn();
    const thirdStart = finish(game);
    expect(thirdStart.filter(event => event.kind === 'morph').map(event => event.definitionId)).toEqual(['form-b']);
    game.endTurn(); finish(game);
    expect(game.state.players[0].bank.find(entry => entry.card.id === 'source')?.card.definitionId).toBe('form-b');
    game.endDraft(0); game.endDraft(1); game.nextCycle();
    const ageFour = finish(game);
    expect(ageFour.filter(event => event.kind === 'morph').map(event => event.definitionId)).toEqual(['form-c']);
  });

  it('preserves intentionally repeated identical Morph steps in one scheduled recipe', () => {
    const { game } = make([card('form-a'), card('form-b'), card('form-c')]);
    const repeated: EvaluationEffect = { kind: 'morph', formIds: ['form-a', 'form-b'] };
    deploy(game, card('source', { duration: 2, durationPeriod: 'runtime', schedule: [
      { at: 1, effects: [{ kind: 'morph', formIds: ['form-c'] }] },
      { at: 2, effects: [repeated, repeated] },
    ] }));
    // finish() covers opening Morph plus the next turn's scheduled repeats.
    expect(finish(game).filter(event => event.kind === 'morph').map(event => event.definitionId)).toEqual(['form-c', 'form-a', 'form-b']);
  });

  it('runs a shared recurring evolution recipe once when consecutive forms carry it', () => {
    const morph:EvaluationEffect={kind:'morph',formIds:['form-a','form-b','form-c']};
    const a=card('form-a',{duration:3,durationPeriod:'runtime',recurring:[{...morph,selection:'sequential'}]});
    const b=card('form-b',{duration:3,durationPeriod:'runtime',recurring:[morph]});
    const c=card('form-c');
    const {game}=make([a,b,c]);
    deploy(game,card('source',{duration:5,durationPeriod:'runtime',recurring:[morph]}));
    expect(finish(game).filter(event=>event.kind==='morph').map(event=>event.definitionId)).toEqual(['form-a','form-b']);
    game.endTurn();
    expect(finish(game).filter(event=>event.kind==='morph').map(event=>event.definitionId)).toEqual(['form-c']);
  });

  it('updates Bank expiry when an onCollapse Morph becomes permanent, timed, or ordinary', () => {
    for (const [variant, duration, durationPeriod] of [
      ['permanent', 99, 'cycle'], ['timed', 2, 'runtime'], ['ordinary', undefined, undefined],
    ] as const) {
      const form = card(`form-${variant}`, { duration, durationPeriod });
      const { game } = make([form]);
      const source = card(`source-${variant}`, { duration: 1, durationPeriod: 'cycle', onCollapse: [{ kind: 'morph', formIds: [form.definitionId!] }] });
      game.state.players[0].bank.push({ card: source, owner: 0 as const, enteredCycle: 1, expiresCycle: 1, order: 1 });
      game.state.turn = 3;
      game.endTurn();
      const events = finish(game);
      expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'morph', cardId: source.id, definitionId: form.definitionId, targetOwner: 0 })]));
      if (variant === 'ordinary') {
        expect(game.state.players[0].bank.some(entry => entry.card.id === source.id)).toBe(false);
        expect(game.state.players[0].discard.find(item => item.id === source.id)?.definitionId).toBe(form.definitionId);
      } else {
        const entry = game.state.players[0].bank.find(item => item.card.id === source.id);
        expect(entry?.card.definitionId).toBe(form.definitionId);
        expect(entry?.expiresCycle).toBeUndefined();
        game.endDraft(0); game.endDraft(1); game.nextCycle(); finish(game);
        expect(game.state.players[0].bank.some(item => item.card.id === source.id)).toBe(true);
      }
    }
  });

  it('rejects unavailable and Crypto forms without changing the active card', () => {
    for (const formIds of [['missing-form'], ['byte-coin']]) {
      const { game } = make([]);
      // Random morph transforms immediately (sequential evolve would only register until cleanup).
      deploy(game, card('source', { onReveal: [{ kind: 'morph', formIds, selection: 'random' }] }));
      expect(game.step()?.event.kind).toBe('reveal');
      expect(() => { while (game.pendingCount) game.step(); }).toThrow(formIds[0] === 'byte-coin' ? /Character or VP/ : /unavailable/);
      expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe('source');
    }
  });

  it('does not run queued scheduled effects after the morphed physical card trashes itself', () => {
    const a = card('form-a', { duration: 2, durationPeriod: 'runtime', schedule: [{ at: 1, effects: [
      { kind: 'trashSelf' }, { kind: 'crypto', amount: 99 },
    ] }] });
    const { game } = make([a]);
    deploy(game, card('source', { duration: 3, durationPeriod: 'runtime', recurring: [{ kind: 'morph', formIds: ['form-a'] }] }));
    const events = finish(game);
    expect(events.filter(event => event.kind === 'morph')).toHaveLength(1);
    expect(game.state.trash.map(item => item.id)).toContain('source');
    expect(game.state.players[0].wallet).toBe(0);
    expect(game.state.nodes[0].cards[0].some(item => item.card.id === 'source')).toBe(false);
  });
});
