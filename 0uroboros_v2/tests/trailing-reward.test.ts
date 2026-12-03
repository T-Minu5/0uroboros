import { describe, expect, it } from "vitest";
import authored from "../content/authored-content.json";
import { compileForSelfPlay } from "@0uroboros/engine/ai/selfPlay";
import { validateContent, type ContentDocument } from "@0uroboros/engine/authoring/contentModel";
import { serverVPNote } from "../server/aiStrategist";
import { withTrailing } from "../src/authoring/modRewards";
import { projectedEndGameAwardVP, projectedVP, serverMaximums, starterCards, TRAILING_REWARDS_FROM_CYCLE, trailingPlayer, type PlayerId } from "@0uroboros/engine/game";
import { createSession, firstLegalSelection, seededRandom, type RuntimeSession } from "@0uroboros/engine/runtime";

const document = (authored as unknown as { document: ContentDocument }).document;
const trailingContent = compileForSelfPlay({ ...document, circuitRewards: document.circuitRewards.map(reward => withTrailing(reward, true)) });
const mixedContent = compileForSelfPlay({
  ...document,
  circuitRewards: document.circuitRewards.map((reward, index) => index === 0 ? withTrailing(reward, true) : withTrailing(reward, false)),
});

function drain(session: RuntimeSession) {
  let steps = 0;
  while (session.pendingCount || session.state.choice) {
    if (session.state.choice) { session.choose(firstLegalSelection(session.state.choice)); continue; }
    session.step(); if (++steps > 500) throw new Error("Resolution did not terminate.");
  }
}
function cycleEnd(locationWinner: PlayerId, setup: (session: RuntimeSession) => void, cycle = TRAILING_REWARDS_FROM_CYCLE, content = trailingContent) {
  const session = createSession({ evaluationContent: true, carryover: true, priorityPreference: "higher", random: seededRandom(17), content, noTrailingRewards: false });
  session.state.players.forEach(player => { player.draw = []; player.hand = []; player.discard = []; player.destroyed = []; player.rewardVP = 0; });
  session.state.cycle = cycle;
  session.state.turn = 3;
  session.state.nodes.forEach(node => { node.location = null; });
  for (let node = 0; node < 5; node++) session.state.nodes[node].cards[locationWinner].push({ card: { ...starterCards[0], id: `winner-${node}`, vp: undefined, onReveal: [] }, owner: locationWinner, node, order: node + 1, revealed: true });
  setup(session);
  session.endTurn(); drain(session);
  return session;
}

/** Server integrity as shares of the engine maximum, so fixtures keep their meaning if the default changes. */
const servers = (primary: number, backup: number) => ({ primary: serverMaximums.primary * primary, backup: serverMaximums.backup * backup });

describe("projected VP", () => {
  it("credits the share of each standing enemy Server's destruction VP matching the health it has lost", () => {
    expect(projectedVP(3, servers(0.25, 1), { primary: 8, backup: 16 })).toBe(9);
    expect(projectedVP(0, { ...serverMaximums })).toBe(0);
    expect(projectedVP(10, servers(0, 0.5), { primary: 8, backup: 16 })).toBe(18);
  });

  it("names the player behind, or nobody when level", () => {
    const full = { ...serverMaximums };
    expect(trailingPlayer([{ vp: 5, servers: full }, { vp: 4, servers: full }], { primary: 8, backup: 16 })).toBe(1);
    expect(trailingPlayer([{ vp: 0, servers: full }, { vp: 5, servers: servers(0.25, 1) }], { primary: 8, backup: 16 })).toBe(1);
    expect(trailingPlayer([{ vp: 6, servers: servers(0.25, 1) }, { vp: 0, servers: full }], { primary: 8, backup: 16 })).toBeNull();
  });

  it("sums strict end-game award leads into projected VP per seat", () => {
    expect(projectedEndGameAwardVP([
      { vp: 6, leader: 0 },
      { vp: 4, leader: 1 },
      { vp: 2, leader: null },
      { vp: 4, leader: 0 },
    ])).toEqual([10, 4]);
  });
});

describe("Server VP change announcement", () => {
  it("tells an agent once when destruction VP changes, and stays quiet otherwise", () => {
    const now = { primary: 16, backup: 24 };
    expect(serverVPNote({ primary: 8, backup: 16 }, now)).toMatch(/Primary Server now gives \+16 VP and a Backup \+24 VP \(was 8 and 16\), 40 VP for both/);
    expect(serverVPNote({ primary: 8, backup: 16 }, now)).toMatch(/moves the score more/);
    expect(serverVPNote(now, { primary: 12, backup: 20 })).toMatch(/\(was 16 and 24\), 32 VP for both\. Server damage now moves the score less/);
    expect(serverVPNote(undefined, now)).toMatch(/now gives \+16 VP.*Plan Drain/);
    expect(serverVPNote(now, now)).toBeNull();
    expect(serverVPNote(undefined, now, true)).toBeNull();
  });
});

