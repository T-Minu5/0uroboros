import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { diffSelfPlayRules, sanitizeSelfPlayRules, selfPlayRulesHash, type RuleChange, type SelfPlayRules } from '@0uroboros/engine/ai/selfPlay';
import type { MatchReport } from '@0uroboros/engine/runtime';
import { DEFAULT_LAST_CYCLE } from '@0uroboros/engine/game';
import {
  BLOWOUT_MARGIN, CLOSE_MARGIN, diagnoseCycle16Stall, gameMetrics, isGameEnder, SERVER_INTEGRITY, stallRates, TARGET_BOTH_DESTROYED_RATE, TARGET_CYCLE16_MAX_RATE,
  TARGET_DESTRUCTION_END_RATE_MAX, TARGET_DESTRUCTION_END_RATE_MIN, type StallBucket, type StallDiagnosis, type StallRates, type TopDrainer,
} from './ecoMetrics';

/**
 * League epochs: one ruleset, played until the designer changes it. Starting an epoch saves the new
 * rules (usually with an Elo wipe) and records what changed; every valid league game under it adds
 * to a running tally, so Eco-Strat can compare the target metrics before and after each change.
 */

export type EpochTally = {
  games: number; decisive: number; seat0Wins: number;
  destructionEnds: number; cycle16Ends: number; cycles: number; margin: number; blowouts: number; bothDestroyed: number;
  /** Scheduled-limit aliases and metrics. Legacy cycle16 fields remain readable. */
  scheduledLimitEnds?: number; scheduledStalls?: number; closeGames?: number;
  /** Decisive games where a seat led on VP at Cycle 8, and how many of those the Cycle 8 leader won. */
  leaderAt8: number; leaderAt8Won: number;
  /** Winners that came back from 5+ VP down. */
  comebacks: number;
  circuitClaims: number;
  /** Cycle-16 stall signals (sums across games; see stallFromTally). Older tallies may omit these. */
  cycle16MarketVp?: number; cycle16Restore?: number; cycle16Drain?: number;
  destructionMarketVp?: number; destructionRestore?: number; destructionDrain?: number;
  /** Games in which at least one game-ender was bought / offered. */
  cycle16EnderBuys?: number; cycle16EnderOffers?: number;
  destructionEnderBuys?: number; destructionEnderOffers?: number;
  /** Wallet at each Draft, summed over seats: index 0 is Cycle 1. `walletSamples` counts the seats behind each sum. */
  walletByCycle?: number[]; walletSamples?: number[];
  /** End-of-game VP by source, summed over seats; `vpSamples` counts the seats. Absent before these were tracked. */
  cardVp?: number; locationVp?: number; circuitVp?: number; vpSamples?: number;
  /** Per League agent, summed over the seats it played; `agentGames` counts the games recorded with seats. */
  agents?: Record<string, AgentTally>; agentGames?: number;
  /** Per-Cycle stall sums for each ending, from one consistent set of games. Absent before they were tracked. */
  cycle16Rates?: RateSums; destructionRates?: RateSums;
  scheduledLimitRates?: RateSums;
  /** Each Cycle-16 game's highest-Drain seat; `short` counts games where it dealt less than both Servers' integrity. */
  cycle16TopDrainer?: { games: number; drain: number; victimRestore: number; short: number };
  scheduledLimitTopDrainer?: { games: number; drain: number; victimRestore: number; short: number };
  /** Drain dealt in each Cycle, summed over seats: index 0 is Cycle 1. `drainSamples` counts the seats that reached each Cycle. */
  drainByCycle?: number[]; drainSamples?: number[];
  /** Games tracked for kills; how many had a first (and a second) Server kill, and the summed Cycle it happened in. */
  kills?: { games: number; first: number; firstCycles: number; second: number; secondCycles: number };
  /** Number of opponent Server kills on each Cycle; keys are Cycle numbers. */
  killByCycle?: Record<string, number>;
};
type RateSums = { games: number; cycles: number; drain: number; restore: number; marketVp: number };
/** Sums for one agent's seats; divide by `seats` (or `cycles` for Crypto) for averages. */
export type AgentTally = {
  seats: number; cycles: number;
  locationVp: number; cardVp: number; effectVp: number;
  /** Crypto in the Wallet as each Draft opened, and Crypto paid for Draft buys. */
  banked: number; spent: number;
  /** Cards of each class in the final deck. */
  deck: Record<DeckClass, number>;
  /** Crypto cards, VP cards and all cards in the final deck, over `deckSeats` seats. Absent before they were tracked. */
  crypto?: number; vpCards?: number; deckSize?: number; deckSeats?: number;
};
export const DECK_CLASSES = ['Action', 'Utility', 'Hacker', 'Attack', 'Horror'] as const;
export type DeckClass = typeof DECK_CLASSES[number];
const emptyAgentTally = (): AgentTally => ({ seats: 0, cycles: 0, locationVp: 0, cardVp: 0, effectVp: 0, banked: 0, spent: 0, deck: { Action: 0, Utility: 0, Hacker: 0, Attack: 0, Horror: 0 }, crypto: 0, vpCards: 0, deckSize: 0, deckSeats: 0 });

