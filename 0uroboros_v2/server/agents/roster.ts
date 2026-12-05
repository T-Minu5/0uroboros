import { sanitizeProfile, type StrategyProfile, type StrategyWeights } from '@0uroboros/engine/ai/strategy';
import { STRAT_G_PHASES, opponentBaseline } from '@0uroboros/engine/ai/opponents';
import type { ProfileChange } from '../aiStrategist';
export { STRAT_G_PHASES };

/**
 * The league's players. Each has its own baseline, playbook and style envelope: every
 * profile it plays (baseline, adopted changes, experiments) is clamped into the envelope, so
 * learning sharpens a style instead of letting them drift into the same strategy.
 * Agents never read each other's identities, memories or plans; only the league referee sees
 * their frozen profiles, to run games.
 */

type Range = readonly [number, number];
export type StyleEnvelope = {
  economyUntilCycle?: Range; chaosFromCycle?: Range; vpFromCycle?: Range; handCryptoTarget?: Range;
  minBuyScore?: Range; dilution?: Range;
  /** Pivot timing and margin; clamped only when the profile sets them. */
  pivotFrom?: Range; pivotUntil?: Range; pivotMargin?: Range;
  weights?: Partial<Record<keyof StrategyWeights, Range>>;
};
const PIVOT_SCALARS = ['pivotFrom', 'pivotUntil', 'pivotMargin'] as const;
export type LeagueAgentId = 'strat-g' | 't-5' | 'dv-8' | 'vp-dog' | 'last-2go';
export type StrategistIdentity = {
  id: LeagueAgentId;
  name: string;
  /** The deck archetype the designer balances against; Eco-Strat reports results by it. */
  archetype: string;
  /** One line for the UI. */
  style: string;
  /** How the agent thinks of itself; goes into its own model prompt only. */
  persona: string;
  baseline: StrategyProfile;
  /** Omitted for Strat-G, whose playbook lives with the strategist. */
  playbook?: string[];
  envelope: StyleEnvelope;
  /** What mentoring, coaching and human-tempo hand-offs may move; everything else stays the agent's own baseline. */
  tunable: Tunable;
  foundingNotes?: string[];
};
export type Tunable = { scalars: readonly (typeof SCALARS)[number][]; weights: readonly (keyof StrategyWeights)[] };

const SCALARS = ['economyUntilCycle', 'chaosFromCycle', 'vpFromCycle', 'handCryptoTarget', 'minBuyScore', 'dilution'] as const;
const clamp = (value: number, [min, max]: Range) => Math.min(max, Math.max(min, value));

/** Clamps a profile into a style envelope (and the runtime bounds). */
export function clampToEnvelope(profile: StrategyProfile, envelope: StyleEnvelope): StrategyProfile {
  const shaped: StrategyProfile = { ...profile, weights: { ...profile.weights }, cardBias: { ...profile.cardBias } };
  for (const field of SCALARS) { const range = envelope[field]; if (range) shaped[field] = clamp(shaped[field], range); }
  for (const field of PIVOT_SCALARS) { const range = envelope[field], value = shaped[field]; if (range && typeof value === 'number') shaped[field] = clamp(value, range); }
  for (const [key, range] of Object.entries(envelope.weights ?? {}) as [keyof StrategyWeights, Range][]) shaped.weights[key] = clamp(shaped.weights[key], range);
  if (envelope.chaosFromCycle) shaped.chaosFromCycle = clamp(Math.max(shaped.chaosFromCycle, shaped.economyUntilCycle + 1), envelope.chaosFromCycle);
  return sanitizeProfile(shaped, profile);
}

/**
 * Difficulty knobs (SPEC Section 9) and the synergy realization table (SPEC Section 10). The between-game retuner and
 * every hand-off must reject these if a model or tip proposes them; only style numbers move.
 */
