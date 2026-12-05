import { DEFAULT_LAST_CYCLE, serverMaximums, type Card, type CardTrigger } from '../game';
import type { CardIf } from '../effects/cardIfs';
import { migrateEffects } from '../effects/migrate';
import type { ProtectScope } from '../effects/triggers';
import type { AnyEffect, ChoiceOption, EffectStep, Who } from '../effects/types';
import type { RuntimeHackDefinition } from '../runtimeHacks';

const FULL_SERVERS = serverMaximums.primary + serverMaximums.backup;

/** Agent versions read `v{release}.{revision}`; the revision counts changes to the playing profile since the release began. */
export const STRATEGY_RELEASE = 2;
export const versionLabel = (revision: number) => revision < 0 ? `before v${STRATEGY_RELEASE}.0` : `v${STRATEGY_RELEASE}.${Math.round(revision)}`;

/** Every AI player follows the shared money-and-thinning opener through this Cycle, then returns to its own objective. */
export const EARLY_ECONOMY_THROUGH = 4;
const EARLY_JUNK_VP = new Set(['basic-encryption']);
/** Payout per draw the server prompts call an upgrade over the starting Shyte; the AI itself reasons from Crypto per hand. */
export const CRYPTO_UPGRADE_PAYOUT = 3;
/** Non-Crypto play value (Power, other effects, Ongoing) a low-paying Crypto card needs before it is worth buying or keeping. */
const CRYPTO_SUPPORT_MIN = 1.5;
/** Cycles 1-4 points per Crypto a card pays per draw, before the deck reaches its Crypto target. */
const OPENING_CRYPTO_POINTS = 6;
/** Cycles 1-4 cost of filling one more deck slot, so one dense payer beats several thin ones. */
const OPENING_SLOT_COST = 5;
const earlyEconomy = (cycle: number) => cycle >= 1 && cycle <= EARLY_ECONOMY_THROUGH;

/** Relative worth of each effect family, in "hand points" (roughly one point of Node Power). */
export type StrategyWeights = {
  power: number;
  /** Per card drawn: drawing is how the deck cycles back to its best cards. */
  draw: number;
  /** Per Crypto earned by a Character during Runtime. */
  crypto: number;
  /** Per 100 Drain. */
  drain: number;
  /** Per 100 Restore. */
  restore: number;
  /** Per Victory Point. */
  vp: number;
  /** Flat bonus for cards that stay in the Effect Bank. */
  duration: number;
  /** Per card trashed from hand or deck: thinning weak cards out of the deck. */
  thin: number;
  /** Per point of opponent disruption (mill, steal, destroy, bump). */
  disrupt: number;
  /** Flat bonus for Chaos-pool cards once the endgame begins. */
  chaos: number;
};

/**
 * The opponent's plan of play. The strategist agent rewrites this between games;
 * every number is clamped to `PROFILE_BOUNDS` before the runtime sees it.
 */
export type StrategyProfile = {
  version: number;
  plan: string;
  /** Draft cycles that favour Crypto, deck thinning and draw engines. */
  economyUntilCycle: number;
  /** First Draft cycle where Chaos and Drain are valued at full strength. */
  chaosFromCycle: number;
  /** First Draft cycle where VP cards are valued at full strength. */
  vpFromCycle: number;
  /**
   * Share of full Chaos, Drain, Restore and VP value in the build phase (after the economy, before `chaosFromCycle`).
   * Unset or 0 keeps the build phase for engine and Power cards; Strat-G's three-phase plan balances it at 0.5.
   * Set by the designer only: experiments never change it.
   */
  midgameMix?: number;
  /** Crypto per five-card hand the economy aims for; Crypto buys taper off as the deck approaches it. */
  handCryptoTarget: number;
  /** Crypto cards paying less than this per draw, and doing little else, are never bought (Shyte dilutes the deck). */
  minCryptoValue: number;
  /** A purchase must be worth at least this many points after dilution. */
  minBuyScore: number;
  /** Share of the deck's average hand value a new card must beat to be worth adding. */
  dilution: number;
  weights: StrategyWeights;
  /** Learned per-card adjustments keyed by definition id, in points. */
  cardBias: Record<string, number>;
  /**
   * When set, the AI holds its hand until this Runtime turn (e.g. 3) so it can react to
   * where the opponent has already played. Other seats leave this unset.
   */
  holdUntilTurn?: number;
  /**
   * Deny the other seat's buys: Draft cards that fit its buying style and its known deck score higher. Without an
   * opponent read (board reading off) it falls back to copying this Draft's enemy buys.
   */
  denyBuys?: boolean;
  /** False plays every playable card on Runtime turns 1-2; unset holds cards that take no lane until turn 3. */
  laneFilter?: false;
  /** How the race projection changes the plan (SPEC Section 8); unset follows the fixed phase Cycles only. */
  pivotMode?: PivotMode;
  /** First and last Draft Cycle a pivot may start (defaults 7 and 9). */
  pivotFrom?: number;
  pivotUntil?: number;
  /** Projected final VP margin below which the race counts as lost; leaving a pivot needs the same margin the other way. */
  pivotMargin?: number;
};

/**
 * `full` (Strat-G): losing the race switches to Node control and VP while still finishing one Server.
 * `attack` (T-5): never leaves attack; closes with VP once a double kill is out of reach.
 * `reverse` (DV-8, VP-Dog): pivots into Drain against a VP pile it cannot outscore.
 * `majority` (Last2Go): picks the kill when it wins the race, Node majority otherwise.
 */
export type PivotMode = 'full' | 'attack' | 'reverse' | 'majority';
export const PIVOT_MODES: readonly PivotMode[] = ['full', 'attack', 'reverse', 'majority'];
export type PivotStance = 'race' | 'control' | 'closeVP' | 'intoDrain' | 'kill';
export const PIVOT_DEFAULTS = { from: 7, until: 9, margin: 3 } as const;

export type BuyBucket = 'attack' | 'economy' | 'engine' | 'vp' | 'defense';
/** Public read of the other seat (SPEC Section 7): pace, expected attempts per Cycle, buying style and estimated deck. */
export type OpponentRead = {
  /** Drain it is expected to deal this seat per Cycle. */
  drainPerCycle: number;
  /** Its own draws and its accesses to this seat's deck per Cycle. */
  drawsPerCycle: number;
  accessPerCycle: number;
  /** Expected attempts per Cycle to cut Power, steal Crypto, destroy cards, or reach into this seat's deck. */
  attempts: { power: number; crypto: number; destroy: number; deckAccess: number };
  /** Share of its Draft buys in each bucket (sums to 1 once it has bought). */
  buys: Record<BuyBucket, number>;
  /** Cards it is known to own: starting deck plus public buys, minus public trashes. */
  deck: readonly Card[];
};

export const DEFAULT_STRATEGY: StrategyProfile = {
  version: 0,
  plan: 'Shared early economy through Cycle 4 (Characters that print Crypto, plus Crypto cards ranked by Crypto per draw from Hacker/Crypto Draft slots; trash Basic Encryption, then Shyte once denser Crypto carries the hand), then pivot into Chaos for the Drain race, finishing on VP cards.',
  economyUntilCycle: 4,
  chaosFromCycle: 5,
  vpFromCycle: 12,
  handCryptoTarget: 9,
  minCryptoValue: 2,
  minBuyScore: 0.75,
  dilution: 0.5,
  weights: { power: 1, draw: 1.6, crypto: 1, drain: 2, restore: 1, vp: 2.2, duration: 0.8, thin: 1.2, disrupt: 0.8, chaos: 1.5 },
  cardBias: {},
};

type Range = readonly [number, number];
export const PROFILE_BOUNDS: {
  economyUntilCycle: Range; chaosFromCycle: Range; vpFromCycle: Range; handCryptoTarget: Range;
  minCryptoValue: Range; minBuyScore: Range; dilution: Range; weight: Range; cardBias: Range; midgameMix: Range; pivotCycle: Range; pivotMargin: Range;
} = {
  economyUntilCycle: [1, 12], chaosFromCycle: [3, 15], vpFromCycle: [4, 16], handCryptoTarget: [4, 16],
  minCryptoValue: [1, 5], minBuyScore: [0, 4], dilution: [0, 1.5], weight: [0, 5], cardBias: [-6, 6], midgameMix: [0, 1], pivotCycle: [2, 16], pivotMargin: [0, 30],
};