function addAgents(tally: EpochTally, report: MatchReport, seats: readonly [string, string]) {
  const agents = tally.agents ??= {};
  tally.agentGames = (tally.agentGames ?? 0) + 1;
  seats.forEach((agent, seat) => {
    const entry = agents[agent] ??= emptyAgentTally();
    entry.seats++;
    for (const record of report.cycles) { entry.banked += record.wallet[seat]; entry.cycles++; }
    for (const purchase of report.purchases) if (purchase.owner === seat) entry.spent += Math.max(0, purchase.cost);
    const score = report.finalScore?.[seat];
    if (!score) return;
    entry.locationVp += score.locationVP; entry.cardVp += score.cardVP; entry.effectVp += score.effectVP;
    for (const card of score.ownedDeck) if (card.cardClass && (DECK_CLASSES as readonly string[]).includes(card.cardClass)) entry.deck[card.cardClass as DeckClass]++;
    entry.crypto = (entry.crypto ?? 0) + score.ownedDeck.filter(card => card.type === 'Crypto').length;
    entry.vpCards = (entry.vpCards ?? 0) + score.ownedDeck.filter(card => card.type === 'VP').length;
    entry.deckSize = (entry.deckSize ?? 0) + score.ownedDeck.length;
    entry.deckSeats = (entry.deckSeats ?? 0) + 1;
  });
}
export type EpochStanding = { agent: string; elo: number | null; games: number; wins: number; losses: number; ties: number };
export type Epoch = {
  id: number; startedAt: string; rules: SelfPlayRules; rulesHash: string;
  /** Changes from the previous epoch's rules; empty for the first epoch or a plain Elo wipe. */
  changes: RuleChange[];
  eloWiped: boolean; note?: string;
  runs: number; tally: EpochTally;
  /** Elo table when the last run under this epoch finished. */
  standings: EpochStanding[] | null;
  /** Eco-Strat's rules-delta report on this epoch, once written. */
  reportId?: string | null;
  /**
   * The content its games were played on: `first` is stamped with the first game recorded under it (`afterGames` > 0 when
   * the stamp came late, on epochs older than fingerprints), `last` is the latest. Absent until a game is recorded.
   */
  content?: { first: ContentFingerprint; last: ContentFingerprint; afterGames: number };
  /** Content saved while the epoch was running, so its games mix two card pools. */
  contentChanges?: ContentChange[];
};
type Store = { schema: 1; epochs: Epoch[] };

/** Content as the League played it: the saved revision, one hash per enabled card, and the Draft cost rules. */
export type ContentFingerprint = { revision: number | null; cards: { id: string; name: string; hash: string }[]; other: string; draftCost: string };
export type ContentChange = {
  at: string; afterGames: number; fromRevision: number | null; toRevision: number | null;
  added: string[]; removed: string[]; edited: string[]; otherChanged: boolean; draftCostChanged: { from: string; to: string } | null;
};

