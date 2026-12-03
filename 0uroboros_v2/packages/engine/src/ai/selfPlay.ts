/**
 * Headless AI-vs-AI sessions for evaluation. Both seats are driven by the runtime's own AI
 * (`aiSeats: [0, 1]`). Cards and costs are untouched; the optional `SelfPlayRules` set the Configure options.
 */
import { compileContent, type CompiledContent, type ContentDocument } from "../authoring/contentModel";
import { DEFAULT_DRAFT_POLICY_ID, isDraftPolicyId, type DraftPolicyId } from "../evaluationMarket";
import { DEFAULT_LAST_CYCLE, defaultNodeWinVP, defaultServerVP, serverMaximums, type Servers } from "../game";
import { createSession, DEFAULT_END_GAME_AWARDS, seededRandom, type EndGameAwardId, type EndGameAwards, type MatchReport, type RuntimeSession } from "../runtime";
import type { SkillPolicy, StrategyProfile } from "./strategy";

/** Extra Collapse VP when the winner's Power strictly exceeds a threshold. */
export type NodePowerVPTier = { exceedsPower: number; vp: number };
/** Extra Collapse VP when the winner's margin is at least `minMargin`. */
export type NodeWinMarginVP = { minMargin: number; vp: number };

/** The Configure options that change the game itself (no timers, no opponent); shared by every AI self-play run. */
export type SelfPlayRules = {
  serverVP: Servers;
  /** Maximum integrity of each Server at the start of a game and after Restore. */
  serverPower: Servers;
  /** The final Cycle; its Draft completes before game-over scoring. */
  lastCycle: number;
  noLocations: boolean;
  middleNodesOnly: boolean;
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
  /** When set, winner margin ≥ minMargin awards vp. */
  nodeWinMarginVP: NodeWinMarginVP | null;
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
  /** Immutable code-owned Draft offer policy. Missing legacy values sanitize to classic-v1. */
  draftPolicy: DraftPolicyId;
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

function sanitizeNodeWinMarginVP(raw: unknown): NodeWinMarginVP | null {
  if (!raw || typeof raw !== "object") return null;
  const minMargin = clampInt((raw as { minMargin?: unknown }).minMargin, 0);
  const vp = clampInt((raw as { vp?: unknown }).vp, 0);
  if (minMargin <= 0 || vp <= 0) return null;
  return { minMargin, vp };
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
  noLocations: false, middleNodesOnly: false, noCircuitRewards: true, noTrailingRewards: true,
  mostCircuitsBonusVP: 0, nodeWinVP: defaultNodeWinVP, nodePowerVPTiers: [], nodeWinMarginVP: null,
  endGameAwards: retiredEndGameAwards(DEFAULT_END_GAME_AWARDS),
  endGameAwardsOn: false, endGameAwardsPlayerChoice: false, draftToDrawTop: false,
  draftPolicy: DEFAULT_DRAFT_POLICY_ID,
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
    noLocations: flag("noLocations"), middleNodesOnly: flag("middleNodesOnly"),
    // Trailing rewards are a subset of Circuit rewards, so they cannot be on while Circuits are off.
    noCircuitRewards, noTrailingRewards: noCircuitRewards || flag("noTrailingRewards"),
    // End-game VP retired: always 0 / awards disabled regardless of legacy JSON.
    mostCircuitsBonusVP: 0,
    nodeWinVP: clampInt(value.nodeWinVP, defaultNodeWinVP),
    nodePowerVPTiers: sanitizeNodePowerVPTiers(value.nodePowerVPTiers),
    nodeWinMarginVP: sanitizeNodeWinMarginVP(value.nodeWinMarginVP),
    endGameAwards: retiredEndGameAwards(value.endGameAwards),
    endGameAwardsOn: false,
    endGameAwardsPlayerChoice: false,
    draftToDrawTop: flag("draftToDrawTop"),
    draftPolicy: isDraftPolicyId(value.draftPolicy) ? value.draftPolicy : DEFAULT_DRAFT_POLICY_ID,
  };
}

