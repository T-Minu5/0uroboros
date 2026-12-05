import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import authored from "../content/authored-content.json";
import { compileForSelfPlay } from "@0uroboros/engine/ai/selfPlay";
import { NO_MANS_LAND } from "@0uroboros/engine/content";
import { serverMaximums, starterCards } from "@0uroboros/engine/game";
import { createSession, seededRandom, type RuntimeSession, type SessionConfig } from "@0uroboros/engine/runtime";
import { publishedContent, PACK_REVISION } from "@0uroboros/content/document";
import { Lobby } from "@0uroboros/server/lobby";
import { ManualScheduler } from "@0uroboros/server/scheduler";
import { MemoryStore } from "@0uroboros/server/store";
import { RoomSettingsSchema } from "@0uroboros/protocol/messages";
import { loadGameSetup, sanitizeGameSetup, saveGameSetup, withClientRules, type ClientRulesFile } from "../src/gameSetup";
import clientRules from "../content/client-rules.json";
import { BOARD_STYLE_KEY, DEFAULT_BOARD_STYLE, loadBoardStyle } from "../src/boardStyles";
import { DEFAULT_THEME, PLAYER_COLOR_IDS, colorChoiceLabel, loadColorTheme, playerColor } from "../src/playerTheme";

const content = compileForSelfPlay((authored as unknown as { document: Parameters<typeof compileForSelfPlay>[0] }).document);

function play(options: Partial<SessionConfig>, seed: number, cycles: number, onCycle: (session: RuntimeSession) => void) {
  const session = createSession({ content, strategicMarket: true, evaluationContent: true, carryover: true, priorityPreference: "higher", random: seededRandom(seed), aiSeats: [0, 1], recordDecisions: false, ...options });
  onCycle(session);
  for (let guard = 0; guard < 20_000 && session.state.phase !== "gameover" && session.state.cycle <= cycles; guard++) {
    if (session.state.choice) session.choose(session.state.choice.options[0].id);
    else if (session.pendingCount) session.step();
    else if (session.state.phase === "runtime") session.endTurn();
    else if (session.state.phase === "draft") {
      onCycle(session);
      session.endDraft(0); session.endDraft(1); session.nextCycle();
      onCycle(session);
    } else break;
  }
  return session;
}

describe("No Locations", () => {
  it("puts No Man's Land on every Node in every Cycle", () => {
    const seen: string[][] = [];
    play({ noLocations: true }, 11, 3, session => seen.push(session.state.nodes.map(node => node.location?.name ?? "none")));
    expect(seen.length).toBeGreaterThan(2);
    for (const names of seen) expect(names).toEqual(Array(5).fill("No Man's Land"));
  });

  it("falls back to its own No Man's Land when the pack has none", () => {
    const session = createSession({ content: { ...content, locations: content.locations.filter(location => location.id !== NO_MANS_LAND.id) }, evaluationContent: true, strategicMarket: true, carryover: true, priorityPreference: "higher", random: seededRandom(3), noLocations: true });
    expect(session.state.nodes.map(node => node.location?.id)).toEqual(Array(5).fill(NO_MANS_LAND.id));
  });

  it("still deals the authored Locations when off", () => {
    const session = createSession({ content, evaluationContent: true, strategicMarket: true, carryover: true, priorityPreference: "higher", random: seededRandom(3) });
    expect(new Set(session.state.nodes.map(node => node.location?.name)).size).toBeGreaterThan(1);
  });
});

describe("No trailing rewards", () => {
  it("never draws a Circuit Reward that goes to the trailing player", () => {
    expect(content.circuitRewards.some(reward => reward.awardTrailing)).toBe(true);
    const drawn: { name: string; trailing: boolean }[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) play({ noCircuitRewards: false, noTrailingRewards: true }, seed, 4, session => {
      const definition = session.state.circuitReward?.definition;
      if (session.state.phase === "draft" && definition) drawn.push({ name: definition.name, trailing: !!definition.awardTrailing });
    });
    expect(drawn.length).toBeGreaterThan(6);
    expect(drawn.filter(entry => entry.trailing)).toEqual([]);
  });
});

describe("No Circuit rewards", () => {
  it("skips the lottery so Draft has no circuit definition or eligibility", () => {
    const seen: { phase: string; definition: string | null; eligible: number }[] = [];
    play({ noCircuitRewards: true }, 11, 3, session => {
      if (session.state.phase !== "draft") return;
      seen.push({
        phase: session.state.phase,
        definition: session.state.circuitReward.definition?.id ?? null,
        eligible: session.state.circuitEligible.length,
      });
    });
    expect(seen.length).toBeGreaterThan(0);
    for (const row of seen) {
      expect(row.definition).toBeNull();
      expect(row.eligible).toBe(0);
    }
  });
});

