import { describe, expect, it } from "vitest";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import authored from "../content/authored-content.json";
import { compileForSelfPlay, playSelfPlayGame } from "@0uroboros/engine/ai/selfPlay";
import { DEFAULT_STRATEGY } from "@0uroboros/engine/ai/strategy";
import type { ContentDocument } from "@0uroboros/engine/authoring/contentModel";
import { splitTabs } from "../src/miniMarkdown";
import { cohortMetrics } from "../server/agents/ecoMetrics";
import { emptyJournal, renderJournal, retractCardVerdicts, topRecommendations, type Journal, type Recommendation } from "../server/agents/ecoJournal";
import { createEcoStrat, DESIGNER_NOTICES, JOURNAL_RECALIBRATIONS, JOURNAL_RESETS, retireEndGameVpWork } from "../server/agents/ecoStrat";
import { sealEvidence, type GameEvidence } from "../server/agents/evidence";

const content = compileForSelfPlay((authored as unknown as { document: ContentDocument }).document);
const game = (seed: number) => playSelfPlayGame({ content, seed, strategy: DEFAULT_STRATEGY });
const evidence = (seed: number): GameEvidence => {
  const result = game(seed);
  return { id: `test-s${seed}`, source: "self-play", recordedAt: new Date().toISOString(), seed, valid: result.valid, report: result.report!, stratG: null };
};
const AT = "2026-10-07T12:00:00.000Z";
const rec = (id: string, reportId: string, title: string, adjustment: string, buildId = "b1"): Recommendation => ({
  id, at: AT, buildId, reportId, title, observed: "", evidence: "", likelyCause: "", adjustment, expectedEffect: "", risks: "", confidence: "moderate", test: "", status: "candidate",
});
const journalWith = (change: (journal: Journal) => void) => { const journal = emptyJournal(AT); journal.currentBuild = "b1"; change(journal); return journal; };

async function project() {
  const root = await mkdtemp(join(tmpdir(), "eco-summary-"));
  await mkdir(join(root, "content"), { recursive: true });
  await writeFile(join(root, "content/authored-content.json"), JSON.stringify(authored));
  for (const file of ["packages/engine/src/game.ts", "packages/engine/src/runtime.ts", "packages/engine/src/evaluationMarket.ts", "packages/engine/src/content.ts"]) await cp(resolve(file), join(root, file), { recursive: true });
  await mkdir(join(root, "ai-strategist"), { recursive: true });
  await writeFile(join(root, "ai-strategist/memory.json"), JSON.stringify({ schema: 1, version: 1, mode: "heuristic", plan: "", profile: DEFAULT_STRATEGY, theories: [] }));
  return root;
}
const ecoFor = (root: string, extra: Partial<Parameters<typeof createEcoStrat>[0]> = {}) => createEcoStrat({
  root: join(root, "ai-agents/eco-strat"), projectRoot: root, stratGRoot: join(root, "ai-strategist"), log: () => undefined,
  loadFacts: async () => ({ cards: [], locations: [], circuitRewards: [], startingDeck: [] }),
  settings: () => ({ active: true, observeHumanGames: true, continuous: false, reportEvery: 10, baselineGames: 10 }),
  ...extra,
});

describe("retracting verdicts about a starting-deck card", () => {
  it("withdraws recommendations that change the card, retires hypotheses and answers questions, but keeps reward mentions", () => {
    const journal = journalWith(item => {
      item.recommendations.push(
        rec("r1", "rep-1", "Nerf Rezz Blade", "Rezz Blade: +2 Actions to +1."),
        rec("r2", "rep-1", "Trim action attackers", "Remove +Actions on Rezz Blade/Razor."),
        rec("r3", "rep-1", "Defang Circuit rewards", "Replace The Rezz (free Rezz Blade) with +1 VP; replace The Rezz (gain Rezz Blade) too."),
        rec("r4", "rep-1", "Raise Kilo-Coin cost", "Kilo-Coin 5 to 6."),
      );
      item.hypotheses.push({ id: "h1", topic: "Cards", statement: "A mid-cost attacker like Rezz-Blade dominates damage.", origin: "game", createdAt: AT, createdBuild: "b1", status: "open", evidence: [] });
      item.questions.push({ id: "q1", at: AT, buildId: "b1", text: "Why is rezz blade played without purchases?", status: "open" });
      item.pointOfView = { at: AT, buildId: "b1", reportId: "rep-1", model: null, summary: "", basedOn: [], principles: [
        { principle: "Avoid nexus cards", why: "", here: "Rezz Blade frequently top Drain; Bushido.io 216 Drain/play" },
        { principle: "Only Rezz", why: "", here: "Rezz Blade leads Drain" },
      ] };
    });
    const taken = retractCardVerdicts(journal, "Rezz Blade", "It starts in every deck.", AT);
    expect(taken).toEqual({ recommendations: 2, hypotheses: 1, questions: 1, principles: 2 });
    expect(journal.recommendations.map(item => item.status)).toEqual(["withdrawn", "withdrawn", "candidate", "candidate"]);
    expect(journal.recommendations[0].withdrawn).toEqual({ at: AT, reason: "It starts in every deck." });
    expect(journal.hypotheses[0]).toMatchObject({ status: "retired", retiredReason: "It starts in every deck." });
    expect(journal.questions[0]).toMatchObject({ status: "answered", answer: "It starts in every deck." });
    expect(journal.pointOfView!.principles.map(item => item.here)).toEqual(["Bushido.io 216 Drain/play", "It starts in every deck."]);
  });
});