const shortHash = (value: unknown) => createHash('sha1').update(JSON.stringify(value, (key, item) => key === 'art' ? undefined : item)).digest('hex').slice(0, 12);
/** Opponent profiles are AI strategy and art is cosmetic, so neither counts as a content change. */
export function contentFingerprint(revision: number | null, document: unknown, draftCost: string): ContentFingerprint {
  const { cards = [], opponents: _opponents, ...other } = (document ?? {}) as { cards?: { id: string; definitionId?: string; name?: string; enabled?: boolean }[]; opponents?: unknown };
  return {
    revision,
    cards: cards.filter(card => card.enabled !== false).map(card => ({ id: card.definitionId ?? card.id, name: card.name ?? card.id, hash: shortHash(card) })),
    other: shortHash(other),
    draftCost,
  };
}

/** What changed from `before` to `after`, by card name; null when nothing did. */
export function diffContent(before: ContentFingerprint, after: ContentFingerprint, at: string, afterGames: number): ContentChange | null {
  const was = new Map(before.cards.map(card => [card.id, card])), now = new Map(after.cards.map(card => [card.id, card]));
  const added = after.cards.filter(card => !was.has(card.id)).map(card => card.name);
  const removed = before.cards.filter(card => !now.has(card.id)).map(card => card.name);
  const edited = after.cards.filter(card => was.has(card.id) && was.get(card.id)!.hash !== card.hash).map(card => card.name);
  const otherChanged = before.other !== after.other;
  const draftCostChanged = before.draftCost !== after.draftCost ? { from: before.draftCost, to: after.draftCost } : null;
  if (!added.length && !removed.length && !edited.length && !otherChanged && !draftCostChanged) return null;
  return { at, afterGames, fromRevision: before.revision, toRevision: after.revision, added, removed, edited, otherChanged, draftCostChanged };
}

/** Content changes between two epochs: from the end of `before` to the start of `after`, then any saved during `after`. Null when unrecorded. */
export function contentBetween(before: Pick<Epoch, 'content'>, after: Pick<Epoch, 'content' | 'contentChanges' | 'startedAt'>): { between: ContentChange | null; during: ContentChange[] } | null {
  if (!before.content || !after.content) return null;
  return { between: diffContent(before.content.last, after.content.first, after.startedAt, 0), during: after.contentChanges ?? [] };
}

export type MetricTarget = { kind: 'band'; min: number; max: number } | { kind: 'min'; min: number } | { kind: 'max'; max: number } | { kind: 'lower' } | { kind: 'higher' } | { kind: 'info' };
export type EpochMetric = { id: string; label: string; unit: 'rate' | 'number'; target: MetricTarget; targetLabel: string };
export type MetricRow = EpochMetric & { before: number | null; after: number | null; verdict: 'closer' | 'further' | 'same' | 'n/a' };

