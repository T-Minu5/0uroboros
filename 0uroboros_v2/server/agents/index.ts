import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { relative, resolve } from 'node:path';
import { DEFAULT_STRATEGY, sanitizeProfile, versionLabel, type StrategyProfile } from '@0uroboros/engine/ai/strategy';
import { opponentBaseline } from '@0uroboros/engine/ai/opponents';
import type { ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import type { MatchReport } from '@0uroboros/engine/runtime';
import { DEFAULT_LAST_CYCLE } from '@0uroboros/engine/game';
import { createStrategist, type StratGGameRecord } from '../aiStrategist';
import { isLocalRequest } from '../contentApi';
import { sanitizeSelfPlayRules, selfPlayRulesHash } from '@0uroboros/engine/ai/selfPlay';
import { runCohort, type SelfPlayHarness } from './cohortRunner';
import { createEcoStrat } from './ecoStrat';
import { createEvidenceBus } from './evidence';
import { createOnlineEvidence } from './onlineEvidence';
import { createLeague, type LeagueMember } from './league';
import { compareTallies, contentBetween, contentFingerprint, createEpochStore } from './leagueEpochs';
import { clientRulesFor, createClientRulesStore } from './clientRules';
import { coach, coachingTips, combineTips, createCoachingStore, restrictTips, withoutCoaching, type CoachingStore } from './coaching';
import {
  appendWatchedGame, buildHumanTempoStore, createHumanTempoStore, humanTempoNotebookSection, humanTempoStatus, humanTempoTips,
  isWatchedHumanVsVpDog, tallyHumanPurchases, withoutHumanTempo, type HumanTempoStore, type WatchedGame,
} from './humanTempo';
import { baselineTips, createMentoringStore, handOff, TIPS_PER_MENTOR, type MentoringStore } from './mentoring';
import { DV_8, LAST_2GO, STRAT_G, STRAT_G_PHASES, T_5, VP_DOG } from './roster';
import { astraActive, createSettingsStore, dv8Active, ecoStratActive, last2goActive, stratGActive, t5Active, vpDogActive } from './settings';
import { chatWithStrat, isChatAudience, type ChatAudience, type ChatHistoryTurn, type ChatLearnerId, type LearnerChatBundle } from './chat';
import { ASTRA_SNAPSHOT_SCHEMA, createAstraAdvisor, readHumanGameRecords, summarizeHumanGames, type AstraSnapshot } from './astra';
import { BLOWOUT_MARGIN, CLOSE_MARGIN } from './ecoMetrics';
import { createAstraStudyStore } from './astraStudy';

/**
 * Wires the agents for the dev server. Whichever agent the human plays publishes the finished game to an
 * evidence bus; Eco-Strat subscribes. Nothing flows the other way: Eco-Strat is created without any handle
 * to the agents, and the routes here only read their status.
 *
 * Strat-G is the default opponent; the human can pick T-5, DV-8 (Novice, not league-rated), VP-Dog or Last2Go
 * instead (`/api/ai/*?agent=`). The league referee runs AI-vs-AI games between Strat-G, T-5, VP-Dog and Last2Go
 * and hands each one its own results only. Mentoring and coaching are the designer-run channels between agents:
 * VP-Dog's and DV-8's tips go into the baselines of T-5 and Strat-G, and coaching moves Strat-G's baseline a set
 * share toward its competitors' play.
 */
export type AgentSystemOptions = {
  cwd: string;
  env: Record<string, string | undefined>;
  loadModule: (path: string) => Promise<Record<string, unknown>>;
  log?: (message: string) => void;
};

const completeEnding = (report: MatchReport) => {
  const reason = report.endedReason ?? '';
  return reason.startsWith(`Cycle ${report.lastCycle ?? DEFAULT_LAST_CYCLE} final Draft complete.`) || reason.startsWith('Both Servers destroyed');
};

export function createAgentSystem(options: AgentSystemOptions) {
  const { cwd, env } = options;
  const log = options.log ?? ((message: string) => console.log(`[agents] ${message}`));
  const settings = createSettingsStore(resolve(cwd, 'ai-agents/settings.json'));
  const bus = createEvidenceBus(log);
  const stratGRoot = resolve(cwd, 'ai-strategist');
  const contentFile = resolve(cwd, 'content/authored-content.json');
  const readStored = async () => {
    const stored = JSON.parse(await readFile(contentFile, 'utf8')) as { revision?: unknown; document: unknown };
    const model = await options.loadModule('/packages/engine/src/authoring/contentModel.ts') as { upgradeDocument: (value: unknown) => unknown };
    return { revision: typeof stored.revision === 'number' ? stored.revision : null, document: model.upgradeDocument(stored.document) as ContentDocument };
  };
  const readDocument = async () => (await readStored()).document;
  const contentDigest = (document: unknown) => createHash('sha256').update(JSON.stringify(document, (key, value) => key === 'art' ? undefined : value)).digest('hex').slice(0, 16);
  /** The League reads content once per run; the same read stamps the epoch, so the fingerprint is what those games played. */
  const readLeagueDocument = async () => {
    const { revision, document } = await readStored();
    try {
      const market = await options.loadModule('/packages/engine/src/evaluationMarket.ts') as { DRAFT_COST_SUMMARY?: string; DRAFT_OFFER_WEIGHT_SUMMARY?: string; DRAFT_POLICY_SUMMARY?: string };
      epochs.noteContent(contentFingerprint(revision, document, `${market.DRAFT_COST_SUMMARY ?? ''}; ${market.DRAFT_OFFER_WEIGHT_SUMMARY ?? ''}; ${market.DRAFT_POLICY_SUMMARY ?? ''}`));
    } catch (error) { log(`content fingerprint failed (ignored): ${error instanceof Error ? error.message : String(error)}`); }
    return document;
  };

  const strategistKey = env.AI_STRATEGIST_DISABLE_MODEL ? undefined : env.OPENAI_API_KEY;
  /** Every AI self-play game (league, Eco-Strat cohorts, Strat-G lab) is played under the league ruleset. */
  const leagueRules = () => settings.read().leagueRules;
  const rulesHash = () => selfPlayRulesHash(leagueRules());
  const loadSelfPlay = async () => {
    const harness = await options.loadModule('/packages/engine/src/ai/selfPlay.ts') as { playSelfPlayGame: (game: Record<string, unknown>) => unknown };
    return { ...harness, playSelfPlayGame: (game: Record<string, unknown>) => harness.playSelfPlayGame({ ...game, rules: leagueRules() }) } as never;
  };
  const epochs = createEpochStore(resolve(cwd, 'ai-agents/league/epochs.json'), leagueRules);
  const clientRules = createClientRulesStore(resolve(cwd, 'content/client-rules.json'));
  const mentoringStore = createMentoringStore(resolve(cwd, 'ai-agents/league/mentoring.json'));
  const coachingStore = createCoachingStore(resolve(cwd, 'ai-agents/league/coaching.json'));
  const humanTempoStore = createHumanTempoStore(resolve(cwd, 'ai-agents/league/human-tempo.json'));
  const recordDecisions = () => settings.read().stratG.recordDecisions;
  /** Every agent can play the human; each finished game goes out to Eco-Strat tagged with the agent that played it. */
  const publishHumanGame = (agent: string) => (record: StratGGameRecord) => {
    const reason = record.report.endedReason ?? '';
    const valid = record.report.phase === 'gameover' && completeEnding(record.report as MatchReport);
    bus.publish({
      id: `human-${agent}-${record.gameId}`, source: 'human-vs-agent', recordedAt: new Date().toISOString(), agent, seats: ['human', agent],
      valid, ...(valid ? {} : { invalidReason: record.report.phase !== 'gameover' ? `unfinished (${record.report.phase})` : `ended by: ${reason}` }),
      report: record.report as MatchReport, stratG: record.stratG, ...(record.study ? { study: record.study } : {}),
    });
  };
  /** Mentoring → coaching → human tempo last so watched Draft tempo wins contested fields. */
  const stratGMentorTips = async () => combineTips(
    baselineTips(await mentoringStore.read(), 'strat-g', STRAT_G.tunable),
    restrictTips(coachingTips(await coachingStore.read()), STRAT_G.tunable),
    restrictTips(humanTempoTips(await humanTempoStore.read()), STRAT_G.tunable),
  );
  const strategist = createStrategist({
    rules: leagueRules,
    root: stratGRoot, contentFile, identity: STRAT_G, league: true,
    mentorTips: stratGMentorTips,
    notebookExtra: async () => humanTempoNotebookSection(await humanTempoStore.read()),
    apiKey: strategistKey, model: env.AI_STRATEGIST_MODEL,
    enabled: () => stratGActive(settings.read()),
    loadSelfPlay, recordDecisions, onGameRecorded: publishHumanGame('strat-g'),
  });
  const t5Root = resolve(cwd, 'ai-agents/t-5'), dv8Root = resolve(cwd, 'ai-agents/dv-8'), vpDogRoot = resolve(cwd, 'ai-agents/vp-dog'), last2goRoot = resolve(cwd, 'ai-agents/last-2go');
  const t5 = createStrategist({ rules: leagueRules, root: t5Root, contentFile, identity: T_5, league: true, mentorTips: async () => baselineTips(await mentoringStore.read(), 't-5', T_5.tunable), apiKey: strategistKey, model: env.AI_STRATEGIST_MODEL, enabled: () => t5Active(settings.read()), recordDecisions, onGameRecorded: publishHumanGame('t-5'), log: message => log(`T-5 ${message}`) });
  // Novice human opponent only: still publishes games and receives content/rules updates, but does not rate in Elo trials.
  const dv8 = createStrategist({ rules: leagueRules, root: dv8Root, contentFile, identity: DV_8, league: false, apiKey: strategistKey, model: env.AI_STRATEGIST_MODEL, enabled: () => dv8Active(settings.read()), recordDecisions, onGameRecorded: publishHumanGame('dv-8'), log: message => log(`DV-8 ${message}`) });
  const vpDog = createStrategist({ rules: leagueRules, root: vpDogRoot, contentFile, identity: VP_DOG, league: true, apiKey: strategistKey, model: env.AI_STRATEGIST_MODEL, enabled: () => vpDogActive(settings.read()), recordDecisions, onGameRecorded: publishHumanGame('vp-dog'), log: message => log(`VP-Dog ${message}`) });
  const last2go = createStrategist({ rules: leagueRules, root: last2goRoot, contentFile, identity: LAST_2GO, league: true, apiKey: strategistKey, model: env.AI_STRATEGIST_MODEL, enabled: () => last2goActive(settings.read()), recordDecisions, onGameRecorded: publishHumanGame('last-2go'), log: message => log(`Last2Go ${message}`) });

  const learners: Record<string, { agent: typeof strategist; root: string }> = {
    'strat-g': { agent: strategist, root: stratGRoot }, 't-5': { agent: t5, root: t5Root }, 'dv-8': { agent: dv8, root: dv8Root }, 'vp-dog': { agent: vpDog, root: vpDogRoot }, 'last-2go': { agent: last2go, root: last2goRoot },
  };
  /** The agent's current best profile (never a running experiment's arm), sanitized for the content pack. */
  async function publishable(id: string) {
    const learner = learners[id];
    if (!learner) return null;
    let memory: { version?: unknown; plan?: unknown; profile?: unknown } = learner.agent.memory();
    if (learner.agent.status().state !== 'online') {
      try { memory = JSON.parse(await readFile(resolve(learner.root, 'memory.json'), 'utf8')); } catch { /* never played: its seed */ }
    }
    const version = typeof memory.version === 'number' ? memory.version : 0;
    const source = memory.profile && typeof memory.profile === 'object' ? memory.profile : {};
    const identity = [STRAT_G, T_5, DV_8, VP_DOG, LAST_2GO].find(item => item.id === id);
    return {
      agent: id, label: versionLabel(version),
      profile: sanitizeProfile({ ...source, version, plan: memory.plan }, opponentBaseline(id)),
      ...(identity?.skill ? { skill: identity.skill } : {}),
    };
  }

  const member = (id: string, name: string, agent: typeof strategist, active: () => boolean): LeagueMember => ({
    id, name, active, online: () => agent.status().state === 'online', start: agent.start, snapshots: agent.leagueSnapshots, trialArms: agent.leagueTrialArms, concludeTrial: agent.concludeLeagueTrial,
  });
  const league = createLeague({
    root: resolve(cwd, 'ai-agents/league'),
    members: [
      member('strat-g', 'Strat-G', strategist, () => stratGActive(settings.read())),
      member('t-5', 'T-5', t5, () => t5Active(settings.read())),
      member('vp-dog', 'VP-Dog', vpDog, () => vpDogActive(settings.read())),
      member('last-2go', 'Last2Go', last2go, () => last2goActive(settings.read())),
    ],
    harness: loadSelfPlay,
    document: readLeagueDocument,
    settings: () => settings.read().league,
    rules: leagueRules,
    rulesHash,
    onGame: (report, seats) => epochs.recordGame(report, seats),
    onRunFinished: async table => {
      const epoch = await epochs.finishRun(table.map(({ label: _label, ...row }) => row));
      await reportEpoch(epoch.id);
    },
    publish: evidence => bus.publish(evidence),
    log: message => log(`league ${message}`),
  });

  /** Eco-Strat's before/after report for an epoch, against the latest earlier epoch with games. */
  async function reportEpoch(epochId: number) {
    if (!ecoStratActive(settings.read())) return;
    const all = await epochs.list();
    const epoch = all.find(item => item.id === epochId);
    const before = await epochs.previousWithGames(epochId);
    if (!epoch || !before || !epoch.tally.games) return;
    const entry = await eco.reportRulesDelta({ before, after: epoch, rows: compareTallies(before.tally, epoch.tally) });
    if (entry) await epochs.setReport(epochId, entry.id);
  }

  const ecoRoot = resolve(cwd, 'ai-agents/eco-strat');
  const eco = createEcoStrat({
    root: ecoRoot, projectRoot: cwd, stratGRoot,
    apiKey: env.ECO_STRAT_DISABLE_MODEL ? undefined : env.OPENAI_API_KEY,
    models: env.ECO_STRAT_MODEL?.split(',').map(model => model.trim()).filter(Boolean),
    loadFacts: async () => {
      const module = await options.loadModule('/packages/engine/src/ai/systemFacts.ts') as { systemFacts: (document: ContentDocument) => object };
      return module.systemFacts(await readDocument());
    },
    settings: () => { const s = settings.read(); return { active: ecoStratActive(s), observeHumanGames: s.ecoStrat.observeHumanGames, continuous: s.ecoStrat.continuous, reportEvery: s.ecoStrat.reportEvery, baselineGames: s.ecoStrat.baselineGames }; },
    rulesHash,
    loadLeagueEpoch: async () => {
      const epoch = await epochs.current();
      return {
        id: epoch.id,
        rulesHash: epoch.rulesHash,
        ...(epoch.note ? { note: epoch.note } : {}),
        rules: {
          serverVP: { ...epoch.rules.serverVP },
          serverPower: { ...epoch.rules.serverPower },
          lastCycle: epoch.rules.lastCycle,
          noLocations: epoch.rules.noLocations,
          noCircuitRewards: epoch.rules.noCircuitRewards,
          noTrailingRewards: epoch.rules.noTrailingRewards,
          mostCircuitsBonusVP: epoch.rules.mostCircuitsBonusVP,
          nodeWinVP: epoch.rules.nodeWinVP,
        },
        changes: epoch.changes.map(change => ({ ...change })),
      };
    },
  });
  bus.subscribe(evidence => eco.observe(evidence));

  const astraRoot = resolve(cwd, 'ai-agents/astra');
  const astraStudy = createAstraStudyStore(astraRoot);
  let astraStudyStatus: Awaited<ReturnType<typeof astraStudy.publicStatus>> = null;
  const refreshAstraStudy = async () => (astraStudyStatus = await astraStudy.publicStatus());
  void refreshAstraStudy();
  const astra = createAstraAdvisor({
    root: astraRoot,
    apiKey: env.ASTRA_DISABLE_MODEL ? undefined : env.OPENAI_API_KEY,
    model: env.ASTRA_MODEL,
    timeoutMs: Number(env.ASTRA_TIMEOUT_MS) || undefined,
    loadStudy: () => astraStudy.read(),
    loadSnapshot: async (): Promise<AstraSnapshot> => {
      const [{ revision, document }, currentEpoch, allEpochs, factsModule, market, budget] = await Promise.all([
        readStored(),
        epochs.current(),
        epochs.list(),
        options.loadModule('/packages/engine/src/ai/systemFacts.ts'),
        options.loadModule('/packages/engine/src/evaluationMarket.ts'),
        options.loadModule('/packages/engine/src/authoring/cardBudget.ts'),
      ]);
      const historical = [...allEpochs].reverse().find(epoch => epoch.id !== currentEpoch.id && epoch.tally.games > 0) ?? null;
      const facts = (factsModule as { systemFacts: (value: ContentDocument) => unknown }).systemFacts(document);
      const scoreCard = (budget as { scoreCard: (card: unknown, opts?: unknown) => unknown }).scoreCard;
      const scores = document.cards.filter(card => card.enabled !== false).map(card => {
        try { return scoreCard(card); } catch (error) { return { id: card.definitionId ?? card.id, name: card.name, error: error instanceof Error ? error.message : String(error) }; }
      });
      const humanRecords = await readHumanGameRecords([
        { agent: 'strat-g', directory: resolve(stratGRoot, 'games') },
        { agent: 't-5', directory: resolve(t5Root, 'games') },
        { agent: 'dv-8', directory: resolve(dv8Root, 'games') },
        { agent: 'vp-dog', directory: resolve(vpDogRoot, 'games') },
        { agent: 'last-2go', directory: resolve(last2goRoot, 'games') },
      ], 500);
      const human = summarizeHumanGames(humanRecords);
      const contentHash = contentDigest(document);
      const warnings: string[] = [];
      if (!currentEpoch.tally.games) warnings.push(`Current Epoch ${currentEpoch.id} has no games and is unmeasured. Do not transfer conclusions from Epoch ${historical?.id ?? 'none'} to it.`);
      if (!human.games) warnings.push('No readable human-vs-agent games were found.');
      if (historical && historical.tally.closeGames === undefined) warnings.push(`Epoch ${historical.id} predates close-game persistence; its close-game share is unavailable, not zero.`);
      if (historical && historical.tally.killByCycle === undefined) warnings.push(`Epoch ${historical.id} predates kill-by-Cycle histograms; only aggregate first/second kill means are available.`);
      const tallySummary = (epoch: typeof currentEpoch | null) => {
        if (!epoch) return null;
        const tally = epoch.tally, games = tally.games;
        return {
          epoch: epoch.id, rulesHash: epoch.rulesHash, games, lastCycle: epoch.rules.lastCycle,
          destructionEndShare: games ? tally.destructionEnds / games : null,
          scheduledLimitShare: games ? tally.cycle16Ends / games : null,
          closeGameShare: games && tally.closeGames !== undefined ? tally.closeGames / games : null,
          blowoutShare: games ? tally.blowouts / games : null,
          bothDestroyedShare: games ? tally.bothDestroyed / games : null,
          comebackShare: tally.decisive ? tally.comebacks / tally.decisive : null,
          averageCycles: games ? tally.cycles / games : null,
          averageVpMargin: games ? tally.margin / games : null,
          kills: tally.kills ?? null,
          killByCycle: tally.killByCycle ?? null,
          scheduledStalls: tally.scheduledStalls ?? tally.cycle16Ends,
          walletByCycle: tally.walletByCycle?.map((sum, index) => ({ cycle: index + 1, mean: tally.walletSamples?.[index] ? sum / tally.walletSamples[index] : null })),
          drainByCycle: tally.drainByCycle?.map((sum, index) => ({ cycle: index + 1, mean: tally.drainSamples?.[index] ? sum / tally.drainSamples[index] : null })),
        };
      };
      return {
        schema: ASTRA_SNAPSHOT_SCHEMA,
        generatedAt: new Date().toISOString(),
        rulesHash: currentEpoch.rulesHash,
        contentRevision: revision,
        contentHash,
        currentEpoch,
        historicalEpoch: historical,
        evidencePopulation: {
          currentEpochGames: currentEpoch.tally.games,
          historicalEpochGames: historical?.tally.games ?? 0,
          humanGames: human.games,
          warnings,
        },
        rulesAndCards: facts,
        draft: {
          activePolicy: currentEpoch.rules.draftPolicy,
          policies: market.DRAFT_POLICIES,
          offerCount: market.DRAFT_OFFER_COUNT,
          slots: market.DRAFT_SLOTS,
          tenSlots: market.DRAFT_SLOTS_TEN,
          costBands: market.DRAFT_COST_BANDS,
          offerWeightBands: market.DRAFT_OFFER_WEIGHT_BANDS,
          summary: market.DRAFT_PHASE_SUMMARY,
        },
        cardBudget: {
          formula: 'E = V / B(cost) + cryptoFloorPenalty; B(c) = alpha + beta*c + gamma*c^1.35',
          weights: budget.BUDGET_WEIGHTS,
          curves: budget.BASELINE_CURVES,
          thresholds: budget.BAND_THRESHOLDS,
          cryptoCostFloors: budget.CRYPTO_COST_FLOORS,
          ongoingExpectations: budget.ONGOING_EXPECT,
          deathrattleExpectation: budget.DEATHRATTLE_EXPECT,
          scores,
        },
        leagueMetrics: {
          definitions: { closeGameVpMarginAtMost: CLOSE_MARGIN, blowoutVpMarginGreaterThan: BLOWOUT_MARGIN, scheduledLimitUsesConfiguredLastCycle: true },
          current: tallySummary(currentEpoch), historical: tallySummary(historical),
        },
        humanMatchups: { games: human.games, byAgent: human.byAgent },
        sampledGames: human.samples.slice(0, 24),
      };
    },
  });
  bus.subscribe(async evidence => {
    if (!evidence.study) return;
    const [{ revision, document }, epoch] = await Promise.all([readStored(), epochs.current()]);
    const result = await astraStudy.accept(evidence, evidence.study, { rulesHash: epoch.rulesHash, contentRevision: revision, contentHash: contentDigest(document) });
    await refreshAstraStudy();
    if (!result.complete) return;
    try {
      const report = await astra.assessStudy();
      await astraStudy.finish(report.id);
      await rolloutAstraStudy(report.id);
    } catch (error) {
      await astraStudy.fail(error instanceof Error ? error.message : String(error));
    }
    await refreshAstraStudy();
  });

  let humanTempo: { store: HumanTempoStore | null; error: string | null; applying: boolean } = { store: null, error: null, applying: false };
  void humanTempoStore.read().then(store => { humanTempo.store = store; }).catch(() => undefined);

  const tipFingerprint = (store: HumanTempoStore | null) => JSON.stringify(store ? { change: store.change, lines: store.lines, games: store.summary.games } : null);

  /** Soft-coaches Strat-G from complete human-vs-VP-Dog Draft tempo; mentoring → coaching → human tempo. */
  async function observeHumanTempo(evidence: Parameters<Parameters<typeof bus.subscribe>[0]>[0]) {
    if (!isWatchedHumanVsVpDog(evidence)) return;
    if (humanTempo.applying) return;
    humanTempo = { ...humanTempo, applying: true, error: null };
    try {
      const previous = await humanTempoStore.read();
      const games = appendWatchedGame(previous, evidence);
      await strategist.start();
      const start = withoutHumanTempo(strategist.memory().profile, previous);
      const store = buildHumanTempoStore(games, start, STRAT_G.envelope);
      await humanTempoStore.write(store);
      humanTempo.store = store;
      // Tips-only refresh: a full reboot would askModel + schedule lab trials and stall the app after every game.
      if (tipFingerprint(previous) !== tipFingerprint(store)) await strategist.refreshTips();
      log(`human tempo: ${store.planBlurb}`);
    } catch (error) {
      humanTempo.error = error instanceof Error ? error.message : String(error);
      log(`human tempo failed (gameplay unaffected): ${humanTempo.error}`);
    } finally {
      humanTempo = { ...humanTempo, applying: false };
    }
  }
  bus.subscribe(evidence => { void observeHumanTempo(evidence); });

  /** Designer-authorized soft coaching from the completed Astra human study; bounded and reversible like human tempo. */
  async function trainStratGFromAstraStudy() {
    if (humanTempo.applying) throw Object.assign(new Error('Human-tempo coaching is already being applied.'), { status: 409 });
    const study = await astraStudy.read();
    if (!study || !['complete', 'applying'].includes(study.status) || study.games.length < 3) {
      throw Object.assign(new Error('A completed Astra study with at least three valid games is required.'), { status: 409 });
    }
    humanTempo = { ...humanTempo, applying: true, error: null };
    try {
      const previous = await humanTempoStore.read();
      await strategist.start();
      const start = withoutHumanTempo(strategist.memory().profile, previous);
      const games: WatchedGame[] = study.games.map(evidence => ({
        id: evidence.id,
        recordedAt: evidence.recordedAt,
        bands: tallyHumanPurchases(evidence.report),
      }));
      const store = buildHumanTempoStore(games, start);
      store.planBlurb = `Astra study coaching from ${games.length} human games: ${store.planBlurb}`;
      store.lines = [`Astra study: soft coaching from the designer's ${games.length} completed human games.`, ...store.lines];
      await humanTempoStore.write(store);
      humanTempo.store = store;
      await strategist.refreshTips();
      log(`Astra study coaching: ${store.planBlurb}`);
      return store;
    } catch (error) {
      humanTempo.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      humanTempo = { ...humanTempo, applying: false };
    }
  }

  // Hosted games reach Eco-Strat too, when the studio knows where the server is and holds its admin token.
  const online = env.OUROBOROS_EVIDENCE_URL && env.OUROBOROS_ADMIN_TOKEN
    ? createOnlineEvidence({ url: env.OUROBOROS_EVIDENCE_URL, adminToken: env.OUROBOROS_ADMIN_TOKEN, cursorFile: resolve(cwd, 'ai-agents/online-evidence.json'), publish: evidence => bus.publish(evidence), log: message => log(`online evidence ${message}`) })
    : null;

  type CohortState = { running: boolean; kind: 'baseline' | 'evaluation' | null; phase: 'studying' | 'researching' | 'playing' | null; seedBase: number | null; cohortId: string | null; valid: number; invalid: number; target: number; error: string | null; stop: boolean };
  let cohort: CohortState = { running: false, kind: null, phase: null, seedBase: null, cohortId: null, valid: 0, invalid: 0, target: 0, error: null, stop: false };

  /** Strat-G's current profile, read without touching Strat-G: its live snapshot if online, else its saved memory. */
  async function stratGProfile(): Promise<{ profile: StrategyProfile; version: number; mode: string; plan: string }> {
    if (strategist.status().state === 'online') {
      const memory = strategist.snapshot();
      return { profile: structuredClone(memory.profile), version: memory.version, mode: memory.mode, plan: memory.plan };
    }
    try {
      const saved = JSON.parse(await readFile(resolve(stratGRoot, 'memory.json'), 'utf8')) as { profile?: unknown; version?: number; mode?: string; plan?: string };
      return { profile: sanitizeProfile(saved.profile), version: saved.version ?? 0, mode: saved.mode ?? 'heuristic', plan: saved.plan ?? '' };
    } catch { return { profile: { ...DEFAULT_STRATEGY }, version: 0, mode: 'default', plan: DEFAULT_STRATEGY.plan }; }
  }

  async function runEvaluationCohort(kind: 'baseline' | 'evaluation') {
    const target = settings.read().ecoStrat.baselineGames;
    // Baselines replay the same seeds on every build so builds compare like for like; extra games use fresh seeds.
    const seedBase = kind === 'baseline' ? 1001 : 10_000 + Math.floor(Math.random() * 900_000);
    cohort = { running: true, kind, phase: null, seedBase, cohortId: null, valid: 0, invalid: 0, target, error: null, stop: false };
    try {
      if (!eco.hasStudied()) { cohort.phase = 'studying'; await eco.study(); }
      if (!eco.hasResearched()) { cohort.phase = 'researching'; await eco.research(); }
      if (cohort.stop) return;
      cohort.phase = 'playing';
      await runCohort({
        kind, target, eco,
        harness: loadSelfPlay as () => Promise<SelfPlayHarness>, rulesHash: rulesHash(),
        document: readDocument, stratG: await stratGProfile(), seedBase, log: message => log(`Eco-Strat cohort ${message}`),
        shouldStop: () => cohort.stop || !ecoStratActive(settings.read()),
        onProgress: state => { cohort = { ...cohort, ...state }; },
      });
    } catch (error) {
      cohort.error = error instanceof Error ? error.message : String(error);
      log(`cohort failed (gameplay unaffected): ${cohort.error}`);
    } finally { cohort.running = false; cohort.phase = null; }
  }

  let mentoring: { running: boolean; error: string | null; store: MentoringStore | null } = { running: false, error: null, store: null };
  void mentoringStore.read().then(store => { mentoring.store = store; }).catch(() => undefined);

  /** VP-Dog and DV-8 share their top tips; T-5 gets all of them and Strat-G each mentor's top two, folded into their baselines. */
  async function runMentoring() {
    mentoring = { ...mentoring, running: true, error: null };
    try {
      const [vp, dv] = [await vpDog.shareTips(TIPS_PER_MENTOR), await dv8.shareTips(TIPS_PER_MENTOR)];
      await Promise.all([t5.start(), strategist.start()]);
      const store = handOff(
        { 'vp-dog': { name: VP_DOG.name, ...vp }, 'dv-8': { name: DV_8.name, ...dv } },
        { 't-5': { profile: t5.memory().profile, envelope: T_5.envelope, tunable: T_5.tunable }, 'strat-g': { profile: strategist.memory().profile, envelope: STRAT_G.envelope, tunable: STRAT_G.tunable } },
      );
      await mentoringStore.write(store);
      mentoring.store = store;
      await Promise.all([t5.reboot(), strategist.reboot()]);
      log(`mentoring: T-5 took ${store.recipients['t-5'].tips.length} tips, Strat-G ${store.recipients['strat-g'].tips.length}`);
    } catch (error) {
      mentoring.error = error instanceof Error ? error.message : String(error);
      log(`mentoring failed (gameplay unaffected): ${mentoring.error}`);
    } finally { mentoring.running = false; }
  }

  let coaching: { running: boolean; error: string | null; store: CoachingStore | null } = { running: false, error: null, store: null };
  void coachingStore.read().then(store => { coaching.store = store; }).catch(() => undefined);

  /** Strat-G plays MIRROR_SHARE closer to T-5's, DV-8's and VP-Dog's current best, folded into its baseline. */
  async function runCoaching() {
    coaching = { ...coaching, running: true, error: null };
    try {
      await Promise.all([strategist.start(), t5.start(), dv8.start(), vpDog.start()]);
      const competitors = ([[T_5, t5], [DV_8, dv8], [VP_DOG, vpDog]] as const).map(([identity, agent]) => ({ id: identity.id, name: identity.name, version: versionLabel(agent.memory().version), profile: agent.memory().profile }));
      // Undo soft layers first so coaching never compounds with itself or human-tempo tips.
      const start = withoutHumanTempo(withoutCoaching(strategist.memory().profile, await coachingStore.read()), await humanTempoStore.read());
      const store = coach(start, competitors, STRAT_G.envelope, STRAT_G.tunable);
      await coachingStore.write(store);
      coaching.store = store;
      await strategist.reboot();
      log(`coaching: ${store.lines[0]}`);
    } catch (error) {
      coaching.error = error instanceof Error ? error.message : String(error);
      log(`coaching failed (gameplay unaffected): ${coaching.error}`);
    } finally { coaching.running = false; }
  }

  /**
   * One guarded, idempotent publication boundary for the completed human study.
   * Agent coaching happens before Epoch creation; any failure leaves Epoch 39 intact.
   */
  async function rolloutAstraStudy(reportId: string) {
    const study = await astraStudy.read();
    if (!study || study.status !== 'complete') throw new Error('Astra study analysis must complete before rollout.');
    const current = await epochs.current();
    if (current.id === 40 && current.note?.includes(study.id)) {
      await astraStudy.finishRollout(current.id);
      return current;
    }
    if (current.id !== study.provenance.epochId || current.rulesHash !== study.provenance.rulesHash) {
      throw new Error('The league Epoch changed after the study was frozen; rollout stopped.');
    }
    if (current.id !== 39) throw new Error(`Astra Epoch 40 rollout requires Epoch 39, found Epoch ${current.id}.`);
    if (league.running() || cohort.running) throw new Error('Stop active league and cohort runs before Astra rollout.');

    await astraStudy.beginRollout();
    await trainStratGFromAstraStudy();
    await runMentoring();
    if (mentoring.error) throw new Error(`Agent mentoring failed: ${mentoring.error}`);
    await runCoaching();
    if (coaching.error) throw new Error(`Agent coaching failed: ${coaching.error}`);

    const cleared = await league.resetRatings();
    if (!cleared.ok) throw new Error(cleared.reason);
    const rules = sanitizeSelfPlayRules({ ...current.rules, draftPolicy: 'astra-three-act-v1' });
    settings.write({ leagueRules: rules, league: { learning: false } });
    let epoch;
    try {
      epoch = await epochs.begin(rules, {
        eloWiped: true,
        note: `Astra study ${study.id}; report ${reportId}; calibrated Strat-G hardest / T-5 hard; three-act Draft; learning frozen.`,
      });
    } catch (error) {
      settings.write({ leagueRules: current.rules });
      throw error;
    }
    if (epoch.id !== 40) throw new Error(`Expected Epoch 40, created Epoch ${epoch.id}.`);
    await astraStudy.finishRollout(epoch.id);
    log(`Astra rollout complete: Epoch ${epoch.id}, Draft ${rules.draftPolicy}, learning frozen.`);
    return epoch;
  }

  function start() {
    const current = settings.read();
    if (stratGActive(current)) void strategist.start();
    if (t5Active(current)) void t5.start();
    if (dv8Active(current)) void dv8.start();
    if (vpDogActive(current)) void vpDog.start();
    if (last2goActive(current)) void last2go.start();
    if (ecoStratActive(current)) void eco.load().catch(error => log(`Eco-Strat failed to load its journal (gameplay unaffected): ${error instanceof Error ? error.message : String(error)}`));
    if (ecoStratActive(current)) online?.start();
  }

  function status() {
    const current = settings.read();
    const rel = (path: string) => relative(cwd, path);
    return {
      settings: current,
      effective: { astra: astraActive(current), stratG: stratGActive(current), t5: t5Active(current), dv8: dv8Active(current), vpDog: vpDogActive(current), last2go: last2goActive(current), ecoStrat: ecoStratActive(current) },
      settingsFile: rel(settings.file),
      stratG: { ...strategist.status(), paths: { notebook: rel(resolve(stratGRoot, 'NOTEBOOK.md')), memory: rel(resolve(stratGRoot, 'memory.json')), games: rel(resolve(stratGRoot, 'games')) } },
      t5: { ...t5.status(), paths: { notebook: rel(resolve(t5Root, 'NOTEBOOK.md')), memory: rel(resolve(t5Root, 'memory.json')) } },
      dv8: { ...dv8.status(), paths: { notebook: rel(resolve(dv8Root, 'NOTEBOOK.md')), memory: rel(resolve(dv8Root, 'memory.json')) } },
      vpDog: { ...vpDog.status(), paths: { notebook: rel(resolve(vpDogRoot, 'NOTEBOOK.md')), memory: rel(resolve(vpDogRoot, 'memory.json')) } },
      last2go: { ...last2go.status(), paths: { notebook: rel(resolve(last2goRoot, 'NOTEBOOK.md')), memory: rel(resolve(last2goRoot, 'memory.json')) } },
      league: league.status(),
      mentoring: { running: mentoring.running, error: mentoring.error, store: mentoring.store, file: rel(mentoringStore.file) },
      coaching: { running: coaching.running, error: coaching.error, store: coaching.store, file: rel(coachingStore.file), phases: STRAT_G_PHASES },
      humanTempo: { ...humanTempoStatus(humanTempo.store), error: humanTempo.error, applying: humanTempo.applying, file: rel(humanTempoStore.file) },
      ecoStrat: eco.status(),
      astra: astra.status(),
      astraStudy: astraStudyStatus,
      cohort: { running: cohort.running, kind: cohort.kind, phase: cohort.phase, seedBase: cohort.seedBase, cohortId: cohort.cohortId, valid: cohort.valid, invalid: cohort.invalid, target: cohort.target, error: cohort.error },
      rules: { current: current.leagueRules, hash: selfPlayRulesHash(current.leagueRules) },
      clientRules: clientRules.applied(),
    };
  }

  /** Every epoch with its before/after comparison against the latest earlier epoch that has games. */
  async function epochHistory() {
    const all = await epochs.list();
    return all.map((epoch, index) => {
      const before = [...all.slice(0, index)].reverse().find(item => item.tally.games > 0) ?? null;
      return { ...epoch, comparedWith: before?.id ?? null, metrics: compareTallies(before?.tally ?? null, epoch.tally) };
    }).reverse();
  }

  /** The agents' readable outputs, newest report first. Only these files can be read through the documents route. */
  async function documents() {
    const order = (name: string) => [name.slice(0, 10), Number(/-(\d+)\.md$/.exec(name)?.[1] ?? 0)] as const;
    const reports = (await readdir(resolve(ecoRoot, 'reports')).catch(() => [] as string[])).filter(name => /^[\w.-]+\.md$/.test(name))
      .sort((a, b) => { const [dateA, numberA] = order(a), [dateB, numberB] = order(b); return dateB.localeCompare(dateA) || numberB - numberA || b.localeCompare(a); });
    const astraReports = (await readdir(resolve(astraRoot, 'reports')).catch(() => [] as string[])).filter(name => /^[\w.-]+\.md$/.test(name)).sort().reverse();
    const entries = [
      { id: 'strat-g-notebook', agent: 'strat-g', title: 'Notebook', file: resolve(stratGRoot, 'NOTEBOOK.md') },
      { id: 't-5-notebook', agent: 't-5', title: 'Notebook', file: resolve(t5Root, 'NOTEBOOK.md') },
      { id: 'dv-8-notebook', agent: 'dv-8', title: 'Notebook', file: resolve(dv8Root, 'NOTEBOOK.md') },
      { id: 'vp-dog-notebook', agent: 'vp-dog', title: 'Notebook', file: resolve(vpDogRoot, 'NOTEBOOK.md') },
      { id: 'last-2go-notebook', agent: 'last-2go', title: 'Notebook', file: resolve(last2goRoot, 'NOTEBOOK.md') },
      { id: 'eco-strat-journal', agent: 'eco-strat', title: 'Journal', file: resolve(ecoRoot, 'JOURNAL.md') },
      ...reports.map(name => ({ id: `eco-strat-report-${name.slice(0, -3)}`, agent: 'eco-strat', title: `Report ${name.slice(0, -3)}`, file: resolve(ecoRoot, 'reports', name) })),
      { id: 'astra-advisor', agent: 'astra', title: 'Balance Advisor', file: resolve(astraRoot, 'ADVISOR.md') },
      ...astraReports.map(name => ({ id: `astra-report-${name.slice(0, -3)}`, agent: 'astra', title: `Astra report ${name.slice(0, -3)}`, file: resolve(astraRoot, 'reports', name) })),
    ];
    const found = await Promise.all(entries.map(async entry => { try { return { ...entry, updatedAt: (await stat(entry.file)).mtime.toISOString() }; } catch { return null; } }));
    return found.filter(entry => entry !== null).map(({ file, ...entry }) => ({ ...entry, path: relative(cwd, file), file }));
  }

  const reply = (response: ServerResponse, code: number, value: unknown) => {
    response.statusCode = code;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(value));
  };
  async function body(request: IncomingMessage) {
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > 64 * 1024) throw Object.assign(new Error('Body too large.'), { status: 413 }); chunks.push(chunk); }
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
  }

  const middleware = async (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void) => {
    const path = (request.url ?? '').split('?')[0];
    if (!path.startsWith('/api/agents')) return next();
    if (!isLocalRequest(request)) { reply(response, 403, { error: 'Agent controls are available only from this local app.' }); return; }
    try {
      if (path === '/api/agents/status' && request.method === 'GET') { reply(response, 200, status()); return; }
      if (path === '/api/agents/astra/status' && request.method === 'GET') { reply(response, 200, astra.status()); return; }
      if (path === '/api/agents/astra/study' && request.method === 'GET') { await refreshAstraStudy(); reply(response, 200, astraStudyStatus); return; }
      if (path === '/api/agents/astra/study/start' && request.method === 'POST') {
        if (!astraActive(settings.read())) { reply(response, 409, { error: 'Astra is switched off.' }); return; }
        if (!stratGActive(settings.read())) { reply(response, 409, { error: 'Strat-G must be switched on for the study.' }); return; }
        if (!astra.status().modelConfigured) { reply(response, 503, { error: 'Astra needs OPENAI_API_KEY before the study starts.' }); return; }
        if (league.running() || cohort.running) { reply(response, 409, { error: 'Stop active league and cohort runs before starting the controlled study.' }); return; }
        const [{ revision, document }, epoch, profile] = await Promise.all([readStored(), epochs.current(), stratGProfile()]);
        if (epoch.id !== 39) { reply(response, 409, { error: `This protocol is designed to open Epoch 40 from Epoch 39; current Epoch is ${epoch.id}.` }); return; }
        await astraStudy.start({
          epochId: epoch.id, rulesHash: epoch.rulesHash, contentRevision: revision, contentHash: contentDigest(document),
          opponent: 'strat-g', stratGVersion: profile.version, stratGProfile: profile.profile, priority: null,
          serverPower: { ...epoch.rules.serverPower }, lastCycle: epoch.rules.lastCycle,
        });
        await refreshAstraStudy(); reply(response, 201, status()); return;
      }
      if (path === '/api/agents/astra/study/cancel' && request.method === 'POST') {
        await astraStudy.cancel(); await refreshAstraStudy(); reply(response, 200, status()); return;
      }
      if (path === '/api/agents/astra/study/rollout' && request.method === 'POST') {
        const study = await astraStudy.read();
        if (!study || (study.status !== 'complete' && study.status !== 'failed')) { reply(response, 409, { error: 'A completed or failed analyzed study is required.' }); return; }
        const reportId = study.reportId ?? (await astra.assessStudy()).id;
        await astraStudy.finish(reportId);
        const epoch = await rolloutAstraStudy(reportId);
        await refreshAstraStudy();
        reply(response, 200, { status: status(), epoch }); return;
      }
      if (path === '/api/agents/astra/study/session' && request.method === 'POST') {
        const payload = await body(request) as { gameId?: unknown; priority?: unknown };
        if (typeof payload.gameId !== 'string' || !/^[\w-]{1,64}$/.test(payload.gameId)) { reply(response, 400, { error: 'A valid gameId is required.' }); return; }
        const session = await astraStudy.reserve(payload.gameId, typeof payload.priority === 'string' ? payload.priority : undefined);
        await refreshAstraStudy();
        if (!session) { reply(response, 204, null); return; }
        reply(response, 200, session); return;
      }
      if (path === '/api/agents/astra/report' && request.method === 'GET') {
        const report = await astra.report();
        if (!report) { reply(response, 404, { error: 'Astra has not completed a report yet.' }); return; }
        reply(response, 200, report); return;
      }
      if (path === '/api/agents/documents' && request.method === 'GET') { reply(response, 200, (await documents()).map(({ file: _file, ...entry }) => entry)); return; }
      const documentId = /^\/api\/agents\/documents\/([\w.-]+)$/.exec(path)?.[1];
      if (documentId && request.method === 'GET') {
        const entry = (await documents()).find(item => item.id === documentId);
        if (!entry) { reply(response, 404, { error: 'That agent document does not exist yet.' }); return; }
        const { file, ...meta } = entry;
        reply(response, 200, { ...meta, markdown: await readFile(file, 'utf8') }); return;
      }
      if (path === '/api/agents/publishable' && request.method === 'GET') {
        const best = await publishable(new URLSearchParams((request.url ?? '').split('?')[1] ?? '').get('agent') ?? '');
        if (!best) { reply(response, 404, { error: 'Only Strat-G, T-5, DV-8, VP-Dog and Last2Go can be published as opponents.' }); return; }
        reply(response, 200, best); return;
      }
      if (path === '/api/agents/settings' && request.method === 'PUT') {
        // Rules change only through a new epoch, so every rules change is tracked.
        const { leagueRules: _ignored, ...patch } = await body(request) as Record<string, unknown>;
        settings.write(patch);
        start();
        reply(response, 200, status()); return;
      }
      if (path === '/api/agents/astra/assess' && request.method === 'POST') {
        if (!astraActive(settings.read())) { reply(response, 409, { error: 'Astra is switched off.' }); return; }
        if (!astra.status().modelConfigured) { reply(response, 503, { error: 'Astra needs OPENAI_API_KEY.' }); return; }
        if (astra.status().running) { reply(response, 409, { error: 'Astra is already running.' }); return; }
        void astra.assess().catch(error => log(`Astra assessment failed: ${error instanceof Error ? error.message : String(error)}`));
        reply(response, 202, status()); return;
      }
      if (path === '/api/agents/astra/advise' && request.method === 'POST') {
        if (!astraActive(settings.read())) { reply(response, 409, { error: 'Astra is switched off.' }); return; }
        if (!astra.status().modelConfigured) { reply(response, 503, { error: 'Astra needs OPENAI_API_KEY.' }); return; }
        const payload = await body(request) as { question?: unknown };
        const question = typeof payload.question === 'string' ? payload.question.trim() : '';
        if (!question) { reply(response, 400, { error: 'A follow-up question is required.' }); return; }
        if (astra.status().running) { reply(response, 409, { error: 'Astra is already running.' }); return; }
        void astra.advise(question).catch(error => log(`Astra follow-up failed: ${error instanceof Error ? error.message : String(error)}`));
        reply(response, 202, status()); return;
      }
      if (path === '/api/agents/astra/train-strat-g' && request.method === 'POST') {
        if (!astraActive(settings.read()) || !stratGActive(settings.read())) { reply(response, 409, { error: 'Astra and Strat-G must both be switched on.' }); return; }
        await trainStratGFromAstraStudy();
        reply(response, 200, status()); return;
      }
      if (path === '/api/agents/league/epochs' && request.method === 'GET') { reply(response, 200, await epochHistory()); return; }
      if (path === '/api/agents/league/rules' && request.method === 'GET') { reply(response, 200, { rules: leagueRules(), hash: rulesHash(), epoch: (await epochs.current()).id }); return; }
      if ((path === '/api/agents/league/rules' && request.method === 'PUT') || (path === '/api/agents/league/epoch' && request.method === 'POST')) {
        const payload = await body(request) as { rules?: unknown; wipeElo?: unknown; note?: unknown };
        if (league.running()) { reply(response, 409, { error: 'Stop the league run before changing the rules.' }); return; }
        if (cohort.running) { reply(response, 409, { error: 'Wait for the Eco-Strat run to finish.' }); return; }
        const rules = sanitizeSelfPlayRules(payload.rules ?? leagueRules());
        const wipeElo = payload.wipeElo !== false;
        const current = await epochs.current();
        if (selfPlayRulesHash(rules) === current.rulesHash && !wipeElo) { reply(response, 409, { error: 'These are already the current rules.' }); return; }
        if (wipeElo) {
          const cleared = await league.resetRatings();
          if (!cleared.ok) { reply(response, 409, { error: cleared.reason }); return; }
        }
        settings.write({ leagueRules: rules });
        const epoch = await epochs.begin(rules, { eloWiped: wipeElo, note: typeof payload.note === 'string' ? payload.note : undefined });
        log(`league epoch ${epoch.id}: ${epoch.changes.length ? epoch.changes.map(change => `${change.label} ${change.from} → ${change.to}`).join(', ') : 'same rules'}${wipeElo ? ', Elo wiped' : ''}`);
        reply(response, 200, { status: status(), epochs: await epochHistory() }); return;
      }
      if (path === '/api/agents/league/apply-client' && request.method === 'POST') {
        const epoch = await epochs.current();
        await clientRules.write(clientRulesFor(epoch.id, epoch.rules, new Date().toISOString()));
        log(`client defaults set from league epoch ${epoch.id}`);
        reply(response, 200, status()); return;
      }
      const leagueAction = /^\/api\/agents\/league\/(run|stop|reset)$/.exec(path)?.[1];
      if (leagueAction && request.method === 'POST') {
        if (leagueAction === 'stop') { league.stop(); reply(response, 202, status()); return; }
        if (leagueAction === 'reset') {
          // A plain Elo wipe also opens an epoch, so the standings history stays per ruleset and per wipe.
          const cleared = await league.resetRatings();
          if (!cleared.ok) { reply(response, 409, { error: cleared.reason }); return; }
          await epochs.begin(leagueRules(), { eloWiped: true });
          reply(response, 200, status()); return;
        }
        if (!settings.read().agentsEnabled) { reply(response, 409, { error: 'AI agents are switched off.' }); return; }
        if (cohort.running) { reply(response, 409, { error: 'Wait for the Eco-Strat run to finish.' }); return; }
        if (mentoring.running || coaching.running) { reply(response, 409, { error: 'Wait for the mentoring or coaching hand-off to finish.' }); return; }
        const started = league.run();
        if (!started.ok) { reply(response, 409, { error: started.reason }); return; }
        reply(response, 202, status()); return;
      }
      if (path === '/api/agents/chat' && request.method === 'POST') {
        const payload = await body(request) as { audience?: unknown; message?: unknown; history?: unknown };
        const audience = payload.audience as ChatAudience;
        const message = typeof payload.message === 'string' ? payload.message : '';
        const history = Array.isArray(payload.history) ? payload.history as ChatHistoryTurn[] : [];
        if (!message.trim()) { reply(response, 400, { error: 'Message is required.' }); return; }
        if (!isChatAudience(audience)) { reply(response, 400, { error: 'audience must be strat-g, eco-strat, t-5, dv-8, vp-dog, last-2go, both, or all.' }); return; }
        await Promise.all([
          strategist.start().catch(() => undefined),
          t5.start().catch(() => undefined),
          dv8.start().catch(() => undefined),
          vpDog.start().catch(() => undefined),
          last2go.start().catch(() => undefined),
          eco.load().catch(() => undefined),
        ]);
        const readNotebook = async (root: string) => {
          try { return await readFile(resolve(root, 'NOTEBOOK.md'), 'utf8'); } catch { return undefined; }
        };
        const learner = async (id: ChatLearnerId, agent: typeof strategist, root: string, agentName: string): Promise<[ChatLearnerId, LearnerChatBundle]> => [
          id,
          {
            memory: agent.memory(),
            notebookExcerpt: await readNotebook(root),
            agentName,
            recordGuidance: texts => agent.recordGuidance(texts),
          },
        ];
        const learners = Object.fromEntries(await Promise.all([
          learner('strat-g', strategist, stratGRoot, 'Strat-G'),
          learner('t-5', t5, t5Root, 'T-5'),
          learner('dv-8', dv8, dv8Root, 'DV-8'),
          learner('vp-dog', vpDog, vpDogRoot, 'VP-Dog'),
          learner('last-2go', last2go, last2goRoot, 'Last2Go'),
        ])) as Partial<Record<ChatLearnerId, LearnerChatBundle>>;
        let lastReportMarkdown: string | null = null;
        const last = eco.journal().reports.at(-1);
        if (last) {
          try { lastReportMarkdown = await readFile(resolve(ecoRoot, last.markdown), 'utf8'); } catch { /* missing file */ }
        }
        let ecoFacts: import('./chat').EcoChatFacts | null = null;
        try {
          const module = await options.loadModule('/packages/engine/src/ai/systemFacts.ts') as { systemFacts: (document: ContentDocument) => object };
          ecoFacts = module.systemFacts(await readDocument()) as import('./chat').EcoChatFacts;
        } catch { /* facts optional; chat still answers from journal */ }
        const result = await chatWithStrat({
          audience, message, history,
          learners,
          eco: {
            journal: eco.journal(), lastReportMarkdown, facts: ecoFacts,
            recordGuidance: async texts => { await eco.recordGuidance(texts); },
            answerQuestions: async (answer, matching) => { await eco.answerQuestions(answer, matching); },
          },
          apiKey: strategistKey ?? (env.ECO_STRAT_DISABLE_MODEL ? undefined : env.OPENAI_API_KEY),
          stratGModel: env.AI_STRATEGIST_MODEL,
          ecoModel: env.ECO_STRAT_MODEL?.split(',')[0]?.trim(),
        });
        reply(response, result.error && !result.replies.length ? 503 : 200, result); return;
      }
      if (path === '/api/agents/mentoring/ask' && request.method === 'POST') {
        const current = settings.read();
        if (!current.agentsEnabled) { reply(response, 409, { error: 'AI agents are switched off.' }); return; }
        if (!vpDogActive(current) || !dv8Active(current) || !t5Active(current) || !stratGActive(current)) { reply(response, 409, { error: 'Mentoring needs VP-Dog, DV-8, T-5 and Strat-G switched on.' }); return; }
        if (mentoring.running) { reply(response, 409, { error: 'Mentoring is already running.' }); return; }
        if (league.running()) { reply(response, 409, { error: 'Wait for the league run to finish.' }); return; }
        if (cohort.running) { reply(response, 409, { error: 'Wait for the Eco-Strat run to finish.' }); return; }
        void runMentoring();
        reply(response, 202, status()); return;
      }
      if (path === '/api/agents/coaching/apply' && request.method === 'POST') {
        const current = settings.read();
        if (!current.agentsEnabled) { reply(response, 409, { error: 'AI agents are switched off.' }); return; }
        if (!stratGActive(current) || !t5Active(current) || !dv8Active(current) || !vpDogActive(current)) { reply(response, 409, { error: 'Coaching needs Strat-G, T-5, DV-8 and VP-Dog switched on.' }); return; }
        if (coaching.running || mentoring.running) { reply(response, 409, { error: 'Wait for the current hand-off to finish.' }); return; }
        if (league.running()) { reply(response, 409, { error: 'Wait for the league run to finish.' }); return; }
        if (cohort.running) { reply(response, 409, { error: 'Wait for the Eco-Strat run to finish.' }); return; }
        void runCoaching();
        reply(response, 202, status()); return;
      }
      const action = /^\/api\/agents\/eco-strat\/(study|research|baseline|evaluate|report|archive|stop)$/.exec(path)?.[1];
      if (action && request.method === 'POST') {
        if (action === 'stop') { cohort.stop = true; reply(response, 202, status()); return; }
        if (!ecoStratActive(settings.read())) { reply(response, 409, { error: 'Eco-Strat is switched off.' }); return; }
        if (cohort.running && action !== 'report') { reply(response, 409, { error: 'An evaluation cohort is running.' }); return; }
        if ((action === 'baseline' || action === 'evaluate') && league.running()) { reply(response, 409, { error: 'Wait for the league run to finish.' }); return; }
        if (action === 'evaluate' && eco.status().baseline.status !== 'complete') { reply(response, 409, { error: 'Run the baseline for this build first.' }); return; }
        const task = action === 'study' ? eco.study() : action === 'research' ? eco.research() : action === 'report' ? eco.report('manual') : action === 'archive' ? eco.archive() : runEvaluationCohort(action === 'evaluate' ? 'evaluation' : 'baseline');
        void Promise.resolve(task).catch(error => log(`Eco-Strat ${action} failed (gameplay unaffected): ${error instanceof Error ? error.message : String(error)}`));
        reply(response, 202, status()); return;
      }
      reply(response, 404, { error: 'Unknown agents route.' });
    } catch (error) {
      reply(response, (error as { status?: number }).status ?? 500, { error: error instanceof Error ? error.message : 'Agents error.' });
    }
  };

  return { start, status, middlewares: [strategist.middleware, t5.middleware, dv8.middleware, vpDog.middleware, last2go.middleware, middleware], strategist, t5, dv8, vpDog, last2go, league, eco, astra, settings, epochs, runEvaluationCohort, runMentoring, runCoaching, coachingState: () => ({ ...coaching }), mentoringState: () => ({ ...mentoring }), cohortState: () => ({ ...cohort }) };
}