const clamp = (value: number, [min, max]: Range) => Math.min(max, Math.max(min, value));
const finite = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** Coerces untrusted JSON (saved memory, model output) into a legal profile. */
export function sanitizeProfile(value: unknown, fallback: StrategyProfile = DEFAULT_STRATEGY): StrategyProfile {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<StrategyProfile>;
  const weights = { ...fallback.weights };
  for (const key of Object.keys(weights) as (keyof StrategyWeights)[]) weights[key] = clamp(finite(source.weights?.[key], fallback.weights[key]), PROFILE_BOUNDS.weight);
  const cardBias: Record<string, number> = {};
  for (const [id, bias] of Object.entries({ ...fallback.cardBias, ...(source.cardBias ?? {}) })) {
    const amount = clamp(finite(bias, 0), PROFILE_BOUNDS.cardBias);
    if (Math.abs(amount) >= 0.05) cardBias[id] = Math.round(amount * 100) / 100;
  }
  const economyUntilCycle = Math.round(clamp(finite(source.economyUntilCycle, fallback.economyUntilCycle), PROFILE_BOUNDS.economyUntilCycle));
  const chaosFromCycle = Math.round(clamp(Math.max(finite(source.chaosFromCycle, fallback.chaosFromCycle), economyUntilCycle + 1), PROFILE_BOUNDS.chaosFromCycle));
  const midgameMix = clamp(finite(source.midgameMix, fallback.midgameMix ?? 0), PROFILE_BOUNDS.midgameMix);
  const holdRaw = finite(source.holdUntilTurn, fallback.holdUntilTurn ?? 0);
  const holdUntilTurn = holdRaw >= 2 && holdRaw <= 3 ? Math.round(holdRaw) : undefined;
  const legacyMirror = (source as { mirrorBuys?: unknown }).mirrorBuys;
  const denyBuys = source.denyBuys === true || legacyMirror === true || (source.denyBuys === undefined && legacyMirror === undefined && fallback.denyBuys === true);
  const noLaneFilter = (source.laneFilter as unknown) === false || (source.laneFilter === undefined && fallback.laneFilter === false);
  const pivotMode = PIVOT_MODES.includes(source.pivotMode as PivotMode) ? source.pivotMode
    : source.pivotMode === undefined ? fallback.pivotMode : undefined;
  const pivotFrom = Math.round(clamp(finite(source.pivotFrom, fallback.pivotFrom ?? PIVOT_DEFAULTS.from), PROFILE_BOUNDS.pivotCycle));
  const pivotUntil = Math.round(clamp(Math.max(finite(source.pivotUntil, fallback.pivotUntil ?? PIVOT_DEFAULTS.until), pivotFrom), PROFILE_BOUNDS.pivotCycle));
  const pivotMargin = clamp(finite(source.pivotMargin, fallback.pivotMargin ?? PIVOT_DEFAULTS.margin), PROFILE_BOUNDS.pivotMargin);
  return {
    version: Math.max(0, Math.round(finite(source.version, fallback.version))),
    plan: typeof source.plan === 'string' && source.plan.trim() ? source.plan.trim().slice(0, 600) : fallback.plan,
    economyUntilCycle,
    chaosFromCycle,
    vpFromCycle: Math.round(clamp(finite(source.vpFromCycle, fallback.vpFromCycle), PROFILE_BOUNDS.vpFromCycle)),
    ...(midgameMix ? { midgameMix } : {}),
    handCryptoTarget: clamp(finite(source.handCryptoTarget, fallback.handCryptoTarget), PROFILE_BOUNDS.handCryptoTarget),
    minCryptoValue: Math.round(clamp(finite(source.minCryptoValue, fallback.minCryptoValue), PROFILE_BOUNDS.minCryptoValue)),
    minBuyScore: clamp(finite(source.minBuyScore, fallback.minBuyScore), PROFILE_BOUNDS.minBuyScore),
    dilution: clamp(finite(source.dilution, fallback.dilution), PROFILE_BOUNDS.dilution),
    weights,
    cardBias,
    ...(holdUntilTurn ? { holdUntilTurn } : {}),
    ...(denyBuys ? { denyBuys: true } : {}),
    ...(noLaneFilter ? { laneFilter: false as const } : {}),
    ...(pivotMode ? { pivotMode } : {}),
    ...(pivotMode && pivotFrom !== PIVOT_DEFAULTS.from ? { pivotFrom } : {}),
    ...(pivotMode && pivotUntil !== PIVOT_DEFAULTS.until ? { pivotUntil } : {}),
    ...(pivotMode && pivotMargin !== PIVOT_DEFAULTS.margin ? { pivotMargin } : {}),
  };
}

/** What the opponent knows when it values a card: its own deck and public scoreboard state. */
export type StrategyContext = {
  cycle: number;
  finalCycle: number;
  /** Every card the AI owns outside the board. */
  owned: readonly Card[];
  ownServers: number; ownServersMax: number;
  enemyServers: number; enemyServersMax: number;
  /** Definition ids the other seat bought this Cycle's Draft (the denyBuys fallback without an opponent read). */
  opponentBoughtIds?: readonly string[];
  /** Board reading (SPEC Sections 7-8); both unset when it is off. The stance's weight shift is in the profile itself. */
  stance?: PivotStance;
  opponent?: OpponentRead;
  /** Tier blind spot `createdCards`: cards a play hands this seat are worth nothing (it does not plan for them). */
  ignoreCreated?: boolean;
  /** Card definitions by id, so random morph forms can be valued; unset, morphs count for nothing. */
  lookup?: (id: string) => Card | undefined;
  /** Public Runtime Hack recipes from the active content pack. */
  runtimeHacks?: readonly RuntimeHackDefinition[];
};

export type Phase = 'economy' | 'build' | 'endgame';
export function strategyPhase(profile: StrategyProfile, cycle: number): Phase {
  return cycle <= profile.economyUntilCycle ? 'economy' : cycle < profile.chaosFromCycle ? 'build' : 'endgame';
}

/** Share of the other seat's Draft buys in attackers that reads as early pressure (in the opener, about one attacker). */
const PRESSURE_ATTACK_SHARE = 0.1;

/**
 * Early pressure on the board read: the other seat buys attackers, or its Drain pace would take both own Servers by the
 * Cycle limit. A seat under pressure leaves the shared opener and races with attackers of its own.
 */
export function underPressure(context: StrategyContext): boolean {
  const foe = context.opponent;
  if (!foe) return false;
  const left = Math.max(1, context.finalCycle - context.cycle);
  return foe.buys.attack >= PRESSURE_ATTACK_SHARE || (context.ownServers > 0 && foe.drainPerCycle * left >= context.ownServers);
}

type Multipliers = { econ: number; drain: number; restore: number; vp: number; power: number; created?: number; foe?: OpponentRead };

/** How far the build phase leans toward the endgame (0 outside it). */
const midgameShare = (profile: StrategyProfile, cycle: number) => strategyPhase(profile, cycle) === 'build' ? profile.midgameMix ?? 0 : 0;

function multipliers(profile: StrategyProfile, context: StrategyContext): Multipliers {
  const phase = strategyPhase(profile, context.cycle);
  const mix = midgameShare(profile, context.cycle);
  // Cards bought in a Draft are first drawn next Cycle, and their Crypto is spent the Draft after.
  const futureDrafts = Math.max(0, context.finalCycle - context.cycle - 1);
  const econ = (phase === 'economy' ? 1.25 : phase === 'build' ? 0.9 : 0.5) * Math.min(1, futureDrafts / 4);
  const killable = context.enemyServers <= context.enemyServersMax * 0.35 ? 1.3 : 1;
  const drain = (context.cycle < profile.chaosFromCycle ? 0.45 + 0.9 * mix : 1.35) * killable;
  const damage = context.ownServersMax ? 1 - context.ownServers / context.ownServersMax : 0;
  const restore = Math.max(0.4 + 1.6 * damage, 0.4 + 0.6 * mix);
  const vp = context.cycle >= context.finalCycle - 1 ? 1.6 : context.cycle >= profile.vpFromCycle ? 1 : 0.25 + 0.75 * mix;
  // Past its phase Cycle a pivot already counts in full: the stance lifts VP or Drain to their endgame level.
  const lifted = context.stance === 'control' || context.stance === 'closeVP' ? { vp: Math.max(vp, 1) }
    : context.stance === 'intoDrain' || context.stance === 'kill' ? { drain: Math.max(drain, 1.35) } : {};
  return { econ, drain, restore, vp, power: 1, ...lifted, ...(context.ignoreCreated ? { created: 0 } : {}), ...(context.opponent ? { foe: context.opponent } : {}) };
}

