import { describe, expect, it } from 'vitest';
import {
  diagnoseCycle16Stall, FALLBACK_SERVER_INTEGRITY, gameMetrics, SERVER_INTEGRITY, stallRates, type StallBucket,
} from '../server/agents/ecoMetrics';
import { formatContentChange, relabelServerIntegrityRecommendation } from '../server/agents/ecoStrat';
import {
  contentFingerprint, contentBetween, diffContent, drainPerCycle, emptyTally, stallFromTally, type ContentFingerprint, type EpochTally,
} from '../server/agents/leagueEpochs';
import { leagueGameCount } from '../server/agents/league';
import type { MatchReport } from '@0uroboros/engine/runtime';
import { serverMaximums } from '@0uroboros/engine/game';

const rates = (drain: number, restore: number, marketVp: number, cycles = 16, games = 10): NonNullable<StallBucket['rates']> =>
  stallRates(games, cycles * games, drain * games * 2, restore * games * 2, marketVp * games * 2);

const bucket = (partial: Partial<StallBucket> & Pick<StallBucket, 'games'>): StallBucket => ({
  avgMarketVpPerSeat: 0, avgRestorePerSeat: 0, avgDrainPerSeat: 0, restoreToDrain: 0,
  gameEnders: { anyOfferedShare: null, anyAffordableShare: null, anyBoughtShare: null },
  ...partial,
});

describe('stall diagnosis', () => {
  it('prefers drain-short when Cycle-16 Drain cannot finish both Servers', () => {
    const cycle16 = bucket({
      games: 20,
      avgDrainPerSeat: 1200, avgRestorePerSeat: 400, avgMarketVpPerSeat: 6, restoreToDrain: 0.3,
      rates: rates(75, 25, 0.4),
      topDrainer: { avgDrain: 1400, avgVictimRestore: 500, shortShare: 0.7 },
      gameEnders: { anyOfferedShare: 0.5, anyAffordableShare: 0.4, anyBoughtShare: 0.3 },
    });
    const destruction = bucket({
      games: 20,
      avgDrainPerSeat: 2200, avgRestorePerSeat: 300, avgMarketVpPerSeat: 4, restoreToDrain: 0.14,
      rates: rates(180, 25, 0.3, 11),
      topDrainer: { avgDrain: 2800, avgVictimRestore: 400, shortShare: 0.05 },
      gameEnders: { anyOfferedShare: 0.6, anyAffordableShare: 0.5, anyBoughtShare: 0.45 },
    });
    const { diagnosis, note } = diagnoseCycle16Stall(cycle16, destruction, SERVER_INTEGRITY);
    expect(diagnosis).toBe('drain-short');
    expect(note).toMatch(/integrity|Drain/i);
    expect(SERVER_INTEGRITY).toBe(FALLBACK_SERVER_INTEGRITY);
    expect(SERVER_INTEGRITY).toBe(serverMaximums.primary + serverMaximums.backup);
  });

  it('uses per-Cycle rates for repair-and-vp when Drain is not short', () => {
    // Per-Cycle Drain stays at least as high as destruction games; Restore and market VP per Cycle are elevated.
    const cycle16 = bucket({
      games: 20,
      avgDrainPerSeat: 4000, avgRestorePerSeat: 2000, avgMarketVpPerSeat: 12, restoreToDrain: 0.5,
      rates: rates(280, 140, 0.9, 16),
      topDrainer: { avgDrain: 4200, avgVictimRestore: 1800, shortShare: 0.05 },
      gameEnders: { anyOfferedShare: 0.6, anyAffordableShare: 0.5, anyBoughtShare: 0.4 },
    });
    const destruction = bucket({
      games: 20,
      avgDrainPerSeat: 2800, avgRestorePerSeat: 400, avgMarketVpPerSeat: 3, restoreToDrain: 0.14,
      rates: rates(180, 30, 0.2, 11),
      topDrainer: { avgDrain: 3000, avgVictimRestore: 500, shortShare: 0.05 },
      gameEnders: { anyOfferedShare: 0.6, anyAffordableShare: 0.5, anyBoughtShare: 0.45 },
    });
    expect(diagnoseCycle16Stall(cycle16, destruction).diagnosis).toBe('repair-and-vp');
  });

  it('stallFromTally tolerates older tallies without rate fields', () => {
    const tally: EpochTally = {
      ...emptyTally(),
      games: 10, cycle16Ends: 5, destructionEnds: 5,
      cycle16MarketVp: 50, cycle16Restore: 2000, cycle16Drain: 5000,
      destructionMarketVp: 20, destructionRestore: 800, destructionDrain: 9000,
      cycle16Rates: undefined, destructionRates: undefined, cycle16TopDrainer: undefined,
    };
    const result = stallFromTally(tally);
    expect(result.integrity).toBe(SERVER_INTEGRITY);
    expect(['drain-short', 'repair-and-vp', 'missing-enders', 'mixed', 'unclear']).toContain(result.diagnosis);
  });
});

