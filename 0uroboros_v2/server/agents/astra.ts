import { readFile, readdir } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { DEFAULT_LAST_CYCLE } from '@0uroboros/engine/game';
import { createGuardedWriter } from './ecoJournal';

export const ASTRA_SNAPSHOT_SCHEMA = 1;
export const ASTRA_REPORT_SCHEMA = 1;
export const ASTRA_DESIGNER_BRIEF = [
  '0uroboros is fundamentally a good game, but its card economy feels off.',
  'Outcomes range from extremely close games to snowballs and scheduled-limit stalls.',
  'Late finishers do not reliably end games.',
  'The design target is substantially more Server kills by Cycle 12, if card economy, offer timing and draw latency can support it.',
  'Recommendations are candidates for designer review only. Never mutate cards, rules, Draft bands, Epochs or formula values.',
].join(' ');

export type AstraSnapshot = {
  schema: 1;
  generatedAt: string;
  rulesHash: string;
  contentRevision: number | null;
  contentHash: string;
  currentEpoch: unknown;
  historicalEpoch: unknown | null;
  evidencePopulation: {
    currentEpochGames: number;
    historicalEpochGames: number;
    humanGames: number;
    warnings: string[];
  };
  rulesAndCards: unknown;
  draft: unknown;
  cardBudget: unknown;
  leagueMetrics: unknown;
  humanMatchups: unknown;
  sampledGames: unknown[];
};

export type AstraReport = {
  schema: 1;
  id: string;
  at: string;
  model: string;
  kind: 'assessment' | 'follow-up' | 'human-study';
  question: string | null;
  rulesHash: string;
  contentRevision: number | null;
  contentHash: string;
  evidence: AstraSnapshot['evidencePopulation'];
  markdown: string;
  recommendationOnly: true;
  toolCalls: { name: string; arguments: unknown }[];
};

type ToolCall = { type: 'function_call'; call_id: string; name: string; arguments?: string };
type ResponseOutput = ToolCall | { type: string; text?: string; content?: { type?: string; text?: string }[] };
type ResponsesResult = { id?: string; output?: ResponseOutput[]; output_text?: string; error?: { message?: string } };

export type AstraOptions = {
  root: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  loadSnapshot: () => Promise<AstraSnapshot>;
  loadStudy?: () => Promise<unknown>;
  now?: () => string;
};

const TOOL_NAMES = ['current_epoch', 'historical_epoch', 'league_metrics', 'human_matchups', 'human_play_study', 'card_budget_and_effects', 'draft_rules', 'sampled_games'] as const;
type ToolName = typeof TOOL_NAMES[number];
const isToolName = (name: string): name is ToolName => (TOOL_NAMES as readonly string[]).includes(name);

const toolDefinitions = TOOL_NAMES.map(name => ({
  type: 'function',
  name,
  description: ({
    current_epoch: 'Read the active Epoch and its explicit measurement warnings.',
    historical_epoch: 'Read the latest prior measured Epoch, strictly as historical context.',
    league_metrics: 'Read aggregate league tempo, close-game, snowball, stall and kill-by-Cycle evidence.',
    human_matchups: 'Read anonymized all-agent human matchup summaries.',
    human_play_study: 'Read the current controlled paired-seed human study, assignments, detailed decisions and deterministic summaries.',
    card_budget_and_effects: 'Read the authoring formula, constants, per-card components and complete executable card effect buses.',
    draft_rules: 'Read authoritative Draft slot probabilities, cost bands and offer rules.',
    sampled_games: 'Read a bounded anonymized sample of game evidence.',
  } satisfies Record<ToolName, string>)[name],
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  strict: true,
}));

