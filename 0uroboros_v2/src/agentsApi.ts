import { useCallback, useEffect, useState } from 'react';
import { packHash } from '@0uroboros/content/hash';
import { DEFAULT_OPPONENTS, tieredOpponents } from '@0uroboros/engine/ai/opponents';
import type { RuleChange, SelfPlayRules } from '@0uroboros/engine/ai/selfPlay';
import type { StrategyProfile } from '@0uroboros/engine/ai/strategy';
import { upgradeDocument, validateContent, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import type { AgentDocument } from './AgentReader';

export type { RuleChange, SelfPlayRules };
export type AgentSettings = {
  agentsEnabled: boolean;
  astra: { enabled: boolean };
  stratG: { enabled: boolean; recordDecisions: boolean };
  t5: { enabled: boolean };
  dv8: { enabled: boolean };
  vpDog: { enabled: boolean };
  last2go: { enabled: boolean };
  league: { rounds: number; seedsPerBlock: number; ecoObserves: boolean; learning: boolean };
  leagueRules: SelfPlayRules;
  ecoStrat: { enabled: boolean; observeHumanGames: boolean; continuous: boolean; reportEvery: number; baselineGames: number };
};
/** League economy sums; older epochs lack the optional fields because they were recorded before tracking began. */
export type EconomyTally = {
  games: number;
  walletByCycle?: number[]; walletSamples?: number[];
  cardVp?: number; locationVp?: number; circuitVp?: number; vpSamples?: number;
  agents?: Record<string, AgentTally>; agentGames?: number;
  kills?: { games: number; first: number; firstCycles: number; second: number; secondCycles: number };
  drainByCycle?: number[]; drainSamples?: number[];
};
export type DeckClass = 'Action' | 'Utility' | 'Hacker' | 'Attack' | 'Horror';
/** One League agent's sums over the seats it played in an epoch. */
export type AgentTally = {
  seats: number; cycles: number; locationVp: number; cardVp: number; effectVp: number;
  banked: number; spent: number; deck: Record<DeckClass, number>;
  crypto?: number; vpCards?: number; deckSize?: number; deckSeats?: number;
};
export type ContentChange = {
  at: string; afterGames: number; fromRevision: number | null; toRevision: number | null;
  added: string[]; removed: string[]; edited: string[]; otherChanged: boolean;
  draftCostChanged: { from: string; to: string } | null;
};
export type ContentFingerprint = {
  revision: number | null; cards: { id: string; name: string; hash: string }[]; other: string; draftCost: string;
};
/** One league ruleset and its results; `metrics` compares it with the latest earlier epoch that had games. */
export type MetricRow = {
  id: string; label: string; unit: 'rate' | 'number'; targetLabel: string;
  before: number | null; after: number | null; verdict: 'closer' | 'further' | 'same' | 'n/a';
};
export type LeagueEpoch = {
  id: number; startedAt: string; rules: SelfPlayRules; rulesHash: string; changes: RuleChange[]; eloWiped: boolean; note?: string;
  runs: number; tally: EconomyTally;
  standings: { agent: string; elo: number | null; games: number; wins: number; losses: number; ties: number }[] | null;
  reportId?: string | null; comparedWith: number | null; metrics: MetricRow[];
  content?: { first: ContentFingerprint; last: ContentFingerprint; afterGames: number };
  contentChanges?: ContentChange[];
};
/** Strat-G, T-5, DV-8, VP-Dog and Last2Go share one learning loop and report the same status. */
export type LearnerStatus = {
  state: string; version: number; mode: string | null; record: { games: number; aiWins: number; humanWins: number; ties: number }; modelConfigured: boolean; model: string; activeTheories: number; error: string | null; paths: { notebook: string };
  experiment?: { id: string; hypothesis: string; change: string; stage: string; lab: string | null; field: string } | null; adoptedChanges?: number; experimentsConcluded?: number; ignoredGames?: number;
  agent?: { id: string; name: string; style: string | null }; snapshot?: string | null;
};
export type HeadToHead = { a: string; b: string; aWins: number; bWins: number; ties: number };
export type LeagueStatus = {
  running: boolean; stopping: boolean; resuming?: boolean; phase: 'rating' | 'trial' | null; round: number; rounds: number; learner: string | null;
  games: number; total: number; trialsSkipped?: number; playErrors?: number; startedAt: string | null; error: string | null;
  table: { agent: string; label: string | null; elo: number | null; games: number; wins: number; losses: number; ties: number }[];
  headToHead: HeadToHead[];
  lastRun: { startedAt: string; finishedAt: string; rounds: number; games: number; stopped: boolean; interrupted?: boolean; trialsSkipped?: number; playErrors?: number; trials: { agent: string; experimentId: string; result: string }[] } | null;
  window: number; latestRatio: number; blocksPerTrial: number; ratedSnapshots: number;
  /** Agents this far below the leader take a second trial each round. */
  catchUpGap: number; catchUp: string[];
};
export type ProfileChange = {
  economyUntilCycle?: number; chaosFromCycle?: number; vpFromCycle?: number; handCryptoTarget?: number; minBuyScore?: number; dilution?: number;
  weights?: Record<string, number>; cardBias?: Record<string, number>;
};
export type MentorTip = { rank: number; text: string; change: ProfileChange };
export type AppliedTip = { from: string; fromName: string; rank: number; text: string; change: ProfileChange; limited: boolean };
export type MentoringStatus = {
  running: boolean; error: string | null; file: string;
  store: { askedAt: string; mentors: Record<string, { name: string; label: string | null; mode: string; tips: MentorTip[] }>; recipients: Record<string, { tips: AppliedTip[]; change: ProfileChange }> } | null;
};
export type CoachingStatus = {
  running: boolean; error: string | null; file: string;
  phases: { economyUntilCycle: number; midgameMix: number; endgameFromCycle: number };
  store: { appliedAt: string; share: number; competitors: { id: string; name: string; version: string }[]; change: ProfileChange; lines: string[] } | null;
};
export type HumanTempoStatus = {
  games: number; minGames: number; share: number; applied: boolean; appliedAt: string | null; planBlurb: string | null; bands: string[];
  error: string | null; applying: boolean; file: string;
};
export type AgentsStatus = {
  settings: AgentSettings; effective: { astra: boolean; stratG: boolean; t5: boolean; dv8: boolean; vpDog: boolean; last2go: boolean; ecoStrat: boolean }; settingsFile: string;
  astra: {
    state: 'running' | 'ready' | 'unconfigured'; modelConfigured: boolean; model: string; running: boolean; lastError: string | null;
    lastReport: { id: string; at: string; kind: 'assessment' | 'follow-up' | 'human-study' } | null;
    paths: { advisor: string; reports: string };
  };
  astraStudy: {
    id: string; status: 'collecting' | 'analyzing' | 'applying' | 'complete' | 'cancelled' | 'failed'; createdAt: string;
    protocol: { id: 'astra-paired-seeds-2x2-v1'; version: 1; assignmentCount: 4; pairCount: 2 } | null;
    progress: { aggressive: number; balanced: number; total: number };
    target: { aggressive: number; balanced: number; total: number };
    next: {
      slot: number; arm: 'aggressive' | 'balanced'; pairId: string; seedLabel: 'A' | 'B'; opponent: 'strat-g';
    } | null;
    invalid: { at: string; gameId: string; reason: string }[];
    reportId: string | null; error: string | null;
    rollout?: { startedAt: string; completedAt: string | null; epochId: number | null } | null;
  } | null;
  stratG: LearnerStatus;
  t5: LearnerStatus;
  dv8: LearnerStatus;
  vpDog: LearnerStatus;
  last2go: LearnerStatus;
  league: LeagueStatus;
  mentoring: MentoringStatus;
  coaching: CoachingStatus;
  humanTempo: HumanTempoStatus;
  ecoStrat: {
    state: string; modelConfigured: boolean; model: string | null; preferredModels: string[]; build: { label: string } | null;
    baseline: { status: string; valid: number; target: number; invalid: number };
    gamesObserved: { currentBuild: number; invalid: number; allBuilds: number };
    hypotheses: number; observations: number; recommendations: number; study: string | null; research: { read: number; inaccessible: number } | null;
    lastReport: { id: string; at: string; kind: string; games?: number; markdown: string } | null; nextReportIn: number | null; errors: number; lastError: string | null;
    /** A report is queued or being written. */
    reporting?: boolean; reportFailure?: { at: string; message: string } | null;
    /** League games delivered to Eco-Strat but not yet read. */
    leagueBacklog?: number; busy?: string | null;
    paths: { journal: string; reports: string };
  };
  cohort: { running: boolean; kind: 'baseline' | 'evaluation' | null; phase?: 'studying' | 'researching' | 'playing' | null; seedBase: number | null; valid: number; invalid: number; target: number; error: string | null };
  rules: { current: SelfPlayRules; hash: string };
  /** Last Apply Epoch: the epoch whose rules the game client uses. */
  clientRules: { appliedAt: string | null; epochId: number | null };
};
/** What a running Eco-Strat cohort is waiting on; the first run on a new build studies and researches before any game. */
export const cohortPhaseLabel = (phase: AgentsStatus['cohort']['phase']) =>
  phase === 'studying' ? 'studying the new build first' : phase === 'researching' ? 'reading research first' : phase === 'playing' ? 'playing (Eco-Strat reads each game)' : 'starting';
export type AgentsPatch = {
  agentsEnabled?: boolean; astra?: Partial<AgentSettings['astra']>; stratG?: Partial<AgentSettings['stratG']>; t5?: Partial<AgentSettings['t5']>; dv8?: Partial<AgentSettings['dv8']>; vpDog?: Partial<AgentSettings['vpDog']>;
  last2go?: Partial<AgentSettings['last2go']>;
  league?: Partial<AgentSettings['league']>; ecoStrat?: Partial<AgentSettings['ecoStrat']>;
};
export type AgentsApi = ReturnType<typeof useAgents>;

async function readJson<T>(response: Response): Promise<T> {
  const value = await response.json() as T & { error?: string; errors?: string[] };
  if (!response.ok) throw new Error(value.errors?.[0] ?? value.error ?? `Request failed (${response.status}).`);
  return value;
}

export type PublishedOpponent = { label: string; revision: number; hash: string };
/**
 * Writes the agent's current best profile into the content pack as its opponent entry, through the studio's
 * revision-checked `/api/content` save (a concurrent studio save makes this fail rather than overwrite it). Biases on
 * cards the pack has disabled are dropped. Commit and deploy the pack to ship it.
 */
export async function publishOpponent(agent: string): Promise<PublishedOpponent> {
  const best = await readJson<{ label: string; profile: StrategyProfile }>(await fetch(`/api/agents/publishable?agent=${encodeURIComponent(agent)}`, { cache: 'no-store' }));
  const stored = await readJson<{ revision: number; document: unknown }>(await fetch('/api/content', { cache: 'no-store' }));
  const document = upgradeDocument(stored.document) as ContentDocument;
  const enabled = new Set(document.cards.filter(card => card.enabled).map(card => card.definitionId ?? card.id));
  const profile = { ...best.profile, cardBias: Object.fromEntries(Object.entries(best.profile.cardBias).filter(([id]) => enabled.has(id))) };
  const opponents = document.opponents ?? [];
  const current = opponents.find(entry => entry.personality === agent) ?? DEFAULT_OPPONENTS.find(entry => entry.id === agent);
  if (!current) throw new Error(`${agent} is not an opponent.`);
  const tiers = tieredOpponents([{ id: agent, name: current.name, style: current.style, profile }]);
  const at = opponents.findIndex(item => item.personality === agent);
  const rest = opponents.filter(item => item.personality !== agent);
  const next: ContentDocument = { ...document, opponents: at < 0 ? [...rest, ...tiers] : [...rest.slice(0, at), ...tiers, ...rest.slice(at)] };
  const errors = validateContent(next);
  if (errors.length) throw new Error(errors[0]);
  const saved = await readJson<{ revision: number }>(await fetch('/api/content', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: stored.revision, document: next }),
  }));
  return { label: best.label, revision: saved.revision, hash: packHash(next) };
}

