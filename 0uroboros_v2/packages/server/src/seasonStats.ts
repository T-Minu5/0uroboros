/**
 * Per-season player stats derived from MatchReport telemetry (former End-game award counters)
 * plus Circuits won. Totals are stored; averages are computed as total / gamesPlayed.
 */
import type { MatchReport } from "@0uroboros/engine/runtime";
import type { ResultRecord, Store } from "./store";

export const DEFAULT_SEASON_ID = "season-1";

export type SeasonMetricKey =
  | "mostDestroyed"
  | "mostTrashed"
  | "mostPowerRemoved"
  | "mostPowerBoosted"
  | "mostCryptoBanked"
  | "mostCryptoStolen"
  | "mostServerRepair"
  | "mostDeckAttacks"
  | "circuitsWon";

export const SEASON_METRIC_KEYS: readonly SeasonMetricKey[] = [
  "mostDestroyed", "mostTrashed", "mostPowerRemoved", "mostPowerBoosted",
  "mostCryptoBanked", "mostCryptoStolen", "mostServerRepair", "mostDeckAttacks", "circuitsWon",
];

export type SeasonMetricTotals = Record<SeasonMetricKey, number>;
export type AccountSeasonStats = {
  seasonId: string;
  accountId: string;
  gamesPlayed: number;
  totals: SeasonMetricTotals;
};

export type SeasonStatsSummary = {
  seasonId: string;
  gamesPlayed: number;
  totals: SeasonMetricTotals;
  averages: SeasonMetricTotals;
};

const emptyTotals = (): SeasonMetricTotals => ({
  mostDestroyed: 0, mostTrashed: 0, mostPowerRemoved: 0, mostPowerBoosted: 0,
  mostCryptoBanked: 0, mostCryptoStolen: 0, mostServerRepair: 0, mostDeckAttacks: 0, circuitsWon: 0,
});

export function averagesFrom(totals: SeasonMetricTotals, gamesPlayed: number): SeasonMetricTotals {
  const averages = emptyTotals();
  if (gamesPlayed <= 0) return averages;
  for (const key of SEASON_METRIC_KEYS) averages[key] = totals[key] / gamesPlayed;
  return averages;
}

export function summariseSeasonStats(stats: AccountSeasonStats | null, seasonId: string): SeasonStatsSummary | null {
  if (!stats) return { seasonId, gamesPlayed: 0, totals: emptyTotals(), averages: emptyTotals() };
  return {
    seasonId: stats.seasonId,
    gamesPlayed: stats.gamesPlayed,
    totals: { ...stats.totals },
    averages: averagesFrom(stats.totals, stats.gamesPlayed),
  };
}

function circuitsWon(report: MatchReport): [number, number] {
  const wins: [number, number] = [0, 0];
  for (const cycle of report.cycles) {
    const [a, b] = cycle.locationsWon;
    if (a > b) wins[0]++;
    else if (b > a) wins[1]++;
  }
  return wins;
}

/** Per-seat deltas from one finished match report. */
export function seasonDeltasFromReport(report: MatchReport): [SeasonMetricTotals, SeasonMetricTotals] {
  const data = report.telemetry;
  const circuits = circuitsWon(report);
  const seat = (i: 0 | 1): SeasonMetricTotals => ({
    mostDestroyed: data.cardsDestroyed[i],
    mostTrashed: data.cardsTrashed[i],
    mostPowerRemoved: data.cardPowerDrained[i],
    mostPowerBoosted: data.powerIncreased[i],
    mostCryptoBanked: data.cryptoGained[i],
    mostCryptoStolen: data.cryptoStolenBumped[i],
    mostServerRepair: data.restoreDone[i],
    mostDeckAttacks: data.enemyAccesses[i],
    circuitsWon: circuits[i],
  });
  return [seat(0), seat(1)];
}

/**
 * Records season stats for each signed-in seat. Idempotent per (seasonId, accountId, matchCode).
 * Guests / AI seats and abandoned games are skipped.
 */
export function recordSeasonStats(store: Store, record: ResultRecord, seasonId = store.seasonId?.() ?? DEFAULT_SEASON_ID): void {
  if (!record.report || record.result.outcome === "abandoned") return;
  const [id0, id1] = record.accountIds ?? [null, null];
  const [delta0, delta1] = seasonDeltasFromReport(record.report);
  const apply = (accountId: string | null, delta: SeasonMetricTotals) => {
    if (!accountId) return;
    if (store.hasSeasonMatch?.(seasonId, accountId, record.code)) return;
    const prior = store.seasonStats(seasonId, accountId) ?? {
      seasonId, accountId, gamesPlayed: 0, totals: emptyTotals(),
    };
    const totals = emptyTotals();
    for (const key of SEASON_METRIC_KEYS) totals[key] = prior.totals[key] + delta[key];
    store.saveSeasonStats({ seasonId, accountId, gamesPlayed: prior.gamesPlayed + 1, totals });
    store.markSeasonMatch?.(seasonId, accountId, record.code);
  };
  apply(id0, delta0);
  apply(id1, delta1);
}
