/**
 * Headless AI-vs-AI sessions for evaluation. Both seats are driven by the runtime's own AI
 * (`aiSeats: [0, 1]`). Cards and costs are untouched; the optional `SelfPlayRules` set the Configure options.
 */
import { compileContent, type CompiledContent, type ContentDocument } from "../authoring/contentModel";
import { DEFAULT_LAST_CYCLE, defaultNodeWinVP, defaultServerVP, serverMaximums, type Servers } from "../game";
import { createSession, DEFAULT_END_GAME_AWARDS, seededRandom, type EndGameAwardId, type EndGameAwards, type MatchReport, type RuntimeSession, type SessionConfig } from "../runtime";
import type { StrategyProfile } from "./strategy";
import type { Tier } from "./brain/skill";

/** Extra Collapse VP when the winner's Power strictly exceeds a threshold. */
export type NodePowerVPTier = { exceedsPower: number; vp: number };

/** The Configure options that change the game itself (no timers, no opponent); shared by every AI self-play run. */
export type SelfPlayRules = {
  serverVP: Servers;
  /** Maximum integrity of each Server at the start of a game and after Restore. */
  serverPower: Servers;
  /** The final Cycle; its Draft completes before game-over scoring. */
  lastCycle: number;
  noLocations: boolean;
  noCircuitRewards: boolean;
  noTrailingRewards: boolean;
  /**
   * Legacy field: End-game Most Circuits VP is retired. Sanitize always forces 0; kept so older
   * epoch JSON still loads.
   */
  mostCircuitsBonusVP: number;
  nodeWinVP: number;
  /** Up to two power tiers: winning Power > exceedsPower; only the highest matching tier awards VP. */
  nodePowerVPTiers: NodePowerVPTier[];
  /**
   * Legacy End-game achievement slate. Awards no longer grant VP; kept for older epoch JSON and
   * season-stat metric labels. Sanitize forces every award disabled.
   */
  endGameAwards: EndGameAwards;
  /** Legacy master switch; always forced off. */
  endGameAwardsOn: boolean;
  /** Legacy Configure choice; always forced off. */
  endGameAwardsPlayerChoice: boolean;
  /**
   * When on, Draft purchases go on top of the draw pile instead of Discard (seen sooner).
   * Default off matches the normal game.
   */
  draftToDrawTop: boolean;
};

const RULE_VP_MAX = 50;
export const SERVER_POWER_MAX = 100_000;
export const LAST_CYCLE_MAX = 100;
const clampInt = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? Math.min(RULE_VP_MAX, Math.max(0, Math.round(value))) : fallback;
const clampRuleInt = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

function sanitizeNodePowerVPTiers(raw: unknown): NodePowerVPTier[] {
  if (!Array.isArray(raw)) return [];
  const tiers: NodePowerVPTier[] = [];
  for (const entry of raw.slice(0, 2)) {
    if (!entry || typeof entry !== "object") continue;
    const exceedsPower = clampInt((entry as { exceedsPower?: unknown }).exceedsPower, -1);
    const vp = clampInt((entry as { vp?: unknown }).vp, 0);
    if (exceedsPower < 0 || vp <= 0) continue;
    tiers.push({ exceedsPower, vp });
  }
  return tiers.sort((a, b) => a.exceedsPower - b.exceedsPower);
}

/** Disabled awards preserving stored VP amounts for older clients. */
function retiredEndGameAwards(raw: unknown): EndGameAwards {
  const awardsIn = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<EndGameAwardId, { enabled?: unknown; vp?: unknown }>>;
  const endGameAwards = structuredClone(DEFAULT_END_GAME_AWARDS);
  for (const id of Object.keys(endGameAwards) as EndGameAwardId[]) {
    const next = awardsIn[id];
    if (next && typeof next === "object") endGameAwards[id] = { enabled: false, vp: clampInt(next.vp, endGameAwards[id].vp) };
    else endGameAwards[id] = { ...endGameAwards[id], enabled: false };
  }
  return endGameAwards;
}