export const FORBIDDEN_RETUNER_KEYS = [
  'lookahead', 'beamWidth', 'determinizations', 'planCandidates', 'nearBestChance', 'nearBestWindow', 'tolerance',
  'temperature', 'mistakeRate', 'blindSpots', 'opponentModel', 'skill', 'seatSkills', 'seatLookahead', 'seatTiers',
  'synergyRealization', 'realization', 'realizationFactor', 'tier', 'tierKnobs',
] as const;

/** Keys a change object tried to set that the retuner must never touch. */
export function forbiddenRetunerKeys(change: object): string[] {
  return FORBIDDEN_RETUNER_KEYS.filter(key => key in change);
}

/** The part of a hand-off an agent accepts: only its tunable timing, buy-bar and weight fields; card biases never cross. */
export function restrictChange(change: ProfileChange, tunable: Tunable): ProfileChange {
  const kept: ProfileChange = {};
  for (const field of tunable.scalars) if (typeof change[field] === 'number') kept[field] = change[field];
  for (const key of tunable.weights) {
    const value = change.weights?.[key];
    if (typeof value === 'number') (kept.weights ??= {})[key] = value;
  }
  return kept;
}

export function describeEnvelope(envelope: StyleEnvelope): string {
  const parts: string[] = [];
  for (const field of [...SCALARS, ...PIVOT_SCALARS]) { const range = envelope[field]; if (range) parts.push(`${field} ${range[0]}-${range[1]}`); }
  for (const [key, range] of Object.entries(envelope.weights ?? {}) as [string, Range][]) parts.push(`${key} weight ${range[0]}-${range[1]}`);
  return parts.join(', ');
}

export const STRAT_G: StrategistIdentity = {
  id: 'strat-g', name: 'Strat-G', archetype: 'Balanced',
  style: 'Balanced in three phases: shared economy, a split midgame of attack, engine and VP, then VP and the kill on the weakest enemy Server.',
  persona: `The balanced reference deck. Cycles 1-${STRAT_G_PHASES.economyUntilCycle} build the shared economy; Cycles ${STRAT_G_PHASES.economyUntilCycle + 1}-${STRAT_G_PHASES.endgameFromCycle - 1} split every Draft between attack, engine and VP; from Cycle ${STRAT_G_PHASES.endgameFromCycle} you spend mostly on VP and Drain to finish the weakest enemy Server. The phase Cycles are fixed, so experiment on weights, the buy bar and card biases. You beat specialists by never being blank in any pillar.`,
  baseline: opponentBaseline('strat-g'),
  envelope: {
    pivotFrom: [6, 8], pivotUntil: [10, 12], pivotMargin: [2, 5],
    economyUntilCycle: [STRAT_G_PHASES.economyUntilCycle, STRAT_G_PHASES.economyUntilCycle],
    chaosFromCycle: [STRAT_G_PHASES.endgameFromCycle, STRAT_G_PHASES.endgameFromCycle],
    vpFromCycle: [STRAT_G_PHASES.endgameFromCycle, STRAT_G_PHASES.endgameFromCycle],
    handCryptoTarget: [7, 12], minBuyScore: [0.3, 1.2], dilution: [0.2, 0.9],
    weights: { vp: [1.8, 3.2], drain: [1.6, 3], draw: [0.8, 2.2], thin: [0.5, 2] },
  },
  tunable: { scalars: ['handCryptoTarget', 'minBuyScore', 'dilution'], weights: ['power', 'draw', 'crypto', 'drain', 'restore', 'vp', 'duration', 'thin', 'disrupt', 'chaos'] },
  foundingNotes: ['Founding style: balanced in three fixed phases. Learning may retune the mix of attack, engine and VP; it may not drop a pillar or delay the endgame conversion to VP and Server kills.'],
};