const ratio = (hits: number, total: number) => total ? hits / total : null;
/** The metrics the designer balances toward, with the targets Eco-Strat uses in its reports. */
export const EPOCH_METRICS: (EpochMetric & { value: (tally: EpochTally) => number | null })[] = [
  { id: 'destructionEnds', label: 'Games ended by Server destruction', unit: 'rate', target: { kind: 'band', min: TARGET_DESTRUCTION_END_RATE_MIN, max: TARGET_DESTRUCTION_END_RATE_MAX }, targetLabel: `${Math.round(TARGET_DESTRUCTION_END_RATE_MIN * 100)}–${Math.round(TARGET_DESTRUCTION_END_RATE_MAX * 100)}%`, value: t => ratio(t.destructionEnds, t.games) },
  { id: 'cycle16Ends', label: 'Games that reached the scheduled Cycle limit', unit: 'rate', target: { kind: 'max', max: TARGET_CYCLE16_MAX_RATE }, targetLabel: `at most ${Math.round(TARGET_CYCLE16_MAX_RATE * 100)}%`, value: t => ratio(t.cycle16Ends, t.games) },
  { id: 'bothDestroyed', label: 'Both players destroyed a Server', unit: 'rate', target: { kind: 'min', min: TARGET_BOTH_DESTROYED_RATE }, targetLabel: `over ${Math.round(TARGET_BOTH_DESTROYED_RATE * 100)}%`, value: t => ratio(t.bothDestroyed, t.games) },
  { id: 'leaderAt8Wins', label: 'Cycle 8 VP leader went on to win', unit: 'rate', target: { kind: 'lower' }, targetLabel: 'lower means less snowball', value: t => ratio(t.leaderAt8Won, t.leaderAt8) },
  { id: 'comebacks', label: 'Winner came back from 5+ VP down', unit: 'rate', target: { kind: 'higher' }, targetLabel: 'higher means more comebacks', value: t => ratio(t.comebacks, t.decisive) },
  { id: 'blowouts', label: `Blowouts (margin over ${BLOWOUT_MARGIN} VP)`, unit: 'rate', target: { kind: 'lower' }, targetLabel: 'lower', value: t => ratio(t.blowouts, t.games) },
  { id: 'seat0Wins', label: 'First seat win rate', unit: 'rate', target: { kind: 'band', min: 0.45, max: 0.55 }, targetLabel: '45–55%', value: t => ratio(t.seat0Wins, t.decisive) },
  { id: 'cycles', label: 'Average game length (Cycles)', unit: 'number', target: { kind: 'band', min: 11, max: 14 }, targetLabel: 'Cycles 11–14', value: t => t.games ? t.cycles / t.games : null },
  { id: 'margin', label: 'Average VP margin', unit: 'number', target: { kind: 'info' }, targetLabel: 'for reference', value: t => t.games ? t.margin / t.games : null },
  { id: 'circuitClaims', label: 'Circuit rewards claimed per game', unit: 'number', target: { kind: 'info' }, targetLabel: 'for reference', value: t => t.games ? t.circuitClaims / t.games : null },
  { id: 'avgWallet', label: 'Average Wallet at the Draft (per player, per Cycle)', unit: 'number', target: { kind: 'info' }, targetLabel: 'for reference', value: t => averageWallet(t) },
  { id: 'cardVp', label: 'Average VP from cards (per player)', unit: 'number', target: { kind: 'info' }, targetLabel: 'for reference', value: t => t.vpSamples ? (t.cardVp ?? 0) / t.vpSamples : null },
  { id: 'locationVp', label: 'Average VP from Location wins (per player)', unit: 'number', target: { kind: 'info' }, targetLabel: 'for reference', value: t => t.vpSamples ? (t.locationVp ?? 0) / t.vpSamples : null },
  { id: 'firstKillCycle', label: 'Average Cycle of first Server kill', unit: 'number', target: { kind: 'info' }, targetLabel: 'for reference', value: t => t.kills?.first ? t.kills.firstCycles / t.kills.first : null },
  { id: 'earlyDrain', label: 'Drain per player per Cycle in Cycles 1–8', unit: 'number', target: { kind: 'info' }, targetLabel: 'for reference', value: t => drainPerCycle(t, 1, 8) },
];

/** Average Drain per player per Cycle over Cycles `from`–`to`; null before Drain was tracked by Cycle. */
export function drainPerCycle(tally: Pick<EpochTally, 'drainByCycle' | 'drainSamples'>, from = 1, to = Infinity): number | null {
  let drain = 0, samples = 0;
  (tally.drainByCycle ?? []).forEach((value, index) => { if (index + 1 >= from && index + 1 <= to) { drain += value; samples += tally.drainSamples?.[index] ?? 0; } });
  return samples ? drain / samples : null;
}

/** Average Wallet per player per Cycle, one entry per Cycle (null where no game reached it). */
export function walletByCycle(tally: Pick<EpochTally, 'walletByCycle' | 'walletSamples'>): (number | null)[] {
  return (tally.walletByCycle ?? []).map((sum, index) => tally.walletSamples?.[index] ? sum / tally.walletSamples[index] : null);
}
function averageWallet(tally: EpochTally): number | null {
  const samples = (tally.walletSamples ?? []).reduce((sum, count) => sum + count, 0);
  return samples ? (tally.walletByCycle ?? []).reduce((sum, value) => sum + value, 0) / samples : null;
}

/** How far a value sits from its target; 0 means on target. Null for reference-only metrics. */
export function targetDistance(target: MetricTarget, value: number): number | null {
  switch (target.kind) {
    case 'band': return value < target.min ? target.min - value : value > target.max ? value - target.max : 0;
    case 'min': return Math.max(0, target.min - value);
    case 'max': return Math.max(0, value - target.max);
    case 'lower': return value;
    case 'higher': return -value;
    default: return null;
  }
}

