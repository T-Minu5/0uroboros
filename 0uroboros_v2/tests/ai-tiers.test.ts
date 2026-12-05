import { describe, expect, it } from "vitest";
import authored from "../content/authored-content.json";
import { compileContent, type ContentDocument } from "@0uroboros/engine/authoring/contentModel";
import { DEFAULT_OPPONENTS } from "@0uroboros/engine/ai/opponents";
import { playSelfPlayGame } from "@0uroboros/engine/ai/selfPlay";
import type { Tier } from "@0uroboros/engine/ai/brain/skill";
import type { DecisionRecord } from "@0uroboros/engine/runtime";

const content = compileContent(structuredClone((authored as unknown as { document: ContentDocument }).document));
const profile = (id: string) => DEFAULT_OPPONENTS.find(bot => bot.id === id)!.profile;
const game = (seatTiers: [Tier | null, Tier | null], seed = 777) => playSelfPlayGame({
  content, seed, strategy: profile("strat-g"), seatStrategies: [profile("strat-g"), profile("t-5")], seatTiers, recordDecisions: true,
});
const own = (decisions: readonly DecisionRecord[], seat: 0 | 1) => decisions.filter(entry => "owner" in entry && entry.owner === seat);

describe("tiered seats", () => {
  for (const tiers of [["novice", "intermediate"], ["intermediate", "expert"]] as [Tier, Tier][]) {
    it(`plays a full ${tiers.join(" vs ")} game legally, with no random picks, reproducibly`, () => {
      const first = game(tiers), second = game(tiers);
      expect(first.valid).toBe(true);
      const decisions = first.report!.decisions;
      expect(decisions.filter(entry => entry.kind === "ai-illegal")).toEqual([]);
      expect(decisions.filter(entry => entry.kind === "choice" && entry.method === "random")).toEqual([]);
      expect(decisions.filter(entry => entry.kind === "plan" && entry.method !== "brain")).toEqual([]);
      expect(second.report!.winner).toBe(first.report!.winner);
      expect(second.report!.decisions.length).toBe(decisions.length);
    }, 120_000);
  }

  it("Novice never applies a pivot stance or spends a kill-shot Activate; Expert reads the board", () => {
    const decisions = game(["novice", "expert"]).report!.decisions;
    const pivots = (seat: 0 | 1) => own(decisions, seat).filter((entry): entry is Extract<DecisionRecord, { kind: "pivot" }> => entry.kind === "pivot");
    expect(pivots(0).length).toBeGreaterThan(0);
    expect(pivots(0).every(entry => !entry.applied)).toBe(true);
    expect(pivots(1).every(entry => entry.applied)).toBe(true);
    expect(own(decisions, 0).some(entry => entry.kind === "choice" && entry.prompt === "Activate")).toBe(false);
    expect(own(decisions, 0).some(entry => entry.kind === "lookahead")).toBe(false);
    expect(own(decisions, 1).some(entry => entry.kind === "lookahead")).toBe(true);
  }, 120_000);

  it("changes play when a seat's tier changes, but untiered seats keep the deterministic Level A plan", () => {
    const untiered = game([null, null]), again = game([null, null]), novice = game(["novice", null]);
    expect(again.report!.decisions.length).toBe(untiered.report!.decisions.length);
    const deploys = (result: typeof untiered) => own(result.report!.decisions, 0).filter(entry => entry.kind === "deploy").map(entry => JSON.stringify(entry));
    expect(deploys(novice)).not.toEqual(deploys(untiered));
  }, 120_000);
});
