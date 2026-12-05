/**
 * Phase 4 replay pack for Mel's sign-off: two brain-planner games per personality, written as turn-by-turn narratives
 * (what each seat bought, placed, moved and activated, which combos its plan lined up or missed, and the score line).
 *   npm run ai:replays                     2 games per personality, chosen from seeds 1-12
 *   npm run ai:replays -- --scan 30
 * Writes ai-agents/architect/reports/replays/<date>/.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileForSelfPlay, playSelfPlayGame, sanitizeSelfPlayRules } from '../packages/engine/src/ai/selfPlay';
import { DEFAULT_OPPONENTS, opponentSlug } from '../packages/engine/src/ai/opponents';
import { sanitizeProfile } from '../packages/engine/src/ai/strategy';
import type { ContentDocument } from '../packages/engine/src/authoring/contentModel';
import type { DecisionRecord, MatchReport } from '../packages/engine/src/runtime';

const cwd = process.cwd();
const document = (JSON.parse(readFileSync(resolve(cwd, 'content/authored-content.json'), 'utf8')) as { document: ContentDocument }).document;
const rules = sanitizeSelfPlayRules(JSON.parse(readFileSync(resolve(cwd, 'ai-agents/settings.json'), 'utf8')).leagueRules);
const published = (document as unknown as { opponents?: { id: string; profile: unknown }[] }).opponents ?? [];
const roster = DEFAULT_OPPONENTS.map(bot => {
  const live = published.find(entry => entry.id === opponentSlug(bot.id, 'expert'));
  return { id: bot.id, name: bot.name, profile: live ? sanitizeProfile(live.profile, bot.profile) : bot.profile };
});
const content = compileForSelfPlay(document);
const at = process.argv.indexOf('--scan');
const scan = at >= 0 ? Number(process.argv[at + 1]) || 12 : 12;

type Game = { a: number; b: number; seed: number; report: MatchReport; realized: number };

function play(a: number, b: number, seed: number): Game | null {
  const result = playSelfPlayGame({
    content, seed: 9000 + seed, strategy: roster[a].profile,
    seatStrategies: [roster[a].profile, roster[b].profile], seatTiers: ['expert', 'expert'],
    recordDecisions: true, rules, aiPlanner: 'brain',
  });
  if (!result.valid || !result.report) return null;
  const realized = result.report.decisions.filter((d): d is Extract<DecisionRecord, { kind: 'combo' }> => d.kind === 'combo' && d.owner === 0)
    .reduce((sum, d) => sum + d.realized.hosts + d.realized.feeds + d.realized.completes, 0);
  return { a, b, seed, report: result.report, realized };
}

function narrate(game: Game, index: number): string {
  const { report } = game;
  const names = [roster[game.a].name, roster[game.b].name];
  const who = (owner: number) => names[owner];
  const lines = [
    `# Replay ${index}: ${names[0]} (seat 1) vs ${names[1]} (seat 2), seed ${9000 + game.seed}`,
    '',
    `**Result:** ${report.winner === null ? 'tie' : `${who(report.winner)} wins`}, ${report.finalVP[0]}-${report.finalVP[1]} VP. ${report.endedReason ?? ''} Servers left: ${report.servers[0]} / ${report.servers[1]}.`,
    '',
    'Each turn lists the plan the AI committed, in order. "Lined up" names the combos the plan set up on purpose; "missed" names combos whose halves were available but the plan did not line up, with the reason.',
    '',
  ];
  const decisions = report.decisions;
  for (const cycle of report.cycles) {
    const own = decisions.filter(d => 'cycle' in d && d.cycle === cycle.cycle);
    lines.push(`## Cycle ${cycle.cycle}`, '');
    const turns = [...new Set(own.flatMap(d => 'turn' in d ? [d.turn] : []))].sort((x, y) => x - y);
    for (const turn of turns) for (const owner of [0, 1]) {
      const mine = own.filter(d => 'turn' in d && d.turn === turn && d.owner === owner);
      const steps = mine.flatMap(d =>
        d.kind === 'deploy' ? [`${d.card} → Node ${d.node + 1}`]
          : d.kind === 'relocate' ? [`move ${d.card} Node ${d.from + 1} → ${d.node + 1}`]
            : d.kind === 'activate' ? [`**activate ${d.card}** (Node ${d.node + 1})`] : []);
      const combo = mine.find((d): d is Extract<DecisionRecord, { kind: 'combo' }> => d.kind === 'combo');
      const plan = mine.find((d): d is Extract<DecisionRecord, { kind: 'plan' }> => d.kind === 'plan');
      if (!steps.length && !combo?.holding) continue;
      const notes = [
        combo?.holding ? 'holding its hand' : null,
        plan?.terminal ? `plan predicts a game-ending ${plan.terminal}` : null,
        plan?.reordered ? 'order chosen by search' : null,
      ].filter(Boolean);
      lines.push(`- **Turn ${turn}, ${who(owner)}:** ${steps.join(', ') || 'no plays'}${notes.length ? ` _(${notes.join('; ')})_` : ''}`);
      if (combo?.realizedEdges?.length) lines.push(`  - Lined up: ${combo.realizedEdges.join('; ')}`);
      if (combo?.missed?.length) lines.push(`  - Missed: ${combo.missed.join('; ')}`);
    }
    const buys = report.purchases.filter(item => item.cycle === cycle.cycle);
    if (buys.length) lines.push('', `Draft: ${[0, 1].map(owner => `${who(owner)} bought ${buys.filter(item => item.owner === owner).map(item => item.name).join(', ') || 'nothing'}`).join('; ')}.`);
    lines.push('', `End of Cycle ${cycle.cycle}: VP ${cycle.vp[0]}-${cycle.vp[1]}, Servers ${cycle.servers[0]} / ${cycle.servers[1]}, Crypto ${cycle.wallet[0]} / ${cycle.wallet[1]}.`, '');
  }
  return lines.join('\n');
}

const picked: Game[] = [];
for (let a = 0; a < roster.length; a++) {
  for (const offset of [1, 2]) {
    const b = (a + offset) % roster.length;
    let best: Game | null = null;
    for (let seed = 1; seed <= scan; seed++) {
      const game = play(a, b, seed);
      if (game && (!best || game.realized > best.realized)) best = game;
    }
    if (best) picked.push(best);
    process.stdout.write(`\r${picked.length}/${roster.length * 2} replays chosen   `);
  }
}
process.stdout.write('\n');

const date = new Date().toISOString().slice(0, 10);
const dir = resolve(cwd, `ai-agents/architect/reports/replays/${date}`);
mkdirSync(dir, { recursive: true });
const index = [
  `# Phase 4 replay pack — ${date}`,
  '',
  `Ten brain-planner games, two per personality (the featured personality sits in seat 1). Each was the game, out of seeds 9001-${9000 + scan} for that pairing, where seat 1's plans lined up the most combos, so the pack shows the combo play at its clearest. Live league rules.`,
  '',
  'Gate question for each replay: **are the combos played on purpose?** Mark each row `ok` or `not ok` with a note, then tell the AI architect.',
  '',
  '| # | Featured | Opponent | Seed | Winner | Combos lined up (seat 1) | File | Mark | Note |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
];
picked.forEach((game, at) => {
  const file = `${String(at + 1).padStart(2, '0')}-${roster[game.a].id}-vs-${roster[game.b].id}.md`;
  writeFileSync(resolve(dir, file), narrate(game, at + 1));
  const winner = game.report.winner === null ? 'tie' : roster[game.report.winner === 0 ? game.a : game.b].name;
  index.push(`| ${at + 1} | ${roster[game.a].name} | ${roster[game.b].name} | ${9000 + game.seed} | ${winner} | ${game.realized} | [${file}](${file}) | | |`);
});
writeFileSync(resolve(dir, 'README.md'), index.join('\n') + '\n');
console.log(`Wrote ${picked.length} replays to ${dir}`);
