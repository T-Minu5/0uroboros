import { DEFAULT_STRATEGY, sanitizeProfile, type StrategyProfile } from './strategy';
import { isTier, TIERS, type Tier } from './brain/skill';

/** A personality: what it wants (its style profile), independent of how well it plays. */
export type Personality = { id: string; name: string; style: string; profile: StrategyProfile };

/**
 * The opponents a player can face, as published content (SPEC Section 10): one per personality and tier, with the
 * slug `<personality>-<tier>` as id. All three tiers of a personality share its style profile; the tier only sets
 * difficulty knobs. They travel inside the content pack, so a re-tuned opponent reaches connected clients through the
 * pack rollout without a client release; only changes to the brain's code need one.
 */
export type AuthoredOpponent = Personality & { personality: string; tier: Tier };

export const opponentSlug = (personality: string, tier: Tier) => `${personality}-${tier}`;

/** Strat-G's three phases, set by the designer: economy and engine, a balanced midgame, then attack and VP. */
export const STRAT_G_PHASES = { economyUntilCycle: 4, midgameMix: 0.5, endgameFromCycle: 9 } as const;

/** The five personalities' founding baselines; the agents' learning starts from these and the shipped pack starts with them. */
export const DEFAULT_OPPONENTS: readonly Personality[] = [
  {
    id: 'strat-g', name: 'Strat-G', style: 'Balanced',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: `Shared early economy through Cycle ${STRAT_G_PHASES.economyUntilCycle}; a midgame split between attack, engine and VP; from Cycle ${STRAT_G_PHASES.endgameFromCycle} mostly VP and Drain on the weakest enemy Server. Most VP wins; destroying Servers pays VP and can end the game.`,
      economyUntilCycle: STRAT_G_PHASES.economyUntilCycle, chaosFromCycle: STRAT_G_PHASES.endgameFromCycle, vpFromCycle: STRAT_G_PHASES.endgameFromCycle, midgameMix: STRAT_G_PHASES.midgameMix,
      minBuyScore: 0.7, dilution: 0.5, laneFilter: false, pivotMode: 'full', pivotFrom: 6, pivotUntil: 10,
      weights: { ...DEFAULT_STRATEGY.weights, draw: 1.4, drain: 2.4, vp: 2.6 },
    },
  },
  {
    id: 't-5', name: 'T-5', style: 'Pure aggression',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Economy in Cycle 1 only, then attackers from Cycle 2 alongside Crypto: Drain, Chaos and Node-flipping Power until both enemy Servers fall. Destruction VP plus Node VP must leave it ahead; VP cards only close a won race.',
      economyUntilCycle: 1, chaosFromCycle: 3, vpFromCycle: 11, handCryptoTarget: 7, minBuyScore: 0.5, dilution: 0.3, laneFilter: false, pivotMode: 'attack', pivotFrom: 10, pivotUntil: 10,
      weights: { power: 1.6, draw: 1.2, crypto: 0.8, drain: 3.6, restore: 0.4, vp: 1.2, duration: 0.6, thin: 0.8, disrupt: 1.4, chaos: 2.8 },
    },
  },
  {
    id: 'dv-8', name: 'DV-8', style: 'Engine',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Shared early economy through Cycle 4, then a thin, draw-heavy engine defended by Restore, converting to heavy VP from Cycle 10. The engine exists only to buy more VP per Cycle than the opponent.',
      economyUntilCycle: 7, chaosFromCycle: 10, vpFromCycle: 10, handCryptoTarget: 12, minBuyScore: 1, dilution: 0.8, laneFilter: false, pivotMode: 'reverse',
      weights: { power: 0.9, draw: 2, crypto: 1.3, drain: 0.8, restore: 1.8, vp: 3, duration: 1, thin: 2, disrupt: 0.6, chaos: 0.6 },
    },
  },
  {
    id: 'vp-dog', name: 'VP-Dog', style: 'Pure economy',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Shared early economy through Cycle 4, then VP from Cycle 5 while the economy keeps growing to a 16-Crypto hand through Cycle 7; after that most of every Wallet goes to VP, most VP per Crypto first. Restore keeps its Servers alive; Chaos and Drain stay rare.',
      economyUntilCycle: 7, chaosFromCycle: 15, vpFromCycle: 5, handCryptoTarget: 16, minBuyScore: 0.6, dilution: 0.4, pivotMode: 'reverse',
      weights: { power: 0.9, draw: 1.6, crypto: 1.8, drain: 0.4, restore: 1.6, vp: 4, duration: 0.6, thin: 1.2, disrupt: 0.3, chaos: 0.2 },
    },
  },
  {
    id: 'last-2go', name: 'Last2Go', style: 'Reactive majority',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      holdUntilTurn: 2,
      denyBuys: true, pivotMode: 'majority',
      plan: 'Shared early economy through Cycle 4, then deny the opponent\'s most-needed Draft buys with a Drain, Chaos and disrupt lean. Hold the hand on Runtime turn 1, then win more Nodes than the opponent on turns 2 and 3 for Node VP, while Drain chips the most damaged enemy Server.',
      economyUntilCycle: 4, chaosFromCycle: 6, vpFromCycle: 10, handCryptoTarget: 8, minBuyScore: 1, dilution: 0.4,
      weights: { power: 1.6, draw: 1.4, crypto: 1, drain: 2.8, restore: 0.8, vp: 2, duration: 0.6, thin: 1, disrupt: 1.4, chaos: 2.2 },
    },
  },
];

