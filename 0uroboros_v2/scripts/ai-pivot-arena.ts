/**
 * Phase 6 arena: every ordered pair of the five published personalities plays the same seeds with board reading off
 * (Phase 5 behaviour: fixed phase Cycles, flat counter values, copy-buys) and on (pivot, opponent-aware values,
 * buy denial), under the live league rules.
 *   npm run ai:pivot                          120 seeds per pair
 *   npm run ai:pivot -- --seeds 20 --workers 8
 * Writes ai-agents/architect/reports/<date>-phase6.md and a JSON sidecar.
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
import type { DecisionRecord } from '../packages/engine/src/runtime';
import { gameMetrics } from '../server/agents/ecoMetrics';

type Arm = 'off' | 'on';
type Job = { arm: Arm; a: number; b: number; seed: number };
type Pivot = Extract<DecisionRecord, { kind: 'pivot' }>;
type SeatRead = { losingAt8: boolean | null; enderAt8: string | null; stances: string[]; firstPivot: number | null };
type Row = {
  arm: Arm; seats: [string, string]; seed: number; ms: number;
  winner: 0 | 1 | null; endedBy: string; cycles: number;
  /** Enemy Servers each seat destroyed. */
  kills: [number, number];
  read: [SeatRead, SeatRead];
};

const cwd = process.cwd();
const document = (JSON.parse(readFileSync(resolve(cwd, 'content/authored-content.json'), 'utf8')) as { document: ContentDocument }).document;
const rules = sanitizeSelfPlayRules(JSON.parse(readFileSync(resolve(cwd, 'ai-agents/settings.json'), 'utf8')).leagueRules);
const published = (document as unknown as { opponents?: { id: string; profile: unknown }[] }).opponents ?? [];
const roster = DEFAULT_OPPONENTS.map(bot => {
  const live = published.find(entry => entry.id === opponentSlug(bot.id, 'expert'));
  return { id: bot.id, name: bot.name, profile: live ? sanitizeProfile(live.profile, bot.profile) : bot.profile };
});
const PROBE_CYCLE = 8;

