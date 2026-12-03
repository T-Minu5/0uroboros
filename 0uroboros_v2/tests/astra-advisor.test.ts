import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAstraAdvisor, summarizeHumanGames, type AstraSnapshot } from '../server/agents/astra';
import { createAstraStudyStore } from '../server/agents/astraStudy';
import type { GameEvidence } from '../server/agents/evidence';
import { emptyTelemetry } from '@0uroboros/engine/ai/telemetry';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

const snapshot = (): AstraSnapshot => ({
  schema: 1,
  generatedAt: '2026-11-30T00:00:00.000Z',
  rulesHash: 'rules-37',
  contentRevision: 42,
  contentHash: 'content-42',
  currentEpoch: { id: 37, tally: { games: 0 } },
  historicalEpoch: { id: 36, tally: { games: 160 } },
  evidencePopulation: {
    currentEpochGames: 0,
    historicalEpochGames: 160,
    humanGames: 3,
    warnings: ['Current Epoch 37 has no games and is unmeasured.'],
  },
  rulesAndCards: { cards: [{ id: 'x', effects: { onReveal: [{ action: 'power', amount: 2 }] } }] },
  draft: { costBands: [{ from: 1, to: 1, topMax: 6, bottomMax: 5 }] },
  cardBudget: { formula: 'E = V / B(cost) + cryptoFloorPenalty' },
  leagueMetrics: { current: { games: 0 }, historical: { games: 160 } },
  humanMatchups: { games: 3 },
  sampledGames: [],
});