describe("online tables", () => {
  it("defaults Circuit and trailing rewards off and hands options to the room's session", () => {
    expect(RoomSettingsSchema.parse({})).toMatchObject({ noLocations: false, noCircuitRewards: true, noTrailingRewards: true, draftSeconds: 0, midCycleDraw: true, draftCrypto: false, mostCircuitsBonusVP: 0, nodeWinVP: 1 });
    expect(RoomSettingsSchema.parse({})).not.toHaveProperty("middleNodesOnly");
    expect(RoomSettingsSchema.parse({})).not.toHaveProperty("nodeWinMarginVP");
    expect(RoomSettingsSchema.parse({})).not.toHaveProperty("draftPolicy");
    const lobby = new Lobby({ content: publishedContent(), contentRevision: PACK_REVISION, scheduler: new ManualScheduler(), store: new MemoryStore() });
    const room = lobby.createRoom("pvp", { seed: 5, noLocations: true, noCircuitRewards: false, noTrailingRewards: false, draftSeconds: 90, draftCrypto: true, mostCircuitsBonusVP: 4, nodeWinVP: 2 });
    expect(room.settings).toMatchObject({ noLocations: true, noCircuitRewards: false, noTrailingRewards: false, draftSeconds: 90, midCycleDraw: true, mostCircuitsBonusVP: 4, nodeWinVP: 2 });
    room.join("Ada", { send: () => undefined, close: () => undefined } as never);
    room.join("Bo", { send: () => undefined, close: () => undefined } as never);
    expect(room.session!.state.nodes.map(node => node.location?.name ?? null)).toEqual(["No Man's Land", "No Man's Land", "No Man's Land", "No Man's Land", "No Man's Land"]);
    expect(room.session!.view().playableNodes).toEqual([0, 1, 2, 3, 4]);
  });

  it("keeps retired end-game awards as zero-VP standings stats on pvp tables", () => {
    const lobby = new Lobby({ content: publishedContent(), contentRevision: PACK_REVISION, scheduler: new ManualScheduler(), store: new MemoryStore() });
    const withAwards = lobby.createRoom("pvp", {
      seed: 9,
      endGameAwards: {
        mostDestroyed: { enabled: true, vp: 8 },
        mostDeckAttacks: { enabled: true, vp: 4 },
        mostServerRepair: { enabled: false, vp: 2 },
      },
    });
    withAwards.join("Ada", { send: () => undefined, close: () => undefined } as never);
    withAwards.join("Bo", { send: () => undefined, close: () => undefined } as never);
    const standings = withAwards.session!.view().endGameStandings;
    expect(standings.find(row => row.id === "mostDestroyed")).toMatchObject({ vp: 0 });
    expect(standings.find(row => row.id === "mostDeckAttacks")).toMatchObject({ vp: 0 });
    expect(standings.some(row => row.id === "mostServerRepair")).toBe(true);
    expect(standings.some(row => row.id === "mostTrashed")).toBe(true);

    const defaults = lobby.createRoom("pvp", { seed: 10 });
    defaults.join("Ada", { send: () => undefined, close: () => undefined } as never);
    defaults.join("Bo", { send: () => undefined, close: () => undefined } as never);
    const ids = defaults.session!.view().endGameStandings.map(row => row.id);
    expect(ids).toContain("mostDeckAttacks");
    expect(ids).toContain("mostServerRepair");
  });
});

