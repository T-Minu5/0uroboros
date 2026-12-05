import { describe, expect, it } from "vitest";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sanitizeSelfPlayRules } from "@0uroboros/engine/ai/selfPlay";
import type { StrategyProfile } from "@0uroboros/engine/ai/strategy";
import { baselineOf, buildSystemPrompt, compactCatalog, MODEL_MEMORY_BUDGET, memoryForModel, RESET_KEEP, type StrategistMemory } from "../server/aiStrategist";
import { restrictTips } from "../server/agents/coaching";
import { agentServerUp, resetAgents } from "../server/agents/resetAgents";
import { clampToEnvelope, DV_8, forbiddenRetunerKeys, LAST_2GO, LEAGUE_ROSTER, restrictChange, STRAT_G, T_5, VP_DOG, type StrategistIdentity } from "../server/agents/roster";
import { winBrief } from "../server/agents/winBrief";

const root = join(import.meta.dirname, "..");
const leagueRules = sanitizeSelfPlayRules(JSON.parse(await readFile(join(root, "ai-agents/settings.json"), "utf8")).leagueRules);
const homes: Record<string, string> = { "strat-g": "ai-strategist", "t-5": "ai-agents/t-5", "dv-8": "ai-agents/dv-8", "vp-dog": "ai-agents/vp-dog", "last-2go": "ai-agents/last-2go" };
const promptFor = (identity: StrategistIdentity, rules = leagueRules) => buildSystemPrompt({ name: identity.name, identity, leagueMode: true, playbook: baselineOf(identity).playbook, rules, startingDeck: [{ name: "Crypto-Shyte", count: 6 }], replyFormat: "Reply with JSON." });
/** Each archetype's route to winning: its weight must lead the draw weight in the baseline. */
const WIN_WEIGHT: Record<string, keyof StrategyProfile["weights"]> = { "strat-g": "vp", "t-5": "drain", "dv-8": "vp", "vp-dog": "vp", "last-2go": "drain" };

describe("lean agent prompts", () => {
  it("leads with identity, then how the game is won, and stays short", () => {
    for (const identity of LEAGUE_ROSTER) {
      const prompt = promptFor(identity);
      expect(prompt.length).toBeLessThan(8000);
      expect(prompt.startsWith(`You are ${identity.name}`)).toBe(true);
      const win = prompt.indexOf("HOW YOU WIN"), plan = prompt.indexOf("YOUR PLAN"), synergy = prompt.indexOf("CARD SYNERGY ESSENTIALS");
      expect(win).toBeGreaterThan(0);
      expect(plan).toBeGreaterThan(win);
      expect(synergy).toBeGreaterThan(plan);
      expect(prompt).toContain(`Cycle ${leagueRules.lastCycle} Draft`);
      // The win brief names what is switched off; nothing else may talk about it.
      const rest = prompt.split("\n").filter(line => !line.startsWith("- Off in this league:")).join("\n");
      expect(rest).not.toMatch(/award|Circuit|16 Cycles|12-Cycle|Location/i);
    }
  });

  it("follows the live rules: game length, Server VP and Locations", () => {
    const rules = sanitizeSelfPlayRules({ ...leagueRules, lastCycle: 10, serverVP: { primary: 8, backup: 14 }, noLocations: false });
    const prompt = promptFor(T_5, rules);
    expect(prompt).toContain("Cycle 10 Draft");
    expect(prompt).toContain("+8 VP");
    expect(prompt).toContain("LOCATIONS:");
    expect(winBrief(rules)).not.toContain("Location text");
  });

  it("sends the model a memory payload inside its budget", async () => {
    for (const identity of LEAGUE_ROSTER) {
      const memory = JSON.parse(await readFile(join(root, homes[identity.id], "memory.json"), "utf8")) as StrategistMemory;
      const payload = memoryForModel(memory);
      expect(JSON.stringify(payload).length).toBeLessThan(25_000);
      expect(payload.recentNotes.length).toBeLessThanOrEqual(MODEL_MEMORY_BUDGET.notes);
      expect(payload.theories.length).toBeLessThanOrEqual(MODEL_MEMORY_BUDGET.theories);
      expect(payload.theories.every(theory => theory.status !== "refuted" && theory.status !== "retired")).toBe(true);
      expect(Object.keys(payload.cardNotes).length).toBeLessThanOrEqual(MODEL_MEMORY_BUDGET.cardNotes);
      expect(Object.keys(payload.cardStats).length).toBeLessThanOrEqual(MODEL_MEMORY_BUDGET.cardStats);
      expect(payload.recentExperiments.length).toBeLessThanOrEqual(MODEL_MEMORY_BUDGET.experiments);
      expect(payload).not.toHaveProperty("baseline");
      expect(payload).not.toHaveProperty("locationStats");
    }
  });

  it("lists enabled cards as text only, and Locations only when they are in play", () => {
    const card = (id: string, enabled = true) => [id, { id, name: id.toUpperCase(), type: "Character", cost: 3, power: 2, effect: `${id} effect`, enabled }] as const;
    const catalog = { cards: new Map([card("on"), card("off", false)]), locations: new Map([["loc", { id: "loc", name: "Loc", rule: "On collapse: +1 VP." }]]) };
    const off = compactCatalog(catalog as never, T_5.baseline, leagueRules);
    expect(off).toContain("on | ON | Character | 3 | 2 | on effect");
    expect(off).not.toContain("off | OFF");
    expect(off).not.toContain("effects {");
    expect(off).not.toContain("LOCATIONS");
    expect(compactCatalog(catalog as never, T_5.baseline, { ...leagueRules, noLocations: false })).toContain("loc | Loc | On collapse: +1 VP.");
  });
});