const NEUTRAL: Multipliers = { econ: 1, drain: 1, restore: 1, vp: 1, power: 1 };
const ENEMY = new Set<Who>(['opponent', 'loser', 'other']);
/** Cards that only clog a deck when gained (Locations hand them out). */
const JUNK_CARDS = new Set(['glitch', 'shyte-coin', 'crypto-shyte']);
const OWN_THINNING_ZONES = new Set(['hand', 'discard', 'handOrDiscard', 'deck', 'deckTop', 'deckBottom']);
const targetWho = (step: EffectStep): Who | undefined => step.target && 'who' in step.target ? step.target.who : undefined;
const listValue = (steps: readonly EffectStep[] | undefined, w: StrategyWeights, m: Multipliers) =>
  (steps ?? []).reduce((sum, step) => sum + effectValue(step, w, m), 0);

/** Worth of one step to whoever controls it; harming the other player counts as positive. */
function effectValue(step: EffectStep, w: StrategyWeights, m: Multipliers): number {
  const amount = step.amount ?? 1;
  const who = targetWho(step);
  const foe = who !== undefined && ENEMY.has(who);
  const mixed = who === 'both' || who === 'any';
  const sign = foe ? -1 : 1;
  const option = (o: ChoiceOption) => listValue(o.cost, w, m) + listValue(o.effects, w, m);
  let value: number;
  switch (step.action) {
    case 'draw': value = sign * w.draw * amount; break;
    case 'gainCrypto': value = sign * w.crypto * amount * m.econ; break;
    case 'payCrypto': value = -sign * w.crypto * amount * m.econ; break;
    case 'gainCard': {
      // Cards handed to the other player are junk (Glitch, Lesion): clutter for them, a win for the controller.
      const junk = [step.cardId, ...(step.cardIds ?? [])].some(id => !!id && JUNK_CARDS.has(id));
      value = (foe ? w.thin : junk ? -w.thin : w.draw * 1.2 * (m.created ?? 1)) * amount;
      break;
    }
    case 'gainVP': value = sign * w.vp * amount; break;
    case 'damageServer': value = (foe ? 1 : mixed ? 0 : -1) * w.drain * (amount / 100) * m.drain; break;
    case 'repairServer': value = sign * w.restore * (amount / 100) * m.restore; break;
    case 'destroyServer': value = foe ? 6 : -6; break;
    case 'trashCards': value = foe ? w.disrupt * amount : w.thin * amount * m.econ; break;
    case 'discardCards': value = foe ? w.disrupt * amount : -0.3 * amount; break;
    case 'scry': value = w.thin * 0.3 * amount * m.econ; break;
    case 'peek': value = w.thin * 0.1 * amount * m.econ; break;
    case 'mill': case 'stealCrypto': case 'bump': value = (foe || mixed ? 1 : -0.5) * w.disrupt * amount; break;
    case 'destroyCard': case 'trashCard': {
      const relation = step.target?.type === 'card' ? step.target.relation : undefined;
      const where = step.target?.type === 'card' ? step.target.where : undefined;
      // Your own hand, Discard or deck: the controller picks what goes (Glitch, Shyte, spent Crypto), so it thins.
      const ownCollection = !foe && !mixed && !!where && OWN_THINNING_ZONES.has(where);
      value = relation === 'self' ? 0
        : ownCollection ? w.thin * Math.max(1, step.pick?.count ?? 1) * m.econ
          : (foe || mixed ? 1 : -1) * w.disrupt * 1.5;
      break;
    }
    case 'moveCard': case 'transferPower': value = w.power * 0.5; break;
    case 'changePower': value = (mixed ? w.power * 0.3 * Math.abs(amount) : sign * w.power * 0.6 * amount) * m.power; break;
    case 'healCard': value = (mixed ? 1 : sign) * w.power * 0.4 * amount * m.power; break;
    case 'restoreCard': value = w.power * 0.8; break;
    case 'recover': value = sign * w.draw * 0.8 * amount; break;
    case 'attachModifier': value = sign * w.power * 1.5 * m.power; break;
    case 'removeModifier': value = (foe ? 1 : -0.5) * w.power; break;
    case 'choice': {
      const values = (step.options ?? []).map(option).sort((a, b) => b - a);
      const count = Math.max(1, step.choose?.count ?? 1);
      // An opponent chooser leaves the controller the worst options.
      const picked = step.choose?.chooser === 'opponent' ? values.slice(-count) : values.slice(0, count);
      value = picked.reduce((sum, next) => sum + next, 0);
      break;
    }
    case 'random': {
      const options = step.options ?? [];
      value = options.length ? options.reduce((sum, next) => sum + option(next), 0) / options.length : 0;
      break;
    }
    default: value = 0;
  }
  return value + listValue(step.then, w, m);
}

const migrated = new WeakMap<readonly AnyEffect[], EffectStep[]>();
const stepsOf = (effects: readonly AnyEffect[] | undefined): EffectStep[] => {
  if (!effects?.length) return [];
  let steps = migrated.get(effects);
  if (!steps) migrated.set(effects, steps = migrateEffects(effects, 'card'));
  return steps;
};
/** A card effect list as migrated steps (cached). */
export const cardSteps = stepsOf;

/** Sum of `amount` (1 when unset) over steps with this action aimed at the controller, or at the other player when `enemy`. */
export function effectTotal(effects: readonly AnyEffect[] | undefined, action: EffectStep['action'], enemy = false): number {
  return stepsOf(effects)
    .filter(step => step.action === action && ENEMY.has(targetWho(step) ?? 'self') === enemy)
    .reduce((sum, step) => sum + (step.amount ?? 1), 0);
}

/** Net Crypto a step list pays its controller, following `then`; an optional payment is only made when it nets Crypto. */
function netCrypto(steps: readonly EffectStep[] | undefined): number {
  return (steps ?? []).reduce((sum, step) => {
    const own = ENEMY.has(targetWho(step) ?? 'self') ? 0
      : step.action === 'gainCrypto' ? step.amount ?? 1 : step.action === 'payCrypto' ? -(step.amount ?? 1) : 0;
    const total = own + netCrypto(step.then);
    return sum + (step.optional ? Math.max(0, total) : total);
  }, 0);
}

/** Whether any step in the list has one of these actions. */
export const hasAction = (effects: readonly AnyEffect[] | undefined, ...actions: EffectStep['action'][]) => stepsOf(effects).some(step => actions.includes(step.action));

const sumEffects = (effects: readonly AnyEffect[] | undefined, w: StrategyWeights, m: Multipliers) => listValue(stepsOf(effects), w, m);

/** Expected firings of an Ongoing trigger while its card is on the board for a Cycle; the opponent read sets the enemy-driven ones. */
const triggerFirings = (trigger: CardTrigger, foe?: OpponentRead) => {
  if (foe && trigger.kind === 'listenAccess' && trigger.whose === 'enemyAccessesYours') return Math.min(2, Math.max(0.1, foe.accessPerCycle));
  if (foe && trigger.kind === 'when' && trigger.event === 'enemyDraws') return Math.min(3, Math.max(0.2, foe.drawsPerCycle));
  return trigger.kind === 'listenAccess' || (trigger.kind === 'whenPlayed' && trigger.scope === 'thisNode') ? 0.5 : 1;
};
/** Rough Crypto the enemy gains per Cycle, which a `mirrorCrypto` Ongoing copies. */
const MIRRORED_CRYPTO = 2;
/** Share of reflect value credited to the Drain the other seat holds back for fear of the bounce. */
const REFLECT_DETERRENCE = 0.25;
const scopeShare = (scope?: ProtectScope) => scope === 'self' ? 0.4 : scope === 'thisNode' ? 0.7 : 1;

