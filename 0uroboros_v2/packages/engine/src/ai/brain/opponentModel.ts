import type { Card } from '../../game';
import type { EffectStep } from '../../effects/types';
import { buyBucket, cardSteps, type BuyBucket, type OpponentRead } from '../strategy';

/**
 * Fog-safe model of the other seat's hidden cards. Every input is public: the shared starting deck, the seat's Draft
 * purchases, the cards it shows (discard, destroyed, Effect Bank, revealed board) and its cards in the shared Trash.
 */
export type PublicDeckFacts = {
  starting: readonly Card[];
  bought: readonly Card[];
  /** Its cards anyone can see right now. */
  visible: readonly Card[];
  /** Its cards that left the game publicly (shared Trash). */
  removed: readonly Card[];
};

const definitionOf = (card: Card) => card.definitionId ?? card.id;

/**
 * The multiset its hidden zones (hand, deck, face-down board cards) are drawn from: everything it is known to own, minus
 * what is in sight. Cards created by effects are not tracked; the sampler pads with known cards when the counts disagree.
 */
export function hiddenPool(facts: PublicDeckFacts): Card[] {
  const owned = [...facts.starting, ...facts.bought];
  const gone = new Map<string, number>();
  for (const card of [...facts.visible, ...facts.removed]) gone.set(definitionOf(card), (gone.get(definitionOf(card)) ?? 0) + 1);
  return owned.filter(card => {
    const left = gone.get(definitionOf(card)) ?? 0;
    if (!left) return true;
    gone.set(definitionOf(card), left - 1);
    return false;
  });
}

/** Cards drawn per Cycle before draw effects. */
const HAND_SIZE = 5;
/** Share of drawn attack cards that get deployed and resolve. */
const PLAY_RATE = 0.7;
const ENEMY = new Set(['opponent', 'loser', 'other']);
const DECK_ZONES = new Set(['deck', 'deckTop', 'deckBottom']);

const flatten = (steps: readonly EffectStep[]): EffectStep[] => steps.flatMap(step => [step, ...flatten(step.then ?? [])]);
const aimsAtMe = (step: EffectStep) => !!step.target && 'who' in step.target && ENEMY.has(step.target.who as string);

/**
 * What the other seat is expected to do to this seat per Cycle, from its known deck and its observed Drain pace.
 * `deck` is the estimate from `hiddenPool` with nothing in sight; `bought` its public Draft buys.
 */
export function readOpponent(facts: { deck: readonly Card[]; bought: readonly Card[]; drainPace: number }): OpponentRead {
  const tally = { draws: 0, drain: 0, power: 0, crypto: 0, destroy: 0, deckAccess: 0 };
  for (const card of facts.deck) {
    for (const step of flatten(cardSteps(card.onReveal))) {
      const atMe = aimsAtMe(step), amount = step.amount ?? 1;
      if (step.action === 'draw' && !atMe) tally.draws += amount;
      if (!atMe) continue;
      if (step.action === 'damageServer') tally.drain += amount;
      else if (step.action === 'changePower' && amount < 0) tally.power++;
      else if (step.action === 'stealCrypto') tally.crypto++;
      else if (step.action === 'destroyCard' || step.action === 'trashCard') tally.destroy++;
      else if (step.action === 'peek' || step.action === 'scry' || step.action === 'mill'
        || (step.action === 'trashCards' && step.target?.type === 'card' && DECK_ZONES.has(step.target.where))) tally.deckAccess++;
    }
  }
  const size = Math.max(1, facts.deck.length);
  // Each card shows up this many times per Cycle on average.
  const perCycle = Math.min(1, (HAND_SIZE + tally.draws * HAND_SIZE / size) / size) * PLAY_RATE;
  const buys = { attack: 0, economy: 0, engine: 0, vp: 0, defense: 0 } as Record<BuyBucket, number>;
  for (const card of facts.bought) buys[buyBucket(card)] += 1 / facts.bought.length;
  return {
    drainPerCycle: Math.max(facts.drainPace, tally.drain * perCycle),
    drawsPerCycle: tally.draws * perCycle,
    accessPerCycle: tally.deckAccess * perCycle,
    attempts: { power: tally.power * perCycle, crypto: tally.crypto * perCycle, destroy: tally.destroy * perCycle, deckAccess: tally.deckAccess * perCycle },
    buys,
    deck: facts.deck,
  };
}

/** `count` cards from the pool in a random order; with too few, the rest repeat pool cards (or owned cards) at random. */
export function sampleHidden(pool: readonly Card[], fallback: readonly Card[], count: number, random: () => number): Card[] {
  const bag = [...pool];
  for (let index = bag.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [bag[index], bag[swap]] = [bag[swap], bag[index]];
  }
  const picked = bag.slice(0, count);
  const filler = pool.length ? pool : fallback;
  while (picked.length < count && filler.length) picked.push(filler[Math.floor(random() * filler.length)]);
  return picked;
}