/** Keys left out of the hash while at their default so older hashes still match when possible. */
const HASH_OPTIONAL: Record<string, number | boolean | string> = {
  draftToDrawTop: false,
  draftPolicy: false,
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
  const margin = rules.nodeWinMarginVP;
  return [
    { key: "serverVP.primary", label: "Primary Server VP", value: rules.serverVP.primary },
    { key: "serverVP.backup", label: "Backup Server VP", value: rules.serverVP.backup },
    { key: "serverPower.primary", label: "Primary Server Power", value: rules.serverPower.primary },
    { key: "serverPower.backup", label: "Backup Server Power", value: rules.serverPower.backup },
    { key: "lastCycle", label: "Last Cycle", value: rules.lastCycle },
    { key: "locations", label: "Locations", value: !rules.noLocations },
    { key: "middleNodesOnly", label: "Middle Nodes only", value: rules.middleNodesOnly },
    { key: "circuitRewards", label: "Circuit rewards", value: !rules.noCircuitRewards },
    { key: "trailingRewards", label: "Trailing rewards", value: !rules.noTrailingRewards },
    { key: "nodeWinVP", label: "Node win VP", value: rules.nodeWinVP },
    { key: "nodePowerVPTiers.0.exceedsPower", label: "Node power tier 1 threshold", value: tiers[0]?.exceedsPower ?? 0 },
    { key: "nodePowerVPTiers.0.vp", label: "Node power tier 1 VP", value: tiers[0]?.vp ?? 0 },
    { key: "nodePowerVPTiers.1.exceedsPower", label: "Node power tier 2 threshold", value: tiers[1]?.exceedsPower ?? 0 },
    { key: "nodePowerVPTiers.1.vp", label: "Node power tier 2 VP", value: tiers[1]?.vp ?? 0 },
    { key: "nodeWinMarginVP.minMargin", label: "Node win-by margin", value: margin?.minMargin ?? 0 },
    { key: "nodeWinMarginVP.vp", label: "Node win-by VP", value: margin?.vp ?? 0 },
    { key: "draftToDrawTop", label: "Draft to top of deck", value: rules.draftToDrawTop },
    {
      key: "draftPolicy",
      label: "Draft offer policy",
      // Preserve classic/v1 hash compatibility while giving later immutable versions distinct hashes.
      value: rules.draftPolicy === "astra-three-act-v1" ? true : rules.draftPolicy === DEFAULT_DRAFT_POLICY_ID ? false : rules.draftPolicy,
    },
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
export function playSelfPlayGame(options: { content: CompiledContent; seed: number; strategy: StrategyProfile; seatStrategies?: [StrategyProfile, StrategyProfile]; seatSkills?: [SkillPolicy, SkillPolicy]; recordDecisions?: boolean; rules?: SelfPlayRules }): SelfPlayResult {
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
        middleNodesOnly: rules.middleNodesOnly,
        noCircuitRewards: rules.noCircuitRewards,
        noTrailingRewards: rules.noTrailingRewards,
        draftToDrawTop: rules.draftToDrawTop,
        draftPolicy: rules.draftPolicy,
        nodeWinVP: rules.nodeWinVP,
        nodePowerVPTiers: rules.nodePowerVPTiers,
        nodeWinMarginVP: rules.nodeWinMarginVP,
        ...effectiveEndGameRules(rules),
      } : {}),
      carryover: true, priorityPreference: "higher", random: seededRandom(options.seed),
      draftRandom: seededRandom((options.seed ^ 0x27d4eb2d) >>> 0),
      skillRandom: seededRandom((options.seed ^ 0x5bd1e995) >>> 0),
      strategicMarket: true, evaluationContent: true, content: options.content,
      strategy: structuredClone(options.strategy), aiSeats: [0, 1], recordDecisions: options.recordDecisions ?? true,
      ...(options.seatStrategies ? { seatStrategies: { 0: structuredClone(options.seatStrategies[0]), 1: structuredClone(options.seatStrategies[1]) } } : {}),
      ...(options.seatSkills ? { seatSkills: { 0: structuredClone(options.seatSkills[0]), 1: structuredClone(options.seatSkills[1]) } } : {}),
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
      session.step();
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
