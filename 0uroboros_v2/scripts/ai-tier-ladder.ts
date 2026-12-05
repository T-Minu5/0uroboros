/**
 * Tier-separation arena (VALIDATION H6, roadmap Phase 7): for each personality, the stronger tier plays the weaker tier
 * of the same personality, seats swapped on every seed, under the live league rules. Pairs: Expert vs Intermediate
 * and Intermediate vs Novice.
 *   npm run ai:ladder                         300 seeds per personality and pair (600 games each), all five personalities
 *   npm run ai:ladder -- --seeds 50 --workers 12 --personalities strat-g,t-5 --pairs expert-intermediate
 *   --samples 12                              Expert hidden-card samples (default: the tier's own, 8)
 *   --knobs '{"novice":{"mistakeRate":0.2}}'   trial difficulty knobs over SPEC Section 9 (reported, never saved)
 * Writes ai-agents/architect/reports/<date>-phase7.md and a JSON sidecar.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { compileForSelfPlay, playSelfPlayGame, sanitizeSelfPlayRules } from '../packages/engine/src/ai/selfPlay';
import { DEFAULT_OPPONENTS, opponentSlug } from '../packages/engine/src/ai/opponents';
import { sanitizeProfile } from '../packages/engine/src/ai/strategy';
import { TIER_KNOBS, type Tier, type TierKnobs } from '../packages/engine/src/ai/brain/skill';
import type { ContentDocument } from '../packages/engine/src/authoring/contentModel';
import type { DecisionRecord } from '../packages/engine/src/runtime';

type PairId = 'expert-intermediate' | 'intermediate-novice';
const PAIRS: Record<PairId, { strong: Tier; weak: Tier; rate: number; low: number }> = {
  'expert-intermediate': { strong: 'expert', weak: 'intermediate', rate: 0.6, low: 0.55 },
  'intermediate-novice': { strong: 'intermediate', weak: 'novice', rate: 0.65, low: 0.6 },
};
type Job = { bot: number; seed: number; pair: PairId; strong: 0 | 1 };
type Look = Extract<DecisionRecord, { kind: 'lookahead' }>;
type SeatHealth = { plans: number; illegal: number; random: number; fallbacks: number };
type Row = {
  bot: string; seed: number; pair: PairId; strong: 0 | 1; winner: 0 | 1 | null; ms: number;
  looks: { count: number; changed: number; ms: number[]; timeouts: number };
  health: Record<'strong' | 'weak', SeatHealth>;
};

const cwd = process.cwd();
const document = (JSON.parse(readFileSync(resolve(cwd, 'content/authored-content.json'), 'utf8')) as { document: ContentDocument }).document;
const rules = sanitizeSelfPlayRules(JSON.parse(readFileSync(resolve(cwd, 'ai-agents/settings.json'), 'utf8')).leagueRules);
const published = (document as unknown as { opponents?: { id: string; profile: unknown }[] }).opponents ?? [];
const roster = DEFAULT_OPPONENTS.map(bot => {
  const live = published.find(entry => entry.id === opponentSlug(bot.id, 'expert'));
  return { id: bot.id, name: bot.name, profile: live ? sanitizeProfile(live.profile, bot.profile) : bot.profile };
});

function health(decisions: DecisionRecord[], seat: 0 | 1): SeatHealth {
  const own = decisions.filter(entry => 'owner' in entry && entry.owner === seat);
  return {
    plans: own.filter(entry => entry.kind === 'plan').length,
    illegal: own.filter(entry => entry.kind === 'ai-illegal').length,
    random: own.filter(entry => entry.kind === 'choice' && entry.method === 'random').length,
    fallbacks: own.filter(entry => entry.kind === 'plan' && entry.method !== 'brain').length,
  };
}

function play(content: ReturnType<typeof compileForSelfPlay>, job: Job): Row | null {
  const bot = roster[job.bot];
  const { strong, weak } = PAIRS[job.pair];
  const result = playSelfPlayGame({
    content, seed: 9000 + job.seed, strategy: bot.profile,
    seatStrategies: [bot.profile, bot.profile],
    seatTiers: job.strong === 0 ? [strong, weak] : [weak, strong],
    recordDecisions: true, rules, lookaheadBudget: workerData.budget,
  });
  if (!result.valid || !result.report) return null;
  const decisions = result.report.decisions;
  const looks = decisions.filter((entry): entry is Look => entry.kind === 'lookahead' && entry.owner === job.strong);
  return {
    bot: bot.id, seed: job.seed, pair: job.pair, strong: job.strong, winner: result.report.winner, ms: result.durationMs,
    looks: {
      count: looks.length, changed: looks.filter(entry => entry.chosen !== 0).length, ms: looks.map(entry => entry.ms),
      timeouts: decisions.filter(entry => entry.kind === 'ai-timeout').length,
    },
    health: { strong: health(decisions, job.strong), weak: health(decisions, (1 - job.strong) as 0 | 1) },
  };
}

/** Wilson score interval lower bound at 95%. */
function wilsonLow(wins: number, n: number): number {
  if (!n) return 0;
  const z = 1.96, p = wins / n;
  return (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n);
}