/** Counter Ongoings valued by what the other seat is expected to try (SPEC 6.3); null leaves the flat value. */
function counterValue(trigger: CardTrigger, w: StrategyWeights, m: Multipliers, foe: OpponentRead): number | null {
  switch (trigger.kind) {
    case 'reflectDrain': return (trigger.percent / 100) * (foe.drainPerCycle / 100) * w.drain * m.drain * (1 + REFLECT_DETERRENCE);
    case 'protectPower': return foe.attempts.power * w.power * 1.2 * m.power * scopeShare(trigger.scope);
    case 'protectDestroy': return foe.attempts.destroy * w.disrupt * 1.5 * scopeShare(trigger.scope);
    case 'protectCrypto': return foe.attempts.crypto * w.crypto * 2 * Math.max(m.econ, 0.3);
    case 'protectDeckAccess': return foe.attempts.deckAccess * w.disrupt;
    default: return null;
  }
}

/** Worth of a card's Ongoing triggers over one Cycle on the board. */
function triggerValue(card: Card, w: StrategyWeights, m: Multipliers): number {
  return (card.triggers ?? []).reduce((sum, trigger) => {
    if ('then' in trigger) return sum + triggerFirings(trigger, m.foe) * listValue(trigger.then, w, m);
    if (trigger.kind === 'mirrorCrypto') return sum + w.crypto * MIRRORED_CRYPTO * m.econ;
    return sum + ((m.foe && counterValue(trigger, w, m, m.foe)) ?? w.power * 0.5);
  }, 0);
}

/** Expected Crypto from a card's Ongoing triggers over one Cycle on the board. */
function triggerCrypto(card: Card): number {
  return (card.triggers ?? []).reduce((sum, trigger) =>
    sum + ('then' in trigger ? triggerFirings(trigger) * effectTotal(trigger.then, 'gainCrypto') : trigger.kind === 'mirrorCrypto' ? MIRRORED_CRYPTO : 0), 0);
}

/**
 * How often an If check is expected to match when this card (or its host moment) resolves.
 * Rough priors so Then and optional Else both count toward Draft / deploy value.
 */
export function ifMatchRate(rule: CardIf): number {
  switch (rule.kind) {
    case 'firstRevealed':
      return rule.scope === 'thisNode' ? 0.45 : rule.scope === 'turn' ? 0.4 : 0.35;
    case 'lastRevealed':
      return 0.25;
    case 'twoAtLocation':
      return 0.2;
    case 'enemyPlayedHere':
      return 0.35;
    case 'cardPlayedHere':
      return 0.4;
    case 'selfPlayedHere':
      return 0.35;
    case 'enemyPlayedHereThisTurn':
      return 0.4;
    case 'nodeOutcome':
      return rule.outcome === 'tie' ? 0.2 : 0.4;
  }
}

/** Expected worth of card If/Then/Else packages (Else is optional). */
function ifValue(card: Card, w: StrategyWeights, m: Multipliers): number {
  return (card.ifs ?? []).reduce((sum, rule) => {
    const rate = ifMatchRate(rule);
    const thenWorth = listValue(rule.then, w, m);
    const elseWorth = rule.else?.length ? listValue(rule.else, w, m) : 0;
    return sum + rate * thenWorth + (1 - rate) * elseWorth;
  }, 0);
}

/** Expected Crypto from If Then/Else gainCrypto steps. */
function ifCrypto(card: Card): number {
  return (card.ifs ?? []).reduce((sum, rule) => {
    const rate = ifMatchRate(rule);
    const thenCrypto = effectTotal(rule.then, 'gainCrypto');
    const elseCrypto = rule.else?.length ? effectTotal(rule.else, 'gainCrypto') : 0;
    return sum + rate * thenCrypto + (1 - rate) * elseCrypto;
  }, 0);
}

/** Cards whose If package wants an early reveal (first in window / host already live). */
function ifWantsEarly(card: Card): boolean {
  return (card.ifs ?? []).some(rule => rule.kind === 'firstRevealed' || rule.kind === 'enemyPlayedHere');
}

/** Average On Reveal Crypto of the forms a random morph can become (the new form reveals as if played). */
function morphCrypto(card: Card, context: StrategyContext | undefined, depth: number): number {
  if (!context?.lookup || depth > 1) return 0;
  return stepsOf(card.onReveal).reduce((sum, step) => {
    if (step.action !== 'morph' || step.selection !== 'random' || !step.formIds?.length) return sum;
    const forms = step.formIds.map(id => context.lookup!(id)).filter((form): form is Card => Boolean(form));
    return forms.length ? sum + forms.reduce((total, form) => total + revealCrypto(form, context, depth + 1), 0) / forms.length : sum;
  }, 0);
}

/** Crypto a card is sure to pay when revealed: gains, steals and random morph forms. */
function revealCrypto(card: Card, context?: StrategyContext, depth = 0): number {
  return effectTotal(card.onReveal, 'gainCrypto') + effectTotal(card.onReveal, 'stealCrypto', true) + morphCrypto(card, context, depth);
}

const printedPower = (card: Card) => card.powerSource ? 2 : (card.power ?? 0) + (card.powerDelta ?? 0);

/**
 * Whether the AI deploys a Crypto card instead of holding it for its Draft auto-pay. Plain coins stay in hand;
 * anything with Power, Ongoing triggers, non-Crypto effects or a reveal paying more than holding is played.
 */
export function cryptoPlays(card: Card, context?: StrategyContext): boolean {
  if (card.type !== 'Crypto') return true;
  if (printedPower(card) > 0 || card.triggers?.length || card.ifs?.length) return true;
  if (stepsOf(card.onReveal).some(step => step.action !== 'gainCrypto')) return true;
  return revealCrypto(card, context) > (card.cryptoValue ?? 0);
}

/** Crypto a Crypto card yields per draw: what it pays when played, or its Draft auto-pay when held. Ongoing income is not counted. */
export function cryptoPayout(card: Card, context?: StrategyContext): number {
  const held = card.cryptoValue ?? 0;
  return cryptoPlays(card, context) ? Math.max(held, revealCrypto(card, context)) : held;
}

/** What a played Crypto card is worth beyond the Crypto it pays: Power, other reveal effects and Ongoing triggers. */
function cryptoSupport(card: Card, w: StrategyWeights, m: Multipliers, context?: StrategyContext): number {
  if (!cryptoPlays(card, context)) return 0;
  const others = stepsOf(card.onReveal).filter(step => step.action !== 'gainCrypto' && step.action !== 'morph');
  return w.power * printedPower(card) * m.power + listValue(others, w, m) + sumEffects(card.onCollapse, w, m)
    + sumEffects(card.recurring, w, m) + triggerValue(card, w, m) + ifValue(card, w, m);
}

/** Crypto that pays under `minCryptoValue` and does little else: Shyte. It is never bought, and trashed once the deck's Crypto per hand holds without it. */
export function isJunkCrypto(card: Card, profile: StrategyProfile, context: StrategyContext): boolean {
  if (card.type !== 'Crypto' || cryptoPayout(card, context) >= profile.minCryptoValue) return false;
  return cryptoSupport(card, profile.weights, NEUTRAL, context) < CRYPTO_SUPPORT_MIN;
}

/** Worth of a list of steps to the player who controls them; used to rank choice options. */
export function optionValue(steps: readonly EffectStep[], profile: StrategyProfile, context?: StrategyContext): number {
  return listValue(steps, profile.weights, context ? multipliers(profile, context) : NEUTRAL);
}

const destroysSource = (step: EffectStep): boolean =>
  ((step.action === 'destroyCard' || step.action === 'trashCard') && step.target?.type === 'card' && step.target.relation === 'self')
  || (step.then ?? []).some(destroysSource);

