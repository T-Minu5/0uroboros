import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_SELF_PLAY_RULES, sanitizeSelfPlayRules, type SelfPlayRules } from '@0uroboros/engine/ai/selfPlay';

/** Server-side agent switches. Never holds keys; the API only reports whether a model is configured. */
export type AgentSettings = {
  agentsEnabled: boolean;
  astra: { enabled: boolean };
  stratG: { enabled: boolean; recordDecisions: boolean };
  t5: { enabled: boolean };
  dv8: { enabled: boolean };
  vpDog: { enabled: boolean };
  last2go: { enabled: boolean };
  /** AI-vs-AI league between Strat-G, T-5, DV-8, VP-Dog and Last2Go. */
  league: { rounds: number; seedsPerBlock: number; ecoObserves: boolean; learning: boolean };
  /** The ruleset every AI self-play game uses (league, Eco-Strat cohorts, Strat-G trials). Changed through league epochs. */
  leagueRules: SelfPlayRules;
  ecoStrat: { enabled: boolean; observeHumanGames: boolean; continuous: boolean; reportEvery: number; baselineGames: number };
};

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  agentsEnabled: true,
  astra: { enabled: true },
  stratG: { enabled: true, recordDecisions: true },
  t5: { enabled: true },
  dv8: { enabled: true },
  vpDog: { enabled: true },
  last2go: { enabled: true },
  league: { rounds: 3, seedsPerBlock: 4, ecoObserves: true, learning: true },
  leagueRules: structuredClone(DEFAULT_SELF_PLAY_RULES),
  ecoStrat: { enabled: true, observeHumanGames: true, continuous: true, reportEvery: 10, baselineGames: 10 },
};

const bool = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
const int = (value: unknown, fallback: number, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
const SECTIONS = ['astra', 'stratG', 't5', 'dv8', 'vpDog', 'last2go', 'league', 'ecoStrat'] as const;
const section = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};

export function sanitizeSettings(value: unknown, base: AgentSettings = DEFAULT_AGENT_SETTINGS): AgentSettings {
  const input = section(value);
  const [astra, stratG, t5, dv8, vpDog, last2go, league, eco] = SECTIONS.map(key => section(input[key]));
  return {
    agentsEnabled: bool(input.agentsEnabled, base.agentsEnabled),
    astra: { enabled: bool(astra.enabled, base.astra.enabled) },
    stratG: { enabled: bool(stratG.enabled, base.stratG.enabled), recordDecisions: bool(stratG.recordDecisions, base.stratG.recordDecisions) },
    t5: { enabled: bool(t5.enabled, base.t5.enabled) },
    dv8: { enabled: bool(dv8.enabled, base.dv8.enabled) },
    vpDog: { enabled: bool(vpDog.enabled, base.vpDog.enabled) },
    last2go: { enabled: bool(last2go.enabled, base.last2go.enabled) },
    league: {
      rounds: int(league.rounds, base.league.rounds, 1, 20), seedsPerBlock: int(league.seedsPerBlock, base.league.seedsPerBlock, 2, 8),
      ecoObserves: bool(league.ecoObserves, base.league.ecoObserves), learning: bool(league.learning, base.league.learning),
    },
    leagueRules: sanitizeSelfPlayRules(input.leagueRules ?? base.leagueRules),
    ecoStrat: {
      enabled: bool(eco.enabled, base.ecoStrat.enabled), observeHumanGames: bool(eco.observeHumanGames, base.ecoStrat.observeHumanGames),
      continuous: bool(eco.continuous, base.ecoStrat.continuous),
      reportEvery: int(eco.reportEvery, base.ecoStrat.reportEvery, 5, 100), baselineGames: int(eco.baselineGames, base.ecoStrat.baselineGames, 10, 50),
    },
  };
}

/** The master switch gates every agent. */
export const stratGActive = (settings: AgentSettings) => settings.agentsEnabled && settings.stratG.enabled;
export const astraActive = (settings: AgentSettings) => settings.agentsEnabled && settings.astra.enabled;
export const t5Active = (settings: AgentSettings) => settings.agentsEnabled && settings.t5.enabled;
export const dv8Active = (settings: AgentSettings) => settings.agentsEnabled && settings.dv8.enabled;
export const vpDogActive = (settings: AgentSettings) => settings.agentsEnabled && settings.vpDog.enabled;
export const last2goActive = (settings: AgentSettings) => settings.agentsEnabled && settings.last2go.enabled;
export const ecoStratActive = (settings: AgentSettings) => settings.agentsEnabled && settings.ecoStrat.enabled;

export function createSettingsStore(file: string) {
  let cached: { mtime: number; value: AgentSettings } | null = null;
  function read(): AgentSettings {
    try {
      const mtime = statSync(file).mtimeMs;
      if (cached?.mtime === mtime) return cached.value;
      const value = sanitizeSettings(JSON.parse(readFileSync(file, 'utf8')));
      cached = { mtime, value };
      return value;
    } catch {
      return structuredClone(DEFAULT_AGENT_SETTINGS);
    }
  }
  function write(patch: unknown): AgentSettings {
    const current = read();
    const input = section(patch);
    const merged: Record<string, unknown> = { ...current, ...input };
    for (const key of SECTIONS) merged[key] = { ...current[key], ...section(input[key]) };
    // Rules are replaced whole, never merged, so a saved epoch is exactly what was sent.
    merged.leagueRules = input.leagueRules === undefined ? current.leagueRules : input.leagueRules;
    const next = sanitizeSettings(merged, current);
    mkdirSync(dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    renameSync(temp, file);
    cached = null;
    return next;
  }
  return { read, write, file };
}