describe('Server VP vs integrity relabel', () => {
  it('relabels recommendations that talk about integrity but change serverVP', () => {
    const labeled = relabelServerIntegrityRecommendation({
      title: 'Trim Server integrity',
      cause: 'Servers have too much HP for the Drain on offer',
      change: 'rules.serverVP.primary=14; rules.serverVP.backup=22',
      risks: 'may lower kill rewards',
    });
    expect(labeled.relabeled).toBe(true);
    expect(labeled.title).not.toMatch(/integrity/i);
    expect(labeled.change).toMatch(/Server VP/);
    expect(labeled.change).toMatch(/not Server integrity/i);
  });

  it('leaves genuine serverVP scoring recommendations alone', () => {
    const labeled = relabelServerIntegrityRecommendation({
      title: 'Raise destruction VP',
      cause: 'Kill rewards are too low versus market VP',
      change: 'rules.serverVP.primary=16; rules.serverVP.backup=24',
    });
    expect(labeled.relabeled).toBeUndefined();
    expect(labeled.title).toBe('Raise destruction VP');
  });
});

describe('content fingerprint', () => {
  const finger = (revision: number, cards: { id: string; name: string; cost?: number }[], draftCost: string): ContentFingerprint =>
    contentFingerprint(revision, { cards: cards.map(card => ({ ...card, enabled: true })) }, draftCost);

  it('diffs added, removed and edited cards and Draft bands', () => {
    const before = finger(1, [{ id: 'a', name: 'Alpha', cost: 1 }, { id: 'b', name: 'Beta', cost: 2 }], 'early');
    const after = finger(2, [{ id: 'b', name: 'Beta', cost: 3 }, { id: 'c', name: 'Gamma', cost: 4 }], 'late');
    const change = diffContent(before, after, '2026-11-24T00:00:00.000Z', 12);
    expect(change).toMatchObject({
      fromRevision: 1, toRevision: 2, added: ['Gamma'], removed: ['Alpha'], edited: ['Beta'],
      draftCostChanged: { from: 'early', to: 'late' },
    });
    expect(formatContentChange(change)).toMatch(/added Gamma/);
    expect(formatContentChange(change)).toMatch(/Draft cost bands/);
  });

  it('contentBetween returns null when fingerprints are missing', () => {
    expect(contentBetween({}, { startedAt: 'x' })).toBeNull();
  });
});

describe('drain and kill tallies', () => {
  it('averages Drain per Cycle over the requested band', () => {
    expect(drainPerCycle({ drainByCycle: [10, 20, 30, 40], drainSamples: [2, 2, 2, 2] }, 1, 2)).toBe(7.5);
    expect(drainPerCycle({ drainByCycle: [10], drainSamples: [0] }, 1, 8)).toBeNull();
  });
});

describe('leftover Crypto fallback', () => {
  it('estimates wallet left when Draft-end decisions are missing', () => {
    const zero = [0, 0] as [number, number];
    const report = {
      winner: 0, reason: 'cycle-limit', cycle: 2, finalVP: [10, 8] as [number, number], servers: { primary: [2000, 2000], backup: [1500, 1500] },
      cycles: [
        { cycle: 1, wallet: [5, 4] as [number, number], vp: zero, locationsWon: zero, locations: [], deckSize: [10, 10] as [number, number], servers: { primary: zero, backup: zero } },
        { cycle: 2, wallet: [3, 2] as [number, number], vp: zero, locationsWon: zero, locations: [], deckSize: [11, 11] as [number, number], servers: { primary: zero, backup: zero } },
      ],
      purchases: [
        { owner: 0, cycle: 1, cost: 2, category: 'Hacker', definitionId: 'x', name: 'X' },
        { owner: 1, cycle: 1, cost: 1, category: 'Utility', definitionId: 'y', name: 'Y' },
      ],
      decisions: [],
      decks: [{}, {}],
      destructions: [],
      finalScore: null,
      telemetry: null,
    } as unknown as MatchReport;
    const m = gameMetrics(report);
    // Cycle 1: 5-2 / 4-1; Cycle 2: 3-0 / 2-0 → means 3 and 2.5
    expect(m.economy.walletLeftAtDraftEnd[0]).toBe(3);
    expect(m.economy.walletLeftAtDraftEnd[1]).toBe(2.5);
  });
});

describe('learning-off league count', () => {
  it('counts rating games only when learning is false', () => {
    const withLearning = leagueGameCount(3, { rounds: 2, seedsPerBlock: 4, learning: true }, 3);
    const frozen = leagueGameCount(3, { rounds: 2, seedsPerBlock: 4, learning: false }, 3);
    expect(frozen).toBe(2 * (3 * 4 * 2));
    expect(withLearning).toBeGreaterThan(frozen);
  });
});
