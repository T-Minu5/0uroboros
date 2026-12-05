import { describe, expect, it } from "vitest";
import { decidePivot, projectRace, stanceProfile, type RaceSnapshot } from "@0uroboros/engine/ai/brain/pivot";
import { readOpponent } from "@0uroboros/engine/ai/brain/opponentModel";
import { DEFAULT_STRATEGY, sanitizeProfile, type StrategyProfile } from "@0uroboros/engine/ai/strategy";
import { DEFAULT_OPPONENTS } from "@0uroboros/engine/ai/opponents";
import { playSelfPlayGame } from "@0uroboros/engine/ai/selfPlay";
import type { DecisionRecord } from "@0uroboros/engine/runtime";
import type { Card } from "@0uroboros/engine/game";
import { compileContent, type ContentDocument } from "@0uroboros/engine/authoring/contentModel";
import authored from "../content/authored-content.json";

const rules = { serverVP: { primary: 3, backup: 5 }, finalCycle: 12 };
const full = { primary: 10, backup: 10 };
const start: RaceSnapshot = { cycle: 0, servers: [full, full], vp: [0, 0] };
const snap = (cycle: number, mine: number, theirs: number, vp: [number, number]): RaceSnapshot => ({
  cycle, servers: [{ primary: mine, backup: 10 }, { primary: theirs, backup: 10 }], vp,
});
const profile = (patch: Partial<StrategyProfile>) => sanitizeProfile({ ...DEFAULT_STRATEGY, ...patch });

describe("race projection", () => {
  it("projects the VP race to the Cycle limit when no kill lands", () => {
    const projection = projectRace([snap(1, 10, 10, [1, 2]), snap(2, 10, 10, [2, 4])], start, rules);
    expect(projection.ender).toBe("limit");
    expect(projection.endsAt).toBe(12);
    expect(projection.vpPace).toEqual([1, 2]);
    expect(projection.margin).toBeCloseTo(12 - 24);
  });

  it("ends at the first double kill and adds its destruction VP", () => {
    // Primary is already down after 2 Cycles at 5 integrity per Cycle; Backup falls 2 Cycles later.
    const killing = projectRace([{ cycle: 2, servers: [full, { primary: 0, backup: 10 }], vp: [3, 0] }], start, rules);
    expect(killing.pace[0]).toBe(5);
    expect(killing.ender).toBe("me");
    expect(killing.endsAt).toBe(4);
    expect(killing.vp[0]).toBe(3 + 5);
  });

  it("gives a same-Cycle double kill to the other seat", () => {
    const both = projectRace([{ cycle: 2, servers: [{ primary: 0, backup: 10 }, { primary: 0, backup: 10 }], vp: [3, 3] }], start, rules);
    expect(both.kill[0]).toBe(both.kill[1]);
    expect(both.ender).toBe("them");
  });

  it("leaves destruction VP out of VP pace", () => {
    const projection = projectRace([{ cycle: 2, servers: [full, { primary: 0, backup: 10 }], vp: [5, 0] }], start, rules);
    expect(projection.vpPace[0]).toBe(1);
  });
});