const applyKnobs = (trial: Partial<Record<Tier, Partial<TierKnobs>>>) => { for (const [tier, knobs] of Object.entries(trial)) Object.assign(TIER_KNOBS[tier as Tier], knobs); };

if (!isMainThread) {
  applyKnobs(workerData.knobs);
  const content = compileForSelfPlay(document);
  for (const job of workerData.jobs as Job[]) parentPort!.postMessage({ row: play(content, job) });
  parentPort!.postMessage({ done: true });
} else {
  const arg = (name: string, fallback: string) => {
    const at = process.argv.indexOf(`--${name}`);
    return at >= 0 ? process.argv[at + 1] ?? fallback : fallback;
  };
  const seeds = Number(arg('seeds', '300'));
  const wanted = arg('personalities', roster.map(bot => bot.id).join(',')).split(',');
  const pairs = arg('pairs', Object.keys(PAIRS).join(',')).split(',') as PairId[];
  const workers = Math.max(1, Number(arg('workers', String(Math.max(1, Math.min(12, availableParallelism() - 2))))));
  const samples = arg('samples', '');
  const budget = { capMs: 5000, ...(samples ? { determinizations: Number(samples) } : {}) };
  const knobs = JSON.parse(arg('knobs', '{}')) as Partial<Record<Tier, Partial<TierKnobs>>>;
  const jobs: Job[] = [];
  for (const pair of pairs) for (const [bot, entry] of roster.entries()) if (wanted.includes(entry.id)) {
    for (let seed = 1; seed <= seeds; seed++) for (const strong of [0, 1] as const) jobs.push({ bot, seed, pair, strong });
  }
  const rows: Row[] = [];
  let invalid = 0, finished = 0;
  const started = Date.now();
  await Promise.all(Array.from({ length: workers }, (_, index) => new Promise<void>((done, fail) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: jobs.filter((_, at) => at % workers === index), budget, knobs } });
    worker.on('message', (message: { row?: Row | null; done?: boolean }) => {
      if (message.done) { void worker.terminate(); done(); return; }
      finished++;
      if (message.row) rows.push(message.row); else invalid++;
      if (finished % 50 === 0) process.stdout.write(`\r${finished}/${jobs.length} games, ${Math.round((Date.now() - started) / 1000)}s   `);
    });
    worker.on('error', fail);
  })));
  process.stdout.write('\n');

  const pct = (value: number) => `${(100 * value).toFixed(1)}%`;
  const quantile = (values: number[], q: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
  };
  const summary = pairs.flatMap(pair => roster.filter(bot => wanted.includes(bot.id)).map(bot => {
    const games = rows.filter(row => row.bot === bot.id && row.pair === pair);
    const decided = games.filter(row => row.winner !== null);
    const wins = decided.filter(row => row.winner === row.strong).length;
    const rate = decided.length ? wins / decided.length : 0;
    const low = wilsonLow(wins, decided.length);
    const sum = (read: (row: Row) => number) => games.reduce((total, row) => total + read(row), 0);
    const looks = games.flatMap(row => row.looks.ms);
    return {
      pair, id: bot.id, name: bot.name, games: games.length, decided: decided.length, ties: games.length - decided.length, wins, rate, low,
      pass: rate >= PAIRS[pair].rate && low > PAIRS[pair].low,
      looks: sum(row => row.looks.count), changed: sum(row => row.looks.changed), timeouts: sum(row => row.looks.timeouts),
      p50: quantile(looks, 0.5), p95: quantile(looks, 0.95),
      strong: { plans: sum(row => row.health.strong.plans), illegal: sum(row => row.health.strong.illegal), random: sum(row => row.health.strong.random), fallbacks: sum(row => row.health.strong.fallbacks) },
      weak: { plans: sum(row => row.health.weak.plans), illegal: sum(row => row.health.weak.illegal), random: sum(row => row.health.weak.random), fallbacks: sum(row => row.health.weak.fallbacks) },
      msPerGame: sum(row => row.ms) / Math.max(1, games.length),
    };
  }));
  const allPass = summary.every(entry => entry.pass);
  const date = new Date().toISOString().slice(0, 10);
  const dir = resolve(cwd, 'ai-agents/architect/reports');
  mkdirSync(dir, { recursive: true });
  const tierName = (tier: Tier) => tier[0].toUpperCase() + tier.slice(1);
  const lines = [
    `# Phase 7 tier separation — ${date}`,
    '',
    `Stronger tier against the weaker tier of the same personality, ${seeds} seeds per personality and pair with seats swapped on every seed (${seeds * 2} games each); live league rules (Servers ${rules.serverPower.primary}/${rules.serverPower.backup}, destruction VP ${rules.serverVP.primary}/${rules.serverVP.backup}, last Cycle ${rules.lastCycle}). Expert budget: ${samples ? `${samples} hidden-card samples` : 'the tier\'s own (8 samples, 4 plans)'}. ${Object.keys(knobs).length ? `Trial knobs: \`${JSON.stringify(knobs)}\`. ` : ''}Invalid games skipped: ${invalid}. Wall time ${Math.round((Date.now() - started) / 1000)}s on ${workers} workers.`,
    '',
    `**Overall: ${allPass ? 'pass' : 'fail'}.**`,
    '',
    ...pairs.flatMap(pair => {
      const { strong, weak, rate, low } = PAIRS[pair];
      return [
        `## ${tierName(strong)} vs ${tierName(weak)} (gate: ${tierName(strong)} wins at least ${pct(rate)} of decided games, lower 95% bound above ${pct(low)})`,
        '',
        `| Personality | Games | Ties | ${tierName(strong)} wins | Win rate | Lower 95% bound | Gate |`,
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...summary.filter(entry => entry.pair === pair).map(entry => `| ${entry.name} | ${entry.games} | ${entry.ties} | ${entry.wins}/${entry.decided} | ${pct(entry.rate)} | ${pct(entry.low)} | ${entry.pass ? 'pass' : 'fail'} |`),
        '',
      ];
    }),
    '## Legality by tier (gate: 0 illegal steps and 0 random picks at every tier)',
    '',
    '| Pair | Personality | Strong: plans / illegal / random / fallbacks | Weak: plans / illegal / random / fallbacks | ms / game |',
    '| --- | --- | --- | --- | --- |',
    ...summary.map(entry => `| ${entry.pair} | ${entry.name} | ${entry.strong.plans} / ${entry.strong.illegal} / ${entry.strong.random} / ${entry.strong.fallbacks} | ${entry.weak.plans} / ${entry.weak.illegal} / ${entry.weak.random} / ${entry.weak.fallbacks} | ${Math.round(entry.msPerGame)} |`),
    '',
    '## Expert look-ahead (Expert vs Intermediate only)',
    '',
    '| Personality | Look-ahead turns | Changed | Plan ms p50 | Plan ms p95 | ai-timeout |',
    '| --- | --- | --- | --- | --- | --- |',
    ...summary.filter(entry => entry.pair === 'expert-intermediate').map(entry => `| ${entry.name} | ${entry.looks} | ${entry.looks ? pct(entry.changed / entry.looks) : 'n/a'} | ${entry.p50} | ${entry.p95} | ${entry.timeouts} |`),
    '',
  ];
  writeFileSync(resolve(dir, `${date}-phase7.md`), lines.join('\n'));
  writeFileSync(resolve(dir, `${date}-phase7.json`), JSON.stringify({ date, seeds, pairs, budget, knobs, rules, invalid, summary, allPass }, null, 2));
  console.log(lines.join('\n'));
}
