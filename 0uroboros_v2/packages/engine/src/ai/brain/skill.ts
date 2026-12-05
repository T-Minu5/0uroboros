/**
 * SPEC Section 9: difficulty knobs, fixed per tier. Style (what a personality wants) lives in the `StrategyProfile`;
 * these say how well the seat plays it. The between-game retuner never changes them.
 */
export type Tier = 'novice' | 'intermediate' | 'expert';
export const TIERS: readonly Tier[] = ['novice', 'intermediate', 'expert'];

/**
 * Named parts of the brain a tier leaves off, so a weaker seat loses for understandable reasons. `enemyCounters`
 * drops the counters only the opponent model could infer (held or decked cards); a seat with no opponent model at all
 * also ignores revealed ones (VALIDATION T1 and C3). `spendWallet` buys the set of cards that spends the most of the
 * wallet (every card that clears the buy bar) instead of the best single card each step, diluting the deck. `locations` plays
 * as if no Node had a Location.
 */
export type BlindSpot = 'enemyCounters' | 'activate' | 'relocate' | 'createdCards' | 'pivot' | 'revealOrder' | 'spendWallet' | 'locations';

export type TierKnobs = {
  tier: Tier;
  /** 0 = cards scored one at a time; 1 = Level A plan of the whole turn; 2 = Level A plus the Level B engine-fork check. */
  lookahead: 0 | 1 | 2;
  /** Reveal orders kept per step of the order search. */
  beamWidth: number;
  /** Level B: hidden-card samples per plan, and plans sent to forks (Expert only). */
  determinizations: number;
  planCandidates: number;
  /** Chance to take a near-best candidate instead of the best. */
  nearBestChance: number;
  /** How many ranked candidates, and how close to the best (fraction of its score), count as near-best. */
  nearBestWindow: number;
  tolerance: number;
  /** Softmax temperature over the near-best candidates (0 = uniform among them). */
  temperature: number;
  /** Chance per card to place it on a random legal Node (never an illegal one). */
  mistakeRate: number;
  blindSpots: readonly BlindSpot[];
  /** none = public Power only; pace = observed Drain pace and buys; full = deck estimate as well. */
  opponentModel: 'none' | 'pace' | 'full';
};

export const TIER_KNOBS: Readonly<Record<Tier, TierKnobs>> = {
  novice: {
    tier: 'novice', lookahead: 0, beamWidth: 1, determinizations: 0, planCandidates: 0,
    nearBestChance: 0.4, nearBestWindow: 4, tolerance: 0.3, temperature: 1, mistakeRate: 0.15,
    blindSpots: ['enemyCounters', 'activate', 'relocate', 'createdCards', 'pivot', 'revealOrder', 'spendWallet', 'locations'], opponentModel: 'none',
  },
  intermediate: {
    tier: 'intermediate', lookahead: 1, beamWidth: 4, determinizations: 0, planCandidates: 0,
    nearBestChance: 0.1, nearBestWindow: 2, tolerance: 0.12, temperature: 0.4, mistakeRate: 0.02,
    blindSpots: ['enemyCounters', 'pivot'], opponentModel: 'pace',
  },
  expert: {
    tier: 'expert', lookahead: 2, beamWidth: 8, determinizations: 8, planCandidates: 4,
    nearBestChance: 0, nearBestWindow: 1, tolerance: 0, temperature: 0, mistakeRate: 0,
    blindSpots: [], opponentModel: 'full',
  },
};

/** League build: Expert with 12 hidden-card samples; noise is already off at Expert. */
export const LEAGUE_DETERMINIZATIONS = 12;

export const isTier = (value: unknown): value is Tier => value === 'novice' || value === 'intermediate' || value === 'expert';
export const tierKnobs = (tier: Tier): TierKnobs => TIER_KNOBS[tier];
export const blind = (knobs: TierKnobs | null, spot: BlindSpot) => Boolean(knobs?.blindSpots.includes(spot));

/**
 * Index of the candidate to take, scores ranked best first. With `nearBestChance`, a candidate within `tolerance` of
 * the best and inside `nearBestWindow` is drawn by softmax over the gaps. Draws only from the skill RNG stream.
 */
export function nearBestIndex(scores: readonly number[], knobs: TierKnobs, random: () => number): number {
  if (scores.length < 2 || knobs.nearBestChance <= 0 || random() >= knobs.nearBestChance) return 0;
  const best = scores[0];
  const room = Math.max(0.001, Math.abs(best) * knobs.tolerance);
  const near = scores.slice(0, Math.max(1, knobs.nearBestWindow)).map((score, index) => ({ score, index }))
    .filter(item => item.index > 0 && best - item.score <= room);
  if (!near.length) return 0;
  const weights = near.map(item => knobs.temperature > 0 ? Math.exp(-(best - item.score) / room / knobs.temperature) : 1);
  let roll = random() * weights.reduce((sum, weight) => sum + weight, 0);
  for (const [at, weight] of weights.entries()) if ((roll -= weight) <= 0) return near[at].index;
  return near[near.length - 1].index;
}