function toolResult(snapshot: AstraSnapshot, name: ToolName) {
  switch (name) {
    case 'current_epoch': return { currentEpoch: snapshot.currentEpoch, population: snapshot.evidencePopulation };
    case 'historical_epoch': return { historicalEpoch: snapshot.historicalEpoch, population: snapshot.evidencePopulation };
    case 'league_metrics': return snapshot.leagueMetrics;
    case 'human_matchups': return snapshot.humanMatchups;
    case 'human_play_study': return null;
    case 'card_budget_and_effects': return { cardBudget: snapshot.cardBudget, rulesAndCards: snapshot.rulesAndCards };
    case 'draft_rules': return snapshot.draft;
    case 'sampled_games': return snapshot.sampledGames;
  }
}

const reportId = (at: string) => at.replace(/[:.]/g, '-');
const textFromResponse = (response: ResponsesResult) => {
  if (response.output_text?.trim()) return response.output_text.trim();
  return (response.output ?? []).flatMap(item => item.type === 'message'
    ? (item.content ?? []).map(part => part.text ?? '')
    : item.type === 'output_text' ? [item.text ?? ''] : []).join('\n').trim();
};
const safeError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/sk-[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 600);
};

function compactHumanStudy(value: unknown) {
  if (!value || typeof value !== 'object') return value;
  const state = value as { id?: unknown; status?: unknown; protocol?: unknown; designNote?: unknown; provenance?: unknown; assignments?: { id?: string; slot?: number; arm?: string; seed?: number; pairId?: string; pairIndex?: number; seedLabel?: string; gameId?: string | null }[]; invalid?: unknown; games?: { id?: string; study?: { assignmentId?: string }; report?: Record<string, unknown> }[] };
  return {
    id: state.id, status: state.status, protocol: state.protocol, designNote: state.designNote, provenance: state.provenance, assignments: state.assignments, invalid: state.invalid,
    games: (state.games ?? []).map(game => {
      const report = game.report ?? {};
      return {
        id: game.id,
        assignment: state.assignments?.find(item => item.id === game.study?.assignmentId),
        outcome: { winner: report.winner, endedReason: report.endedReason, cycle: report.cycle, finalVP: report.finalVP, servers: report.servers, finalScore: report.finalScore },
        purchases: Array.isArray(report.purchases) ? report.purchases.filter((item: { owner?: number }) => item.owner === 0) : [],
        cycles: report.cycles,
        humanDecisions: Array.isArray(report.decisions) ? report.decisions.filter((item: { owner?: number; kind?: string }) => item.owner === 0 || item.kind?.startsWith('human-')) : [],
        telemetry: report.telemetry,
      };
    }),
  };
}