describe("setup and look defaults", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps game options through a save; Draft Crypto shelf is not a Configure field", () => {
    expect(sanitizeGameSetup(null)).toMatchObject({ noLocations: false, circuitRewards: false, trailingRewards: false, draftSeconds: 300, mostCircuitsBonusVP: 0, nodeWinVP: 1, serverVP: { primary: 16, backup: 24 }, serverPower: { ...serverMaximums }, lastCycle: 16 });
    expect(sanitizeGameSetup({ noLocations: true, noTrailingRewards: true, midCycleDraw: false, draftCrypto: true, middleNodesOnly: true, noActions: true, mostCircuitsBonusVP: 0, nodeWinVP: 0 })).toMatchObject({ noLocations: true, circuitRewards: false, trailingRewards: false, mostCircuitsBonusVP: 0, nodeWinVP: 0 });
    expect(sanitizeGameSetup({ middleNodesOnly: true })).not.toHaveProperty("middleNodesOnly");
    expect(sanitizeGameSetup(null)).not.toHaveProperty("noTrailingRewards");
    expect(sanitizeGameSetup(null)).not.toHaveProperty("noCircuitRewards");
    expect(sanitizeGameSetup(null)).not.toHaveProperty("draftCrypto");
    expect(sanitizeGameSetup(null)).not.toHaveProperty("tenCardDraft");
  });

  it("applies Epoch Server Power and Last Cycle without saving them as player preferences", () => {
    const setup = withClientRules(sanitizeGameSetup(null), {
      appliedAt: "2026-01-01T00:00:00.000Z",
      epochId: 99,
      rules: {
        ...(clientRules as ClientRulesFile).rules!,
        serverPower: { primary: 2500, backup: 750 },
        lastCycle: 12,
      },
    });
    expect(setup).toMatchObject({ serverPower: { primary: 2500, backup: 750 }, lastCycle: 12 });
    saveGameSetup(setup);
    expect(JSON.parse(store.get("ouroboros.gameSetup")!)).not.toHaveProperty("serverPower");
    expect(JSON.parse(store.get("ouroboros.gameSetup")!)).not.toHaveProperty("lastCycle");
  });

  it("saves only the player's Circuit mode, timers and Runtime Hacks; VP comes from the applied epoch", () => {
    saveGameSetup({ ...sanitizeGameSetup(null), turnSeconds: 45, draftSeconds: null, noLocations: true, runtimeHacks: false, nodeWinVP: 9, serverVP: { primary: 1, backup: 1 } });
    expect(JSON.parse(store.get("ouroboros.gameSetup")!)).toEqual({ turnSeconds: 45, draftSeconds: null, noLocations: true, runtimeHacks: false });
    expect(loadGameSetup().runtimeHacks).toBe(false);
    store.set("ouroboros.gameSetup", JSON.stringify({ turnSeconds: 45, draftSeconds: null, noLocations: true, middleNodesOnly: false, nodeWinVP: 9, circuitRewards: true }));
    const loaded = loadGameSetup();
    expect(loaded).toMatchObject({ turnSeconds: 45, draftSeconds: null, noLocations: true });
    expect(loaded).toEqual(withClientRules(sanitizeGameSetup({ turnSeconds: 45, draftSeconds: null, noLocations: true }), clientRules as ClientRulesFile));
    store.clear();
    expect(loadGameSetup().draftSeconds).toBe(300);
  });

  it("defaults the board to Neon once, then keeps a saved Classic", () => {
    expect(DEFAULT_BOARD_STYLE).toBe("neon");
    store.set("ouroboros.boardStyle", "classic");
    expect(loadBoardStyle()).toBe("neon");
    store.set(BOARD_STYLE_KEY, "classic");
    expect(loadBoardStyle()).toBe("classic");
  });

  it("offers Orange at #EB9D00 in place of Gold, carrying a saved Gold over, with P1 Cyan and P2 Purple by default", () => {
    expect(PLAYER_COLOR_IDS).toContain("orange");
    expect(PLAYER_COLOR_IDS as readonly string[]).not.toContain("gold");
    expect(colorChoiceLabel("orange")).toBe("Orange");
    expect(playerColor("orange").accent).toBe("#EB9D00");
    expect(DEFAULT_THEME).toEqual(["cyan", "purple"]);
    expect(loadColorTheme()).toEqual(["cyan", "purple"]);
    store.set("0uroboros.colorTheme", JSON.stringify(["gold", "purple"]));
    expect(loadColorTheme()).toEqual(["orange", "purple"]);
  });
});

describe("deployment without Actions economy", () => {
  it("lets Characters deploy freely and ignores legacy gainActions steps", () => {
    const session = createSession({
      content, strategicMarket: true, evaluationContent: true, carryover: true, priorityPreference: "higher",
      random: seededRandom(9), aiSeats: [],
    });
    const dash = {
      ...starterCards[1],
      id: "free-deploy-dash",
      onReveal: [{ action: "gainActions", amount: 2, target: { who: "self" } }] as unknown as typeof starterCards[1]["onReveal"],
    };
    session.state.players[0].hand = [dash];
    const node = session.view().openNodes[0];
    session.deploy(dash.id, node);
    session.endTurn();
    const actionGains: number[] = [];
    for (let guard = 0; guard < 500 && (session.pendingCount || session.state.choice); guard++) {
      if (session.state.choice) session.choose(session.state.choice.options[0].id);
      else {
        const step = session.step()!;
        if (step.event.kind === "actions") actionGains.push(step.event.amount ?? 0);
      }
    }
    expect(actionGains).toHaveLength(0);
  });
});