export const emptyTally = (): EpochTally => ({
  games: 0, decisive: 0, seat0Wins: 0, destructionEnds: 0, cycle16Ends: 0, cycles: 0, margin: 0, blowouts: 0, bothDestroyed: 0,
  scheduledLimitEnds: 0, scheduledStalls: 0, closeGames: 0,
  leaderAt8: 0, leaderAt8Won: 0, comebacks: 0, circuitClaims: 0,
  cycle16MarketVp: 0, cycle16Restore: 0, cycle16Drain: 0,
  destructionMarketVp: 0, destructionRestore: 0, destructionDrain: 0,
  cycle16EnderBuys: 0, cycle16EnderOffers: 0, destructionEnderBuys: 0, destructionEnderOffers: 0,
  walletByCycle: [], walletSamples: [], cardVp: 0, locationVp: 0, circuitVp: 0, vpSamples: 0,
  cycle16Rates: emptyRates(), scheduledLimitRates: emptyRates(), destructionRates: emptyRates(), cycle16TopDrainer: { games: 0, drain: 0, victimRestore: 0, short: 0 }, scheduledLimitTopDrainer: { games: 0, drain: 0, victimRestore: 0, short: 0 },
  drainByCycle: [], drainSamples: [], kills: { games: 0, first: 0, firstCycles: 0, second: 0, secondCycles: 0 }, killByCycle: {},
});
const emptyRates = (): RateSums => ({ games: 0, cycles: 0, drain: 0, restore: 0, marketVp: 0 });

function addDrainAndKills(tally: EpochTally, report: MatchReport, m: ReturnType<typeof gameMetrics>) {
  const drain = tally.drainByCycle ??= [], samples = tally.drainSamples ??= [];
  const rows = report.telemetry?.perCycle ?? [];
  for (let cycle = 1; cycle <= m.cycles; cycle++) {
    while (drain.length < cycle) { drain.push(0); samples.push(0); }
    const row = rows.find(item => item.cycle === cycle);
    drain[cycle - 1] += row ? row.drain[0] + row.drain[1] : 0;
    samples[cycle - 1] += 2;
  }
  const kills = tally.kills ??= { games: 0, first: 0, firstCycles: 0, second: 0, secondCycles: 0 };
  const cycles = m.destructions.filter(item => item.victim !== item.by).map(item => item.cycle).sort((a, b) => a - b);
  const histogram = tally.killByCycle ??= {};
  for (const cycle of cycles) histogram[String(cycle)] = (histogram[String(cycle)] ?? 0) + 1;
  kills.games++;
  if (cycles.length > 0) { kills.first++; kills.firstCycles += cycles[0]; }
  if (cycles.length > 1) { kills.second++; kills.secondCycles += cycles[1]; }
}

function addEconomy(tally: EpochTally, report: MatchReport) {
  const wallets = tally.walletByCycle ??= [], samples = tally.walletSamples ??= [];
  for (const record of report.cycles) {
    const index = record.cycle - 1;
    if (index < 0) continue;
    while (wallets.length <= index) { wallets.push(0); samples.push(0); }
    wallets[index] += record.wallet[0] + record.wallet[1];
    samples[index] += 2;
  }
  if (!report.finalScore) return;
  for (const score of report.finalScore) {
    tally.cardVp = (tally.cardVp ?? 0) + score.cardVP;
    tally.locationVp = (tally.locationVp ?? 0) + score.locationVP;
    tally.circuitVp = (tally.circuitVp ?? 0) + score.circuitVP;
    tally.vpSamples = (tally.vpSamples ?? 0) + 1;
  }
}

function enderPresence(report: MatchReport) {
  let offered = false;
  for (const cycle of report.cycles) for (const pile of cycle.market ?? []) {
    if (isGameEnder(pile.id, pile.name)) { offered = true; break; }
  }
  const bought = report.purchases.some(item => isGameEnder(item.definitionId, item.name));
  return { offered, bought };
}

