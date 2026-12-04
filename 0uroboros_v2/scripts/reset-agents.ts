/**
 * Resets the league agents to their refined archetype baselines and republishes them as the pack's opponents.
 *   npm run agents:reset                    every agent
 *   npm run agents:reset -- t-5 vp-dog      only these
 * Refuses while an agent system answers at AGENTS_URL (default http://127.0.0.1:5173). Old memory, notebooks and
 * snapshots go to each agent's archive/reset-<stamp>/.
 */
import { agentServerUp, resetAgents } from '../server/agents/resetAgents';

const url = process.env.AGENTS_URL ?? 'http://127.0.0.1:5173';
if (await agentServerUp(url)) {
  console.error(`The agent system is running at ${url}. Stop it first, or its next save overwrites the reset.`);
  process.exit(1);
}
const agents = process.argv.slice(2).filter(arg => !arg.startsWith('-'));
const { results, revision } = await resetAgents({ cwd: process.cwd(), agents });
for (const { agent, archive, memory } of results) {
  console.log(`${agent}: reset to version 0 (${memory.notes.length} notes, ${Object.keys(memory.cardNotes).length} card notes); archived to ${archive}`);
}
console.log(revision === null ? 'Pack opponents unchanged.' : `Pack opponents republished at revision ${revision}.`);