export const T_5: StrategistIdentity = {
  id: 't-5', name: 'T-5', archetype: 'Pure aggression',
  style: 'Pure aggression: minimal economy, then Drain, Chaos and lane Power until both enemy Servers fall.',
  persona: 'The countdown: you win by destroying both enemy Servers, and the destruction VP plus Node VP must leave you ahead. Every Draft after Cycle 1 buys Drain, Chaos or Power that flips a Node alongside the Crypto it needs; economy and VP cards are only filler for a race already won.',
  baseline: opponentBaseline('t-5'),
  playbook: [
    'Draft from Cycle 2: cheap attackers (Drain first, then Chaos and cheap Power) alongside Crypto, full Chaos from Cycle 3; Crypto only when nothing aggressive is affordable. Never Crypto-Shyte, never pure engine.',
    'Deploy: every Drain card out by turn 3 on the Server closest to death; draw first so more Drain lands. Spit Jackal opens empty Nodes; split Drain or silence an enemy reflectDrain host.',
    'Lanes: Power that flips a Node is worth VP and tempo; never pad a Node you already win.',
    'Arc: Primary down mid-game, Backup next, then buy VP only to stay ahead once the race is decided.',
  ],
  envelope: { pivotFrom: [9, 12], pivotUntil: [10, 12], economyUntilCycle: [1, 2], chaosFromCycle: [3, 5], vpFromCycle: [9, 15], handCryptoTarget: [6, 10], minBuyScore: [0.3, 1.2], dilution: [0.1, 0.8], weights: { drain: [2.6, 5], chaos: [2, 5], power: [1, 3], restore: [0, 1], vp: [0.5, 2], crypto: [0.6, 1.6], draw: [0.6, 2.4], thin: [0.4, 2] } },
  tunable: { scalars: ['chaosFromCycle', 'minBuyScore'], weights: ['drain', 'chaos', 'power', 'disrupt', 'draw'] },
  foundingNotes: ['Founding style: pure aggression. Minimal economy, then Drain, Chaos and lane Power until both enemy Servers fall. Learning may sharpen the attack; it may not turn it into an engine or a VP pile.'],
};

export const DV_8: StrategistIdentity = {
  id: 'dv-8', name: 'DV-8', archetype: 'Engine',
  style: 'Engine and control: a thin, draw-heavy deck that Restores through the race and converts to heavy VP from the late midgame.',
  persona: 'The deviant: you refuse the race. A thin, draw-heavy engine and Restore keep you alive; the engine exists only to buy more VP per Cycle than anyone from the late midgame on. An engine still building when VP should flow is a loss.',
  baseline: opponentBaseline('dv-8'),
  playbook: [
    'Draft from Cycle 5: thinning, draw and dense Crypto (3+ per draw) until VP starts; skip anything that dilutes. Never Crypto-Shyte.',
    'Convert: from vpFromCycle every Wallet goes to VP first, most VP per Crypto; engine buys only when no VP is affordable.',
    'Deploy: draw first so the engine chains, keep Ongoing hosts revealed on safe Nodes, Restore whenever a Server takes real damage.',
    'Choices: trash my own junk (Shyte, Glitch, weak Crypto); pollute the opponent when offered.',
  ],
  envelope: { economyUntilCycle: [5, 8], chaosFromCycle: [8, 15], vpFromCycle: [9, 12], handCryptoTarget: [9, 13], minBuyScore: [0.5, 1.4], dilution: [0.4, 1.1], weights: { vp: [2.4, 4.5], thin: [1.2, 3], draw: [1.2, 3], chaos: [0, 1.2], drain: [0, 1.5] } },
  tunable: { scalars: ['economyUntilCycle', 'vpFromCycle', 'handCryptoTarget', 'dilution'], weights: ['draw', 'thin', 'crypto', 'restore', 'vp'] },
  foundingNotes: ['Founding style: engine and control. Thin, draw-heavy, Restore for defense, then heavy VP from the late midgame. Learning may sharpen the engine and the switch to VP; it may not turn it into a rush.'],
};