export function addToTally(tally: EpochTally, report: MatchReport, seats?: readonly [string, string]) {
  const m = gameMetrics(report);
  tally.games++;
  addEconomy(tally, report);
  if (seats) addAgents(tally, report, seats);
  tally.cycles += m.cycles; tally.margin += m.vpMargin; tally.circuitClaims += m.circuitClaims[0] + m.circuitClaims[1];
  if (m.endedBy === 'destruction') tally.destructionEnds++;
  if (m.endedBy === 'cycleLimit') {
    tally.cycle16Ends++;
    tally.scheduledLimitEnds = (tally.scheduledLimitEnds ?? 0) + 1;
    tally.scheduledStalls = (tally.scheduledStalls ?? 0) + 1;
  }
  if (m.vpMargin <= CLOSE_MARGIN) tally.closeGames = (tally.closeGames ?? 0) + 1;
  if (m.vpMargin > BLOWOUT_MARGIN) tally.blowouts++;
  if (m.destructionVP[0] > 0 && m.destructionVP[1] > 0) tally.bothDestroyed++;
  const marketVp = m.marketVp[0] + m.marketVp[1];
  const restore = m.restore[0] + m.restore[1];
  const drain = m.drain[0] + m.drain[1];
  const enders = enderPresence(report);
  addDrainAndKills(tally, report, m);
  if (m.endedBy === 'cycleLimit' || m.endedBy === 'destruction') {
    const sums = m.endedBy === 'cycleLimit' ? tally.scheduledLimitRates ?? tally.cycle16Rates ?? emptyRates() : tally.destructionRates ??= emptyRates();
    if (m.endedBy === 'cycleLimit') { tally.scheduledLimitRates = sums; tally.cycle16Rates = sums; }
    sums.games++; sums.cycles += m.cycles; sums.drain += drain; sums.restore += restore; sums.marketVp += marketVp;
  }
  if (m.endedBy === 'cycleLimit') {
    const top = m.drain[1] > m.drain[0] ? 1 : 0;
    const drainer = tally.scheduledLimitTopDrainer ?? tally.cycle16TopDrainer ?? { games: 0, drain: 0, victimRestore: 0, short: 0 };
    tally.scheduledLimitTopDrainer = drainer; tally.cycle16TopDrainer = drainer;
    drainer.games++; drainer.drain += m.drain[top]; drainer.victimRestore += m.restore[1 - top];
    const configuredIntegrity = report.serverPower ? report.serverPower.primary + report.serverPower.backup : SERVER_INTEGRITY;
    if (m.drain[top] < configuredIntegrity) drainer.short++;
    tally.cycle16MarketVp = (tally.cycle16MarketVp ?? 0) + marketVp;
    tally.cycle16Restore = (tally.cycle16Restore ?? 0) + restore;
    tally.cycle16Drain = (tally.cycle16Drain ?? 0) + drain;
    if (enders.bought) tally.cycle16EnderBuys = (tally.cycle16EnderBuys ?? 0) + 1;
    if (enders.offered) tally.cycle16EnderOffers = (tally.cycle16EnderOffers ?? 0) + 1;
  } else if (m.endedBy === 'destruction') {
    tally.destructionMarketVp = (tally.destructionMarketVp ?? 0) + marketVp;
    tally.destructionRestore = (tally.destructionRestore ?? 0) + restore;
    tally.destructionDrain = (tally.destructionDrain ?? 0) + drain;
    if (enders.bought) tally.destructionEnderBuys = (tally.destructionEnderBuys ?? 0) + 1;
    if (enders.offered) tally.destructionEnderOffers = (tally.destructionEnderOffers ?? 0) + 1;
  }
  if (m.winner === null) return;
  tally.decisive++;
  if (m.winner === 0) tally.seat0Wins++;
  if (m.winnerMaxDeficit >= 5) tally.comebacks++;
  const leader = m.vpLeaderAt['8'];
  if (leader !== null) { tally.leaderAt8++; if (leader === m.winner) tally.leaderAt8Won++; }
}

export type StallSummary = {
  games: number; avgMarketVpPerSeat: number; avgRestorePerSeat: number; avgDrainPerSeat: number; restoreToDrain: number;
  anyBoughtShare: number | null; anyOfferedShare: number | null;
  rates: StallRates; topDrainer: TopDrainer | null;
};