/** Circuit and Trailing rewards default off, matching the Configure defaults. */
export const DEFAULT_SELF_PLAY_RULES: SelfPlayRules = {
  serverVP: { ...defaultServerVP }, serverPower: { ...serverMaximums }, lastCycle: DEFAULT_LAST_CYCLE,
  noLocations: false, noCircuitRewards: true, noTrailingRewards: true,
  mostCircuitsBonusVP: 0, nodeWinVP: defaultNodeWinVP, nodePowerVPTiers: [],
  endGameAwards: retiredEndGameAwards(DEFAULT_END_GAME_AWARDS),
  endGameAwardsOn: false, endGameAwardsPlayerChoice: false, draftToDrawTop: false,
};

export function sanitizeSelfPlayRules(raw: unknown): SelfPlayRules {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof SelfPlayRules, unknown>>;
  const servers = (value.serverVP && typeof value.serverVP === "object" ? value.serverVP : {}) as Partial<Servers>;
  const power = (value.serverPower && typeof value.serverPower === "object" ? value.serverPower : {}) as Partial<Servers>;
  const flag = (key: keyof SelfPlayRules) => typeof value[key] === "boolean" ? value[key] as boolean : DEFAULT_SELF_PLAY_RULES[key] as boolean;
  const noCircuitRewards = flag("noCircuitRewards");
  return {
    serverVP: { primary: clampInt(servers.primary, defaultServerVP.primary), backup: clampInt(servers.backup, defaultServerVP.backup) },
    serverPower: {
      primary: clampRuleInt(power.primary, 1, SERVER_POWER_MAX, serverMaximums.primary),
      backup: clampRuleInt(power.backup, 1, SERVER_POWER_MAX, serverMaximums.backup),
    },
    lastCycle: clampRuleInt(value.lastCycle, 1, LAST_CYCLE_MAX, DEFAULT_LAST_CYCLE),
    noLocations: flag("noLocations"),
    // Trailing rewards are a subset of Circuit rewards, so they cannot be on while Circuits are off.
    noCircuitRewards, noTrailingRewards: noCircuitRewards || flag("noTrailingRewards"),
    // End-game VP retired: always 0 / awards disabled regardless of legacy JSON.
    mostCircuitsBonusVP: 0,
    nodeWinVP: clampInt(value.nodeWinVP, defaultNodeWinVP),
    nodePowerVPTiers: sanitizeNodePowerVPTiers(value.nodePowerVPTiers),
    endGameAwards: retiredEndGameAwards(value.endGameAwards),
    endGameAwardsOn: false,
    endGameAwardsPlayerChoice: false,
    draftToDrawTop: flag("draftToDrawTop"),
  };
}

/** Keys left out of the hash while at their default so older hashes still match when possible. */
const HASH_OPTIONAL: Record<string, number | boolean | string> = {
  draftToDrawTop: false,
  "serverPower.primary": serverMaximums.primary,
  "serverPower.backup": serverMaximums.backup,
  lastCycle: DEFAULT_LAST_CYCLE,
};

/** Session always plays with end-game awards off and Most Circuits bonus 0. */
export function effectiveEndGameRules(_rules: SelfPlayRules): Pick<SelfPlayRules, "endGameAwards" | "mostCircuitsBonusVP"> {
  return { endGameAwards: retiredEndGameAwards(DEFAULT_END_GAME_AWARDS), mostCircuitsBonusVP: 0 };
}