/** Worth of taking an optional step chain from `source`: a chain that destroys its own source also loses that card's printed VP. */
export function optionalWorth(steps: readonly EffectStep[], profile: StrategyProfile, context?: StrategyContext, source?: Card): number {
  const lost = source && steps.some(destroysSource) ? source.vp ?? 0 : 0;
  const penalty = lost ? optionValue([{ action: 'gainVP', amount: -lost, target: { type: 'player', who: 'self' } } as EffectStep], profile, context) : 0;
  return optionValue(steps, profile, context) + penalty;
}

/** Expected Crypto one draw of this card yields. Crypto cards pay on reveal or auto-pay at Draft; other cards' Crypto (net of any payment) depends on being deployed. */
export function cryptoPerDraw(card: Card, context?: StrategyContext): number {
  if (card.type === 'Crypto') return cryptoPayout(card, context) + 0.7 * (triggerCrypto(card) + ifCrypto(card));
  return 0.7 * (netCrypto(stepsOf(card.onReveal)) + triggerCrypto(card) + ifCrypto(card));
}

/** Expected Crypto a five-card hand from this deck produces: Crypto per card slot, times five. */
export function cryptoPerHand(owned: readonly Card[], context?: StrategyContext): number {
  if (!owned.length) return 0;
  return (owned.reduce((sum, card) => sum + cryptoPerDraw(card, context), 0) / owned.length) * 5;
}

/**
 * Whether trashing `card` keeps the deck's income: Crypto per hand stays at least where it is, or at the hand target.
 * A card paying under the deck's average per slot raises Crypto per hand when it leaves, so one dense payer frees several Shytes.
 */
export function incomeHoldsWithout(card: Card, owned: readonly Card[], profile: StrategyProfile, context?: StrategyContext): boolean {
  const rest = owned.filter(item => item.id !== card.id);
  if (!rest.length || rest.length === owned.length) return false;
  return cryptoPerHand(rest, context) >= Math.min(profile.handCryptoTarget, cryptoPerHand(owned, context)) - 1e-9;
}

/**
 * Leanness a Crypto source buys: how many owned junk Crypto cards its per-draw Crypto replaces, less the slot it takes,
 * valued as that many trashes. A 5-payer stands in for five Shytes in one card.
 */
function consolidationValue(card: Card, profile: StrategyProfile, context: StrategyContext, m: Multipliers): number {
  const junk = context.owned.filter(item => isJunkCrypto(item, profile, context));
  if (!junk.length) return 0;
  const junkPay = Math.max(0.25, junk.reduce((sum, item) => sum + cryptoPerDraw(item, context), 0) / junk.length);
  const replaced = Math.min(junk.length, Math.floor(cryptoPerDraw(card, context) / junkPay + 1e-9)) - 1;
  return replaced > 0 ? profile.weights.thin * replaced * m.econ * 0.5 : 0;
}

/** Worth of a card each time it is drawn and played, excluding the VP it scores just by being owned. */
export function handValue(card: Card, profile: StrategyProfile, context: StrategyContext): number {
  const w = profile.weights, m = multipliers(profile, context);
  if (card.type === 'Crypto') {
    // A Crypto card is either held for its Draft auto-pay or played for its reveal, never both.
    const held = w.crypto * (card.cryptoValue ?? 0) * Math.max(m.econ, 0.3);
    if (!cryptoPlays(card, context)) return held;
    const played = w.crypto * revealCrypto(card, context) * Math.max(m.econ, 0.3) + cryptoSupport(card, w, m, context)
      + (card.schedule ?? []).reduce((sum, entry) => sum + sumEffects(entry.effects, w, m), 0);
    return Math.max(held, played);
  }
  const lasting = card.duration ? Math.min(card.duration, 3) : 1;
  return w.power * printedPower(card) * m.power
    + sumEffects(card.onReveal, w, m)
    + sumEffects(card.onCollapse, w, m) * lasting
    + sumEffects(card.recurring, w, m) * lasting
    + (card.schedule ?? []).reduce((sum, entry) => sum + sumEffects(entry.effects, w, m), 0)
    + triggerValue(card, w, m) * lasting
    + ifValue(card, w, m)
    + (card.duration ? w.duration : 0);
}

const definition = (card: Card) => card.definitionId ?? card.id;

/** Points gained by adding one copy of `card` to the deck; zero or below means skip it. */
export function draftScore(card: Card, profile: StrategyProfile, context: StrategyContext, plannedCopies = 0): number {
  // With an opponent read, denial only ranks cards worth buying anyway: pushing weak cards over the bar dilutes the deck.
  if (profile.denyBuys && context.opponent) {
    const own = draftScore(card, { ...profile, denyBuys: undefined }, context, plannedCopies);
    const justBought = context.opponentBoughtIds?.includes(definition(card)) ? DENY_POINTS : 0;
    return own + Math.max(justBought, own >= profile.minBuyScore ? denyValue(card, context) : 0);
  }
  const m = multipliers(profile, context);
  const futureCycles = Math.max(0, context.finalCycle - context.cycle);
  const uses = Math.min(1, futureCycles / 3);
  const owned = context.owned;
  const average = owned.length ? owned.reduce((sum, item) => sum + handValue(item, profile, context), 0) / owned.length : 0;
  const dilution = profile.dilution * average * uses;
  const copies = owned.filter(item => definition(item) === definition(card)).length + plannedCopies;
  const bias = profile.cardBias[definition(card)] ?? 0;
  const id = definition(card);
  // A profile whose economy ends before the shared opener leaves it early (T-5 buys attackers from Cycle 2).
  const opening = earlyEconomy(context.cycle) && context.cycle <= profile.economyUntilCycle && !underPressure(context);
  const denyBonus = profile.denyBuys ? denyValue(card, context) : 0;
  const synergy = synergyBonus(card, context);

  if (card.type === 'Crypto') {
    if (isJunkCrypto(card, profile, context)) return -Infinity;
    const payout = cryptoPayout(card, context);
    const support = cryptoSupport(card, profile.weights, m, context);
    const need = Math.min(1, Math.max(0.15, (profile.handCryptoTarget - cryptoPerHand(owned, context)) / profile.handCryptoTarget));
    const decay = 1 / (1 + 0.25 * plannedCopies);
    const lean = consolidationValue(card, profile, context, m);
    // Shared opener: Crypto per draw is worth the most while the deck is short of its target, and every extra slot costs a draw.
    if (opening) return OPENING_CRYPTO_POINTS * payout * (0.4 + need) * decay - OPENING_SLOT_COST + support + lean + bias + denyBonus + synergy;
    return (profile.weights.crypto * payout * (0.4 + need) * m.econ + support * uses + lean) * decay - dilution + bias + denyBonus + synergy;
  }
  if (card.type === 'VP') {
    if (opening && EARLY_JUNK_VP.has(id)) return -Infinity;
    if (opening) return -Infinity;
    const points = profile.weights.vp * (card.vp ?? 0) * m.vp;
    return points + handValue(card, profile, context) * uses * 0.5 - dilution + bias + denyBonus + synergy;
  }
  if (opening && isChaos(card)) return -Infinity;
  const chaos = isChaos(card)
    ? (strategyPhase(profile, context.cycle) === 'endgame' ? profile.weights.chaos : (-0.5 + 1.5 * midgameShare(profile, context.cycle)) * profile.weights.chaos)
    : 0;
  // Early opener still values draw, Actions and trash enablers (Night Scythe) once Crypto buys are scored above them.
  const value = (handValue(card, profile, context) + chaos + consolidationValue(card, profile, context, m) + cleanupValue(card, profile, context, m)) * uses;
  return value / (1 + 0.5 * copies) - dilution + bias + denyBonus + synergy;
}

