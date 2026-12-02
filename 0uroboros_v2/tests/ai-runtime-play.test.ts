import { describe, expect, it } from "vitest";
import { comboValue, DEFAULT_STRATEGY, deployPriority, handValue, playsEarly, type StrategyContext } from "@0uroboros/engine/ai/strategy";
import { createSession, firstLegalSelection, seededRandom, type RuntimeSession } from "@0uroboros/engine/runtime";
import type { Card } from "@0uroboros/engine/game";
import { bundledContent } from "../src/contentPack/contentStore";

const unit = (id: string, extra: Partial<Card> = {}): Card => ({ id, name: id, type: "Character", power: 2, cost: 1, art: "", effect: "", ...extra });
const drawer = (id: string) => unit(id, { onReveal: [{ kind: "draw", amount: 1 }] });
const host = (id: string) => unit(id, { triggers: [{ kind: "protectPower" }] });
const jackal = (id: string) => unit(id, {
  power: 0,
  ifs: [{
    kind: "firstRevealed", scope: "thisNode",
    then: [
      { action: "damageServer", amount: 300, target: { type: "server", who: "opponent", server: "auto" } },
      { action: "draw", amount: 1, target: { type: "player", who: "self" } },
    ],
    else: [{ action: "damageServer", amount: 350, target: { type: "server", who: "opponent", server: "auto" } }],
  }],
});
const context: StrategyContext = { cycle: 6, finalCycle: 16, owned: [], ownServers: 3500, ownServersMax: 3500, enemyServers: 3500, enemyServersMax: 3500 };

const make = () => createSession({ evaluationContent: true, strategicMarket: true, carryover: true, priorityPreference: "higher", random: seededRandom(41), content: bundledContent, noLocations: true, midCycleDraw: false });
function settle(session: RuntimeSession) {
  for (let guard = 0; session.pendingCount || session.state.choice; guard++) {
    if (guard > 600) throw new Error("Resolution stalled.");
    if (session.state.choice) session.choose(firstLegalSelection(session.state.choice));
    else session.step();
  }
}
function fresh() {
  const session = make();
  settle(session);
  session.state.players.forEach(player => { player.hand = []; player.draw = []; player.discard = []; });
  return session;
}
const deployedBy = (session: RuntimeSession, owner: 0 | 1) => session.state.nodes.flatMap(node => node.cards[owner].map(placement => placement.card.id));

describe("AI Runtime hand play", () => {
  it("records local human lane choices for Astra studies", () => {
    const session = fresh();
    const node = session.view().openNodes[0];
    session.state.players[0].hand = [unit("human-card")];
    session.deploy("human-card", node);
    expect(session.matchReport().decisions).toContainEqual(expect.objectContaining({
      kind: "human-deploy", owner: 0, card: "human-card", node, legalNodes: expect.arrayContaining([node]),
    }));
  });

  it("plays draw cards and Ongoing hosts early, holds plain lane cards, and empties the hand on turn 3", () => {
    const session = fresh();
    session.state.players[1].hand = [unit("brick-a"), unit("brick-b"), drawer("drawer"), host("host")];
    session.endTurn();
    expect(deployedBy(session, 1).sort()).toEqual(["drawer", "host"]);
    expect(session.state.players[1].hand.map(card => card.id).sort()).toEqual(["brick-a", "brick-b"]);
    settle(session);
    session.endTurn(); settle(session);
    expect(session.state.turn).toBe(3);
    session.endTurn();
    expect(session.state.players[1].hand).toEqual([]);
    expect(deployedBy(session, 1)).toEqual(expect.arrayContaining(["brick-a", "brick-b"]));
  });

  it("commits a held card early where the enemy is contesting the lane", () => {
    const session = fresh();
    const node = session.view().openNodes[0];
    session.state.players[0].hand = [unit("enemy", { power: 1 })];
    session.deploy("enemy", node);
    session.state.players[1].hand = [unit("brick")];
    session.endTurn();
    expect(session.state.nodes[node].cards[1].map(placement => placement.card.id)).toEqual(["brick"]);
  });

  it("commits a Power-boost card when its full effects bus flips the lane", () => {
    const session = fresh();
    const node = session.view().openNodes[0];
    session.state.players[0].hand = [unit("enemy", { power: 3 })];
    session.deploy("enemy", node);
    session.state.players[1].hand = [unit("booster", {
      power: 1,
      onReveal: [{ action: "changePower", amount: 3, target: { type: "card", who: "self", where: "thisNode" } }],
    })];
    session.endTurn();
    expect(session.state.nodes[node].cards[1].map(placement => placement.card.id)).toEqual(["booster"]);
  });

  it("deploys Ongoing hosts before the rest of the hand", () => {
    expect(deployPriority(host("host"), DEFAULT_STRATEGY, context)).toBeGreaterThan(deployPriority(unit("vp", { type: "VP", vp: 2 }), DEFAULT_STRATEGY, context));
    expect(deployPriority(host("host"), DEFAULT_STRATEGY, context)).toBeGreaterThan(deployPriority(drawer("drawer"), DEFAULT_STRATEGY, context));
    expect(playsEarly(unit("brick"))).toBe(false);
    expect(playsEarly(drawer("drawer"))).toBe(true);
    expect(playsEarly(host("host"))).toBe(true);
  });

  it("values If/Then/Else packages and deploys firstRevealed cards early", () => {
    const plain = unit("brick");
    const spit = jackal("spit");
    expect(handValue(spit, DEFAULT_STRATEGY, context)).toBeGreaterThan(handValue(plain, DEFAULT_STRATEGY, context));
    expect(playsEarly(spit)).toBe(true);
    expect(deployPriority(spit, DEFAULT_STRATEGY, context)).toBeGreaterThan(deployPriority(plain, DEFAULT_STRATEGY, context));
  });

  it("values payoffs on their host's Node and Power beside multipliers and auras", () => {
    const listener = unit("listener", { triggers: [{ kind: "whenPlayed", scope: "thisNode", match: { definitionIds: ["payoff"] }, then: [{ action: "draw", amount: 2, target: { type: "player", who: "self" } }] }] });
    const payoff = unit("payoff");
    expect(comboValue(payoff, [listener], 2, DEFAULT_STRATEGY)).toBeGreaterThan(0);
    expect(comboValue(unit("other"), [listener], 2, DEFAULT_STRATEGY)).toBe(0);
    const multiplier = unit("expo", { triggers: [{ kind: "multiplyNode", min: 1.5, max: 1.5, random: false }] });
    expect(comboValue(unit("brick", { power: 4 }), [multiplier], 2, DEFAULT_STRATEGY)).toBeCloseTo(2);
    expect(comboValue(multiplier, [unit("ally")], 6, DEFAULT_STRATEGY)).toBeCloseTo(3);
    expect(comboValue(unit("brick"), [unit("banner", { aura: 1 })], 2, DEFAULT_STRATEGY)).toBe(1);
  });
});