/** Flat, labelled view of a ruleset; the basis for hashes and diffs. */
export function flattenSelfPlayRules(rules: SelfPlayRules): { key: string; label: string; value: number | boolean | string }[] {
  const tiers = rules.nodePowerVPTiers ?? [];
  return [
    { key: "serverVP.primary", label: "Primary Server VP", value: rules.serverVP.primary },
    { key: "serverVP.backup", label: "Backup Server VP", value: rules.serverVP.backup },
    { key: "serverPower.primary", label: "Primary Server Power", value: rules.serverPower.primary },
    { key: "serverPower.backup", label: "Backup Server Power", value: rules.serverPower.backup },
    { key: "lastCycle", label: "Last Cycle", value: rules.lastCycle },
    { key: "locations", label: "Locations", value: !rules.noLocations },
    { key: "circuitRewards", label: "Circuit rewards", value: !rules.noCircuitRewards },
    { key: "trailingRewards", label: "Trailing rewards", value: !rules.noTrailingRewards },
    { key: "nodeWinVP", label: "Node win VP", value: rules.nodeWinVP },
    { key: "nodePowerVPTiers.0.exceedsPower", label: "Node power tier 1 threshold", value: tiers[0]?.exceedsPower ?? 0 },
    { key: "nodePowerVPTiers.0.vp", label: "Node power tier 1 VP", value: tiers[0]?.vp ?? 0 },
    { key: "nodePowerVPTiers.1.exceedsPower", label: "Node power tier 2 threshold", value: tiers[1]?.exceedsPower ?? 0 },
    { key: "nodePowerVPTiers.1.vp", label: "Node power tier 2 VP", value: tiers[1]?.vp ?? 0 },
    { key: "draftToDrawTop", label: "Draft to top of deck", value: rules.draftToDrawTop },
  ];
}

export type RuleChange = { key: string; label: string; from: number | boolean | string; to: number | boolean | string };
export function diffSelfPlayRules(before: SelfPlayRules, after: SelfPlayRules): RuleChange[] {
  const old = new Map(flattenSelfPlayRules(before).map(entry => [entry.key, entry.value]));
  return flattenSelfPlayRules(after).filter(entry => old.get(entry.key) !== entry.value).map(entry => ({ key: entry.key, label: entry.label, from: old.get(entry.key)!, to: entry.value }));
}

/** Short stable FNV-1a hash of the ruleset. */
export function selfPlayRulesHash(rules: SelfPlayRules): string {
  const text = flattenSelfPlayRules(rules).filter(entry => HASH_OPTIONAL[entry.key] !== entry.value).map(entry => `${entry.key}=${entry.value}`).join(";");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash.toString(16).padStart(8, "0");
}

export type SelfPlayResult = {
  seed: number; valid: boolean;
  /** Why the game does not count; absent for valid games. */
  invalidReason?: string;
  report: MatchReport | null; durationMs: number;
};

/** Only scheduled final-Draft and Server-destruction endings are complete games. */
const completeEnding = (reason: string, lastCycle: number) =>
  reason.startsWith(`Cycle ${lastCycle} final Draft complete.`) || reason.startsWith("Both Servers destroyed");

export function compileForSelfPlay(document: ContentDocument): CompiledContent {
  return compileContent(structuredClone(document));
}

/**
 * `seatStrategies` gives each seat its own profile (Strat-G's experiments); otherwise both play `strategy`.
 * `rules` applies the league ruleset; without it the engine defaults apply.
 */