describe("Circuit Rewards awarded to the trailing player", () => {
  it("goes to the trailing player even when the other player won every Location", () => {
    const session = cycleEnd(0, game => { game.state.players[1].servers = servers(0.25, 1); game.state.players[1].rewardVP = 5; });
    expect(session.state.circuitReward.definition?.awardTrailing).toBe(true);
    expect(session.state.circuitEligible).toEqual([1]);
  });

  it("counts Server damage taken against the player who took it", () => {
    const session = cycleEnd(1, game => { game.state.players[0].rewardVP = 3; game.state.players[0].servers = servers(0.5, 1); });
    expect(session.state.circuitEligible).toEqual([0]);
  });

  it("makes both players eligible when neither trails", () => {
    const session = cycleEnd(0, () => undefined);
    expect(session.state.circuitEligible).toEqual([0, 1]);
  });

  it("does not factor retired end-game award standings into who trails", () => {
    // Level on board VP/servers; Cards Destroyed is now a zero-VP stat, so neither seat trails.
    const session = cycleEnd(0, game => {
      (game as unknown as { telemetry: { data: { cardsDestroyed: [number, number] } } }).telemetry.data.cardsDestroyed = [5, 0];
    });
    expect(session.state.circuitReward.definition?.awardTrailing).toBe(true);
    expect(session.state.circuitEligible).toEqual([0, 1]);
  });

  it("does not offer trailing rewards before Cycle 8", () => {
    const session = cycleEnd(0, game => {
      game.state.players[1].servers = servers(0.25, 1);
      game.state.players[1].rewardVP = 5;
    }, TRAILING_REWARDS_FROM_CYCLE - 1, mixedContent);
    expect(session.state.cycle).toBe(TRAILING_REWARDS_FROM_CYCLE - 1);
    expect(session.state.circuitReward.definition?.awardTrailing).toBeFalsy();
    expect(session.state.circuitEligible).toEqual([0]);
  });

  it("on a Locations tie draws a normal reward for both seats, not trailing catch-up", () => {
    const session = createSession({ evaluationContent: true, carryover: true, priorityPreference: "higher", random: seededRandom(17), content: mixedContent, noTrailingRewards: false });
    session.state.players.forEach(player => { player.draw = []; player.hand = []; player.discard = []; player.destroyed = []; player.rewardVP = 0; });
    session.state.cycle = TRAILING_REWARDS_FROM_CYCLE;
    session.state.turn = 3;
    session.state.nodes.forEach(node => { node.location = null; node.cards = [[], []]; });
    session.state.nodes[0].cards[0].push({ card: { ...starterCards[0], id: "p0-n0", vp: undefined, onReveal: [] }, owner: 0, node: 0, order: 1, revealed: true });
    session.state.nodes[1].cards[1].push({ card: { ...starterCards[0], id: "p1-n1", vp: undefined, onReveal: [] }, owner: 1, node: 1, order: 2, revealed: true });
    // Seat 1 trails on VP — catch-up must not fire while Locations are tied.
    session.state.players[1].rewardVP = 5;
    session.state.players[1].servers = servers(0.25, 1);
    session.endTurn(); drain(session);
    expect(session.state.nodes.filter(node => node.winner === 0)).toHaveLength(1);
    expect(session.state.nodes.filter(node => node.winner === 1)).toHaveLength(1);
    expect(session.state.circuitReward.definition?.awardTrailing).toBeFalsy();
    expect(session.state.circuitEligible).toEqual([0, 1]);
  });

  it("is stored as an optional boolean on the reward", () => {
    const flagged = { ...document, circuitRewards: document.circuitRewards.map((reward, index) => index === 0 ? withTrailing(reward, true) : reward) };
    expect(validateContent(flagged)).toEqual([]);
    expect(validateContent({ ...document, circuitRewards: document.circuitRewards.map((reward, index) => index === 0 ? { ...reward, awardTrailing: "yes" } : reward) })).toContain("circuitRewards[0].awardTrailing: expected boolean");
    expect("awardTrailing" in withTrailing(withTrailing(document.circuitRewards[0], true), false)).toBe(false);
  });
});

describe("Draft Locations snapshot", () => {
  it("keeps the Circuit's Locations result through Draft even after the cleared board is recalculated", () => {
    const session = cycleEnd(0, () => undefined);
    expect(session.state.phase).toBe("draft");
    const won = session.state.circuitLocations!;
    expect(won[0]).toBeGreaterThan(0);
    expect(won[1]).toBe(0);
    (session as unknown as { recalculate: () => void }).recalculate();
    expect(session.state.nodes.every(node => node.winner === null)).toBe(true);
    expect(session.view().circuitLocations).toEqual(won);
    expect(session.cycleHistory().at(-1)!.locationsWon).toEqual(won);
    expect(session.view(1).circuitLocations).toEqual([won[1], won[0]]);
    session.endDraft(0);
    if (!session.state.draftReady[1]) session.endDraft(1);
    drain(session);
    session.nextCycle();
    expect(session.state.circuitLocations).toBeNull();
  });
});