describe("archetype baselines and hand-offs", () => {
  it("founding baselines sit inside their envelopes and lead with the win route, not draw", () => {
    for (const identity of LEAGUE_ROSTER) {
      const designed = { ...identity.baseline, cardBias: {} };
      expect(clampToEnvelope(designed, identity.envelope)).toEqual(designed);
      expect(designed.weights[WIN_WEIGHT[identity.id]]).toBeGreaterThan(designed.weights.draw);
      expect(designed.minBuyScore).toBeLessThanOrEqual(1.2);
      expect(designed.weights.draw).toBeLessThanOrEqual(2.2);
    }
    expect(DV_8.envelope.vpFromCycle).toEqual([9, 12]);
    expect(VP_DOG.envelope.weights?.power?.[1]).toBeLessThanOrEqual(1.6);
    for (const identity of [T_5, LAST_2GO]) expect(identity.envelope.weights?.draw?.[1]).toBeLessThanOrEqual(2.4);
  });

  it("a hand-off keeps only the receiver's tunable fields and never card biases", () => {
    const change = { handCryptoTarget: 15, chaosFromCycle: 6, weights: { vp: 4.5, drain: 4 }, cardBias: { "crypto-cycle": 3 } };
    expect(restrictChange(change, T_5.tunable)).toEqual({ chaosFromCycle: 6, weights: { drain: 4 } });
    expect(restrictChange(change, VP_DOG.tunable)).toEqual({ handCryptoTarget: 15, weights: { vp: 4.5 } });
    expect(forbiddenRetunerKeys({ lookahead: 2, mistakeRate: 0.5, weights: { drain: 4 } })).toEqual(["lookahead", "mistakeRate"]);
    expect(forbiddenRetunerKeys({ synergyRealization: { hosts: 0.8 }, economyUntilCycle: 5 })).toEqual(["synergyRealization"]);
    expect(restrictTips({ change: { weights: { vp: 4 } }, lines: ["Buy VP."] }, T_5.tunable)).toBeNull();
    const coached = baselineOf(STRAT_G, { change: { economyUntilCycle: 7, weights: { vp: 3 } }, lines: ["Coach."] });
    expect(coached.profile.economyUntilCycle).toBe(STRAT_G.baseline.economyUntilCycle);
    expect(coached.profile.weights.vp).toBe(3);
    expect(coached.playbook.at(-1)).toBe("Coach.");
  });
});