/**
 * Compact Cycle-16 stall summary from an epoch tally (for Eco epoch reports). Older tallies lack the per-Cycle sums: a
 * Cycle-16 game always lasts 16 Cycles, and destruction games get the remaining Cycles when every game ended one of the two ways.
 */
export function stallFromTally(tally: EpochTally, integrity = SERVER_INTEGRITY, lastCycle = DEFAULT_LAST_CYCLE): {
  cycle16: StallSummary; destruction: StallSummary; integrity: number; diagnosis: StallDiagnosis; note: string;
} {
  const legacyDestructionCycles = tally.destructionEnds + tally.cycle16Ends === tally.games ? tally.cycles - lastCycle * tally.cycle16Ends : null;
  const rates = (sums: RateSums | undefined, games: number, cycles: number | null, drain: number, restore: number, marketVp: number) => sums?.games
    ? stallRates(sums.games, sums.cycles, sums.drain, sums.restore, sums.marketVp)
    : stallRates(games, cycles, drain, restore, marketVp);
  const bucket = (games: number, marketVp: number, restore: number, drain: number, buys: number, offers: number, perCycle: StallRates, topDrainer: TopDrainer | null): StallSummary & StallBucket => ({
    games,
    avgMarketVpPerSeat: games ? Number(((marketVp / games) / 2).toFixed(2)) : 0,
    avgRestorePerSeat: games ? Number(((restore / games) / 2).toFixed(2)) : 0,
    avgDrainPerSeat: games ? Number(((drain / games) / 2).toFixed(2)) : 0,
    restoreToDrain: drain ? Number((restore / drain).toFixed(2)) : 0,
    anyBoughtShare: games ? Number((buys / games).toFixed(2)) : null,
    anyOfferedShare: games ? Number((offers / games).toFixed(2)) : null,
    rates: perCycle, topDrainer,
    gameEnders: { anyOfferedShare: games ? Number((offers / games).toFixed(2)) : null, anyAffordableShare: null, anyBoughtShare: games ? Number((buys / games).toFixed(2)) : null },
  });
  const top = tally.cycle16TopDrainer;
  const cycle16 = bucket(
    tally.cycle16Ends,
    tally.cycle16MarketVp ?? 0, tally.cycle16Restore ?? 0, tally.cycle16Drain ?? 0,
    tally.cycle16EnderBuys ?? 0, tally.cycle16EnderOffers ?? 0,
    rates(tally.cycle16Rates, tally.cycle16Ends, lastCycle * tally.cycle16Ends, tally.cycle16Drain ?? 0, tally.cycle16Restore ?? 0, tally.cycle16MarketVp ?? 0),
    top?.games ? { avgDrain: Math.round(top.drain / top.games), avgVictimRestore: Math.round(top.victimRestore / top.games), shortShare: Number((top.short / top.games).toFixed(2)) } : null,
  );
  const destruction = bucket(
    tally.destructionEnds,
    tally.destructionMarketVp ?? 0, tally.destructionRestore ?? 0, tally.destructionDrain ?? 0,
    tally.destructionEnderBuys ?? 0, tally.destructionEnderOffers ?? 0,
    rates(tally.destructionRates, tally.destructionEnds, legacyDestructionCycles, tally.destructionDrain ?? 0, tally.destructionRestore ?? 0, tally.destructionMarketVp ?? 0),
    null,
  );
  const { diagnosis, note } = diagnoseCycle16Stall(cycle16, destruction, integrity);
  const strip = ({ gameEnders: _gameEnders, ...summary }: StallSummary & StallBucket): StallSummary => summary;
  return { cycle16: strip(cycle16), destruction: strip(destruction), integrity, diagnosis, note };
}

/** Below this many valid games an epoch is too small to call a change closer or further. */
export const MIN_COMPARABLE_GAMES = 8;
export function compareTallies(before: EpochTally | null, after: EpochTally): MetricRow[] {
  const comparable = !!before && before.games >= MIN_COMPARABLE_GAMES && after.games >= MIN_COMPARABLE_GAMES;
  return EPOCH_METRICS.map(({ value, ...metric }) => {
    const [b, a] = [before ? value(before) : null, value(after)];
    let verdict: MetricRow['verdict'] = 'n/a';
    if (comparable && a !== null && b !== null) {
      const [db, da] = [targetDistance(metric.target, b), targetDistance(metric.target, a)];
      if (db !== null && da !== null) verdict = Math.abs(da - db) < (metric.unit === 'rate' ? 0.02 : 0.2) ? 'same' : da < db ? 'closer' : 'further';
    }
    return { ...metric, before: b, after: a, verdict };
  });
}

