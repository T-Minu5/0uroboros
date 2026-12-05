/**
 * Seed-set arena: every ordered pair of the five published personalities plays the same seeds at Expert (Phase 8
 * league build), with the live league rules.
 *   npm run ai:arena                          120 seeds per pair
 *   npm run ai:arena -- --seeds 20 --workers 8
 * Writes ai-agents/architect/reports/<date>-phase8.md (or --out phaseN) and a JSON sidecar.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { compileForSelfPlay, playSelfPlayGame, sanitizeSelfPlayRules } from '../packages/engine/src/ai/selfPlay';
import { DEFAULT_OPPONENTS, opponentSlug } from '../packages/engine/src/ai/opponents';
import { sanitizeProfile } from '../packages/engine/src/ai/strategy';
import type { ContentDocument } from '../packages/engine/src/authoring/contentModel';
import { comboRealization, diagnoseCycle16Stall, endingBucket, gameMetrics, stallRates, type ComboCounts, type StallBucket } from '../server/agents/ecoMetrics';

type Planner = 'brain';
type Job = { planner: Planner; a: number; b: number; seed: number };
type Row = {
  planner: Planner; seats: [string, string]; seed: number; ms: number;
  winner: 0 | 1 | null; endedBy: string; cycles: number; drain: number; lostBoth: boolean;
  combos: { available: ComboCounts; realized: ComboCounts; misses: Record<string, number> };
  planFallbacks: number; illegal: number;
  pace: { drain: [number, number]; restore: [number, number]; marketVp: [number, number]; integrity: number; enderOffered: boolean; enderAffordable: boolean; enderBought: boolean };
};

const cwd = process.cwd();
const document = (JSON.parse(readFileSync(resolve(cwd, 'content/authored-content.json'), 'utf8')) as { document: ContentDocument }).document;
const rules = sanitizeSelfPlayRules(JSON.parse(readFileSync(resolve(cwd, 'ai-agents/settings.json'), 'utf8')).leagueRules);
const published = (document as unknown as { opponents?: { id: string; profile: unknown }[] }).opponents ?? [];
const roster = DEFAULT_OPPONENTS.map(bot => {
  const live = published.find(entry => entry.id === opponentSlug(bot.id, 'expert'));
  return { id: bot.id, name: bot.name, profile: live ? sanitizeProfile(live.profile, bot.profile) : bot.profile };
});

function play(content: ReturnType<typeof compileForSelfPlay>, job: Job): Row | null {
  const a = roster[job.a], b = roster[job.b];
  const result = playSelfPlayGame({
    content, seed: 9000 + job.seed, strategy: a.profile,
    seatStrategies: [a.profile, b.profile], seatTiers: ['expert', 'expert'],
    recordDecisions: true, rules,
  });
  if (!result.valid || !result.report) return null;
  const m = gameMetrics(result.report);
  const lost = (seat: 0 | 1) => m.destructions.filter(item => item.victim === seat).length >= 2;
  return {
    planner: job.planner, seats: [a.id, b.id], seed: job.seed, ms: result.durationMs,
    winner: m.winner, endedBy: m.endedBy, cycles: m.cycles, drain: m.drain[0] + m.drain[1], lostBoth: lost(0) || lost(1),
    combos: m.decisions.combos, planFallbacks: m.decisions.planFallbacks, illegal: m.decisions.aiIllegalPicks,
    pace: (() => {
      const bucket = endingBucket([{ report: result.report!, m }]);
      return {
        drain: m.drain, restore: m.restore, marketVp: m.marketVp,
        integrity: rules.serverPower.primary + rules.serverPower.backup,
        enderOffered: !!bucket.gameEnders.anyOfferedShare, enderAffordable: !!bucket.gameEnders.anyAffordableShare, enderBought: !!bucket.gameEnders.anyBoughtShare,
      };
    })(),
  };
}

/** Rebuilds the Eco-Strat stall bucket from per-game pace numbers so the arena reuses its drain-short diagnosis. */
function stallBucket(games: Row[]): StallBucket {
  const n = games.length;
  const seatMean = (key: 'drain' | 'restore' | 'marketVp') => n ? games.reduce((sum, row) => sum + row.pace[key][0] + row.pace[key][1], 0) / (2 * n) : 0;
  const total = (key: 'drain' | 'restore' | 'marketVp') => games.reduce((sum, row) => sum + row.pace[key][0] + row.pace[key][1], 0);
  const tops = games.map(row => {
    const top = row.pace.drain[1] > row.pace.drain[0] ? 1 : 0;
    return { drain: row.pace.drain[top], victimRestore: row.pace.restore[1 - top], integrity: row.pace.integrity };
  });
  const share = (pick: (row: Row) => boolean) => n ? games.filter(pick).length / n : null;
  return {
    games: n,
    avgMarketVpPerSeat: seatMean('marketVp'), avgRestorePerSeat: seatMean('restore'), avgDrainPerSeat: seatMean('drain'),
    restoreToDrain: total('drain') ? total('restore') / total('drain') : 0,
    rates: stallRates(n, games.reduce((sum, row) => sum + row.cycles, 0), total('drain'), total('restore'), total('marketVp')),
    topDrainer: n ? {
      avgDrain: tops.reduce((sum, top) => sum + top.drain, 0) / n,
      avgVictimRestore: tops.reduce((sum, top) => sum + top.victimRestore, 0) / n,
      shortShare: tops.filter(top => top.drain < top.integrity).length / n,
    } : null,
    gameEnders: { anyOfferedShare: share(row => row.pace.enderOffered), anyAffordableShare: share(row => row.pace.enderAffordable), anyBoughtShare: share(row => row.pace.enderBought) },
  };
}

