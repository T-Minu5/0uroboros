import { DEFAULT_STRATEGY, HARDEST_SKILL, HARD_SKILL, sanitizeProfile, sanitizeSkillPolicy, type SkillPolicy, type StrategyProfile } from './strategy';

/**
 * The opponents a player can face, as published content. Each is a name, a one-line style and the `StrategyProfile`
 * the runtime brain plays. They travel inside the content pack, so a re-tuned opponent reaches connected clients
 * through the pack rollout without a client release; only changes to the brain's code need one.
 */
export type AuthoredOpponent = { id: string; name: string; style: string; profile: StrategyProfile; skill?: SkillPolicy };

/** Strat-G's three phases, set by the designer: economy and engine, a balanced midgame, then attack and VP. */
export const STRAT_G_PHASES = { economyUntilCycle: 4, midgameMix: 0.5, endgameFromCycle: 9 } as const;

/** The league's founding baselines; the agents' learning starts from these and the shipped pack starts with them. */
export const DEFAULT_OPPONENTS: readonly AuthoredOpponent[] = [
  {
    id: 'strat-g', name: 'Strat-G', style: 'Balanced', skill: HARDEST_SKILL,
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: `Shared early economy through Cycle ${STRAT_G_PHASES.economyUntilCycle}; a midgame split between attack, engine and VP; from Cycle ${STRAT_G_PHASES.endgameFromCycle} mostly VP and Drain on the weakest enemy Server. Most VP wins; destroying Servers pays VP and can end the game.`,
      economyUntilCycle: STRAT_G_PHASES.economyUntilCycle, chaosFromCycle: STRAT_G_PHASES.endgameFromCycle, vpFromCycle: STRAT_G_PHASES.endgameFromCycle, midgameMix: STRAT_G_PHASES.midgameMix,
      minBuyScore: 0.7, dilution: 0.5,
      weights: { ...DEFAULT_STRATEGY.weights, draw: 1.4, drain: 2.4, vp: 2.6 },
    },
  },
  {
    id: 't-5', name: 'T-5', style: 'Pure aggression', skill: HARD_SKILL,
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Shared early economy through Cycle 4, then pure aggression: Drain, Chaos and Node-flipping Power until both enemy Servers fall. Destruction VP plus Node VP must leave it ahead; VP cards only close a won race.',
      economyUntilCycle: 4, chaosFromCycle: 5, vpFromCycle: 11, handCryptoTarget: 7, minBuyScore: 0.5, dilution: 0.3,
      weights: { power: 1.6, draw: 1.2, crypto: 0.8, drain: 3.6, restore: 0.4, vp: 1.2, duration: 0.6, thin: 0.8, disrupt: 1.4, chaos: 2.8 },
    },
  },
  {
    id: 'dv-8', name: 'DV-8', style: 'Engine',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Shared early economy through Cycle 4, then a thin, draw-heavy engine defended by Restore, converting to heavy VP from Cycle 10. The engine exists only to buy more VP per Cycle than the opponent.',
      economyUntilCycle: 7, chaosFromCycle: 10, vpFromCycle: 10, handCryptoTarget: 12, minBuyScore: 1, dilution: 0.8,
      weights: { power: 0.9, draw: 2, crypto: 1.3, drain: 0.8, restore: 1.8, vp: 3, duration: 1, thin: 2, disrupt: 0.6, chaos: 0.6 },
    },
  },
  {
    id: 'vp-dog', name: 'VP-Dog', style: 'Pure economy',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Shared early economy through Cycle 4, then VP from Cycle 5 while the economy keeps growing to a 16-Crypto hand through Cycle 7; after that most of every Wallet goes to VP, most VP per Crypto first. Restore keeps its Servers alive; Chaos and Drain stay rare.',
      economyUntilCycle: 7, chaosFromCycle: 15, vpFromCycle: 5, handCryptoTarget: 16, minBuyScore: 0.6, dilution: 0.4,
      weights: { power: 0.9, draw: 1.6, crypto: 1.8, drain: 0.4, restore: 1.6, vp: 4, duration: 0.6, thin: 1.2, disrupt: 0.3, chaos: 0.2 },
    },
  },
  {
    id: 'last-2go', name: 'Last2Go', style: 'Reactive majority',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      holdUntilTurn: 2,
      mirrorBuys: true,
      plan: 'Shared early economy through Cycle 4, then mirror the opponent\'s Draft buys with a Drain, Chaos and disrupt lean. Hold the hand on Runtime turn 1, then win more Nodes than the opponent on turns 2 and 3 for Node VP, while Drain chips the most damaged enemy Server.',
      economyUntilCycle: 4, chaosFromCycle: 6, vpFromCycle: 10, handCryptoTarget: 8, minBuyScore: 1, dilution: 0.4,
      weights: { power: 1.6, draw: 1.4, crypto: 1, drain: 2.8, restore: 0.8, vp: 2, duration: 0.6, thin: 1, disrupt: 1.4, chaos: 2.2 },
    },
  },
];

/** The pack's opponents in fresh copies; a document without any gets the founding baselines. */
export function defaultOpponents(): AuthoredOpponent[] {
  return DEFAULT_OPPONENTS.map(opponent => ({ ...opponent, profile: sanitizeProfile(opponent.profile), ...(opponent.skill ? { skill: sanitizeSkillPolicy(opponent.skill) } : {}) }));
}

/** The founding baseline of one opponent, sanitized; `DEFAULT_STRATEGY` for an unknown id. */
export function opponentBaseline(id: string): StrategyProfile {
  const found = DEFAULT_OPPONENTS.find(opponent => opponent.id === id);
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

export function isCanonicalSkillPolicy(skill: unknown): boolean {
  if (!skill || typeof skill !== 'object') return false;
  return JSON.stringify(sortKeys(sanitizeSkillPolicy(skill))) === JSON.stringify(sortKeys(skill));
}

/** Finds an opponent by id; the first one when the id is missing or unknown, null when the pack has none. */
export function pickOpponent(opponents: readonly AuthoredOpponent[] | undefined, id: string | null | undefined): AuthoredOpponent | null {
  if (!opponents?.length) return null;
  return opponents.find(opponent => opponent.id === id) ?? opponents[0];
}