function play(content: ReturnType<typeof compileForSelfPlay>, job: Job): Row | null {
  const a = roster[job.a], b = roster[job.b];
  const result = playSelfPlayGame({
    content, seed: 9000 + job.seed, strategy: a.profile,
    seatStrategies: [a.profile, b.profile], seatTiers: ['expert', 'expert'],
    recordDecisions: true, rules, aiReadBoard: job.arm === 'on',
  });
  if (!result.valid || !result.report) return null;
  const m = gameMetrics(result.report);
  const pivots = result.report.decisions.filter((entry): entry is Pivot => entry.kind === 'pivot');
  const read = ([0, 1] as const).map(seat => {
    const own = pivots.filter(entry => entry.owner === seat);
    const probe = own.find(entry => entry.cycle === PROBE_CYCLE);
    const moved = own.find(entry => entry.stance !== 'race');
    return { losingAt8: probe ? probe.losing : null, enderAt8: probe?.projection.ender ?? null, stances: [...new Set(own.map(entry => entry.stance))], firstPivot: moved?.cycle ?? null };
  }) as [SeatRead, SeatRead];
  const kills = ([0, 1] as const).map(seat => m.destructions.filter(item => item.by === seat && item.victim !== seat).length) as [number, number];
  return { arm: job.arm, seats: [a.id, b.id], seed: job.seed, ms: result.durationMs, winner: m.winner, endedBy: m.endedBy, cycles: m.cycles, kills, read };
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
  const workers = Math.max(1, Number(arg('workers', String(Math.max(1, Math.min(12, availableParallelism() - 2))))));
  const arms: Arm[] = ['off', 'on'];
  const jobs: Job[] = [];
  for (const arm of arms) for (let a = 0; a < roster.length; a++) for (let b = 0; b < roster.length; b++) {
    if (a !== b) for (let seed = 1; seed <= seeds; seed++) jobs.push({ arm, a, b, seed });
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
      if (finished % 100 === 0) process.stdout.write(`\r${finished}/${jobs.length} games, ${Math.round((Date.now() - started) / 1000)}s   `);
    });
    worker.on('error', fail);
  })));
  process.stdout.write('\n');

  const pct = (n: number, d: number) => d ? `${(100 * n / d).toFixed(1)}%` : 'n/a';
  /** Every (row, seat) where `id` sits. */
  const seated = (arm: Arm, id: string) => rows.filter(row => row.arm === arm).flatMap(row => row.seats.map((seatId, seat) => ({ row, seat: seat as 0 | 1, seatId }))).filter(entry => entry.seatId === id);
  const winRate = (entries: { row: Row; seat: 0 | 1 }[]) => ({ games: entries.length, wins: entries.filter(entry => entry.row.winner === entry.seat).length, decided: entries.filter(entry => entry.row.winner !== null).length });
  const key = (row: Row, seat: number) => `${row.seats.join('>')}#${row.seed}#${seat}`;

  const byPersonality = Object.fromEntries(roster.map(bot => [bot.id, Object.fromEntries(arms.map(arm => {
    const entries = seated(arm, bot.id);
    const stances: Record<string, number> = {};
    for (const entry of entries) for (const stance of entry.row.read[entry.seat].stances) if (stance !== 'race') stances[stance] = (stances[stance] ?? 0) + 1;
    return [arm, { ...winRate(entries), pivoted: entries.filter(entry => entry.row.read[entry.seat].firstPivot !== null).length, stances }];
  }))]));

  // Gate 1: Strat-G losing the race at Cycle 8.
  const strat = Object.fromEntries(arms.map(arm => {
    const losing = seated(arm, 'strat-g').filter(entry => entry.row.read[entry.seat].losingAt8 === true);
    return [arm, { losing: losing.length, pivoted: losing.filter(entry => entry.row.read[entry.seat].firstPivot !== null).length, ...winRate(losing) }];
  })) as Record<Arm, { losing: number; pivoted: number; games: number; wins: number; decided: number }>;
  const offLosing = new Set(seated('off', 'strat-g').filter(entry => entry.row.read[entry.seat].losingAt8 === true).map(entry => key(entry.row, entry.seat)));
  const paired = Object.fromEntries(arms.map(arm => [arm, winRate(seated(arm, 'strat-g').filter(entry => offLosing.has(key(entry.row, entry.seat))))])) as Record<Arm, ReturnType<typeof winRate>>;
  const gate1 = strat.on.losing > 0 && strat.on.pivoted / strat.on.losing >= 0.6 && paired.on.wins > paired.off.wins;

  // Gate 2: T-5 kills both Servers in at least 100 of 120 games per opponent and loses 40-60%.
  const t5 = Object.fromEntries(arms.map(arm => [arm, Object.fromEntries(roster.filter(bot => bot.id !== 't-5').map(bot => {
    const entries = seated(arm, 't-5').filter(entry => entry.row.seats[1 - entry.seat] === bot.id);
    return [bot.id, { games: entries.length, fullKills: entries.filter(entry => entry.row.kills[entry.seat] >= 2).length, losses: entries.filter(entry => entry.row.winner === 1 - entry.seat).length }];
  }))])) as Record<Arm, Record<string, { games: number; fullKills: number; losses: number }>>;
  const t5Total = (arm: Arm) => Object.values(t5[arm]).reduce((sum, entry) => ({ games: sum.games + entry.games, fullKills: sum.fullKills + entry.fullKills, losses: sum.losses + entry.losses }), { games: 0, fullKills: 0, losses: 0 });
  const t5Kills = Object.values(t5.on).every(entry => entry.fullKills / Math.max(1, entry.games) >= 100 / 120);
  const t5Loss = t5Total('on').losses / Math.max(1, t5Total('on').games);
  const gate2 = t5Kills && t5Loss >= 0.4 && t5Loss <= 0.6;

  // Gate 3: Strat-G has the highest overall win rate.
  const rate = (arm: Arm, id: string) => byPersonality[id][arm].wins / Math.max(1, byPersonality[id][arm].games);
  const leader = (arm: Arm) => [...roster].sort((x, y) => rate(arm, y.id) - rate(arm, x.id))[0];
  const gate3 = leader('on').id === 'strat-g';

  const date = new Date().toISOString().slice(0, 10);
  const dir = resolve(cwd, 'ai-agents/architect/reports');
  mkdirSync(dir, { recursive: true });
  const armRow = (arm: Arm) => {
    const games = rows.filter(row => row.arm === arm);
    return `| ${arm} | ${games.length} | ${pct(games.filter(row => row.endedBy === 'destruction').length, games.length)} | ${(games.reduce((sum, row) => sum + row.cycles, 0) / Math.max(1, games.length)).toFixed(2)} | ${Math.round(games.reduce((sum, row) => sum + row.ms, 0) / Math.max(1, games.length))} |`;
  };
  const lines = [
    `# Phase 6 arena — ${date}`,
    '',
    `${roster.length} personalities, ${roster.length * (roster.length - 1)} ordered pairs × ${seeds} seeds, board reading off (Phase 5 behaviour) and on, same seeds; live league rules (Servers ${rules.serverPower.primary}/${rules.serverPower.backup}, destruction VP ${rules.serverVP.primary}/${rules.serverVP.backup}, last Cycle ${rules.lastCycle}). Invalid games skipped: ${invalid}. Wall time ${Math.round((Date.now() - started) / 1000)}s on ${workers} workers.`,
    '',
    '| Board reading | Games | Destruction ending | Avg Cycles | ms / game |',
    '| --- | --- | --- | --- | --- |',
    armRow('off'), armRow('on'),
    '',
    `## Gate 1: Strat-G pivots when losing the race at Cycle ${PROBE_CYCLE} — ${gate1 ? 'pass' : 'fail'}`,
    '',
    `"Losing" is the Cycle-${PROBE_CYCLE} race projection (logged in both arms). Gate: Strat-G pivots in at least 60% of those games, and wins more of them than with board reading off on the same seeds (the games where it was losing with board reading off).`,
    '',
    '| Board reading | Losing at Cycle 8 | Pivoted | Wins in those games | Same seeds as off: wins |',
    '| --- | --- | --- | --- | --- |',
    ...arms.map(arm => `| ${arm} | ${strat[arm].losing} | ${strat[arm].pivoted} (${pct(strat[arm].pivoted, strat[arm].losing)}) | ${strat[arm].wins}/${strat[arm].games} (${pct(strat[arm].wins, strat[arm].games)}) | ${paired[arm].wins}/${paired[arm].games} (${pct(paired[arm].wins, paired[arm].games)}) |`),
    '',
    'How those games were projected to end at Cycle 8, and how they did end (Strat-G losing at Cycle 8 with board reading off):',
    '',
    '| Projected ender | Games | Strat-G won | Ended by destruction | Strat-G lost both Servers |',
    '| --- | --- | --- | --- | --- |',
    ...['them', 'me', 'limit'].map(ender => {
      const games = seated('off', 'strat-g').filter(entry => entry.row.read[entry.seat].losingAt8 === true && entry.row.read[entry.seat].enderAt8 === ender);
      return `| ${ender === 'me' ? 'Strat-G kills both' : ender === 'them' ? 'opponent kills both' : 'Cycle limit'} | ${games.length} | ${pct(games.filter(entry => entry.row.winner === entry.seat).length, games.length)} | ${pct(games.filter(entry => entry.row.endedBy === 'destruction').length, games.length)} | ${pct(games.filter(entry => entry.row.kills[1 - entry.seat] >= 2).length, games.length)} |`;
    }),
    '',
    `## Gate 2: T-5 kills both Servers and still loses 40-60% — ${gate2 ? 'pass' : 'fail'}`,
    '',
    'Gate: T-5 destroys both enemy Servers in at least 100 of 120 games (83%) against every opponent, and loses 40-60% of its games overall.',
    '',
    `| Opponent | ${arms.map(arm => `Full kills (${arm})`).join(' | ')} | ${arms.map(arm => `T-5 losses (${arm})`).join(' | ')} |`,
    `| --- | ${arms.map(() => '---').join(' | ')} | ${arms.map(() => '---').join(' | ')} |`,
    ...roster.filter(bot => bot.id !== 't-5').map(bot => `| ${bot.name} | ${arms.map(arm => `${t5[arm][bot.id].fullKills}/${t5[arm][bot.id].games} (${pct(t5[arm][bot.id].fullKills, t5[arm][bot.id].games)})`).join(' | ')} | ${arms.map(arm => pct(t5[arm][bot.id].losses, t5[arm][bot.id].games)).join(' | ')} |`),
    `| All | ${arms.map(arm => `${t5Total(arm).fullKills}/${t5Total(arm).games} (${pct(t5Total(arm).fullKills, t5Total(arm).games)})`).join(' | ')} | ${arms.map(arm => pct(t5Total(arm).losses, t5Total(arm).games)).join(' | ')} |`,
    '',
    `## Gate 3: Strat-G has the highest win rate — ${gate3 ? 'pass' : 'fail'} (leader with board reading on: ${leader('on').name}; off: ${leader('off').name})`,
    '',
    '| Personality | Win rate (off) | Win rate (on) | Games that pivoted (on) | Stances taken (on, games) |',
    '| --- | --- | --- | --- | --- |',
    ...roster.map(bot => {
      const off = byPersonality[bot.id].off, on = byPersonality[bot.id].on;
      const stances = Object.entries(on.stances).map(([stance, n]) => `${stance} ${n}`).join(', ') || 'none';
      return `| ${bot.name} | ${pct(off.wins, off.games)} | ${pct(on.wins, on.games)} | ${pct(on.pivoted, on.games)} | ${stances} |`;
    }),
    '',
  ];
  writeFileSync(resolve(dir, `${date}-phase6.md`), lines.join('\n'));
  writeFileSync(resolve(dir, `${date}-phase6.json`), JSON.stringify({ date, seeds, rules, invalid, byPersonality, strat, paired, t5, gates: { gate1, gate2, gate3 } }, null, 2));
  console.log(lines.join('\n'));
}