export function createAstraAdvisor(options: AstraOptions) {
  const writer = createGuardedWriter(options.root);
  const model = options.model?.trim() || 'gpt-5.6-sol';
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date().toISOString());
  let running = false;
  let lastError: string | null = null;
  let lastReport: AstraReport | null = null;

  const readLatestReport = async () => {
    if (lastReport) return lastReport;
    const files = (await readdir(writer.path('reports')).catch(() => [] as string[])).filter(name => name.endsWith('.json')).sort().reverse();
    for (const file of files) {
      try {
        const value = JSON.parse(await readFile(writer.path(`reports/${file}`), 'utf8')) as AstraReport;
        if (value.schema === ASTRA_REPORT_SCHEMA && value.recommendationOnly === true) return (lastReport = value);
      } catch { /* skip malformed or partial historical artifacts */ }
    }
    return null;
  };
  void readLatestReport();

  const status = () => ({
    state: running ? 'running' : options.apiKey ? 'ready' : 'unconfigured',
    modelConfigured: Boolean(options.apiKey),
    model,
    running,
    lastError,
    lastReport: lastReport ? { id: lastReport.id, at: lastReport.at, kind: lastReport.kind } : null,
    paths: { advisor: 'ai-agents/astra/ADVISOR.md', reports: 'ai-agents/astra/reports' },
  });

  async function request(input: unknown[]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);
    try {
      const response = await fetchImpl('https://api.openai.com/v1/responses', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.apiKey}` },
        body: JSON.stringify({
          model,
          instructions: [
            'You are Astra, the read-only senior balance advisor for 0uroboros.',
            ASTRA_DESIGNER_BRIEF,
            'Use the bounded tools before reaching conclusions. Separate hard measurements, historical context, assumptions and missing data.',
            'Epoch populations are not interchangeable. Never describe prior-Epoch games as measurements of the current Epoch.',
            'Reassess E = V / B(cost) + cryptoFloorPenalty, including weights, baseline shape, timing, offer availability and draw/deploy latency.',
            'Return a concise but substantive Markdown report with: evidence limits; current health; formula critique; economy/tempo diagnosis; prioritized experiments; predicted metrics; risks; and sample-size requirements.',
          ].join('\n'),
          input,
          tools: toolDefinitions,
          tool_choice: 'auto',
          max_output_tokens: 8000,
        }),
      });
      const value = await response.json() as ResponsesResult;
      if (!response.ok) throw new Error(value.error?.message ?? `Astra API failed (${response.status}).`);
      return value;
    } finally { clearTimeout(timer); }
  }

  async function run(kind: AstraReport['kind'], question: string | null) {
    if (running) throw Object.assign(new Error('Astra is already running.'), { status: 409 });
    if (!options.apiKey) throw Object.assign(new Error('Astra needs OPENAI_API_KEY.'), { status: 503 });
    running = true; lastError = null;
    try {
      const snapshot = await options.loadSnapshot();
      const study = compactHumanStudy(await options.loadStudy?.());
      const prompt = kind === 'assessment'
        ? `Run the holistic balance assessment. Snapshot provenance: ${JSON.stringify({ rulesHash: snapshot.rulesHash, contentRevision: snapshot.contentRevision, contentHash: snapshot.contentHash, population: snapshot.evidencePopulation })}`
        : kind === 'human-study'
          ? `Analyze the completed controlled human play study. Compare paired seeds and the aggressive versus balanced arms. Inspect economy, Draft decisions, lane/VP architecture, Server pressure, latency, and reversals. Recommend a clearer game arc while preserving both viable strategies. Study: ${JSON.stringify(study)}`
        : `Answer this designer follow-up using the same bounded evidence contract: ${question}`;
      const input: unknown[] = [{ role: 'user', content: prompt }];
      const calls: AstraReport['toolCalls'] = [];
      let response = await request(input);
      for (let round = 0; round < 8; round++) {
        const pending = (response.output ?? []).filter((item): item is ToolCall => item.type === 'function_call');
        if (!pending.length) break;
        input.push(...(response.output ?? []));
        for (const call of pending) {
          if (!isToolName(call.name)) throw new Error(`Astra requested disallowed tool "${call.name}".`);
          let args: unknown = {};
          try { args = call.arguments ? JSON.parse(call.arguments) : {}; } catch { throw new Error(`Astra sent malformed arguments for ${call.name}.`); }
          calls.push({ name: call.name, arguments: args });
          input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(call.name === 'human_play_study' ? study : toolResult(snapshot, call.name)) });
        }
        response = await request(input);
      }
      const markdown = textFromResponse(response);
      if (!markdown) throw new Error('Astra returned no report text.');
      const at = now(), id = reportId(at);
      const report: AstraReport = {
        schema: ASTRA_REPORT_SCHEMA, id, at, model, kind, question,
        rulesHash: snapshot.rulesHash, contentRevision: snapshot.contentRevision, contentHash: snapshot.contentHash,
        evidence: snapshot.evidencePopulation, markdown, recommendationOnly: true, toolCalls: calls,
      };
      await writer.write(`reports/${id}.json`, `${JSON.stringify(report, null, 2)}\n`);
      await writer.write(`reports/${id}.md`, `${markdown}\n`);
      await writer.write('ADVISOR.md', [
        '# Astra Balance Advisor', '',
        `Assessment: ${at} · ${model} · Epoch rules ${snapshot.rulesHash} · content ${snapshot.contentRevision ?? 'unversioned'} (${snapshot.contentHash})`,
        '', ...snapshot.evidencePopulation.warnings.map(warning => `> ${warning}`), '',
        markdown, '', '_Recommendations only. No game content or settings were changed._', '',
      ].join('\n'));
      await writer.write('snapshot.json', `${JSON.stringify(snapshot, null, 2)}\n`);
      lastReport = report;
      return report;
    } catch (error) {
      lastError = safeError(error);
      throw Object.assign(new Error(lastError), { status: (error as { status?: number }).status });
    } finally { running = false; }
  }

  return {
    status,
    assess: () => run('assessment', null),
    assessStudy: () => run('human-study', null),
    advise: (question: string) => run('follow-up', question.trim().slice(0, 4000)),
    report: readLatestReport,
    snapshot: options.loadSnapshot,
  };
}

export async function readHumanGameRecords(roots: { agent: string; directory: string }[], limit = 24) {
  const records: { agent: string; file: string; report: Record<string, unknown> }[] = [];
  const perAgent = Math.max(1, Math.ceil(limit / Math.max(1, roots.length)));
  for (const root of roots) {
    const names = (await readdir(root.directory).catch(() => [] as string[])).filter(name => name.endsWith('.json')).sort().reverse();
    for (const name of names.slice(0, perAgent)) {
      try {
        const value = JSON.parse(await readFile(resolve(root.directory, name), 'utf8')) as { report?: unknown };
        const report = value.report && typeof value.report === 'object' ? value.report as Record<string, unknown> : value as Record<string, unknown>;
        records.push({ agent: root.agent, file: basename(name), report });
      } catch { /* malformed historical record is ignored and surfaced through sample counts */ }
    }
  }
  return records.sort((a, b) => b.file.localeCompare(a.file)).slice(0, limit);
}

export function summarizeHumanGames(records: Awaited<ReturnType<typeof readHumanGameRecords>>) {
  const empty = () => ({ games: 0, humanWins: 0, agentWins: 0, ties: 0, killsByCycle12: 0, scheduledStalls: 0 });
  const byAgent: Record<string, ReturnType<typeof empty>> = Object.fromEntries(
    ['strat-g', 't-5', 'dv-8', 'vp-dog', 'last-2go'].map(agent => [agent, empty()]),
  );
  const samples = records.map(({ agent, file, report }) => {
    const score = Array.isArray(report.finalVP) ? report.finalVP : Array.isArray(report.finalScore)
      ? (report.finalScore as { totalVP?: number }[]).map(item => item.totalVP ?? 0) : [0, 0];
    const reportedWinner = report.winner === 0 || report.winner === 1 ? report.winner : null;
    const winner = reportedWinner ?? (score[0] === score[1] ? null : score[0] > score[1] ? 0 : 1);
    const lastCycle = typeof report.lastCycle === 'number' ? report.lastCycle : DEFAULT_LAST_CYCLE;
    const cycles = typeof report.cycle === 'number' ? report.cycle : Array.isArray(report.cycles) ? report.cycles.length : 0;
    const telemetry = report.telemetry && typeof report.telemetry === 'object' ? report.telemetry as Record<string, unknown> : {};
    const source = Array.isArray(report.destructions) ? report.destructions : telemetry.destructions;
    const destructions = Array.isArray(source) ? source as { cycle?: number; victim?: number; by?: number }[] : [];
    const killsByCycle12 = destructions.filter(item => item.victim !== item.by && (item.cycle ?? 99) <= 12).length;
    const stall = String(report.endedReason ?? '').startsWith(`Cycle ${lastCycle} final Draft complete.`);
    const row = byAgent[agent] ??= empty();
    row.games++; if (winner === 0) row.humanWins++; else if (winner === 1) row.agentWins++; else row.ties++;
    row.killsByCycle12 += killsByCycle12; if (stall) row.scheduledStalls++;
    return { agent, file, winner: winner === 0 ? 'human' : winner === 1 ? 'agent' : 'tie', cycles, lastCycle, killsByCycle12, scheduledLimit: stall };
  });
  return { games: records.length, byAgent, samples };
}
