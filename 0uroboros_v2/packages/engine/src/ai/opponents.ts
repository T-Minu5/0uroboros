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
      plan: 'Build for a 12-Cycle game. Shared early economy through Cycle 4; balanced midgame in Cycles 5-8; from Cycle 9 convert into VP, Server pressure and lane-winning Power. Read the full effects bus: Power boosts, auras and multipliers that flip Nodes are as important as direct attacks. Most VP wins; Server destruction can end early.',
      economyUntilCycle: STRAT_G_PHASES.economyUntilCycle, chaosFromCycle: STRAT_G_PHASES.endgameFromCycle, vpFromCycle: STRAT_G_PHASES.endgameFromCycle, midgameMix: STRAT_G_PHASES.midgameMix,
      weights: { ...DEFAULT_STRATEGY.weights, drain: 2.4, vp: 2.6 },
    },
  },
  {
    id: 't-5', name: 'T-5', style: 'Pure aggression', skill: HARD_SKILL,
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Build for a 12-Cycle game. Shared early economy through Cycle 4, then pure aggression: Chaos, Drain and lane-winning Power to destroy both Servers by Cycles 9-12. Read the full effects bus and use Power boosts to take Nodes instead of treating every opportunity as a Server attack. VP cards close out a won race.',
      economyUntilCycle: 4, chaosFromCycle: 5, vpFromCycle: 11, handCryptoTarget: 7, minBuyScore: 0.5, dilution: 0.3,
      weights: { power: 1.4, draw: 1.2, crypto: 0.8, drain: 3.4, restore: 0.5, vp: 1.4, duration: 0.6, thin: 0.8, disrupt: 1.4, chaos: 2.8 },
    },
  },
  {
    id: 'dv-8', name: 'DV-8', style: 'Engine',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Build for a 12-Cycle game. Shared early economy through Cycle 4, then make the thin draw engine pay by Cycle 8; defend with Restore and use Power boosts, auras and multipliers to win Nodes. Begin heavy VP by Cycle 10 rather than waiting beyond the schedule.',
      economyUntilCycle: 7, chaosFromCycle: 10, vpFromCycle: 10, handCryptoTarget: 12, minBuyScore: 1.2, dilution: 0.9,
      weights: { power: 0.9, draw: 2.2, crypto: 1.3, drain: 1, restore: 1.8, vp: 2.8, duration: 1, thin: 2.4, disrupt: 0.6, chaos: 0.8 },
    },
  },
  {
    id: 'vp-dog', name: 'VP-Dog', style: 'Pure economy',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      plan: 'Build for a 12-Cycle game. Shared early economy through Cycle 4, finish Crypto/draw in Cycle 5, then buy the most VP the Wallet affords from Cycle 6, aiming for 25+ market VP by Cycles 10-12. Restore under pressure and use Power effects to win Nodes; Chaos and Drain remain rare.',
      economyUntilCycle: 5, chaosFromCycle: 13, vpFromCycle: 6, handCryptoTarget: 13, minBuyScore: 0.6, dilution: 0.4,
      weights: { power: 0.8, draw: 1.8, crypto: 1.8, drain: 0.5, restore: 1.6, vp: 3.8, duration: 0.8, thin: 1.4, disrupt: 0.4, chaos: 0.3 },
    },
  },
  {
    id: 'last-2go', name: 'Last2Go', style: 'Reactive majority',
    profile: {
      ...DEFAULT_STRATEGY, cardBias: {},
      holdUntilTurn: 2,
      mirrorBuys: true,
      plan: 'Most VP wins; destroying Servers awards VP and can end the game early. Location majority drives Circuit eligibility; trailing Circuit catch-up rewards are always on. Crypto deploys free from hand; there is no Draft Crypto shelf (Hacker/Crypto slots only). Shared early economy through Cycle 4, then mirror the opponent\'s Draft buys with a mild Drain/Chaos/disrupt bias. Never play Runtime turn 1 — hold the hand, then contest Nodes on turns 2 and 3 for at least one more Location win than the enemy — ties are fine tools for that majority.',
      economyUntilCycle: 4, chaosFromCycle: 6, vpFromCycle: 10, handCryptoTarget: 8, minBuyScore: 0.6, dilution: 0.4,
      weights: { power: 1.3, draw: 1.4, crypto: 1, drain: 2.8, restore: 0.9, vp: 2, duration: 0.7, thin: 1, disrupt: 1.4, chaos: 2.2 },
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