export function playSelfPlayGame(options: { content: CompiledContent; seed: number; strategy: StrategyProfile; seatStrategies?: [StrategyProfile, StrategyProfile]; seatTiers?: [Tier | null, Tier | null]; recordDecisions?: boolean; rules?: SelfPlayRules; lookaheadBudget?: SessionConfig["lookaheadBudget"]; aiReadBoard?: boolean }): SelfPlayResult {
  const started = Date.now();
  let session: RuntimeSession | null = null;
  try {
    const rules = options.rules ? sanitizeSelfPlayRules(options.rules) : null;
    session = createSession({
      ...(rules ? {
        serverVP: { ...rules.serverVP },
        serverPower: { ...rules.serverPower },
        lastCycle: rules.lastCycle,
        noLocations: rules.noLocations,
        noCircuitRewards: rules.noCircuitRewards,
        noTrailingRewards: rules.noTrailingRewards,
        draftToDrawTop: rules.draftToDrawTop,
        nodeWinVP: rules.nodeWinVP,
        nodePowerVPTiers: rules.nodePowerVPTiers,
        ...effectiveEndGameRules(rules),
      } : {}),
      carryover: true, priorityPreference: "higher", random: seededRandom(options.seed),
      draftRandom: seededRandom((options.seed ^ 0x27d4eb2d) >>> 0),
      skillRandom: seededRandom((options.seed ^ 0x5bd1e995) >>> 0),
      strategicMarket: true, evaluationContent: true, content: options.content,
      strategy: structuredClone(options.strategy), aiSeats: [0, 1], recordDecisions: options.recordDecisions ?? true,
      ...(options.seatTiers ? { seatTiers: Object.fromEntries(options.seatTiers.flatMap((tier, seat) => tier ? [[seat, tier]] : [])) as SessionConfig["seatTiers"] } : {}),
      ...(options.lookaheadBudget ? { lookaheadBudget: { ...options.lookaheadBudget } } : {}),
      ...(options.aiReadBoard === false ? { aiReadBoard: false } : {}),
      ...(options.seatStrategies ? { seatStrategies: { 0: structuredClone(options.seatStrategies[0]), 1: structuredClone(options.seatStrategies[1]) } } : {}),
    });
    runToEnd(session);
    const report = session.matchReport();
    const reason = session.state.endedReason ?? "";
    const valid = report.phase === "gameover" && completeEnding(reason, report.lastCycle ?? rules?.lastCycle ?? DEFAULT_LAST_CYCLE);
    return { seed: options.seed, valid, ...(valid ? {} : { invalidReason: report.phase !== "gameover" ? `stopped in ${report.phase} at Cycle ${report.cycle}` : `ended by: ${reason}` }), report, durationMs: Date.now() - started };
  } catch (error) {
    return { seed: options.seed, valid: false, invalidReason: `crashed: ${error instanceof Error ? error.message : String(error)}`, report: safeReport(session), durationMs: Date.now() - started };
  }
}

function safeReport(session: RuntimeSession | null): MatchReport | null {
  try { return session?.matchReport() ?? null; } catch { return null; }
}

/**
 * Drives a session with the same calls a human client makes. Draft time is synthetic and
 * restarted each Draft so the 90-second deadline never decides a headless game.
 */
function runToEnd(session: RuntimeSession) {
  const resolve = () => {
    for (let guard = 0; session.pendingCount || session.state.choice; guard++) {
      if (guard > 20_000) throw new Error("Resolution stalled.");
      if (session.state.choice) throw new Error(`Unexpected open choice for seat ${session.state.choice.owner}.`);
      session.advance();
    }
  };
  // Read through a function: the phase changes inside session calls, out of the type checker's sight.
  const phase = (): string => session.state.phase;
  const lastCycle = session.view().lastCycle;
  for (let cycle = 0; cycle <= lastCycle && phase() !== "gameover"; cycle++) {
    resolve();
    for (let turn = 1; turn <= 3 && phase() === "runtime"; turn++) { session.endTurn(); resolve(); }
    if (phase() === "gameover") return;
    if (phase() !== "draft") throw new Error(`Cycle ${session.state.cycle} did not reach Draft (phase ${phase()}).`);
    resolve();
    let time = Date.now();
    for (let beat = 0; beat < 60 && !session.state.draftEnded; beat++) {
      time += 1500;
      session.opponentDraftStep(time, 0); resolve();
      session.opponentDraftStep(time, 1); resolve();
    }
    if (!session.state.draftEnded) throw new Error(`Draft did not finish in Cycle ${session.state.cycle}.`);
    session.nextCycle();
  }
  if (phase() !== "gameover") throw new Error(`Session did not finish within ${lastCycle} Cycles.`);
}