function synergyBonus(card: Card, context: StrategyContext): number {
  const id = definition(card);
  const ownedIds = new Set(context.owned.map(definition));
  const steps = stepsOf(card.onReveal);
  const destroysOwnCard = steps.some(step => (step.action === 'destroyCard' || step.action === 'trashCard')
    && step.target?.type === 'card' && step.target.who === 'self');
  const gainsCards = (owner: Card) => stepsOf(owner.onReveal).some(step => step.action === 'gainCard');
  const destroyHosts = context.owned.filter(owner => (owner.triggers ?? []).some(trigger => trigger.kind === 'when' && trigger.event === 'anyCardDestroyed')).length;
  const createPartners = destroysOwnCard ? context.owned.filter(gainsCards).length : 0;
  const hackPartners = (context.runtimeHacks ?? []).filter(hack => hack.cards.includes(id) && hack.cards.some(other => other !== id && ownedIds.has(other))).length;
  const whenPlayed = (host: Card) => (host.triggers ?? []).filter((trigger): trigger is WhenPlayed => trigger.kind === 'whenPlayed' && trigger.actor !== 'opponent');
  const hostedBy = context.owned.filter(host => whenPlayed(host).some(trigger => matchesWhenPlayed(trigger, card))).length;
  const hosts = whenPlayed(card).length ? context.owned.filter(payoff => whenPlayed(card).some(trigger => matchesWhenPlayed(trigger, payoff))).length : 0;
  return Math.min(8, destroyHosts * 2.5) + Math.min(4, createPartners * 1.5) + Math.min(6, hackPartners * 3)
    + Math.min(3, hostedBy * 1) + Math.min(4, hosts * 0.5);
}

/** Which buying style a card belongs to, from its effect data. */
export function buyBucket(card: Card): BuyBucket {
  if (card.type === 'VP' || effectTotal(card.onReveal, 'gainVP') > 0) return 'vp';
  const steps = stepsOf(card.onReveal);
  const attack = effectTotal(card.onReveal, 'damageServer', true) > 0 || effectTotal(card.onReveal, 'changePower', true) > 0
    || steps.some(step => (step.action === 'destroyCard' || step.action === 'stealCrypto') && ENEMY.has(targetWho(step) ?? 'self'));
  if (attack) return 'attack';
  const defense = effectTotal(card.onReveal, 'repairServer') > 0
    || (card.triggers ?? []).some(trigger => trigger.kind === 'reflectDrain' || trigger.kind.startsWith('protect'));
  if (defense) return 'defense';
  if (card.type === 'Crypto' || effectTotal(card.onReveal, 'gainCrypto') > 0) return 'economy';
  return 'engine';
}

const DENY_POINTS = 4.5;
/** Most a style-and-fit read adds when the other seat has not bought the card yet: a tie-break, not a reason to buy. */
const DENY_STYLE_POINTS = 1.5;
/** Synergy (in `synergyBonus` points) at which a card fully fits the other seat's known deck. */
const DENY_FIT_SCALE = 6;

/** Worth of keeping a card from the other seat: it matches the style it buys most and links with cards it owns. */
function denyValue(card: Card, context: StrategyContext): number {
  const foe = context.opponent;
  if (!foe) return context.opponentBoughtIds?.includes(definition(card)) ? DENY_POINTS : 0;
  const top = Math.max(...Object.values(foe.buys));
  if (top <= 0) return 0;
  const style = foe.buys[buyBucket(card)] / top;
  const fit = Math.min(1, synergyBonus(card, { ...context, owned: foe.deck }) / DENY_FIT_SCALE);
  return DENY_STYLE_POINTS * style * (0.3 + 0.7 * fit);
}

/**
 * What a card that destroys or trashes your own hand / Discard / deck cards is worth on top of its printed thinning,
 * given the junk already owned: each Glitch, Shyte or other dead card it can clear is a cleaner deck, and a Glitch
 * also hands back the VP it costs.
 */
function cleanupValue(card: Card, profile: StrategyProfile, context: StrategyContext, m: Multipliers): number {
  const removals = stepsOf(card.onReveal)
    .filter(step => (step.action === 'destroyCard' || step.action === 'trashCard' || step.action === 'trashCards')
      && step.target?.type === 'card' && step.target.who === 'self' && OWN_THINNING_ZONES.has(step.target.where))
    .reduce((sum, step) => sum + Math.max(1, step.action === 'trashCards' ? step.amount ?? 1 : step.pick?.count ?? 1), 0);
  if (!removals) return 0;
  const junk = context.owned
    .filter(item => keepValue(item, profile, context, true) < JUNK_KEEP_VALUE)
    .sort((a, b) => (a.vp ?? 0) - (b.vp ?? 0))
    .slice(0, removals);
  return junk.reduce((sum, item) => sum + profile.weights.thin * 0.5 * Math.max(m.econ, 0.3)
    + (item.type === 'VP' && (item.vp ?? 0) < 0 ? profile.weights.vp * -(item.vp ?? 0) * m.vp : 0), 0);
}

/** Compiled cards drop their pool, but only Chaos Characters carry these classes. */
export function isChaos(card: Card): boolean {
  return card.cardClass === 'Hacker' || card.cardClass === 'Attack' || card.cardClass === 'Horror';
}

export type DraftOption = { id: string; card: Card; available: number };

/**
 * Picks the purchase set worth the most points within the wallet (bounded knapsack, diminishing
 * copies). Returns pile ids, most expensive first, so big buys happen before the wallet scatters.
 */
export function planDraft(options: readonly DraftOption[], wallet: number, profile: StrategyProfile, context: StrategyContext, maxCopies = 3): string[] {
  const budget = Math.max(0, Math.floor(wallet));
  type Item = { id: string; cost: number; value: number };
  const items: Item[] = [];
  for (const option of options) {
    const cost = Math.max(0, option.card.cost);
    for (let copy = 0; copy < Math.min(maxCopies, option.available); copy++) {
      const value = draftScore(option.card, profile, context, copy);
      if (!(value >= profile.minBuyScore)) break;
      items.push({ id: option.id, cost, value });
    }
  }
  // best[b] = best value with budget b; choice tracks the items taken. Items of one pile are in decreasing value order, so 0/1 knapsack keeps copies honest.
  const best = new Array<number>(budget + 1).fill(0);
  const taken: number[][] = Array.from({ length: budget + 1 }, () => []);
  items.forEach((item, index) => {
    for (let b = budget; b >= item.cost; b--) {
      const candidate = best[b - item.cost] + item.value;
      if (candidate > best[b] + 1e-9) {
        best[b] = candidate;
        taken[b] = [...taken[b - item.cost], index];
      }
    }
  });
  return taken[budget].map(index => items[index]).sort((a, b) => b.cost - a.cost || b.value - a.value).map(item => item.id);
}

/** Unplanned buying: the single best-scoring affordable card that clears the buy bar, ignoring what the rest of the wallet could buy. */
export function greedyDraft(options: readonly DraftOption[], wallet: number, profile: StrategyProfile, context: StrategyContext): string[] {
  const best = options
    .filter(option => option.available > 0 && option.card.cost <= wallet)
    .map(option => ({ id: option.id, value: draftScore(option.card, profile, context) }))
    .filter(option => option.value >= profile.minBuyScore)
    .sort((a, b) => b.value - a.value)[0];
  return best ? [best.id] : [];
}

/**
 * Higher plays first. A seat reveals in deploy order, so card Ongoing hosts lead (they must be live before the cards
 * they react to); then draw engines, which fuel later turns; Drain matters most in the endgame.
 */
export function deployPriority(card: Card, profile: StrategyProfile, context: StrategyContext): number {
  const total = (action: EffectStep['action'], enemy = false) =>
    effectTotal(card.onReveal, action, enemy)
    + (card.ifs ?? []).reduce((sum, rule) => {
      const rate = ifMatchRate(rule);
      return sum + rate * effectTotal(rule.then, action, enemy) + (1 - rate) * effectTotal(rule.else, action, enemy);
    }, 0);
  const attack = strategyPhase(profile, context.cycle) === 'endgame' ? 1 : midgameShare(profile, context.cycle);
  const host = card.triggers?.length ? 12 : 0;
  const ifEarly = ifWantsEarly(card) ? 10 : card.ifs?.length ? 4 : 0;
  return host + ifEarly + total('draw') * 2 + ((card.power ?? 0) + (card.powerDelta ?? 0)) * 0.5 + attack * total('damageServer', true) / 50 + (card.type === 'VP' ? 10 : 0);
}

/**
 * Cards worth deploying on any Runtime turn: a draw fuels the later turns, card Ongoing fires only while its host
 * is revealed, and firstRevealed If cards want an early empty-window reveal. Everything else resolves the same on
 * turn 3, so it waits until it takes a lane.
 */