export const VP_DOG: StrategistIdentity = {
  id: 'vp-dog', name: 'VP-Dog', archetype: 'Pure economy',
  style: 'Pure economy: big Crypto early, then VP in every Draft from the midgame, Servers kept alive with Restore.',
  persona: 'The VP pile: you win on market VP. After the shared economy almost every Crypto becomes VP, most VP per Crypto first. Restore keeps your Servers alive so the opponent never gets destruction VP; you do not race their Servers.',
  baseline: opponentBaseline('vp-dog'),
  playbook: [
    'Draft from Cycle 5: finish dense Crypto upgrades, then from vpFromCycle spend most of every Wallet on VP. Never Crypto-Shyte, skip Chaos and Drain.',
    'Deploy: VP cards deploy free; play them by turn 3 and use them to contest Nodes that pay VP. Restore as soon as a Server takes real damage.',
    'Defense: Crypto-Canary and Restore cards are the only non-VP buys worth a slot once VP starts.',
    'Choices: trash junk so dense Crypto comes up more often; protect my Servers before hurting the opponent.',
  ],
  envelope: { economyUntilCycle: [3, 7], chaosFromCycle: [11, 15], vpFromCycle: [5, 9], handCryptoTarget: [10, 16], minBuyScore: [0.3, 1], dilution: [0.1, 0.7], weights: { vp: [3.2, 5], crypto: [1.2, 3], draw: [0.8, 3], power: [0.4, 1.6], restore: [0.8, 2.4], drain: [0, 1], chaos: [0, 0.8] } },
  tunable: { scalars: ['economyUntilCycle', 'vpFromCycle', 'handCryptoTarget'], weights: ['vp', 'crypto', 'restore'] },
  foundingNotes: ['Founding style: pure economy. Big Crypto early, VP in every Draft from the midgame, Restore for defense, almost no Chaos or Drain.'],
};

export const LAST_2GO: StrategistIdentity = {
  id: 'last-2go', name: 'Last2Go', archetype: 'Reactive majority',
  style: 'Reactive majority: mirror Draft buys with a destruction lean, hold Runtime turn 1, then win more Nodes than the opponent on turns 2-3.',
  persona: 'The late flip: you hold your hand on Runtime turn 1, then win more Nodes than the opponent on turns 2 and 3, banking Node VP every Cycle while Drain chips their Servers. You mirror their Draft buys so their plan never outgrows yours.',
  baseline: opponentBaseline('last-2go'),
  playbook: [
    'Draft: mirror cards the opponent bought this Draft, leaning Drain, Chaos and disrupt. Never Crypto-Shyte.',
    'Deploy: never play Runtime turn 1. On turns 2-3 flip the Nodes you can win for a Node majority; ties only when they protect the majority; skip hopeless Nodes.',
    'Pressure: Drain the most damaged enemy Server whenever it does not cost a Node; a kill plus Node VP ends close games.',
    'Choices: trash junk that dilutes; disrupt or pollute when it slows the opponent without costing Nodes.',
  ],
  envelope: {
    economyUntilCycle: [3, 5], chaosFromCycle: [5, 9], vpFromCycle: [8, 14], handCryptoTarget: [6, 11], minBuyScore: [0.3, 1], dilution: [0.1, 0.7],
    weights: { drain: [2.2, 4], chaos: [1.5, 3.5], disrupt: [1, 2.5], power: [1.2, 2.4], vp: [1.4, 3], draw: [0.6, 2.4] },
  },
  tunable: { scalars: ['chaosFromCycle', 'vpFromCycle'], weights: ['power', 'drain', 'disrupt', 'chaos', 'vp'] },
  foundingNotes: ['Founding style: reactive majority. Mirror opponent Draft buys with a destruction lean; hold Runtime turn 1, then win more Nodes on turns 2-3. Learning may sharpen the late flip and mirror weights; it may not dump the hand on turn 1.'],
};

/** Every playable learner (human opponents + mentors). */
export const LEAGUE_ROSTER: readonly StrategistIdentity[] = [STRAT_G, T_5, DV_8, VP_DOG, LAST_2GO];
/** AI-vs-AI Elo competitors; all five play at Expert in the league. */
export const LEAGUE_COMPETITORS: readonly StrategistIdentity[] = LEAGUE_ROSTER;
