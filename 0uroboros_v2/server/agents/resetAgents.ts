import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sanitizeProfile } from '@0uroboros/engine/ai/strategy';
import { tieredOpponents } from '@0uroboros/engine/ai/opponents';
import { resetStrategistMemory, type StrategistMemory } from '../aiStrategist';
import { atomicSave, type StoredContent } from '../contentApi';
import { coachingTips, combineTips, createCoachingStore, restrictTips } from './coaching';
import { createHumanTempoStore, humanTempoTips } from './humanTempo';
import { baselineTips, createMentoringStore } from './mentoring';
import { DV_8, LAST_2GO, STRAT_G, T_5, VP_DOG, type StrategistIdentity } from './roster';

/** Where each agent lives and whether it rates in the league, as the agent system sets them up. */
export const AGENT_HOMES: readonly { identity: StrategistIdentity; dir: string; league: boolean }[] = [
  { identity: STRAT_G, dir: 'ai-strategist', league: true },
  { identity: T_5, dir: 'ai-agents/t-5', league: true },
  { identity: DV_8, dir: 'ai-agents/dv-8', league: false },
  { identity: VP_DOG, dir: 'ai-agents/vp-dog', league: true },
  { identity: LAST_2GO, dir: 'ai-agents/last-2go', league: true },
];

/** True when an agent system answers at `url`; a reset under a running system would be overwritten by its next save. */
export async function agentServerUp(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetchImpl(new URL('/api/agents/status', url), { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch { return false; }
}

export type ResetResult = { agent: string; archive: string; memory: StrategistMemory };

/**
 * Resets every agent to its refined archetype baseline (see `resetStrategistMemory`) with the designer hand-offs it
 * would take on boot, then republishes the fresh profiles as the pack's opponents. Run with the agent system stopped.
 */
export async function resetAgents(input: { cwd: string; at?: string; agents?: readonly string[] }): Promise<{ results: ResetResult[]; revision: number | null }> {
  const at = input.at ?? new Date().toISOString();
  const contentFile = resolve(input.cwd, 'content/authored-content.json');
  const league = (file: string) => resolve(input.cwd, 'ai-agents/league', file);
  const [mentoring, coaching, humanTempo] = await Promise.all([
    createMentoringStore(league('mentoring.json')).read(),
    createCoachingStore(league('coaching.json')).read(),
    createHumanTempoStore(league('human-tempo.json')).read(),
  ]);
  const tipsFor = (identity: StrategistIdentity) => identity.id === 'strat-g'
    ? combineTips(baselineTips(mentoring, 'strat-g', identity.tunable), restrictTips(coachingTips(coaching), identity.tunable), restrictTips(humanTempoTips(humanTempo), identity.tunable))
    : identity.id === 't-5' ? baselineTips(mentoring, 't-5', identity.tunable) : null;

  const results: ResetResult[] = [];
  for (const home of AGENT_HOMES.filter(entry => !input.agents?.length || input.agents.includes(entry.identity.id))) {
    const { archive, memory } = await resetStrategistMemory({ root: resolve(input.cwd, home.dir), contentFile, identity: home.identity, league: home.league, tips: tipsFor(home.identity), at });
    results.push({ agent: home.identity.id, archive, memory });
  }
  return { results, revision: await publishOpponents(contentFile, results) };
}

/** Writes the fresh profiles over the pack's opponents, as a Content Studio publish would; the pack revision moves on. */
async function publishOpponents(contentFile: string, results: readonly ResetResult[]): Promise<number | null> {
  const stored = JSON.parse(await readFile(contentFile, 'utf8')) as StoredContent;
  if (!stored.document || !results.length) return null;
  const opponents = [...(stored.document.opponents ?? [])];
  for (const { agent, memory } of results) {
    const { identity } = AGENT_HOMES.find(home => home.identity.id === agent)!;
    const profile = sanitizeProfile({ ...memory.profile, version: 0, plan: memory.plan });
    for (const entry of tieredOpponents([{ id: identity.id, name: identity.name, style: identity.archetype, profile }])) {
      const index = opponents.findIndex(item => item.id === entry.id);
      if (index >= 0) opponents[index] = entry; else opponents.push(entry);
    }
  }
  const revision = stored.revision + 1;
  await atomicSave(contentFile, { revision, document: { ...stored.document, opponents } });
  return revision;
}