export function playsEarly(card: Card, profile?: StrategyProfile, context?: StrategyContext): boolean {
  const trashesOwnHand = stepsOf(card.onReveal).some(step => (step.action === 'trashCards' || step.action === 'trashCard')
    && step.target?.type === 'card' && step.target.who === 'self' && step.target.where === 'hand');
  // Junk Crypto (Shyte) pays nothing held at the Draft, so it is spent at once; real coins wait for a lane or turn 3.
  const junkCoin = Boolean(profile && context && isJunkCrypto(card, profile, context));
  return effectTotal(card.onReveal, 'draw') > 0 || trashesOwnHand || junkCoin || Boolean(card.triggers?.length) || ifWantsEarly(card)
    || (card.ifs ?? []).some(rule => effectTotal(rule.then, 'draw') > 0 || effectTotal(rule.else, 'draw') > 0);
}

type WhenPlayed = Extract<CardTrigger, { kind: 'whenPlayed' }>;
/** Whether a whenPlayed Ongoing fires when this card is played; the same match as the runtime's Ongoing bus. */
export function matchesWhenPlayed(trigger: WhenPlayed, card: Card): boolean {
  const named = [...(trigger.match.definitionId ? [trigger.match.definitionId] : []), ...(trigger.match.definitionIds ?? [])];
  return (!trigger.match.cardClass || card.cardClass === trigger.match.cardClass)
    && (!trigger.match.cardType || card.type === trigger.match.cardType)
    && (!named.length || named.includes(card.definitionId ?? card.id));
}

const nodeFactor = (trigger: Extract<CardTrigger, { kind: 'multiplyNode' }>) => trigger.random ? (trigger.rolled ?? (trigger.min + trigger.max) / 2) : trigger.min;

/** Approximate immediate Node-control swing when this card reveals beside these allies. */
export function lanePowerSwing(card: Card, allies: readonly Card[] = [], allyPower = 0): number {
  const effectsSwing = (effects: readonly AnyEffect[] | undefined) =>
    effectTotal(effects, 'changePower') - effectTotal(effects, 'changePower', true);
  const conditionalSwing = (card.ifs ?? []).reduce((sum, rule) => {
    const rate = ifMatchRate(rule);
    return sum + rate * effectsSwing(rule.then) + (1 - rate) * effectsSwing(rule.else);
  }, 0);
  const printed = Math.max(0, printedPower(card));
  const baseSwing = printed + effectsSwing(card.onReveal) + conditionalSwing;
  let swing = baseSwing;
  for (const ally of allies) {
    for (const trigger of ally.triggers ?? []) {
      if (trigger.kind === 'whenPlayed' && trigger.scope === 'thisNode' && trigger.actor !== 'opponent' && matchesWhenPlayed(trigger, card)) swing += effectsSwing(trigger.then);
      if (trigger.kind === 'multiplyNode') swing += Math.max(0, baseSwing) * (nodeFactor(trigger) - 1);
    }
    swing += ally.aura ?? 0;
  }
  for (const trigger of card.triggers ?? []) if (trigger.kind === 'multiplyNode') swing += Math.max(0, allyPower) * (nodeFactor(trigger) - 1);
  return swing + (card.aura ?? 0) * allies.length;
}

/**
 * Hand points for deploying `card` beside the seat's own `allies` at one Node (`allyPower` is their Power there): a
 * payoff onto its whenPlayed-at-this-Location host, Power onto own multiplyNode and aura cards, and the reverse when
 * `card` is the multiplier or aura.
 */
export function comboValue(card: Card, allies: readonly Card[], allyPower: number, profile: StrategyProfile): number {
  const w = profile.weights;
  const power = Math.max(0, printedPower(card));
  let value = 0;
  for (const ally of allies) {
    for (const trigger of ally.triggers ?? []) {
      if (trigger.kind === 'whenPlayed' && trigger.scope === 'thisNode' && trigger.actor !== 'opponent' && matchesWhenPlayed(trigger, card)) value += Math.max(0, listValue(trigger.then, w, NEUTRAL));
      if (trigger.kind === 'multiplyNode') value += w.power * power * (nodeFactor(trigger) - 1);
    }
    value += w.power * (ally.aura ?? 0);
  }
  for (const trigger of card.triggers ?? []) if (trigger.kind === 'multiplyNode') value += w.power * Math.max(0, allyPower) * (nodeFactor(trigger) - 1);
  return value + w.power * (card.aura ?? 0) * allies.length;
}

/** A Location's effect lists, as content and the runtime carry them. */
export type LocationRules = {
  effects?: readonly AnyEffect[]; ongoing?: readonly AnyEffect[]; onPlay?: readonly AnyEffect[];
  startTurn2?: readonly AnyEffect[]; startTurn3?: readonly AnyEffect[];
  conditions?: readonly { effects: readonly AnyEffect[] }[];
};
/**
 * What a Location is worth to one player in hand points: `win` if they hold the Node when its effects fire, `lose` if
 * the other player does (the mirror image), and `reveal` for each of their cards revealed there. `stake` is win − lose:
 * positive means contest it, negative means winning it hands the other player the bonus.
 */
export type LocationStakes = { win: number; lose: number; stake: number; reveal: number };

const locationSteps = new WeakMap<readonly AnyEffect[], EffectStep[]>();
const locationStepsOf = (effects: readonly AnyEffect[] | undefined, scope: 'location' | 'locationPlay'): EffectStep[] => {
  if (!effects?.length) return [];
  let steps = locationSteps.get(effects);
  if (!steps) locationSteps.set(effects, steps = migrateEffects(effects, scope));
  return steps;
};

/** The seat that acts on a Location's effects: the Node's winner, or the owner of the card revealed there. */
type Side = 'winner' | 'played';
/** Rewrites a Location step's targets from the acting seat; even-handed targets resolve to `even`. */
function fromSeat(step: EffectStep, side: Side, even: 'self' | 'opponent'): EffectStep {
  const mine: Who[] = side === 'winner' ? ['winner', 'self'] : ['played', 'self'];
  const theirs: Who[] = side === 'winner' ? ['loser', 'opponent'] : ['other', 'opponent'];
  const seat = (who: Who): Who => mine.includes(who) ? 'self' : theirs.includes(who) ? 'opponent' : even;
  const target = step.target && 'who' in step.target ? { ...step.target, who: seat(step.target.who) } : step.target;
  const option = (o: ChoiceOption) => ({ ...o, cost: o.cost?.map(item => fromSeat(item, side, even)), effects: o.effects.map(item => fromSeat(item, side, even)) });
  return { ...step, target, then: step.then?.map(item => fromSeat(item, side, even)), options: step.options?.map(option) } as EffectStep;
}

/** Effects on both sides, the trailing player or a random side are priced as the average of landing on either seat. */
const seatValue = (steps: readonly EffectStep[], side: Side, w: StrategyWeights, m: Multipliers) =>
  steps.reduce((sum, step) => sum + (effectValue(fromSeat(step, side, 'self'), w, m) + effectValue(fromSeat(step, side, 'opponent'), w, m)) / 2, 0);

/**
 * Prices a Location's rule with this profile's weights for a card deployed on `turn`. On collapse fires once at the end
 * of the Cycle; Ongoing fires at the start of each later turn for whoever leads the Node then; Start of turn 2/3 fires
 * once if that turn is still ahead; On reveal fires for the revealing card's owner. The winner acts on every effect
 * (it picks what a trash or discard takes), so effects are priced from its seat and losing is the mirror image.
 */