describe('Astra balance advisor', () => {
  it('uses allowlisted read-only tools and persists provenance-stamped recommendation-only reports', async () => {
    const root = await mkdtemp(join(tmpdir(), 'astra-')); roots.push(root);
    const requests: Record<string, unknown>[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      const response = requests.length === 1
        ? { output: [{ type: 'function_call', call_id: 'call-1', name: 'current_epoch', arguments: '{}' }] }
        : { output_text: '# Findings\n\nRun a measured economy experiment.' };
      return new Response(JSON.stringify(response), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const advisor = createAstraAdvisor({
      root, apiKey: 'sk-test-secret', model: 'test-model', fetchImpl, loadSnapshot: async () => snapshot(),
      now: () => '2026-11-30T12:34:56.000Z',
    });

    const report = await advisor.assess();
    expect(report.recommendationOnly).toBe(true);
    expect(report.toolCalls).toEqual([{ name: 'current_epoch', arguments: {} }]);
    expect(requests[1].input).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'function_call_output', call_id: 'call-1' }),
    ]));
    const advisorMarkdown = await readFile(join(root, 'ADVISOR.md'), 'utf8');
    const reportJson = await readFile(join(root, 'reports/2026-11-30T12-34-56-000Z.json'), 'utf8');
    expect(advisorMarkdown).toContain('Epoch rules rules-37');
    expect(advisorMarkdown).toContain('Recommendations only');
    expect(reportJson).toContain('"currentEpochGames": 0');
    expect(`${advisorMarkdown}${reportJson}`).not.toContain('sk-test-secret');
    const reopened = createAstraAdvisor({ root, loadSnapshot: async () => snapshot() });
    await expect(reopened.report()).resolves.toMatchObject({ id: report.id, recommendationOnly: true });
  });

  it('fails safely when no model key is configured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'astra-')); roots.push(root);
    const advisor = createAstraAdvisor({ root, loadSnapshot: async () => snapshot() });
    await expect(advisor.assess()).rejects.toThrow('OPENAI_API_KEY');
    expect(advisor.status().state).toBe('unconfigured');
  });

  it('rejects model-requested tools outside the allowlist', async () => {
    const root = await mkdtemp(join(tmpdir(), 'astra-')); roots.push(root);
    const advisor = createAstraAdvisor({
      root, apiKey: 'key', loadSnapshot: async () => snapshot(),
      fetchImpl: async () => new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'bad', name: 'run_sql', arguments: '{}' }] }), { status: 200 }),
    });
    await expect(advisor.assess()).rejects.toThrow('disallowed tool');
  });

  it('summarizes telemetry kills and keeps zero-game agents explicit', () => {
    const summary = summarizeHumanGames([{
      agent: 't-5',
      file: 'game.json',
      report: {
        winner: 1, cycle: 10, lastCycle: 12, endedReason: 'Both Servers destroyed.',
        telemetry: { destructions: [{ cycle: 8, victim: 0, by: 1 }, { cycle: 10, victim: 0, by: 1 }] },
      },
    }]);
    expect(summary.byAgent['t-5']).toMatchObject({ games: 1, agentWins: 1, killsByCycle12: 2 });
    expect(summary.byAgent['last-2go']).toMatchObject({ games: 0, killsByCycle12: 0 });
  });

  it('persists the exact aggressive A/B then balanced A/B protocol and gates analysis on four valid games', async () => {
    const root = await mkdtemp(join(tmpdir(), 'astra-study-')); roots.push(root);
    const store = createAstraStudyStore(root, () => '2026-11-30T12:00:00.000Z');
    await store.start({
      epochId: 39, rulesHash: 'rules', contentRevision: 42, contentHash: 'content',
      opponent: 'strat-g', stratGVersion: 7, stratGProfile: { plan: 'frozen' }, priority: 'higher',
      serverPower: { primary: 1500, backup: 1000 }, lastCycle: 16,
    });
    const sessions = [];
    for (let index = 0; index < 4; index++) {
      const session = await store.reserve(`game-${index}`); sessions.push(session!);
      const evidence = {
        id: `human-strat-g-game-${index}`, source: 'human-vs-agent', recordedAt: 'now', valid: true,
        agent: 'strat-g', seats: ['human', 'strat-g'], stratG: null,
        report: { phase: 'gameover', lastCycle: 16, serverPower: { primary: 1500, backup: 1000 }, purchases: [], cycles: [], finalVP: [1, 0], servers: [1, 1], decks: [{}, {}], telemetry: emptyTelemetry() },
      } as unknown as GameEvidence;
      const accepted = await store.accept(evidence, session!, { rulesHash: 'rules', contentRevision: 42, contentHash: 'content' });
      expect(accepted.complete).toBe(index === 3);
    }
    expect(sessions.map(item => `${item.arm}:${item.seedLabel}`)).toEqual([
      'aggressive:A', 'aggressive:B', 'balanced:A', 'balanced:B',
    ]);
    expect(sessions.map(item => item.protocolId)).toEqual(Array(4).fill('astra-paired-seeds-2x2-v1'));
    expect(sessions.map(item => item.total)).toEqual(Array(4).fill(4));
    expect(sessions[0].seed).toBe(sessions[2].seed);
    expect(sessions[1].seed).toBe(sessions[3].seed);
    expect(sessions[0].pairId).toBe(sessions[2].pairId);
    expect(sessions[1].pairId).toBe(sessions[3].pairId);
    const reopened = createAstraStudyStore(root);
    await expect(reopened.publicStatus()).resolves.toMatchObject({
      status: 'analyzing',
      protocol: { id: 'astra-paired-seeds-2x2-v1', assignmentCount: 4, pairCount: 2 },
      progress: { aggressive: 2, balanced: 2, total: 4 },
      target: { aggressive: 2, balanced: 2, total: 4 },
    });
    await reopened.finish('report-1');
    await reopened.beginRollout();
    await expect(reopened.publicStatus()).resolves.toMatchObject({ status: 'applying', rollout: { epochId: null } });
    await reopened.finishRollout(40);
    await expect(reopened.publicStatus()).resolves.toMatchObject({ status: 'complete', rollout: { epochId: 40 } });
  });

  it('returns the same reservation for repeated requests from the same game', async () => {
    const root = await mkdtemp(join(tmpdir(), 'astra-study-')); roots.push(root);
    const store = createAstraStudyStore(root, () => '2026-11-30T12:00:00.000Z');
    await store.start({
      epochId: 39, rulesHash: 'rules', contentRevision: 42, contentHash: 'content',
      opponent: 'strat-g', stratGVersion: 7, stratGProfile: { plan: 'frozen' }, priority: null,
      serverPower: { primary: 1500, backup: 1000 }, lastCycle: 16,
    });

    const [first, repeated] = await Promise.all([
      store.reserve('same-game', 'higher'),
      store.reserve('same-game', 'higher'),
    ]);

    expect(repeated).toEqual(first);
    await expect(store.reserve('different-game', 'higher')).rejects.toMatchObject({ status: 409 });
    const state = await store.read();
    expect(state!.assignments[0]).toMatchObject({ slot: 1, attempts: 1, gameId: 'same-game', token: first!.token });
    expect(state!.assignments[1]).toMatchObject({ slot: 2, attempts: 0, gameId: null, token: null });
    await expect(store.publicStatus()).resolves.toMatchObject({
      next: { slot: 1, arm: 'aggressive', seedLabel: 'A', pairId: first!.pairId },
    });
  });
});