describe("agent reset", () => {
  it("refuses while an agent system answers", async () => {
    expect(await agentServerUp("http://127.0.0.1:5173", (async () => new Response("{}")) as typeof fetch)).toBe(true);
    expect(await agentServerUp("http://127.0.0.1:5173", (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch)).toBe(false);
  });

  it("archives memory, writes a curated fresh memory and republishes the opponent", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "reset-agents-"));
    try {
      await mkdir(join(cwd, "content"), { recursive: true });
      await cp(join(root, "content/authored-content.json"), join(cwd, "content/authored-content.json"));
      await cp(join(root, "ai-agents/t-5/memory.json"), join(cwd, "ai-agents/t-5/memory.json"));
      await writeFile(join(cwd, "ai-agents/t-5/NOTEBOOK.md"), "old notebook");
      await mkdir(join(cwd, "ai-agents/t-5/snapshots"), { recursive: true });
      await writeFile(join(cwd, "ai-agents/t-5/snapshots/t-5@v1.9.json"), "{}");
      await mkdir(join(cwd, "ai-agents/t-5/games"), { recursive: true });
      await writeFile(join(cwd, "ai-agents/t-5/games/g1.json"), "{}");
      const before = JSON.parse(await readFile(join(cwd, "content/authored-content.json"), "utf8"));
      const old = JSON.parse(await readFile(join(cwd, "ai-agents/t-5/memory.json"), "utf8")) as StrategistMemory;

      const { results, revision } = await resetAgents({ cwd, agents: ["t-5"], at: "2026-12-03T10:00:00.000Z" });
      expect(results.map(result => result.agent)).toEqual(["t-5"]);
      const archive = join(cwd, "ai-agents/t-5/archive/reset-2026-12-03T10-00-00-000Z");
      expect((await readdir(archive)).sort()).toEqual(["NOTEBOOK.md", "memory.json", "snapshots"]);
      expect(await readdir(join(cwd, "ai-agents/t-5/games"))).toEqual(["g1.json"]);

      const memory = JSON.parse(await readFile(join(cwd, "ai-agents/t-5/memory.json"), "utf8")) as StrategistMemory;
      expect(memory.version).toBe(0);
      expect(memory.theories).toEqual([]);
      expect(memory.experiment).toBeNull();
      expect(memory.experiments).toEqual([]);
      expect(memory.adopted).toEqual({});
      expect(memory.notes.length).toBeLessThanOrEqual(RESET_KEEP.notes);
      expect(memory.notes[0].text).toBe(T_5.foundingNotes![0]);
      expect(memory.notes.at(-1)!.text).toMatch(/^Reset to v2\.0 on 2026-12-03/);
      expect(memory.notes.some(note => /award|Circuit/i.test(note.text))).toBe(false);
      expect(Object.keys(memory.cardNotes).length).toBeLessThanOrEqual(RESET_KEEP.cardNotes);
      expect(memory.record).toEqual(old.record);
      expect(memory.snapshots?.map(item => item.label)).toEqual(["t-5@v2.0"]);
      expect(memory.profile.weights).toEqual(clampToEnvelope({ ...T_5.baseline, cardBias: {} }, T_5.envelope).weights);
      expect(await readFile(join(cwd, "ai-agents/t-5/NOTEBOOK.md"), "utf8")).toContain("T-5");

      const after = JSON.parse(await readFile(join(cwd, "content/authored-content.json"), "utf8"));
      expect(revision).toBe(before.revision + 1);
      expect(after.revision).toBe(revision);
      const published = after.document.opponents.filter((item: { personality: string }) => item.personality === "t-5");
      expect(published.map((item: { id: string }) => item.id)).toEqual(["t-5-novice", "t-5-intermediate", "t-5-expert"]);
      for (const entry of published) expect(entry.profile.weights).toEqual(memory.profile.weights);
      expect(after.document.opponents.find((item: { id: string }) => item.id === "vp-dog-expert")).toEqual(before.document.opponents.find((item: { id: string }) => item.id === "vp-dog-expert"));
    } finally { await rm(cwd, { recursive: true, force: true }); }
  }, 30_000);
});