export function locationStakes(location: LocationRules, profile: StrategyProfile, context: StrategyContext, turn = 1): LocationStakes {
  const w = profile.weights, m = multipliers(profile, context);
  const timed: [EffectStep[], number][] = [
    [locationStepsOf(location.effects, 'location'), 1],
    [locationStepsOf(location.ongoing, 'location'), Math.max(0, 3 - turn)],
    [locationStepsOf(location.startTurn2, 'location'), turn < 2 ? 1 : 0],
    [locationStepsOf(location.startTurn3, 'location'), turn < 3 ? 1 : 0],
  ];
  // Condition rewards are seat-personal (once if met); price lightly as reveal-side value.
  const conditionValue = (location.conditions ?? []).reduce((sum, condition) => {
    const steps = migrateEffects(condition.effects, 'locationCondition');
    return sum + steps.reduce((total, step) => total + effectValue(step, w, m), 0) * 0.5;
  }, 0);
  const win = round2(timed.reduce((sum, [steps, times]) => sum + (times ? times * seatValue(steps, 'winner', w, m) : 0), 0));
  return { win, lose: round2(-win), stake: round2(2 * win), reveal: round2(seatValue(locationStepsOf(location.onPlay, 'locationPlay'), 'played', w, m) + conditionValue) };
}
const round2 = (value: number) => Math.round(value * 100) / 100 || 0;

/** One plain line on how a Location plays, for agents that read rules as text. */
export function locationRead(location: LocationRules, profile: StrategyProfile = DEFAULT_STRATEGY, context?: StrategyContext): string {
  const read = locationStakes(location, profile, context ?? { cycle: 8, finalCycle: DEFAULT_LAST_CYCLE, owned: [], ownServers: FULL_SERVERS, ownServersMax: FULL_SERVERS, enemyServers: FULL_SERVERS, enemyServersMax: FULL_SERVERS }, 1);
  const parts = [
    read.stake >= 0.5 ? `contest it: holding it is worth about ${read.stake} hand points more than losing it`
      : read.stake <= -0.5 ? `winning it hands the other player about ${-read.stake} hand points, so commit only what the Circuit count needs or concede it`
        : 'about even for both sides; it matters through which cards sit there',
    ...(Math.abs(read.reveal) >= 0.2 ? [`each card you reveal here ${read.reveal > 0 ? 'gains' : 'costs'} you about ${Math.abs(read.reveal)}`] : []),
  ];
  return parts.join('; ');
}

/**
 * Lower means the AI would rather lose it. Trashing removes a card for good, so positive VP cards
 * are protected; a discard keeps the card owned, so only its hand value matters. In Cycles 1-4 the
 * shared early economy overrides that for Basic Encryption and for Crypto. Junk Crypto (Shyte) is the first card out
 * once the deck's Crypto per hand holds without it, and is kept through the opener while it still funds the hand.
 */
export function keepValue(card: Card, profile: StrategyProfile, context: StrategyContext, permanent: boolean): number {
  const hand = handValue(card, profile, context) + (profile.cardBias[definition(card)] ?? 0);
  const id = definition(card);
  if (permanent && isJunkCrypto(card, profile, context)) {
    if (incomeHoldsWithout(card, context.owned, profile, context)) return 0.5;
    if (earlyEconomy(context.cycle)) return 40;
  }
  if (permanent && earlyEconomy(context.cycle)) {
    if (EARLY_JUNK_VP.has(id)) return -20;
    if (card.type === 'Crypto') return 45 + cryptoPayout(card, context);
  }
  if (card.type === 'VP' && permanent) return (card.vp ?? 0) > 0 ? 50 + (card.vp ?? 0) : -10;
  return hand;
}

/** Below this keep value a card is deck clutter whatever the deck holds (Shyte-Coin, Glitch). */
export const JUNK_KEEP_VALUE = 1.5;
/** Thinning never takes a deck below this many cards, junk aside. */
export const MIN_THIN_DECK = 8;

/**
 * Which of the controller's own `candidates` to trash, weakest first, up to `limit`. Junk always goes. In Cycles 1-4
 * Basic Encryption goes first, then junk Crypto (Shyte) one card at a time while the deck's Crypto per hand holds
 * without it. After the opener, cards go when they fall below the purchase bar, while the deck keeps MIN_THIN_DECK cards
 * and Crypto stays until the rest of the deck still meets `handCryptoTarget`.
 */
export function thinningPicks(candidates: readonly Card[], profile: StrategyProfile, context: StrategyContext, limit: number): Card[] {
  let owned = [...context.owned];
  const value = (card: Card) => keepValue(card, profile, { ...context, owned }, true);
  const picks: Card[] = [];
  for (const card of [...candidates].sort((a, b) => value(a) - value(b))) {
    if (picks.length >= limit) break;
    const rest = owned.filter(item => item.id !== card.id);
    const id = definition(card);
    if (earlyEconomy(context.cycle) && card.type === 'Crypto') {
      if (!isJunkCrypto(card, profile, context) || !incomeHoldsWithout(card, owned, profile, context)) continue;
    } else if (card.type === 'Crypto' && !isJunkCrypto(card, profile, context) && cryptoPerHand(rest, context) < profile.handCryptoTarget) {
      // Keep Crypto worth keeping (not Shyte) that still funds the hand target, even when endgame econ makes it look like junk.
      continue;
    }
    if (value(card) >= JUNK_KEEP_VALUE) {
      if (rest.length < MIN_THIN_DECK) break;
      if (earlyEconomy(context.cycle) && EARLY_JUNK_VP.has(id)) {
        picks.push(card);
        owned = rest;
        continue;
      }
      const average = rest.length ? rest.reduce((sum, item) => sum + handValue(item, profile, context), 0) / rest.length : 0;
      if (value(card) >= profile.dilution * average) break;
    }
    picks.push(card);
    owned = rest;
  }
  return picks;
}

/** Cards a deck shows per Cycle: the five-card deal plus mid-Cycle and effect draws. */
const DRAWS_PER_CYCLE = 7;

/** Times `card` should still be drawn before the game ends, from Cycles left and how often a deck this size cycles. */
function futureDraws(context: StrategyContext, deckSize: number): number {
  const cyclesLeft = Math.max(0, context.finalCycle - context.cycle) + 0.5;
  return cyclesLeft * Math.min(1, DRAWS_PER_CYCLE / Math.max(1, deckSize));
}

/**
 * Which of the controller's own `candidates` to destroy or trash when each card removed pays `reward` hand points
 * (the step's follow-up, e.g. +2 Crypto). Junk (Glitch, negative VP, Shyte, early Basic Encryption) always goes: it
 * thins the deck and, for a Glitch, takes its -VP off the score. Positive VP stays. Anything else goes only when what
 * it would still earn on its remaining draws is under the reward plus the thinning. A Crypto card is weighed in Crypto:
 * what it still pays before the game ends against `rewardCrypto`, so it is cashed in late, when few draws remain, kept
 * while it still funds the Drafts, and never in the final Cycle, when no Draft is left to spend on. Empty means decline.
 */
export function rewardedRemovalPicks(candidates: readonly Card[], profile: StrategyProfile, context: StrategyContext, limit: number, reward: number, rewardCrypto = 0): Card[] {
  const m = multipliers(profile, context);
  let owned = [...context.owned];
  const picks: Card[] = [];
  const keep = (card: Card) => keepValue(card, profile, { ...context, owned }, true);
  for (const card of [...candidates].sort((a, b) => keep(a) - keep(b))) {
    if (picks.length >= limit) break;
    const rest = owned.filter(item => item.id !== card.id);
    const junk = keep(card) < JUNK_KEEP_VALUE || (earlyEconomy(context.cycle) && EARLY_JUNK_VP.has(definition(card)));
    if (!junk) {
      if (card.type === 'VP' && (card.vp ?? 0) > 0) continue;
      if (rest.length < MIN_THIN_DECK) continue;
      const average = rest.length ? rest.reduce((sum, item) => sum + handValue(item, profile, context), 0) / rest.length : 0;
      const play = handValue(card, profile, context);
      const below = play < average;
      const draws = futureDraws(context, owned.length);
      if (card.type === 'Crypto') {
        if (context.cycle >= context.finalCycle) continue;
        if (earlyEconomy(context.cycle) && !incomeHoldsWithout(card, owned, profile, context)) continue;
        if (cryptoPerDraw(card, context) * draws >= rewardCrypto + (below ? 0.5 : 0)) continue;
      } else if (Math.max(0, play) * draws >= reward + (below ? profile.weights.thin * m.econ * 0.5 : 0)) continue;
    }
    picks.push(card);
    owned = rest;
  }
  return picks;
}
