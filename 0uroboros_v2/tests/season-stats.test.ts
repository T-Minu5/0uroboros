import { describe, expect, it } from 'vitest';
import { emptyTelemetry } from '@0uroboros/engine/ai/telemetry';
import type { MatchReport } from '@0uroboros/engine/runtime';
import { MemoryStore, type ResultRecord } from '../packages/server/src/store';
import {
  averagesFrom, recordSeasonStats, seasonDeltasFromReport, summariseSeasonStats,
} from '../packages/server/src/seasonStats';

function report(partial?: Partial<MatchReport>): MatchReport {
  const telemetry = emptyTelemetry();
  telemetry.cardsDestroyed = [3, 1];
  telemetry.cardsTrashed = [2, 0];
  telemetry.cardPowerDrained = [5, 4];
  telemetry.powerIncreased = [8, 2];
  telemetry.cryptoGained = [10, 6];
  telemetry.cryptoStolenBumped = [1, 7];
  telemetry.restoreDone = [4, 4];
  telemetry.enemyAccesses = [2, 9];
  return {
    strategyVersion: 1, cycle: 16, phase: 'gameover', winner: 0, endedReason: 'done',
    finalVP: [20, 10], servers: [2000, 1500],
    purchases: [], cycles: [
      { cycle: 1, vp: [0, 0], servers: [2000, 1500], wallet: [0, 0], locationsWon: [3, 2], locations: [], circuit: null, deckSize: [0, 0] },
      { cycle: 2, vp: [0, 0], servers: [2000, 1500], wallet: [0, 0], locationsWon: [1, 4], locations: [], circuit: null, deckSize: [0, 0] },
      { cycle: 3, vp: [0, 0], servers: [2000, 1500], wallet: [0, 0], locationsWon: [5, 0], locations: [], circuit: null, deckSize: [0, 0] },
    ],
    decks: [{}, {}], aiSeats: [], telemetry, decisions: [],
    ...partial,
  };
}

function result(code: string, accountIds: [string | null, string | null], match = report()): ResultRecord {
  return {
    code, mode: 'pvp', seatNames: ['A', 'B'], aiSeats: [], startedAt: 1, endedAt: 2, cycles: 16,
    result: { winner: 0, outcome: 'complete', endedReason: 'done', finalVP: [20, 10] },
    accountIds, report: match,
  };
}

describe('season stats', () => {
  it('derives per-seat deltas including circuits won', () => {
    const [a, b] = seasonDeltasFromReport(report());
    expect(a.mostDestroyed).toBe(3);
    expect(b.mostDeckAttacks).toBe(9);
    expect(a.circuitsWon).toBe(2);
    expect(b.circuitsWon).toBe(1);
  });

  it('records signed-in season totals and averages', () => {
    const store = new MemoryStore('season-test');
    recordSeasonStats(store, result('m1', ['acc-a', 'acc-b']));
    const a = store.seasonStats('season-test', 'acc-a')!;
    expect(a.gamesPlayed).toBe(1);
    expect(a.totals.mostDestroyed).toBe(3);
    expect(a.totals.circuitsWon).toBe(2);
    const summary = summariseSeasonStats(a, 'season-test')!;
    expect(summary.averages.mostDestroyed).toBe(3);
    expect(averagesFrom(a.totals, 2).mostDestroyed).toBe(1.5);
  });

  it('ignores anonymous seats', () => {
    const store = new MemoryStore('season-test');
    recordSeasonStats(store, result('m2', [null, 'acc-b']));
    expect(store.seasonStats('season-test', 'acc-b')!.gamesPlayed).toBe(1);
    expect(store.seasonStats('season-test', 'missing')).toBeNull();
  });

  it('is idempotent per match code', () => {
    const store = new MemoryStore('season-test');
    const record = result('same', ['acc-a', null]);
    recordSeasonStats(store, record);
    recordSeasonStats(store, record);
    expect(store.seasonStats('season-test', 'acc-a')!.gamesPlayed).toBe(1);
    expect(store.seasonStats('season-test', 'acc-a')!.totals.mostDestroyed).toBe(3);
  });

  it('keeps seasons isolated', () => {
    const store = new MemoryStore('season-a');
    recordSeasonStats(store, result('m3', ['acc-a', null]), 'season-a');
    recordSeasonStats(store, result('m4', ['acc-a', null]), 'season-b');
    expect(store.seasonStats('season-a', 'acc-a')!.gamesPlayed).toBe(1);
    expect(store.seasonStats('season-b', 'acc-a')!.gamesPlayed).toBe(1);
  });
});
