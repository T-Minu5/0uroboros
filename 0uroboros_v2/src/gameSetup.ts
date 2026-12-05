import { DEFAULT_LAST_CYCLE, defaultNodeWinVP, defaultServerVP, serverMaximums, type Servers } from '@0uroboros/engine/game';
import {
  DEFAULT_END_GAME_AWARDS,
  END_GAME_AWARD_LABELS,
  type EndGameAwardId,
  type EndGameAwards,
} from '@0uroboros/engine/runtime';
import { LAST_CYCLE_MAX, SERVER_POWER_MAX, type NodePowerVPTier } from '@0uroboros/engine/ai/selfPlay';
import clientRules from '../content/client-rules.json';

/** Runtime turn countdown choices in seconds; null leaves turns untimed. */
export const TURN_TIMER_CHOICES: readonly number[] = Array.from({ length: 12 }, (_, i) => 35 + i * 5);
/** Draft-phase countdown choices in seconds; null leaves Draft untimed. */
export const DRAFT_TIMER_CHOICES: readonly number[] = [60, 90, 120, 180, 240, 300, 600];
/** Fresh installs and missing localStorage use a 300s Draft timer; Off still saves as null. */
export const DEFAULT_DRAFT_SECONDS = 300;
export const SERVER_VP_MAX = 50;
export const MOST_CIRCUITS_BONUS_VP_MAX = 50;
export const NODE_WIN_VP_MAX = 50;
export const END_GAME_AWARD_VP_MAX = 50;

export type GameSetup = {
  serverVP: Servers;
  /** Epoch-owned starting and maximum integrity for Primary / Backup Servers. */
  serverPower: Servers;
  /** Epoch-owned final Cycle. */
  lastCycle: number;
  turnSeconds: number | null;
  /** Draft-phase deadline in seconds; null = no Draft timer. */
  draftSeconds: number | null;
  noLocations: boolean;
  /**
   * When true, the per-Cycle Circuit Reward lottery runs (Draft privilege).
   * Maps to session `noCircuitRewards: !circuitRewards`. Default off.
   */
  circuitRewards: boolean;
  /**
   * When true, Circuit Rewards with awardTrailing stay in the pool.
   * Maps to session `noTrailingRewards: !trailingRewards`. Default off.
   */
  trailingRewards: boolean;
  /** The player's Configure choice: Runtime Hacks unlock in play. Maps to session `noRuntimeHacks: !runtimeHacks`. Default on. */
  runtimeHacks: boolean;
  /** Legacy; End-game Most Circuits VP is retired and always 0. */
  mostCircuitsBonusVP: number;
  /**
   * VP awarded on Collapse to whoever controls a Node (strict Power lead). Ties award nothing.
   * Default 1; 0 disables.
   */
  nodeWinVP: number;
  /** Extra Collapse VP when winning Power exceeds a threshold; highest matching tier only. */
  nodePowerVPTiers: NodePowerVPTier[];
  /** Legacy End-game achievement slate; awards no longer grant VP. */
  endGameAwards: EndGameAwards;
  /** Legacy; always false. */
  endGameAwardsOn: boolean;
  /** Legacy; always false. */
  endGameAwardsPlayerChoice: boolean;
  /**
   * From the League epoch: Draft purchases go on top of the draw pile instead of Discard.
   * Not a Configure choice — Apply Epoch sets it for every client game.
   */
  draftToDrawTop: boolean;
};

export { DEFAULT_END_GAME_AWARDS, END_GAME_AWARD_LABELS, type EndGameAwardId, type EndGameAwards };