if (!isMainThread) {
  const content = compileForSelfPlay(document);
  for (const job of workerData.jobs as Job[]) parentPort!.postMessage({ row: play(content, job) });
  parentPort!.postMessage({ done: true });
} else {
  const arg = (name: string, fallback: string) => {
    const at = process.argv.indexOf(`--${name}`);
    return at >= 0 ? process.argv[at + 1] ?? fallback : fallback;
  };
  const seeds = Number(arg('seeds', '120'));
  const planners = arg('planners', 'brain').split(',') as Planner[];
  const workers = Math.max(1, Number(arg('workers', String(Math.max(1, Math.min(12, availableParallelism() - 2))))));
  const jobs: Job[] = [];
  for (const planner of planners) for (let a = 0; a < roster.length; a++) for (let b = 0; b < roster.length; b++) {
    if (a !== b) for (let seed = 1; seed <= seeds; seed++) jobs.push({ planner, a, b, seed });
  }
  const rows: Row[] = [];
  let invalid = 0, finished = 0;
  const started = Date.now();
  await Promise.all(Array.from({ length: workers }, (_, index) => new Promise<void>((done, fail) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: jobs.filter((_, at) => at % workers === index) } });
    worker.on('message', (message: { row?: Row | null; done?: boolean }) => {
      if (message.done) { void worker.terminate(); done(); return; }
      finished++;
      if (message.row) rows.push(message.row); else invalid++;
      if (finished % 50 === 0) process.stdout.write(`\r${finished}/${jobs.length} games, ${Math.round((Date.now() - started) / 1000)}s   `);
    });
    worker.on('error', fail);
  })));
  process.stdout.write('\n');

  const pct = (n: number, d: number) => d ? `${(100 * n / d).toFixed(1)}%` : 'n/a';
  const summary = Object.fromEntries(planners.map(planner => {
    const games = rows.filter(row => row.planner === planner);
    const wins = Object.fromEntries(roster.map(bot => {
      const seated = games.flatMap(row => row.seats.map((id, seat) => ({ id, seat, row }))).filter(entry => entry.id === bot.id);
      return [bot.id, { games: seated.length, wins: seated.filter(entry => entry.row.winner === entry.seat).length }];
    }));
    return [planner, {
      games: games.length,
      destruction: games.filter(row => row.endedBy === 'destruction').length,
      cycleLimit: games.filter(row => row.endedBy === 'cycleLimit').length,
      lostBoth: games.filter(row => row.lostBoth).length,
      avgCycles: games.reduce((sum, row) => sum + row.cycles, 0) / Math.max(1, games.length),
      avgDrainPerGame: games.reduce((sum, row) => sum + row.drain, 0) / Math.max(1, games.length),
      combos: comboRealization(games.map(row => ({ decisions: { combos: row.combos } }) as never)),
      planFallbacks: games.reduce((sum, row) => sum + row.planFallbacks, 0),
      illegal: games.reduce((sum, row) => sum + row.illegal, 0),
      msPerGame: games.reduce((sum, row) => sum + row.ms, 0) / Math.max(1, games.length),
      wins,
      stall: (() => {
        const limit = stallBucket(games.filter(row => row.endedBy === 'cycleLimit'));
        const destroyed = stallBucket(games.filter(row => row.endedBy === 'destruction'));
        return { cycleLimit: limit, destruction: destroyed, ...diagnoseCycle16Stall(limit, destroyed, rules.serverPower.primary + rules.serverPower.backup) };
      })(),
    }];
  }));

  const date = new Date().toISOString().slice(0, 10);
  const dir = resolve(cwd, 'ai-agents/architect/reports');
  mkdirSync(dir, { recursive: true });
  const lines = [
    `# Phase 8 Expert arena — ${date}`,
    '',
    `${roster.length} personalities, ${roster.length * (roster.length - 1)} ordered pairs × ${seeds} seeds; both seats Expert (league build); live league rules (Servers ${rules.serverPower.primary}/${rules.serverPower.backup}, destruction VP ${rules.serverVP.primary}/${rules.serverVP.backup}, last Cycle ${rules.lastCycle}). Invalid games skipped: ${invalid}. Wall time ${Math.round((Date.now() - started) / 1000)}s on ${workers} workers.`,
    '',
    '| Planner | Games | Destruction ending | Cycle limit | A seat lost both Servers | Avg Cycles | Drain / game | Plan fallbacks | Illegal steps | ms / game |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...planners.map(planner => {
      const s = summary[planner];
      return `| ${planner} | ${s.games} | ${pct(s.destruction, s.games)} | ${pct(s.cycleLimit, s.games)} | ${pct(s.lostBoth, s.games)} | ${s.avgCycles.toFixed(2)} | ${Math.round(s.avgDrainPerGame)} | ${s.planFallbacks} | ${s.illegal} | ${Math.round(s.msPerGame)} |`;
    }),
    '',
    '## Combo realization',
    '',
    'Plan level, one edge per seat per Cycle: an edge is offered when its halves are in hand or standing on the board, and realized when a committed plan lines it up (payoff at the host Node after the host, a cheap card right after a destroy-next with its payoff host live, every hack member at the hack Node). The legacy loop writes no combo records.',
    '',
    '| Planner | hosts | feeds | completes | overall |',
    '| --- | --- | --- | --- | --- |',
    ...planners.map(planner => {
      const c = summary[planner].combos;
      const cell = (kind: 'hosts' | 'feeds' | 'completes') => `${c.realized[kind]}/${c.available[kind]} (${c.rate[kind] === null ? 'n/a' : `${Math.round(100 * c.rate[kind]!)}%`})`;
      return `| ${planner} | ${cell('hosts')} | ${cell('feeds')} | ${cell('completes')} | ${c.overall === null ? 'n/a' : `${Math.round(100 * c.overall)}%`} |`;
    }),
    '',
    ...planners.filter(planner => Object.keys(summary[planner].combos.misses).length).flatMap(planner => [
      `Miss reasons (${planner}, per turn): ${Object.entries(summary[planner].combos.misses).sort((x, y) => y[1] - x[1]).map(([reason, n]) => `${reason} ${n}`).join(', ')}.`,
      '',
    ]),
    '## Why games reach the Cycle limit',
    '',
    'Eco-Strat\'s stall diagnosis, per seat per Cycle, comparing each planner\'s Cycle-limit games with its destruction games. "Top drainer short" is the share of Cycle-limit games where the higher-Drain seat dealt less than both enemy Servers\' integrity in total.',
    '',
    '| Planner | Ending | Games | Drain / seat / Cycle | Repair / seat / Cycle | Market VP / seat / Cycle | Top drainer Drain | Victim Repair | Top drainer short |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...planners.flatMap(planner => (['cycleLimit', 'destruction'] as const).map(ending => {
      const b = summary[planner].stall[ending];
      const r = b.rates;
      return `| ${planner} | ${ending === 'cycleLimit' ? 'Cycle limit' : 'destruction'} | ${b.games} | ${r?.drainPerSeatPerCycle ?? 'n/a'} | ${r?.restorePerSeatPerCycle ?? 'n/a'} | ${r?.marketVpPerSeatPerCycle ?? 'n/a'} | ${Math.round(b.topDrainer?.avgDrain ?? 0)} | ${Math.round(b.topDrainer?.avgVictimRestore ?? 0)} | ${b.topDrainer?.shortShare == null ? 'n/a' : pct(b.topDrainer.shortShare, 1)} |`;
    })),
    '',
    ...planners.flatMap(planner => [`**${planner}: ${summary[planner].stall.diagnosis}.** ${summary[planner].stall.note.replace(/Cycle-16/g, 'Cycle-limit')}`, '']),
    '## Win rate by personality',
    '',
    `| Personality | ${planners.join(' | ')} |`,
    `| --- | ${planners.map(() => '---').join(' | ')} |`,
    ...roster.map(bot => `| ${bot.name} | ${planners.map(planner => { const w = summary[planner].wins[bot.id]; return pct(w.wins, w.games); }).join(' | ')} |`),
    '',
  ];
  writeFileSync(resolve(dir, `${date}-phase8.md`), lines.join('\n'));
  writeFileSync(resolve(dir, `${date}-phase8.json`), JSON.stringify({ date, seeds, rules, invalid, summary }, null, 2));
  console.log(lines.join('\n'));
}
