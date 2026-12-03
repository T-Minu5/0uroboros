import { describe, expect, it } from 'vitest';
import { type Card } from '@0uroboros/engine/game';
import { DEFAULT_STRATEGY, draftScore, handValue, optionValue, type StrategyContext } from '@0uroboros/engine/ai/strategy';
import type { EffectStep } from '@0uroboros/engine/effects/types';
import { createSession, seededRandom } from '@0uroboros/engine/runtime';
import { liveContent as live } from '../fixtures/liveContent';

const byName = (name: string, id = name): Card => ({ ...structuredClone(live.cards.find(card => card.name === name)!), id });
const deck = ['Agent Bateman', 'Opulent Void', 'Night Scythe', 'Apollo Ascii', 'Glitch-Witch', 'Slash-ØN1', 'Sun Scythe', 'Trim the Fat'];
const binary = (id: string) => byName('Crypto-Binary', id);

/** The AI seat reveals `name` with this hand and Discard in `cycle` of 8; returns what it destroyed and the Crypto it gained. */
function reveal(name: string, hand: Card[], discard: Card[], cycle: number) {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true, content: live,
    random: seededRandom(3), aiSeats: [1], midCycleDraw: false, noLocations: true, noCircuitRewards: true, lastCycle: 8,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach(player => { player.hand = []; player.discard = []; player.draw = []; });
  const ai = game.state.players[1];
  ai.hand = hand;
  ai.discard = discard;
  ai.draw = deck.map((card, index) => byName(card, `deck-${index}`));
  game.state.cycle = cycle;
  game.state.turn = 1;
  game.state.phase = 'runtime';
  game.state.nodes[0].cards[1].push({ card: byName(name, 'source'), owner: 1, node: 0, order: 1, revealed: false });
  const before = ai.wallet;
  game.endTurn(0);
  for (let n = 0; game.pendingCount && n < 200; n++) game.step();
  return { destroyed: ai.destroyed.map(card => card.name), crypto: ai.wallet - before };
}

describe('AI destroys its own cards for Crypto', () => {
  it.each(['Delete.Detritus.exe', 'Slash-ØN1', 'Trim the Fat', 'Sun Scythe'])('%s clears a Glitch for Crypto and VP', name => {
    const out = reveal(name, [byName('Agent Bateman', 'h1'), binary('h2'), byName('Glitch-A', 'g1')], [byName('Glitch-B', 'g2'), binary('x1')], 2);
    expect(out.destroyed.every(card => card.startsWith('Glitch'))).toBe(true);
    expect(out.destroyed.length).toBeGreaterThan(0);
    expect(out.crypto).toBe(2);
  });

  it('keeps a paying Crypto card while it still funds the Drafts, cashes it in near the end, and not in the final Cycle', () => {
    const hand = () => [byName('Agent Bateman', 'h1'), binary('h2')];
    const discard = () => [binary('x1'), binary('x2')];
    expect(reveal('Delete.Detritus.exe', hand(), discard(), 3).destroyed).toEqual([]);
    expect(reveal('Delete.Detritus.exe', hand(), discard(), 7)).toEqual({ destroyed: ['Crypto-Binary'], crypto: 2 });
    expect(reveal('Delete.Detritus.exe', hand(), discard(), 8).destroyed).toEqual([]);
  });

  it('never destroys a good card for the Crypto', () => {
    expect(reveal('Delete.Detritus.exe', [byName('Agent Bateman', 'h1'), byName('Apollo Ascii', 'h2')], [], 7).destroyed).toEqual([]);
  });
});

describe('AI valuation of cleanup cards', () => {
  const context = (owned: Card[]): StrategyContext => ({ cycle: 6, finalCycle: 12, owned, ownServers: 2500, ownServersMax: 2500, enemyServers: 2500, enemyServersMax: 2500 });

  it('counts destroying your own hand or Discard cards as thinning, not as self-harm', () => {
    const detritus = byName('Delete.Detritus.exe');
    expect(handValue(detritus, DEFAULT_STRATEGY, context(deck.map(card => byName(card))))).toBeGreaterThan(0);
  });

  it('drafts cleanup cards higher when the deck holds Glitches', () => {
    const clean = deck.map((card, index) => byName(card, `c${index}`));
    const glitched = [...clean, byName('Glitch-A', 'g1'), byName('Glitch-B', 'g2')];
    const detritus = byName('Delete.Detritus.exe');
    expect(draftScore(detritus, DEFAULT_STRATEGY, context(glitched))).toBeGreaterThan(draftScore(detritus, DEFAULT_STRATEGY, context(clean)));
  });

  it('values a destroy that pays Crypto above a plain trash', () => {
    const owned = deck.map(card => byName(card));
    const effect = (name: string) => optionValue([...(byName(name).onReveal as EffectStep[])], DEFAULT_STRATEGY, context(owned));
    expect(effect('Night Scythe')).toBeGreaterThan(1);
    expect(effect('Delete.Detritus.exe')).toBeGreaterThan(effect('Night Scythe'));
  });

  it('values handing the enemy a Glitch as a gain', () => {
    expect(handValue(byName('Glitch-Witch'), DEFAULT_STRATEGY, context(deck.map(card => byName(card))))).toBeGreaterThan(
      handValue({ ...byName('Glitch-Witch'), onReveal: byName('Glitch-Witch').onReveal?.filter(step => (step as { action: string }).action !== 'gainCard') }, DEFAULT_STRATEGY, context(deck.map(card => byName(card)))),
    );
  });
});