/** Every tier of each personality, in menu order (personality, then Novice to Expert), with fresh profile copies. */
export function tieredOpponents(personalities: readonly Personality[]): AuthoredOpponent[] {
  return personalities.flatMap(entry => TIERS.map(tier => ({
    id: opponentSlug(entry.id, tier), personality: entry.id, tier, name: entry.name, style: entry.style, profile: sanitizeProfile(entry.profile),
  })));
}

/** The pack's opponents in fresh copies; a document without any gets the founding baselines at every tier. */
export function defaultOpponents(): AuthoredOpponent[] {
  return tieredOpponents(DEFAULT_OPPONENTS);
}

/** Older packs listed one untiered opponent per personality (id = personality); each becomes its three tiers. */
export function upgradeOpponents(list: readonly unknown[]): unknown[] {
  return list.flatMap(item => {
    if (!item || typeof item !== 'object' || 'tier' in item) return [item];
    const { skill: _skill, ...rest } = item as Personality & { skill?: unknown };
    return TIERS.map(tier => ({ ...structuredClone(rest), id: opponentSlug(rest.id, tier), personality: rest.id, tier }));
  });
}

/** The founding baseline of one personality (or of a slug's personality), sanitized; `DEFAULT_STRATEGY` for an unknown id. */
export function opponentBaseline(id: string): StrategyProfile {
  const found = DEFAULT_OPPONENTS.find(opponent => opponent.id === id || TIERS.some(tier => opponentSlug(opponent.id, tier) === id));
  return sanitizeProfile(found ? found.profile : DEFAULT_STRATEGY);
}

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as object).sort().map(key => [key, sortKeys((value as Record<string, unknown>)[key])]));
  return value;
};
/** True when `profile` is already legal: sanitizing it changes nothing, so every client plays exactly what was published. */
export function isCanonicalProfile(profile: unknown): boolean {
  if (!profile || typeof profile !== 'object') return false;
  return JSON.stringify(sortKeys(sanitizeProfile(profile))) === JSON.stringify(sortKeys(profile));
}

export { isTier };

/**
 * Finds an opponent by slug, or by personality with `tier` (Expert when unset); the first one when the id is missing
 * or unknown, null when the pack has none.
 */
export function pickOpponent(opponents: readonly AuthoredOpponent[] | undefined, id: string | null | undefined, tier?: Tier): AuthoredOpponent | null {
  if (!opponents?.length) return null;
  return opponents.find(opponent => opponent.id === id)
    ?? opponents.find(opponent => opponent.personality === id && opponent.tier === (tier ?? 'expert'))
    ?? opponents.find(opponent => opponent.personality === id)
    ?? opponents[0];
}