const SETUP_KEY = 'ouroboros.gameSetup';
const clampInt = (value: unknown, min: number, max: number, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

function sanitizeEndGameAwards(raw: unknown): EndGameAwards {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<EndGameAwardId, Partial<{ enabled: unknown; vp: unknown }>>>;
  const awards = { ...DEFAULT_END_GAME_AWARDS };
  for (const id of Object.keys(awards) as EndGameAwardId[]) {
    const next = value[id];
    if (!next || typeof next !== 'object') {
      awards[id] = { ...awards[id], enabled: false };
      continue;
    }
    awards[id] = {
      enabled: false,
      vp: clampInt(next.vp, 0, END_GAME_AWARD_VP_MAX, awards[id].vp),
    };
  }
  return awards;
}

function sanitizeNodePowerVPTiers(raw: unknown): NodePowerVPTier[] {
  if (!Array.isArray(raw)) return [];
  const tiers: NodePowerVPTier[] = [];
  for (const entry of raw.slice(0, 2)) {
    if (!entry || typeof entry !== 'object') continue;
    const exceedsPower = clampInt((entry as { exceedsPower?: unknown }).exceedsPower, 0, NODE_WIN_VP_MAX, -1);
    const vp = clampInt((entry as { vp?: unknown }).vp, 0, END_GAME_AWARD_VP_MAX, 0);
    if (exceedsPower < 0 || vp <= 0) continue;
    tiers.push({ exceedsPower, vp });
  }
  return tiers.sort((a, b) => a.exceedsPower - b.exceedsPower);
}

export function sanitizeGameSetup(raw: unknown): GameSetup {
  const value = (raw && typeof raw === 'object' ? raw : {}) as {
    serverVP?: Partial<Servers>; serverPower?: Partial<Servers>; lastCycle?: unknown;
    turnSeconds?: unknown; draftSeconds?: unknown; noLocations?: unknown;
    circuitRewards?: unknown; noCircuitRewards?: unknown;
    trailingRewards?: unknown; noTrailingRewards?: unknown; runtimeHacks?: unknown;
    mostCircuitsBonusVP?: unknown; nodeWinVP?: unknown; endGameAwards?: unknown;
    endGameAwardsOn?: unknown; endGameAwardsPlayerChoice?: unknown; draftToDrawTop?: unknown;
    nodePowerVPTiers?: unknown;
  };
  // Explicit true/false wins; missing keys default off (snowball tests start without Circuit privileges).
  const circuitRewards = value.circuitRewards === true || value.noCircuitRewards === false
    ? true
    : value.circuitRewards === false || value.noCircuitRewards === true
      ? false
      : false;
  const trailingRewards = value.trailingRewards === true || value.noTrailingRewards === false
    ? true
    : value.trailingRewards === false || value.noTrailingRewards === true
      ? false
      : false;
  return {
    serverVP: { primary: clampInt(value.serverVP?.primary, 0, SERVER_VP_MAX, defaultServerVP.primary), backup: clampInt(value.serverVP?.backup, 0, SERVER_VP_MAX, defaultServerVP.backup) },
    serverPower: {
      primary: clampInt(value.serverPower?.primary, 1, SERVER_POWER_MAX, serverMaximums.primary),
      backup: clampInt(value.serverPower?.backup, 1, SERVER_POWER_MAX, serverMaximums.backup),
    },
    lastCycle: clampInt(value.lastCycle, 1, LAST_CYCLE_MAX, DEFAULT_LAST_CYCLE),
    turnSeconds: typeof value.turnSeconds === 'number' && TURN_TIMER_CHOICES.includes(value.turnSeconds) ? value.turnSeconds : null,
    draftSeconds: typeof value.draftSeconds === 'number' && DRAFT_TIMER_CHOICES.includes(value.draftSeconds)
      ? value.draftSeconds
      : Object.prototype.hasOwnProperty.call(value, 'draftSeconds') && value.draftSeconds === null
        ? null
        : DEFAULT_DRAFT_SECONDS,
    noLocations: value.noLocations === true,
    circuitRewards,
    trailingRewards,
    runtimeHacks: value.runtimeHacks !== false,
    mostCircuitsBonusVP: 0,
    nodeWinVP: clampInt(value.nodeWinVP, 0, NODE_WIN_VP_MAX, defaultNodeWinVP),
    nodePowerVPTiers: sanitizeNodePowerVPTiers(value.nodePowerVPTiers),
    endGameAwards: sanitizeEndGameAwards(value.endGameAwards),
    endGameAwardsOn: false,
    endGameAwardsPlayerChoice: false,
    draftToDrawTop: value.draftToDrawTop === true,
  };
}

/** Disable every achievement award while keeping its VP amount for later restore. */
export function disabledEndGameAwards(awards: EndGameAwards): EndGameAwards {
  const next = { ...awards };
  for (const id of Object.keys(next) as EndGameAwardId[]) next[id] = { ...next[id], enabled: false };
  return next;
}

/**
 * End-game VP is retired: always returns awards disabled and Most Circuits bonus 0.
 */
export function playEndGameRules(setup: GameSetup): Pick<GameSetup, 'endGameAwards' | 'mostCircuitsBonusVP'> {
  return { endGameAwards: disabledEndGameAwards(setup.endGameAwards), mostCircuitsBonusVP: 0 };
}

/** Landing-screen Circuit mode: Open (locations on) or Closed (locations off). */
export type CircuitMode = 'open' | 'closed';
export const CIRCUIT_MODES: readonly { id: CircuitMode; label: string; hint: string }[] = [
  { id: 'open', label: 'Open', hint: 'Location text on' },
  { id: 'closed', label: 'Closed', hint: 'Location text off' },
];
export function circuitModeOf(setup: Pick<GameSetup, 'noLocations'>): CircuitMode {
  return setup.noLocations ? 'closed' : 'open';
}
export function circuitModeFlags(mode: CircuitMode): Pick<GameSetup, 'noLocations'> {
  return mode === 'closed' ? { noLocations: true } : { noLocations: false };
}
export const circuitModeLabel = (mode: CircuitMode) => CIRCUIT_MODES.find(item => item.id === mode)!.label;

/**
 * Rules pushed from a league epoch with "Apply Epoch" (`content/client-rules.json`). They replace the reward, VP,
 * and Draft-destination settings of every client game; the player picks timers and Circuit mode.
 */
export type ClientRulesFile = {
  appliedAt: string | null;
  epochId: number | null;
  rules: {
    serverVP: Servers; serverPower?: Servers; lastCycle?: number;
    nodeWinVP: number; mostCircuitsBonusVP: number; endGameAwards: EndGameAwards;
    noCircuitRewards: boolean; noTrailingRewards: boolean;
    endGameAwardsOn?: boolean; endGameAwardsPlayerChoice?: boolean;
    draftToDrawTop?: boolean;
    nodePowerVPTiers?: NodePowerVPTier[];
  } | null;
};

export function withClientRules(setup: GameSetup, file: ClientRulesFile | null | undefined): GameSetup {
  const rules = file?.rules;
  if (!rules) return setup;
  return sanitizeGameSetup({
    ...setup,
    serverVP: rules.serverVP, serverPower: rules.serverPower, lastCycle: rules.lastCycle,
    nodeWinVP: rules.nodeWinVP, mostCircuitsBonusVP: 0,
    endGameAwards: rules.endGameAwards, circuitRewards: !rules.noCircuitRewards,
    trailingRewards: !rules.noCircuitRewards && !rules.noTrailingRewards,
    endGameAwardsPlayerChoice: false,
    endGameAwardsOn: false,
    draftToDrawTop: rules.draftToDrawTop === true,
    nodePowerVPTiers: rules.nodePowerVPTiers,
  });
}

export function loadGameSetup(): GameSetup {
  let stored: unknown = null;
  try { stored = JSON.parse(localStorage.getItem(SETUP_KEY) ?? 'null'); } catch { stored = null; }
  const value = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const file = clientRules as ClientRulesFile;
  const own = sanitizeGameSetup({
    turnSeconds: value.turnSeconds, draftSeconds: value.draftSeconds,
    noLocations: value.noLocations,
    runtimeHacks: value.runtimeHacks,
  });
  return withClientRules(own, file);
}

export function saveGameSetup(setup: GameSetup) {
  const { turnSeconds, draftSeconds, noLocations, runtimeHacks } = setup;
  localStorage.setItem(SETUP_KEY, JSON.stringify({ turnSeconds, draftSeconds, noLocations, runtimeHacks }));
}