describe("the journal's tabs and summary", () => {
  it("opens on a summary with the top 3 recommendations, best and worst purchases, and endings split by margin", () => {
    const journal = journalWith(item => {
      item.builds.push({ id: "b1", label: "test build", contentRevision: 1, firstSeen: AT });
      item.recommendations.push(
        rec("old-1", "rep-1", "Old idea", "x"),
        rec("new-1", "rep-2", "First idea", "Cut A."), rec("new-2", "rep-2", "Withdrawn idea", "Cut B."), rec("new-3", "rep-2", "Second idea", "Cut C."),
      );
      item.recommendations[2].status = "withdrawn";
      item.recommendations[2].withdrawn = { at: AT, reason: "Starts in every deck." };
      const entry = (id: string, endedBy: string, finalVP: [number, number]) => ({ id, source: "self-play", buildId: "b1", at: AT, valid: true, winner: 0 as const, endedBy, cycles: 12, finalVP });
      // Margins under Mel's bands: close <12, mid 12–21, blowout >21. 3→close, 20→mid, 10→close, 0→close, 22→blowout.
      item.games.push(entry("g1", "destruction", [20, 17]), entry("g2", "destruction", [30, 10]), entry("g3", "destruction", [22, 12]), entry("g4", "cycle16", [18, 18]), entry("g5", "cycle16", [40, 18]));
      item.games.push({ ...entry("g6", "destruction", [99, 0]), buildId: "old" });
      item.purchases = { at: AT, reportId: "rep-2", buildId: "b1", games: 5, minBuyerGames: 3, startingDeck: ["Rezz Blade"],
        top: [{ name: "Kilo-Coin", cost: 5, copies: 9, buyerGames: 6, buyerWinRate: 0.83 }], bottom: [{ name: "Dud", cost: 2, copies: 4, buyerGames: 4, buyerWinRate: 0.25 }] };
      item.achievements = {
        at: AT, reportId: "rep-2", buildId: "b1", games: 5, vp: 6,
        slate: [
          { id: "most-circuits", award: "Most Circuits won", shipped: true, top3: false, decided: 4, tied: 1, destructionLoserHitRate: 0.25, destructionWinnerHitRate: 0.75, leaderWonGameRate: 0.8, meanMarginIfAwarded6: 18 },
          { id: "most-trashed", award: "Most cards trashed", shipped: false, top3: true, decided: 5, tied: 0, destructionLoserHitRate: 0.67, destructionWinnerHitRate: 0.33, leaderWonGameRate: 0.4, meanMarginIfAwarded6: 12 },
          { id: "most-destroyed", award: "Most cards destroyed", shipped: false, top3: true, decided: 4, tied: 1, destructionLoserHitRate: 0.5, destructionWinnerHitRate: 0.5, leaderWonGameRate: 0.5, meanMarginIfAwarded6: 14 },
          { id: "most-power-added", award: "Most lasting Power added", shipped: false, top3: true, decided: 5, tied: 0, destructionLoserHitRate: 0.4, destructionWinnerHitRate: 0.6, leaderWonGameRate: 0.6, meanMarginIfAwarded6: 15 },
          { id: "most-card-power-drained", award: "Most Power drained", shipped: false, top3: false, decided: 3, tied: 2, destructionLoserHitRate: 0.3, destructionWinnerHitRate: 0.7, leaderWonGameRate: 0.7, meanMarginIfAwarded6: 16 },
          { id: "most-card-power-restored", award: "Most Power restored", shipped: false, top3: false, decided: 2, tied: 3, destructionLoserHitRate: 0.2, destructionWinnerHitRate: 0.8, leaderWonGameRate: 0.75, meanMarginIfAwarded6: 17 },
          { id: "most-server-repaired", award: "Most Server repaired", shipped: false, top3: false, decided: 4, tied: 1, destructionLoserHitRate: 0.1, destructionWinnerHitRate: 0.9, leaderWonGameRate: 0.9, meanMarginIfAwarded6: 19 },
        ],
      };
    });
    expect(topRecommendations(journal, 3).map(item => item.title)).toEqual(["First idea", "Second idea", "Old idea"]);
    const { preamble, tabs } = splitTabs(renderJournal(journal));
    expect(preamble).toMatch(/# Eco-Strat journal/);
    expect(tabs.map(tab => tab.title)).toEqual(["Baseline", "Reports", "Working notes", "Errors"]);
    const summary = tabs[0].text;
    expect(summary).toMatch(/1\. \*\*First idea\*\* Cut A\.[\s\S]*2\. \*\*Second idea\*\*[\s\S]*3\. \*\*Old idea\*\*/);
    expect(summary).not.toMatch(/Withdrawn idea/);
    expect(summary).toMatch(/### Achievement VP slate[\s\S]*most-circuits \(shipped\)[\s\S]*most-trashed ★/);
    expect(summary).toMatch(/### Best purchases[\s\S]*\| Kilo-Coin \| 5 \| 9 \| 6 \| 83% \|/);
    expect(summary).toMatch(/### Worst purchases[\s\S]*\| Dud \| 2 \| 4 \| 4 \| 25% \|/);
    expect(summary).toMatch(/Starting-deck cards are left out \(Rezz Blade\)/);
    expect(summary).toMatch(/3 of 5 games on this build \(60%\) ended by Server destruction and 2 \(40%\) reached the scheduled Cycle limit/);
    expect(summary).toMatch(/\| Server destruction \| 3 \(60%\) \| 2 \| 1 \| 0 \|/);
    expect(summary).toMatch(/\| Scheduled Cycle limit \| 2 \(40%\) \| 1 \| 0 \| 1 \|/);
    expect(summary).toMatch(/\| \*\*All games\*\* \| 5 \(100%\) \| 3 \| 1 \| 1 \|/);
    expect(tabs[1].text).toMatch(/### Withdrawn \(1\)[\s\S]*_Starts in every deck\._[\s\S]*- Withdrawn idea/);
    expect(tabs[0].text).toMatch(/## My point of view/);
    expect(tabs[0].text).toMatch(/## Research/);
    expect(tabs[1].text).toMatch(/## Epoch results/);
    expect(tabs[1].text).toMatch(/## League and baseline reports/);
  });
});

describe("Eco-Strat and the starting deck", () => {
  it("tells the model which cards start in every deck, leaves them out of the purchase summary and shows a report in progress", async () => {
    const root = await project();
    try {
      const games = [61, 62, 63, 64].map(evidence);
      const metrics = cohortMetrics(games.map(item => ({ id: item.id, report: item.report })));
      const starter = metrics.cards.filter(card => card.buyerGames > 0)[0].name;
      const prompts: { system: string; payload: string }[] = [];
      const fetchImpl = (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { messages: { content: string }[] };
        prompts.push({ system: body.messages[0].content, payload: body.messages[1].content });
        return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 });
      }) as unknown as typeof fetch;
      const eco = ecoFor(root, { apiKey: "sk-test", fetchImpl, models: ["gpt-4.1"], loadFacts: async () => ({ cards: [], locations: [], circuitRewards: [], startingDeck: [{ name: starter, count: 1 }] }) });
      for (const item of games) await eco.observe(sealEvidence(item));
      const observePrompt = prompts.find(prompt => prompt.system.includes("one finished game"))!;
      expect(observePrompt.system).toContain(`Starting deck: ${starter} start in both players' decks`);
      const pending = eco.report("manual");
      expect(eco.status().reporting).toBe(true);
      const entry = await pending;
      expect(entry).not.toBeNull();
      expect(eco.status().reporting).toBe(false);
      expect(eco.status().lastReport).toMatchObject({ id: entry!.id, games: 4 });
      const reportPrompt = prompts.find(prompt => prompt.system.includes("balance report"))!;
      expect(reportPrompt.system).toContain(`never call a card marked inStartingDeck overpowered`);
      expect(reportPrompt.system).toContain("End-game VP awards are retired");
      expect(reportPrompt.system).toContain("recognize by about Cycle 8");
      expect(reportPrompt.system).toContain("Most League play intentionally keeps Location text off");
      expect(JSON.parse(reportPrompt.payload).metrics.cards.find((card: { name: string }) => card.name === starter)).toMatchObject({ inStartingDeck: true });
      const markdown = await readFile(join(root, "ai-agents/eco-strat", entry!.markdown), "utf8");
      expect(markdown).not.toContain("Achievement VP slate");
      const purchases = eco.journal().purchases!;
      expect(purchases).toMatchObject({ reportId: entry!.id, games: 4, minBuyerGames: 3, startingDeck: [starter] });
      expect([...purchases.top, ...purchases.bottom].some(line => line.name === starter)).toBe(false);
      expect(purchases.top.length).toBeGreaterThan(0);
      expect(purchases.top.every(line => line.buyerGames >= 3)).toBe(true);
      const summary = splitTabs(await readFile(join(root, "ai-agents/eco-strat/JOURNAL.md"), "utf8")).tabs[0];
      expect(summary.title).toBe("Baseline");
      expect(summary.text).toMatch(new RegExp(`\\| ${purchases.top[0].name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\|`));
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);

  it("applies each journal correction once, on load", async () => {
    const root = await project();
    try {
      const folder = join(root, "ai-agents/eco-strat");
      await mkdir(folder, { recursive: true });
      const stored = emptyJournal(AT);
      stored.recommendations.push(rec("r1", "rep-1", "Nerf Rezz Blade", "Rezz Blade: +2 Actions to +1."));
      await writeFile(join(folder, "journal.json"), JSON.stringify(stored));
      const eco = ecoFor(root);
      await eco.load();
      expect(eco.journal().recommendations[0].status).toBe("withdrawn");
      expect(eco.journal().resets).toEqual([...JOURNAL_RESETS.map(reset => reset.id), ...JOURNAL_RECALIBRATIONS.map(reset => reset.id), ...DESIGNER_NOTICES.map(notice => notice.id)]);
      expect(eco.journal().designerGuidance?.some(item => /trailing Circuit Rewards/i.test(item.text))).toBe(true);
      const saved = JSON.parse(await readFile(join(folder, "journal.json"), "utf8")) as Journal;
      saved.recommendations.push(rec("r2", "rep-2", "Rezz Blade per play is high", "Rezz Blade: -100 to -90 Drain."));
      await writeFile(join(folder, "journal.json"), JSON.stringify(saved));
      const reloaded = ecoFor(root);
      await reloaded.load();
      expect(reloaded.journal().recommendations.map(item => item.status)).toEqual(["withdrawn", "candidate"]);
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);
});

describe("Eco-Strat design recalibration", () => {
  it("withdraws old end-game VP work while preserving live-scoring recommendations", () => {
    const journal = journalWith(item => {
      item.recommendations.push(
        rec("r1", "rep-1", "Add loser-aligned end-game awards", "Enable most-server-repaired for 6 VP."),
        rec("r2", "rep-1", "Raise Node rewards", "Set nodeWinVP from 1 to 2."),
      );
      item.hypotheses.push(
        { id: "h-award", topic: "End-game achievement VP", statement: "Most-destroyed can close blowouts.", origin: "report", createdAt: AT, createdBuild: "b1", status: "open", evidence: [] },
        { id: "h-node", topic: "Nodes", statement: "Node rewards enable a Cycle 8 pivot.", origin: "report", createdAt: AT, createdBuild: "b1", status: "open", evidence: [] },
      );
      item.questions.push({ id: "q1", at: AT, buildId: "b1", text: "Should most-Circuits award 6 VP?", status: "open" });
      item.achievements = { at: AT, reportId: "rep-1", buildId: "b1", games: 1, vp: 6, slate: [] };
    });
    expect(retireEndGameVpWork(journal, AT)).toEqual({ recommendations: 1, hypotheses: 1, questions: 1 });
    expect(journal.recommendations.map(item => item.status)).toEqual(["withdrawn", "candidate"]);
    expect(journal.hypotheses.map(item => item.status)).toEqual(["retired", "open"]);
    expect(journal.questions[0].status).toBe("answered");
    expect(journal.achievements).toBeNull();
  });
});