describe("pivot decisions", () => {
  const losing = projectRace([snap(6, 10, 10, [1, 6]), snap(7, 10, 10, [2, 8])], start, rules);
  const winning = projectRace([snap(6, 10, 10, [16, 1]), snap(7, 10, 10, [20, 2])], start, rules);

  it("full: enters control only inside the window while losing, and leaves on a clear swing", () => {
    const strat = profile({ pivotMode: "full" });
    expect(decidePivot(strat, losing, "race", 6).stance).toBe("race");
    expect(decidePivot(strat, losing, "race", 7).stance).toBe("control");
    expect(decidePivot(strat, winning, "race", 8).stance).toBe("race");
    expect(decidePivot(strat, losing, "control", 11).stance).toBe("control");
    expect(decidePivot(strat, winning, "control", 11).stance).toBe("race");
  });

  it("attack: closes on VP from pivotFrom when no double kill is projected", () => {
    const t5 = profile({ pivotMode: "attack", pivotFrom: 10 });
    expect(decidePivot(t5, losing, "race", 9).stance).toBe("race");
    expect(decidePivot(t5, losing, "race", 10).stance).toBe("closeVP");
    const killing = projectRace([
      { cycle: 8, servers: [full, { primary: 3, backup: 3 }], vp: [0, 0] },
      { cycle: 9, servers: [full, { primary: 1, backup: 1 }], vp: [0, 0] },
    ], start, rules);
    expect(decidePivot(t5, killing, "closeVP", 10).stance).toBe("race");
  });

  it("reverse: turns to Drain only when the other seat piles VP faster", () => {
    const reverse = profile({ pivotMode: "reverse" });
    expect(decidePivot(reverse, losing, "race", 8).stance).toBe("intoDrain");
    // Losing to the other seat's kill while ahead on VP pace.
    const slowerVP = projectRace([
      { cycle: 6, servers: [{ primary: 4, backup: 4 }, full], vp: [3, 0] },
      { cycle: 7, servers: [{ primary: 2, backup: 2 }, full], vp: [4, 0] },
    ], start, rules);
    expect(slowerVP.margin).toBeLessThan(3);
    expect(decidePivot(reverse, slowerVP, "race", 8).stance).toBe("race");
  });

  it("majority: goes for the kill only when its own kill ends the game ahead", () => {
    const last2go = profile({ pivotMode: "majority" });
    const killing = projectRace([
      { cycle: 6, servers: [full, { primary: 0, backup: 4 }], vp: [5, 0] },
      { cycle: 7, servers: [full, { primary: 0, backup: 2 }], vp: [6, 0] },
    ], start, rules);
    expect(decidePivot(last2go, killing, "race", 8).stance).toBe("kill");
    expect(decidePivot(last2go, losing, "kill", 8).stance).toBe("race");
  });

  it("stance profiles reweight without touching the base profile", () => {
    const base = profile({});
    const control = stanceProfile(base, "control", { enemyPrimaryDown: false, theirKillProjected: true });
    expect(control.weights.drain).toBeCloseTo(base.weights.drain * 2);
    expect(control.weights.restore).toBeGreaterThan(base.weights.restore);
    expect(stanceProfile(base, "control", { enemyPrimaryDown: true, theirKillProjected: false }).weights.drain).toBe(base.weights.drain);
    expect(stanceProfile(base, "race", { enemyPrimaryDown: false, theirKillProjected: false })).toBe(base);
  });
});

describe("opponent read", () => {
  const card = (id: string, steps: unknown[]): Card => ({ id, name: id, type: "Program", cost: 1, onReveal: steps } as unknown as Card);

  it("counts attacks aimed at this seat and keeps observed Drain pace as a floor", () => {
    const deck = [
      card("a", [{ action: "damageServer", amount: 2, target: { type: "server", who: "opponent", server: "auto" } }]),
      card("b", [{ action: "draw", amount: 1 }]),
      ...Array.from({ length: 8 }, (_, index) => card(`x${index}`, [])),
    ];
    const read = readOpponent({ deck, bought: [deck[0]], drainPace: 0 });
    expect(read.drainPerCycle).toBeGreaterThan(0);
    expect(read.drawsPerCycle).toBeGreaterThan(0);
    expect(readOpponent({ deck, bought: [], drainPace: 9 }).drainPerCycle).toBe(9);
    expect(Object.values(read.buys).reduce((sum, share) => sum + share, 0)).toBeCloseTo(1);
  });
});

describe("runtime board reading", () => {
  const strat = DEFAULT_OPPONENTS.find(bot => bot.id === "strat-g")!;
  const last2go = DEFAULT_OPPONENTS.find(bot => bot.id === "last-2go")!;
  const content = compileContent(structuredClone((authored as unknown as { document: ContentDocument }).document));
  const game = (aiReadBoard: boolean) => playSelfPlayGame({
    content, seed: 4242, strategy: strat.profile, seatStrategies: [strat.profile, last2go.profile], recordDecisions: true, aiReadBoard,
  });
  const pivots = (decisions: readonly DecisionRecord[]) => decisions.filter((entry): entry is Extract<DecisionRecord, { kind: "pivot" }> => entry.kind === "pivot");

  it("logs one pivot record per Draft for each seat with a pivot mode", () => {
    const records = pivots(game(true).report!.decisions);
    expect(records.length).toBeGreaterThan(0);
    for (const owner of [0, 1] as const) {
      const cycles = records.filter(entry => entry.owner === owner).map(entry => entry.cycle);
      expect(new Set(cycles).size).toBe(cycles.length);
    }
    expect(records.every(entry => entry.applied)).toBe(true);
  }, 60_000);

  it("with aiReadBoard off, still logs the projection but applies no stance", () => {
    const records = pivots(game(false).report!.decisions);
    expect(records.length).toBeGreaterThan(0);
    expect(records.every(entry => !entry.applied)).toBe(true);
  }, 60_000);
});