/** Polls the local agents API while `active`; keys never reach the client, only "model configured" does. */
export function useAgents(active = true) {
  const [status, setStatus] = useState<AgentsStatus | null>(null);
  const [error, setError] = useState('');
  const [docs, setDocs] = useState<AgentDocument[]>([]);
  const [epochs, setEpochs] = useState<LeagueEpoch[]>([]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/agents/status', { cache: 'no-store' });
      if (!response.ok) throw new Error(response.status === 404 ? 'Agents run only with the local dev server.' : `Status unavailable (${response.status}).`);
      setStatus(await response.json() as AgentsStatus); setError('');
      const [listed, history] = await Promise.all([fetch('/api/agents/documents', { cache: 'no-store' }), fetch('/api/agents/league/epochs', { cache: 'no-store' })]);
      if (listed.ok) setDocs(await listed.json() as AgentDocument[]);
      if (history.ok) setEpochs(await history.json() as LeagueEpoch[]);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Agents unavailable.'); }
  }, []);
  useEffect(() => {
    if (!active) return;
    void refresh(); const timer = window.setInterval(() => void refresh(), 2500);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  const send = useCallback(async (path: string, method: 'PUT' | 'POST', body?: unknown) => {
    try {
      const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const value = await response.json() as AgentsStatus & { error?: string };
      if (!response.ok) throw new Error(value.error ?? `Request failed (${response.status}).`);
      setStatus(value); setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Request failed.'); }
  }, []);
  const update = useCallback((patch: AgentsPatch) => send('/api/agents/settings', 'PUT', patch), [send]);
  const act = useCallback((agent: 'astra' | 'eco-strat' | 'league' | 'mentoring' | 'coaching', action: string, body?: unknown) => send(`/api/agents/${agent}/${action}`, 'POST', body), [send]);
  /** Saves the ruleset as a new league epoch (wiping Elo unless told not to). Resolves true on success. */
  const applyRules = useCallback(async (rules: SelfPlayRules, options: { wipeElo: boolean; note?: string }) => {
    try {
      const response = await fetch('/api/agents/league/epoch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules, ...options }) });
      const value = await response.json() as { status?: AgentsStatus; epochs?: LeagueEpoch[]; error?: string };
      if (!response.ok || !value.status) throw new Error(value.error ?? `Request failed (${response.status}).`);
      setStatus(value.status); setEpochs(value.epochs ?? []); setError('');
      return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Request failed.'); return false; }
  }, []);

  /** Writes the current epoch's VP and Circuit reward rules into the game client's defaults. */
  const applyClientRules = useCallback(() => send('/api/agents/league/apply-client', 'POST'), [send]);

  const assessAstra = useCallback(() => act('astra', 'assess'), [act]);
  const askAstra = useCallback((question: string) => act('astra', 'advise', { question }), [act]);
  const startAstraStudy = useCallback(() => send('/api/agents/astra/study/start', 'POST'), [send]);
  const cancelAstraStudy = useCallback(() => send('/api/agents/astra/study/cancel', 'POST'), [send]);
  const retryAstraRollout = useCallback(() => send('/api/agents/astra/study/rollout', 'POST'), [send]);
  return { status, error, docs, epochs, update, act, assessAstra, askAstra, startAstraStudy, cancelAstraStudy, retryAstraRollout, applyRules, applyClientRules, refresh, chat: chatWithStrat };
}

export type ChatAudience = 'strat-g' | 'eco-strat' | 't-5' | 'dv-8' | 'vp-dog' | 'last-2go' | 'both' | 'all';
export type ChatReply = {
  speaker: 'strat-g' | 'eco-strat' | 't-5' | 'dv-8' | 'vp-dog' | 'last-2go';
  answer: string;
  questionsForMel: string[];
  complaints: string[];
  learned: string[];
  confidence: string;
  sources: { id: string; at?: string }[];
};
export type ChatResult = { replies: ChatReply[]; model: string | null; error?: string };
export type ChatHistoryTurn = { role: 'user' | 'assistant'; content: string; speaker?: string };

/** Temporary Chat Q&A tuner; Mel's guidance is written into agent notes / Eco journal. */
export async function chatWithStrat(audience: ChatAudience, message: string, history: ChatHistoryTurn[] = []): Promise<ChatResult> {
  const response = await fetch('/api/agents/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audience, message, history }),
  });
  const value = await response.json() as ChatResult & { error?: string };
  if (!response.ok && !value.replies?.length) throw new Error(value.error ?? `Chat failed (${response.status}).`);
  return value;
}

export const CHAT_KICKOFF_MESSAGE = [
  'Open a temporary designer Q&A tuning session.',
  'Give your top 3 complaints about the current design (game health, economy, strategy, or your play style goals).',
  'Ask up to 2 clarifying questions about mechanics or designer intent you are unsure about.',
  'Be concrete and cite CONTEXT numbers when you have them; say "not recorded" when you do not.',
].join(' ');

export function formatChatReplyContent(reply: ChatReply): string {
  const parts = [reply.answer];
  if (reply.complaints.length) parts.push(`Complaints:\n${reply.complaints.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);
  if (reply.questionsForMel.length) parts.push(`Questions for Mel:\n${reply.questionsForMel.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);
  if (reply.learned.length) parts.push(`Learned:\n${reply.learned.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);
  parts.push(`Confidence: ${reply.confidence}`);
  return parts.join('\n\n');
}