export function createEpochStore(file: string, initialRules: () => SelfPlayRules, now: () => string = () => new Date().toISOString()) {
  let store: Store | null = null;
  let dirty = 0;
  let pending: ContentFingerprint | null = null;

  async function load(): Promise<Store> {
    if (store) return store;
    try {
      const saved = JSON.parse(await readFile(file, 'utf8')) as Store;
      if (saved?.schema === 1 && Array.isArray(saved.epochs) && saved.epochs.length) {
        // Fill rules introduced after an epoch was recorded without rewriting its historical hash or diff.
        store = { ...saved, epochs: saved.epochs.map(epoch => ({ ...epoch, rules: sanitizeSelfPlayRules(epoch.rules) })) };
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (!store) {
      const rules = sanitizeSelfPlayRules(initialRules());
      store = { schema: 1, epochs: [{ id: 1, startedAt: now(), rules, rulesHash: selfPlayRulesHash(rules), changes: [], eloWiped: false, runs: 0, tally: emptyTally(), standings: null }] };
      await save();
    }
    return store;
  }
  async function save() {
    if (!store) return;
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(temp, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
    await rename(temp, file);
    dirty = 0;
  }
  const currentOf = (value: Store) => value.epochs.at(-1)!;

  return {
    file,
    load,
    async current() { return currentOf(await load()); },
    async list() { return [...(await load()).epochs]; },
    /** Starts a new epoch under `rules`; the caller wipes Elo. */
    async begin(rules: SelfPlayRules, options: { eloWiped: boolean; note?: string }): Promise<Epoch> {
      const value = await load();
      const previous = currentOf(value);
      const clean = sanitizeSelfPlayRules(rules);
      const epoch: Epoch = {
        id: previous.id + 1, startedAt: now(), rules: clean, rulesHash: selfPlayRulesHash(clean), changes: diffSelfPlayRules(previous.rules, clean),
        eloWiped: options.eloWiped, ...(options.note ? { note: options.note.slice(0, 280) } : {}), runs: 0, tally: emptyTally(), standings: null,
      };
      value.epochs.push(epoch);
      await save();
      return epoch;
    },
    /** The content a run is about to play; stamped on the epoch with that run's first recorded game. */
    noteContent(fingerprint: ContentFingerprint) { pending = fingerprint; },
    /** Counts one valid game under the current epoch; flushed to disk every few games and at run end. */
    async recordGame(report: MatchReport, seats?: readonly [string, string]) {
      const value = await load();
      const epoch = currentOf(value);
      const stamped = !!pending;
      if (pending) {
        if (!epoch.content) epoch.content = { first: pending, last: pending, afterGames: epoch.tally.games };
        else {
          const change = diffContent(epoch.content.last, pending, now(), epoch.tally.games);
          if (change) { (epoch.contentChanges ??= []).push(change); epoch.content.last = pending; }
        }
        pending = null;
      }
      addToTally(epoch.tally, report, seats);
      if (++dirty >= 20 || stamped) await save();
    },
    async finishRun(standings: EpochStanding[]) {
      const value = await load();
      const epoch = currentOf(value);
      epoch.runs++;
      epoch.standings = standings;
      await save();
      return epoch;
    },
    async setReport(epochId: number, reportId: string) {
      const value = await load();
      const epoch = value.epochs.find(item => item.id === epochId);
      if (!epoch) return;
      epoch.reportId = reportId;
      await save();
    },
    /** The latest earlier epoch that has games: the "before" side of a comparison. */
    async previousWithGames(epochId: number): Promise<Epoch | null> {
      const value = await load();
      return [...value.epochs].reverse().find(item => item.id < epochId && item.tally.games > 0) ?? null;
    },
  };
}
export type EpochStore = ReturnType<typeof createEpochStore>;
