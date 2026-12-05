import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buyBucket, type BuyBucket, cryptoPayout, cryptoPerDraw, cryptoPerHand, cryptoPlays, DEFAULT_STRATEGY, draftScore, effectTotal, greedyDraft, handValue, isJunkCrypto, lanePowerSwing, optionValue, planDraft, sanitizeProfile, thinningPicks, type StrategyContext } from "@0uroboros/engine/ai/strategy";
import { nearBestIndex, TIERS, tierKnobs, type TierKnobs } from "@0uroboros/engine/ai/brain/skill";
import { createSession, firstLegalSelection, seededRandom, type MatchReport, type RuntimeSession } from "@0uroboros/engine/runtime";
import { canDeploy, legalNodes, type Card } from "@0uroboros/engine/game";
import { createStrategist } from "../server/aiStrategist";
import { DEFAULT_SELF_PLAY_RULES, playSelfPlayGame } from "@0uroboros/engine/ai/selfPlay";
import { emptyTelemetry } from "@0uroboros/engine/ai/telemetry";
import { HISTORIC_CARDS } from "@0uroboros/engine/historicCatalog";
import { compileContent, type ContentDocument } from "@0uroboros/engine/authoring/contentModel";
import authored from "../content/authored-content.json";
import { opponentBaseline } from "@0uroboros/engine/ai/opponents";

const live = (authored as unknown as { document: { cards: (Card & { pool: string })[] } }).document.cards;
// The older tests below use the Byte/Kilo/Mega/Shyte coins, which now live only in the historic catalog.
const cards: Card[] = [...live, ...HISTORIC_CARDS.filter(card => !live.some(item => item.id === card.id))];
const byId = (id: string): Card => structuredClone(cards.find(card => card.id === id)!);
const starter = ["slash-dot", "dash-dot", "dotkrawler", "rezz-razor", "rezz-blade", "byte-coin", "byte-coin", "kilo-coin", "vault-encryption", "vault-encryption"].map(byId);
const context = (cycle: number, owned: Card[] = starter, extra: Partial<StrategyContext> = {}): StrategyContext => ({ cycle, finalCycle: 16, owned, ownServers: 3500, ownServersMax: 3500, enemyServers: 3500, enemyServersMax: 3500, ...extra });
const option = (id: string, available = 8) => ({ id, card: byId(id), available });

describe("AI execution skill", () => {
  it("keeps Expert on the best candidate and lets lower tiers take only bounded near-best ones", () => {
    const always = (knobs: TierKnobs) => ({ ...knobs, nearBestChance: 1 });
    expect(nearBestIndex([10, 9.5, 2], tierKnobs("expert"), () => 0)).toBe(0);
    expect(nearBestIndex([10, 9.5, 2], always(tierKnobs("intermediate")), () => 0)).toBe(1);
    expect(nearBestIndex([10, 5], always(tierKnobs("intermediate")), () => 0)).toBe(0);
    expect(nearBestIndex([10, 9, 8, 7.5, 1], always(tierKnobs("novice")), () => 0.999)).toBe(3);
    expect(nearBestIndex([10, 9, 8, 7.5, 1], always(tierKnobs("novice")), () => 0)).toBe(1);
  });

  it("orders tiers by difficulty knobs only", () => {
    const [novice, intermediate, expert] = TIERS.map(tierKnobs);
    expect([novice.lookahead, intermediate.lookahead, expert.lookahead]).toEqual([0, 1, 2]);
    expect(novice.mistakeRate).toBeGreaterThan(intermediate.mistakeRate);
    expect(expert.mistakeRate).toBe(0);
    expect(expert.blindSpots).toEqual([]);
    expect(intermediate.blindSpots.every(spot => novice.blindSpots.includes(spot))).toBe(true);
  });
});

describe("opponent draft strategy", () => {
  it("never buys Shyte-Coin and prefers one big Crypto over a pile of small ones", () => {
    expect(draftScore(byId("shyte-coin"), DEFAULT_STRATEGY, context(2))).toBe(-Infinity);
    const plan = planDraft([option("shyte-coin", 16), option("byte-coin", 16), option("mega-cache", 16)], 9, DEFAULT_STRATEGY, context(2));
    expect(plan).not.toContain("shyte-coin");
    expect(plan).toContain("mega-cache");
  });

  it("greedy Draft buys only the single best affordable card, and nothing below the buy bar", () => {
    const options = [option("shyte-coin", 16), option("byte-coin", 16), option("mega-cache", 16)];
    const best = [...options].filter(entry => entry.card.cost <= 9).sort((a, b) => draftScore(b.card, DEFAULT_STRATEGY, context(2)) - draftScore(a.card, DEFAULT_STRATEGY, context(2)))[0];
    expect(greedyDraft(options, 9, DEFAULT_STRATEGY, context(2))).toEqual([best.id]);
    expect(greedyDraft([option("shyte-coin", 16)], 9, DEFAULT_STRATEGY, context(2))).toEqual([]);
    expect(greedyDraft([option("mega-cache", 16)], 1, DEFAULT_STRATEGY, context(2))).toEqual([]);
  });

  it("values deck-cycling Characters over low Crypto after the shared early economy", () => {
    expect(draftScore(byId("slash-dot"), DEFAULT_STRATEGY, context(5))).toBeGreaterThan(draftScore(byId("byte-coin"), DEFAULT_STRATEGY, context(5)));
    expect(draftScore(byId("shiva-of-cern"), DEFAULT_STRATEGY, context(5))).toBeGreaterThan(draftScore(byId("kilo-coin"), DEFAULT_STRATEGY, context(5)));
  });

  it("opens Cycles 1-4 on Kilo then Mega-Cache, and Byte when Kilo is out of reach", () => {
    const standard = ["byte-coin", "byte-coin", "shyte-coin", "shyte-coin", "basic-encryption", "basic-encryption", "dotkrawler", "slash-dot", "rezz-blade", "night-scythe"].map(byId);
    const unique = (list: Card[], tag: string) => list.map((card, index) => ({ ...card, id: `${card.id}#${tag}${index}` }));
    const deck = unique(standard, "std");
    expect(deck.reduce((sum, card) => sum + (card.cryptoValue ?? 0), 0)).toBe(6);
    expect(planDraft([option("kilo-coin"), option("byte-coin"), option("slash-dot"), option("h3x1-d3x1")], 6, DEFAULT_STRATEGY, context(1, deck))).toEqual(["kilo-coin"]);
    expect(planDraft([option("byte-coin"), option("slash-dot"), option("h3x1-d3x1")], 5, DEFAULT_STRATEGY, context(1, deck))).toEqual(["byte-coin"]);
    const withKilo = [...deck, { ...byId("kilo-coin"), id: "kilo#owned" }];
    expect(planDraft([option("mega-cache"), option("kilo-coin"), option("slash-dot")], 9, DEFAULT_STRATEGY, context(2, withKilo))).toContain("mega-cache");
    expect(planDraft([option("basic-encryption"), option("vault-encryption")], 10, DEFAULT_STRATEGY, context(2, deck))).toEqual([]);
  });

  it("trashes Basic Encryption first, then Shyte once a Kilo and the thinner deck keep Crypto per hand", () => {
    const unique = (list: Card[], tag: string) => list.map((card, index) => ({ ...card, id: `${card.id}#${tag}${index}` }));
    const standard = unique(["byte-coin", "byte-coin", "shyte-coin", "shyte-coin", "basic-encryption", "basic-encryption", "dotkrawler", "slash-dot", "rezz-blade", "night-scythe"].map(byId), "e");
    const pick = (...names: string[]) => names.map(name => standard.find(card => card.name === name)!);
    const hand = pick("Basic Encryption", "Basic Encryption", "Shyte-Coin", "Byte-Coin", "Slash-Dot");
    const beforeKilo = thinningPicks(hand, DEFAULT_STRATEGY, context(2, standard), 3).map(card => card.name);
    expect(beforeKilo[0]).toBe("Basic Encryption");
    expect(beforeKilo).not.toContain("Shyte-Coin");
    expect(beforeKilo).not.toContain("Byte-Coin");
    const withKilo = [...standard, { ...byId("kilo-coin"), id: "kilo#1" }];
    const afterKilo = thinningPicks(hand, DEFAULT_STRATEGY, context(2, withKilo), 4).map(card => card.name);
    expect(afterKilo.filter(name => name === "Basic Encryption").length).toBeGreaterThan(0);
    expect(afterKilo).toContain("Shyte-Coin");
    expect(afterKilo).not.toContain("Byte-Coin");
  });

  it("stays within the wallet and skips purchases that only dilute the deck", () => {
    const options = ["slash-dot", "root-rune", "kilo-coin", "night-scythe", "basic-encryption"].map(id => option(id));
    for (const wallet of [0, 3, 7, 12, 20]) {
      const plan = planDraft(options, wallet, DEFAULT_STRATEGY, context(5));
      expect(plan.reduce((sum, id) => sum + byId(id).cost, 0)).toBeLessThanOrEqual(wallet);
    }
    expect(planDraft([option("basic-encryption")], 10, DEFAULT_STRATEGY, context(3))).toEqual([]);
  });

  it("pivots into Chaos for the endgame and buys only VP in the final Draft", () => {
    const blade = byId("h3x1-d3x1"), slash = byId("slash-dot");
    const early = draftScore(blade, DEFAULT_STRATEGY, context(4)) - draftScore(slash, DEFAULT_STRATEGY, context(4));
    const late = draftScore(blade, DEFAULT_STRATEGY, context(10)) - draftScore(slash, DEFAULT_STRATEGY, context(10));
    expect(late).toBeGreaterThan(early);
    const final = planDraft(["delta-wave", "shiva-of-cern", "mega-cache", "zenith-worx", "vault-encryption"].map(id => option(id)), 20, DEFAULT_STRATEGY, context(16));
    expect(final.length).toBeGreaterThan(0);
    expect(final.every(id => byId(id).type === "VP")).toBe(true);
  });

  it("trashes starting cards once better cards replace them, keeping VP, Crypto it needs and a working deck", () => {
    const unique = (list: Card[], tag: string) => list.map((card, index) => ({ ...card, id: `${card.id}#${tag}${index}` }));
    const deck = unique(starter, "s");
    const profile = { ...DEFAULT_STRATEGY, dilution: 1 };
    const characters = deck.filter(card => card.type !== "VP" && card.type !== "Crypto");
    expect(thinningPicks([...characters, unique([byId("shyte-coin")], "j")[0]], profile, context(5, deck), 5).map(card => card.name)).toEqual(["Shyte-Coin"]);
    const strong = unique(cards.filter(card => card.type !== "VP" && card.type !== "Crypto" && !starter.some(item => item.id === card.id))
      .sort((a, b) => handValue(b, profile, context(5)) - handValue(a, profile, context(5))).slice(0, 10), "m");
    const upgraded = [...deck, ...strong];
    const picks = thinningPicks(deck, profile, context(5, upgraded), 10);
    expect(picks.length).toBeGreaterThan(0);
    expect(picks.every(card => card.type !== "VP")).toBe(true);
    expect(thinningPicks(deck, { ...profile, handCryptoTarget: 20 }, context(5, upgraded), 10).filter(card => card.type === "Crypto")).toEqual([]);
    expect(thinningPicks(deck, profile, context(5, deck.slice(0, 8)), 10)).toEqual([]);
    expect(thinningPicks(deck, { ...profile, handCryptoTarget: 2 }, context(5, upgraded), 10).some(card => card.type === "Crypto")).toBe(true);
  });

  it("clamps untrusted profiles", () => {
    const profile = sanitizeProfile({ economyUntilCycle: 40, chaosFromCycle: -3, minCryptoValue: 0, weights: { draw: 99 }, cardBias: { "slash-dot": 50, junk: "x" } });
    expect(profile.economyUntilCycle).toBe(12);
    expect(profile.chaosFromCycle).toBeGreaterThan(profile.economyUntilCycle);
    expect(profile.minCryptoValue).toBe(1);
    expect(profile.weights.draw).toBe(5);
    expect(profile.cardBias).toEqual({ "slash-dot": 6 });
  });
});

/** Headless match: player 0 is driven by `localDraft`, the opponent by the session's strategist profile. */
function playMatch(session: RuntimeSession, localDraft: (session: RuntimeSession, time: number) => void, cycles = 16) {
  const drain = () => {
    for (let guard = 0; session.pendingCount || session.state.choice; guard++) {
      if (guard > 4000) throw new Error("Resolution stalled.");
      if (session.state.choice) session.choose(firstLegalSelection(session.state.choice), session.state.choice.owner);
      else session.step();
    }
  };
  for (let cycle = 0; cycle < cycles && session.state.phase !== "gameover"; cycle++) {
    drain();
    for (let turn = 1; turn <= 3 && session.state.phase === "runtime"; turn++) {
      for (const item of [...session.state.players[0].hand]) {
        const occupancy = (node: number) => session.state.nodes[node].cards[0].length
          + session.state.nodes[node].holograms.filter(entry => entry.owner === 0).length;
        const target = legalNodes(session.state.turn, session.state.nodeOrder).find(node => !canDeploy(item, session.state.turn, node, occupancy(node)));
        if (target !== undefined) session.deploy(item.id, target);
      }
      session.endTurn(); drain();
    }
    if (session.state.phase !== "draft") break;
    let time = Date.now();
    if (session.state.circuitEligible.includes(0) && session.state.circuitReward.definition) session.claimCircuitReward(0, time);
    drain();
    for (let beat = 0; beat < 40 && !session.state.draftEnded; beat++) {
      time += 2100;
      if (!session.state.draftReady[0]) localDraft(session, time);
      session.opponentDraftStep(time); drain();
    }
    if (!session.state.draftEnded) { session.endDraft(0); }
    session.nextCycle();
  }
  return session.matchReport();
}

/** The opponent's previous Draft policy: a flat Crypto score that happily bought Shyte-Coin. */
function legacyDraft(session: RuntimeSession, time: number) {
  const player = session.state.players[0];
  const owned = [...player.draw, ...player.hand, ...player.discard];
  const legal = session.state.market.filter(pile => (pile.remaining ? pile.remaining[0] : pile.supply) > 0 && pile.card.cost <= player.wallet);
  if (!legal.length) { session.endDraft(0); return; }
  const score = (card: Card) => {
    const count = owned.filter(item => item.name === card.name).length;
    const income = owned.filter(item => item.type === "Crypto").length;
    return (session.state.cycle >= 10 && card.vp ? card.vp * 4 : card.type === "Crypto" ? (income < 4 ? 9 : 2) : (card.power ?? 0) + (card.duration ? 4 : 0)) / (1 + count * 1.8) + card.cost * .1;
  };
  legal.sort((a, b) => score(b.card) - score(a.card));
  try { session.buy(legal[0].id, time, 0); } catch { /* pile cooldown */ }
}

describe("live Crypto cards", () => {
  const lookup = (id: string) => live.find(card => (card.definitionId ?? card.id) === id);
  const name = (cardName: string) => structuredClone(live.find(card => card.name === cardName)!);
  const liveDeck = (["Rezz Razor", "Basic Encryption", ...Array(7).fill("Crypto-Shyte"), "Night Scythe"] as string[])
    .map((cardName, index) => ({ ...name(cardName), id: `start-${index}` }));
  const liveContext = (cycle: number, owned: Card[] = liveDeck) => context(cycle, owned, { lookup });
  const liveOption = (cardName: string) => ({ id: cardName, card: name(cardName), available: 2 });

  it("values Crypto by what it pays per draw, including reveal gains, steals and random morph forms", () => {
    const payout = (cardName: string) => cryptoPayout(name(cardName), liveContext(2));
    expect(payout("Crypto-Binary")).toBe(2);
    expect(payout("Crypto-Cycle")).toBe(3);
    expect(payout("Crypto-Caché")).toBe(5);
    expect(payout("Crypto-Heist")).toBe(2);
    expect(payout("Crypto-Alchemist")).toBeCloseTo((1 + 2 + 3 + 5) / 4, 5);
    expect(payout("Crypto-Shyte")).toBe(1);
  });

  it("never buys Crypto-Shyte but does buy Crypto with Ongoing or disruption", () => {
    expect(isJunkCrypto(name("Crypto-Shyte"), DEFAULT_STRATEGY, liveContext(2))).toBe(true);
    expect(draftScore(name("Crypto-Shyte"), DEFAULT_STRATEGY, liveContext(6))).toBe(-Infinity);
    for (const cardName of ["Crypto-Canary", "Crypto-Wraith", "Crypto-Echo", "Crypto-Archangel"]) {
      expect(isJunkCrypto(name(cardName), DEFAULT_STRATEGY, liveContext(2)), cardName).toBe(false);
      expect(Number.isFinite(draftScore(name(cardName), DEFAULT_STRATEGY, liveContext(6))), cardName).toBe(true);
    }
  });

  it("opens on the strongest affordable Crypto package", () => {
    const options = ["Crypto-Cycle", "Crypto-Binary", "Slash-Dot"].map(liveOption);
    expect(planDraft(options, 6, DEFAULT_STRATEGY, liveContext(1))).toEqual(["Crypto-Binary", "Crypto-Binary"]);
    expect(planDraft(["Crypto-Binary", "Slash-Dot"].map(liveOption), 5, DEFAULT_STRATEGY, liveContext(1))).toContain("Crypto-Binary");
    const withCycle = [...liveDeck, { ...name("Crypto-Cycle"), id: "cycle#owned" }];
    expect(planDraft(["Crypto-Caché", "Crypto-Cycle"].map(liveOption), 9, DEFAULT_STRATEGY, liveContext(2, withCycle))).toContain("Crypto-Caché");
  });

  it("keeps Crypto-Shyte while the hand needs its Crypto, and trashes it once denser payers cover it", () => {
    const shytes = liveDeck.filter(card => card.name === "Crypto-Shyte");
    const hand = shytes.slice(0, 2);
    expect(thinningPicks(hand, DEFAULT_STRATEGY, liveContext(2), 2)).toEqual([]);
    // One 3-payer lifts the deck to under one Crypto per slot, so a 1-paying Shyte still carries the hand.
    const withCycle = [...liveDeck, { ...name("Crypto-Cycle"), id: "cycle#owned" }];
    expect(thinningPicks(hand, DEFAULT_STRATEGY, liveContext(2, withCycle), 2)).toEqual([]);
    // One 5-payer stands in for the Shytes: every one that leaves raises Crypto per hand.
    const withCache = [...liveDeck, { ...name("Crypto-Caché"), id: "cache#owned" }];
    expect(thinningPicks(shytes, DEFAULT_STRATEGY, liveContext(2, withCache), 7).map(card => card.name)).toEqual(Array(7).fill("Crypto-Shyte"));
    expect(cryptoPerHand(withCache.filter(card => card.name !== "Crypto-Shyte"), liveContext(2))).toBeGreaterThan(cryptoPerHand(withCache, liveContext(2)));
    const withTwoCycles = [...withCycle, { ...name("Crypto-Cycle"), id: "cycle#owned-2" }];
    expect(thinningPicks(hand, DEFAULT_STRATEGY, liveContext(8, withTwoCycles), 1).map(card => card.name)).toEqual(["Crypto-Shyte"]);
  });

  it("counts a dense payer as the Shytes it replaces when drafting", () => {
    const options = ["Crypto-Caché", "Crypto-Binary"].map(liveOption);
    expect(planDraft(options, 9, DEFAULT_STRATEGY, liveContext(6))).toContain("Crypto-Caché");
    expect(draftScore(name("Crypto-Caché"), DEFAULT_STRATEGY, liveContext(6)))
      .toBeGreaterThan(draftScore(name("Crypto-Caché"), DEFAULT_STRATEGY, liveContext(6, liveDeck.filter(card => card.name !== "Crypto-Shyte"))));
  });

  it("reads net Crypto through optional payments, as on Chrome Mitchell", () => {
    expect(cryptoPerDraw(name("Chrome Mitchell"), liveContext(2))).toBeCloseTo(0.7 * 3, 5);
  });

  it("deploys Crypto with Power, Ongoing or a better reveal, and holds plain coins for the Draft", () => {
    for (const cardName of ["Crypto-Heist", "Crypto-Vault", "Crypto-Archangel", "Crypto-Shyte", "Crypto-Caché"]) expect(cryptoPlays(name(cardName)), cardName).toBe(true);
    expect(cryptoPlays(byId("byte-coin"))).toBe(false);
    expect(cryptoPlays(byId("mega-cache"))).toBe(false);
  });

  it("buys Crypto in seeded self-play on the live pack", () => {
    const content = compileContent(structuredClone((authored as unknown as { document: ContentDocument }).document));
    const cryptoIds = new Set(content.cards.filter(card => card.type === "Crypto").map(card => card.definitionId ?? card.id));
    const bought = [1000, 1007, 1014].flatMap(seed => playSelfPlayGame({ content, seed, strategy: DEFAULT_STRATEGY, recordDecisions: false }).report!.purchases)
      .filter(purchase => cryptoIds.has(purchase.definitionId));
    expect(bought.length).toBeGreaterThanOrEqual(6);
    expect(bought.some(purchase => purchase.definitionId === "crypto-shyte")).toBe(false);
  }, 60_000);
});

describe("opponent runtime integration", () => {
  it("plays full sessions without buying Shyte-Coin and records a match report", () => {
    let aiWins = 0, games = 0;
    for (const seed of [5, 17, 29]) {
      const content = compileContent(structuredClone((authored as unknown as { document: ContentDocument }).document));
      const session = createSession({ carryover: true, priorityPreference: "higher", random: seededRandom(seed), strategicMarket: true, evaluationContent: true, content, strategy: { ...DEFAULT_STRATEGY, version: 7 } });
      const report = playMatch(session, legacyDraft);
      games++; if (report.winner === 1) aiWins++;
      expect(report.strategyVersion).toBe(7);
      expect(report.purchases.filter(item => item.owner === 1 && item.definitionId === "shyte-coin")).toHaveLength(0);
      expect(report.purchases.some(item => item.owner === 1)).toBe(true);
      expect(report.cycles.length).toBeGreaterThan(0);
      expect(report.cycles[0].locations.length).toBe(5);
    }
    expect(games).toBe(3);
    expect(aiWins).toBeGreaterThanOrEqual(0);
  }, 60_000);
});

describe("strategist agent", () => {
  const sampleReport = (winner: 0 | 1): MatchReport => ({
    strategyVersion: 1, cycle: 16, phase: "gameover", winner, endedReason: "Cycle 16 final Draft complete.",
    finalVP: winner === 0 ? [30, 18] : [18, 30], servers: [3000, 900],
    purchases: [
      { cycle: 2, owner: 0, definitionId: "rezz-blade", name: "Rezz-Blade", category: "Chaos", cost: 4 },
      { cycle: 3, owner: 0, definitionId: "rezz-blade", name: "Rezz-Blade", category: "Chaos", cost: 4 },
      { cycle: 2, owner: 1, definitionId: "kilo-coin", name: "Kilo-Coin", category: "Crypto", cost: 6 },
      { cycle: 9, owner: 1, definitionId: "h3x1-d3x1", name: "H3x1-D3x1", category: "Chaos", cost: 5 },
    ],
    cycles: [{ cycle: 1, vp: [4, 4], servers: [3500, 3300], wallet: [5, 4], locationsWon: [3, 2], locations: [{ id: "data_exchange", name: "Data exchange", winner: 0 }], circuit: null, deckSize: [10, 10] }],
    decks: [{ "rezz-blade": 3, "shyte-coin": 0 }, { "kilo-coin": 2, "shyte-coin": 1 }],
    aiSeats: [1], telemetry: emptyTelemetry(), decisions: [],
  });

  it("restarts read the notebook, take notes and debrief without creating a new version", async () => {
    const root = await mkdtemp(join(tmpdir(), "strategist-"));
    try {
      const first = createStrategist({ root, log: () => undefined });
      await first.ready;
      expect(first.brief().version).toBe(0);
      expect(first.brief().mode).toBe("heuristic");
      await first.observe("game-a", sampleReport(0));
      const brief = await first.debrief("game-a", sampleReport(0));
      expect(brief.record).toEqual({ games: 1, aiWins: 0, humanWins: 1, ties: 0 });
      const shyte = first.memory().theories.find(theory => theory.id === "no-shyte")!;
      expect(shyte.support).toBe(1);
      // A single game never edits the profile: it stays on the baseline until an experiment earns a change.
      expect(first.memory().profile.weights).toEqual(DEFAULT_STRATEGY.weights);
      expect(first.memory().profile.cardBias).toEqual({});
      expect(first.memory().baseline.profile.weights).toEqual(DEFAULT_STRATEGY.weights);
      expect(first.memory().experiment).toBeTruthy();
      await first.idle();

      const second = createStrategist({ root, log: () => undefined });
      await second.ready;
      expect(second.brief().version).toBe(0);
      expect(second.memory().record.games).toBe(1);
      expect(second.memory().notes.filter(note => note.text.startsWith("v2.0 online (server start). Read the notebook"))).toHaveLength(2);
      expect(second.memory().history.map(entry => entry.version)).toEqual([0]);
      const notebook = await readFile(join(root, "NOTEBOOK.md"), "utf8");
      expect(notebook).toContain("Current agent: v2.0");
      expect(notebook).toContain("no-shyte");
      expect(await readdir(join(root, "versions"))).toEqual(["v2.0.json"]);
      const [game] = await readdir(join(root, "games"));
      const saved = JSON.parse(await readFile(join(root, "games", game), "utf8"));
      expect(saved.finished).toBe(true);
      expect(saved.notes.length).toBeGreaterThan(0);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("notices new cards and turns model advice into a bounded experiment, never a direct profile edit", async () => {
    const root = await mkdtemp(join(tmpdir(), "strategist-"));
    const contentFile = join(root, "content.json");
    try {
      const doc = structuredClone(authored) as unknown as { document: { cards: Card[] } };
      await writeFile(contentFile, JSON.stringify(doc));
      const first = createStrategist({ root, contentFile, log: () => undefined });
      await first.ready; await first.idle();
      // Only one experiment runs at a time; clear the heuristic one so the model may propose.
      const saved = JSON.parse(await readFile(join(root, "memory.json"), "utf8"));
      await writeFile(join(root, "memory.json"), JSON.stringify({ ...saved, experiment: null }));
      doc.document.cards.push({ ...byId("slash-dot"), id: "mega-slash", definitionId: undefined, name: "Mega Slash" } as Card);
      await writeFile(contentFile, JSON.stringify(doc));
      const fetchImpl = (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        plan: "Rush Mega Slash, then Drain.",
        notes: ["Mega Slash looks like a stronger Slash-Dot."],
        theories: [{ id: "mega-slash-engine", text: "Mega Slash is the best draw engine.", status: "supported", confidence: 0.9 }, { id: "no-shyte", status: "refuted", confidence: 0 }],
        experiment: { theoryId: "mega-slash-engine", observation: "Mega Slash appeared in the catalog as a stronger Slash-Dot.", hypothesis: "Mega Slash out-draws Slash-Dot.", prediction: "More wins and a better margin than the current best.", change: { chaosFromCycle: 12, minCryptoValue: 1, weights: { draw: 50 }, cardBias: { "mega-slash": 6 } } },
        cardNotes: { "mega-slash": "Draw engine; test it early." },
      }) } }] }), { status: 200 })) as typeof fetch;
      const agent = createStrategist({ root, contentFile, apiKey: "test", fetchImpl, log: () => undefined });
      await agent.ready;
      await agent.idle();
      const memory = agent.memory();
      expect(memory.mode).toBe("llm");
      expect(memory.plan).toBe(`Rush Mega Slash, then Drain. (Schedule: economy through Cycle ${DEFAULT_STRATEGY.economyUntilCycle}, Chaos from Cycle ${DEFAULT_STRATEGY.chaosFromCycle}, VP from Cycle ${DEFAULT_STRATEGY.vpFromCycle}.)`);
      expect(memory.notes.some(note => note.text.includes("New cards since last version: Mega Slash"))).toBe(true);
      expect(memory.cardNotes["mega-slash"]).toBe("Draw engine; test it early.");
      // The profile in play is untouched; the advice became an experiment.
      expect(memory.profile).toEqual({ ...DEFAULT_STRATEGY, version: memory.version, plan: memory.plan });
      const experiment = memory.experiment!;
      expect(experiment.source).toBe("model");
      expect(experiment.theoryId).toBe("mega-slash-engine");
      // Steps are bounded: two Cycles for timing, ~30% for weights, one point for card bias; the Crypto floor is not tunable.
      expect(experiment.change.chaosFromCycle).toBe(DEFAULT_STRATEGY.chaosFromCycle + 2);
      expect(experiment.change.weights!.draw).toBeLessThan(2.2);
      expect(experiment.change.cardBias!["mega-slash"]).toBe(1);
      expect(experiment.change).not.toHaveProperty("minCryptoValue");
      // Without a self-play lab it goes straight to alternating games against the human.
      expect(experiment.stage).toBe("field");
      expect(agent.brief().experiment).toEqual({ id: experiment.id, hypothesis: experiment.hypothesis });
      expect(agent.brief().profile.chaosFromCycle).toBe(DEFAULT_STRATEGY.chaosFromCycle + 2);
      // Theories are scored by evidence only: the model cannot mark them supported or refuted.
      const theory = memory.theories.find(item => item.id === "mega-slash-engine")!;
      expect([theory.status, theory.confidence, theory.support]).toEqual(["proposed", 0.5, 0]);
      expect(memory.theories.find(item => item.id === "no-shyte")!.status).toBe("proposed");
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  const scratch = async () => {
    const root = await mkdtemp(join(tmpdir(), "strategist-"));
    return { root, contentFile: join(root, "content.json"), done: () => rm(root, { recursive: true, force: true }) };
  };

  it("ignores sessions that are not complete games", async () => {
    const { root, done } = await scratch();
    try {
      const agent = createStrategist({ root, log: () => undefined });
      await agent.ready; await agent.idle();
      const before = structuredClone(agent.memory());
      const shortcut: MatchReport = { ...sampleReport(1), cycle: 1, endedReason: "Session ended early for evaluation. Tie, 3 to 3 VP.", winner: null, purchases: [] };
      await agent.debrief("lookdev", shortcut);
      await agent.debrief("afk", { ...sampleReport(1), cycle: 1, endedReason: "Automatic concession after two consecutive no-input Runtime turns." });
      const after = agent.memory();
      expect(after.record).toEqual(before.record);
      expect(after.ignored.count).toBe(2);
      expect(after.profile).toEqual(before.profile);
      expect(after.theories.map(theory => [theory.id, theory.support, theory.against])).toEqual(before.theories.map(theory => [theory.id, theory.support, theory.against]));
      expect(after.experiment!.field).toEqual(before.experiment!.field);
      const files = await readdir(join(root, "games"));
      expect(JSON.parse(await readFile(join(root, "games", files[0]), "utf8")).ignored).toMatch(/ended at Cycle 1/);
    } finally { await done(); }
  });

  it("alternates field games between the experiment and the current best, then adopts a winner", async () => {
    const { root, done } = await scratch();
    try {
      const agent = createStrategist({ root, log: () => undefined });
      await agent.ready; await agent.idle();
      const experiment = agent.memory().experiment!;
      expect(experiment.stage).toBe("field");
      for (let game = 0; game < 16; game++) {
        const brief = agent.brief();
        const testing = game % 2 === 0;
        expect(brief.experiment?.id ?? null).toBe(testing ? experiment.id : null);
        await agent.debrief(`g${game}`, { ...sampleReport(testing ? 1 : 0), strategyExperiment: brief.experiment?.id ?? null });
      }
      await agent.idle();
      const memory = agent.memory();
      const concluded = memory.experiments.find(item => item.id === experiment.id)!;
      expect(concluded.stage).toBe("adopted");
      expect(concluded.field.experiment).toMatchObject({ games: 8, wins: 8 });
      expect(concluded.field.control).toMatchObject({ games: 8, losses: 8 });
      expect(memory.adopted).toEqual(expect.objectContaining(experiment.change));
      expect(memory.profile).toMatchObject(experiment.change);
      expect(memory.baseline.profile.weights).toEqual(DEFAULT_STRATEGY.weights);
      expect(memory.experiment?.id).not.toBe(experiment.id);
      expect(memory.version).toBe(1);
      expect(memory.history.map(entry => entry.version)).toEqual([0, 1]);
      expect(await readFile(join(root, "NOTEBOOK.md"), "utf8")).toContain(`**${experiment.id}** (v2.1)`);
    } finally { await done(); }
  });

  it("screens experiments in seeded self-play where each seat plays its own profile", async () => {
    const { root, contentFile, done } = await scratch();
    try {
      await writeFile(contentFile, JSON.stringify(authored));
      const agent = createStrategist({ root, contentFile, log: () => undefined, labSeeds: 2, loadSelfPlay: async () => await import("@0uroboros/engine/ai/selfPlay") as never });
      await agent.ready; await agent.idle();
      const memory = agent.memory();
      const screened = [...memory.experiments, ...(memory.experiment ? [memory.experiment] : [])].filter(item => item.lab);
      expect(screened.length).toBeGreaterThan(0);
      for (const item of screened) {
        expect(item.lab!.games).toBe(4);
        expect(item.lab!.seeds).toHaveLength(2);
        expect(["promising", "rejected", "inconclusive"]).toContain(item.lab!.verdict);
      }
      expect(memory.profile.weights).toEqual(DEFAULT_STRATEGY.weights);
    } finally { await done(); }
  }, 60_000);

  it("repairs memory written before the protected baseline from complete games only", async () => {
    const { root, done } = await scratch();
    try {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(join(root, "games"), { recursive: true });
      const drifted = { ...DEFAULT_STRATEGY, weights: { ...DEFAULT_STRATEGY.weights, drain: 0 }, cardBias: { "slash-dot": 4 } };
      await writeFile(join(root, "memory.json"), JSON.stringify({
        schema: 1, version: 6, mode: "llm", profile: drifted, plan: "drifted",
        theories: [{ id: "vibes", text: "Vibes win games.", status: "supported", confidence: 0.9, support: 0, against: 0, createdBy: 3, updatedBy: 3 }, { id: "vibes-2", text: "Vibes win games!", status: "supported", confidence: 0.9, support: 0, against: 0, createdBy: 4, updatedBy: 4 }],
        notes: [{ version: 2, at: "2026-10-04T20:00:00.000Z", text: "real note" }, { version: 5, at: "2026-10-04T22:00:00.000Z", text: "note drawn from a shortcut" }],
        cardNotes: {}, knownCards: [], knownLocations: [], cardStats: {}, locationStats: {}, record: { games: 9, aiWins: 3, humanWins: 1, ties: 5 }, history: [],
      }));
      await writeFile(join(root, "games", "a.json"), JSON.stringify({ version: 2, startedAt: "2026-10-04T19:00:00.000Z", finished: true, report: sampleReport(0) }));
      await writeFile(join(root, "games", "b.json"), JSON.stringify({ version: 5, startedAt: "2026-10-04T21:00:00.000Z", finished: true, report: { ...sampleReport(1), cycle: 1, endedReason: "Session ended early for evaluation. Tie, 3 to 3 VP." } }));
      const agent = createStrategist({ root, log: () => undefined });
      await agent.ready; await agent.idle();
      const memory = agent.memory();
      expect(memory.version).toBe(7);
      expect(memory.profile.weights.drain).toBe(DEFAULT_STRATEGY.weights.drain);
      expect(memory.profile.cardBias).toEqual({});
      expect(memory.record).toEqual({ games: 1, aiWins: 0, humanWins: 1, ties: 0 });
      expect(memory.ignored.count).toBe(1);
      expect(memory.theories.filter(theory => theory.id.startsWith("vibes"))).toEqual([expect.objectContaining({ id: "vibes", status: "proposed", confidence: 0.5, support: 0, against: 0 })]);
      expect(memory.notes.some(note => note.text === "real note")).toBe(true);
      expect(memory.notes.some(note => note.text === "note drawn from a shortcut")).toBe(false);
      const archive = await readdir(join(root, "archive"));
      expect(archive.some(file => file.startsWith("memory-v0006-before-baseline"))).toBe(true);
    } finally { await done(); }
  });
});

describe("per-seat self-play profiles", () => {
  it("lets each AI seat play its own strategy profile", () => {
    const content = compileContent(structuredClone((authored as unknown as { document: ContentDocument }).document));
    const vpHeavy = { ...DEFAULT_STRATEGY, vpFromCycle: 4, weights: { ...DEFAULT_STRATEGY.weights, vp: 5 } };
    const fixtureRules = { ...DEFAULT_SELF_PLAY_RULES, serverPower: { primary: 2000, backup: 1500 }, lastCycle: 10 };
    const vpBuys = (report: MatchReport, owner: 0 | 1) => report.purchases.filter(item => item.owner === owner && item.category === "VP").length;
    // Summed over seeds: a single seed's market on the live pack can hide the bias, the population cannot.
    let mirrorBuys = 0, splitBuys = 0;
    for (const seed of [1, 2, 3, 4]) {
      const mirror = playSelfPlayGame({ content, seed, strategy: DEFAULT_STRATEGY, recordDecisions: false, rules: fixtureRules });
      const split = playSelfPlayGame({ content, seed, strategy: DEFAULT_STRATEGY, seatStrategies: [DEFAULT_STRATEGY, vpHeavy], recordDecisions: false, rules: fixtureRules });
      expect(mirror.valid && split.valid).toBe(true);
      mirrorBuys += vpBuys(mirror.report!, 1); splitBuys += vpBuys(split.report!, 1);
    }
    expect(splitBuys).toBeGreaterThan(mirrorBuys);
  }, 30_000);
});

describe("strategy over effect steps", () => {
  const you = { type: "player", who: "self" } as const, them = { type: "player", who: "opponent" } as const;

  it("values a card at its live Power, including persisted changes", () => {
    const base = { ...byId("slash-dot"), onReveal: [], power: 3 };
    expect(handValue({ ...base, powerDelta: 2 }, DEFAULT_STRATEGY, context(4))).toBeGreaterThan(handValue(base, DEFAULT_STRATEGY, context(4)));
    expect(handValue({ ...base, powerDelta: -2 }, DEFAULT_STRATEGY, context(4))).toBeLessThan(handValue(base, DEFAULT_STRATEGY, context(4)));
  });

  it("sums steps by action and side, reading legacy effects through migration", () => {
    const effects = [{ action: "draw", amount: 2, target: you }, { action: "draw", amount: 1, target: them }, { kind: "draw", amount: 3 }] as never;
    expect(effectTotal(effects, "draw")).toBe(5);
    expect(effectTotal(effects, "draw", true)).toBe(1);
  });

  it("ranks options by what they give the controller, net of their cost", () => {
    const gain = optionValue([{ action: "gainCrypto", amount: 3, target: you }], DEFAULT_STRATEGY);
    const paid = optionValue([{ action: "payCrypto", amount: 2, target: you }, { action: "gainCrypto", amount: 3, target: you }], DEFAULT_STRATEGY);
    const drain = optionValue([{ action: "damageServer", amount: 200, target: { type: "server", who: "opponent", server: "auto" } }], DEFAULT_STRATEGY);
    const selfDrain = optionValue([{ action: "damageServer", amount: 200, target: { type: "server", who: "self", server: "auto" } }], DEFAULT_STRATEGY);
    expect(gain).toBeGreaterThan(paid);
    expect(paid).toBeGreaterThan(0);
    expect(drain).toBeGreaterThan(0);
    expect(selfDrain).toBeLessThan(0);
  });
});

describe("Last2Go brain hooks", () => {
  const last2go = sanitizeProfile({
    ...DEFAULT_STRATEGY,
    holdUntilTurn: 2,
    mirrorBuys: true,
    weights: { ...DEFAULT_STRATEGY.weights, drain: 2.8, chaos: 2.2, disrupt: 1.4, power: 1.3, vp: 2 },
  });

  it("sanitizes holdUntilTurn and migrates mirrorBuys to denyBuys, leaving other agents unchanged", () => {
    expect(sanitizeProfile(DEFAULT_STRATEGY).holdUntilTurn).toBeUndefined();
    expect(sanitizeProfile(DEFAULT_STRATEGY).denyBuys).toBeUndefined();
    expect(last2go.holdUntilTurn).toBe(2);
    expect(last2go.denyBuys).toBe(true);
    expect("mirrorBuys" in last2go).toBe(false);
    expect(sanitizeProfile({ holdUntilTurn: 1 }).holdUntilTurn).toBeUndefined();
    expect(sanitizeProfile({ holdUntilTurn: 99 }).holdUntilTurn).toBeUndefined();
  });

  it("lets a profile whose economy ends before Cycle 4 buy attackers early, and keeps everyone else on the shared opener", () => {
    const attacker = starter.find(card => card.cardClass === "Attack" || card.cardClass === "Horror") ?? byId("rezz-razor");
    expect(draftScore(attacker, DEFAULT_STRATEGY, context(2))).toBe(-Infinity);
    expect(draftScore(attacker, opponentBaseline("t-5"), context(2))).toBeGreaterThan(-Infinity);
    expect(draftScore(attacker, opponentBaseline("strat-g"), context(2))).toBe(-Infinity);
  });

  it("leaves the shared opener when the board read shows early pressure", () => {
    const attacker = starter.find(card => card.cardClass === "Attack" || card.cardClass === "Horror") ?? byId("rezz-razor");
    const read = (attack: number, drainPerCycle = 0) => ({
      drainPerCycle, drawsPerCycle: 0, accessPerCycle: 0, attempts: { power: 0, crypto: 0, destroy: 0, deckAccess: 0 },
      buys: { attack, economy: 1 - attack, engine: 0, vp: 0, defense: 0 }, deck: starter,
    });
    expect(draftScore(attacker, DEFAULT_STRATEGY, context(2, starter, { opponent: read(0) }))).toBe(-Infinity);
    expect(draftScore(attacker, DEFAULT_STRATEGY, context(2, starter, { opponent: read(0.5) }))).toBeGreaterThan(-Infinity);
    expect(draftScore(attacker, DEFAULT_STRATEGY, context(2, starter, { opponent: read(0, 400) }))).toBeGreaterThan(-Infinity);
  });

  it("keeps laneFilter: false and drops any other laneFilter value", () => {
    expect(sanitizeProfile({ laneFilter: false }).laneFilter).toBe(false);
    expect(sanitizeProfile({ laneFilter: true }).laneFilter).toBeUndefined();
    expect(sanitizeProfile(DEFAULT_STRATEGY).laneFilter).toBeUndefined();
    for (const id of ['strat-g', 't-5', 'dv-8']) expect(opponentBaseline(id).laneFilter).toBe(false);
    for (const id of ['vp-dog', 'last-2go']) expect(opponentBaseline(id).laneFilter).toBeUndefined();
  });

  it("without an opponent read, denyBuys falls back to boosting this Draft's enemy buys", () => {
    const base = context(6);
    const mirrored = context(6, starter, { opponentBoughtIds: ["slash-dot"] });
    expect(draftScore(byId("slash-dot"), last2go, mirrored)).toBeGreaterThan(draftScore(byId("slash-dot"), last2go, base));
    expect(draftScore(byId("slash-dot"), DEFAULT_STRATEGY, mirrored)).toBe(draftScore(byId("slash-dot"), DEFAULT_STRATEGY, base));
  });

  it("with an opponent read, denyBuys boosts cards in the style the other seat buys most", () => {
    const card = byId("slash-dot");
    const read = (bucket: BuyBucket) => ({
      drainPerCycle: 0, drawsPerCycle: 0, accessPerCycle: 0, attempts: { power: 0, crypto: 0, destroy: 0, deckAccess: 0 },
      buys: { attack: 0, economy: 0, engine: 0, vp: 0, defense: 0, [bucket]: 1 }, deck: starter,
    });
    const other: BuyBucket = buyBucket(card) === "vp" ? "economy" : "vp";
    const matching = draftScore(card, last2go, context(6, starter, { opponent: read(buyBucket(card)) }));
    const offStyle = draftScore(card, last2go, context(6, starter, { opponent: read(other) }));
    expect(matching).toBeGreaterThan(offStyle);
    expect(offStyle).toBe(draftScore(card, { ...last2go, denyBuys: undefined }, context(6, starter, { opponent: read(other) })));
  });

  it("skips Runtime turn 1, then deploys on turns 2 and 3", () => {
    const session = createSession({
      carryover: true, priorityPreference: "higher", strategicMarket: true, evaluationContent: true,
      random: seededRandom(17), aiSeats: [1], seatStrategies: { 1: last2go }, recordDecisions: true,
    });
    const boardCards = () => session.state.nodes.reduce((sum, node) => sum + node.cards[1].length, 0);
    const playable = () => session.state.players[1].hand.filter(card => card.type !== "Crypto" || (card.power ?? 0) || card.powerDelta || card.powerSource).length;

    expect(session.state.turn).toBe(1);
    expect(playable()).toBeGreaterThan(0);
    session.endTurn(0);
    expect(boardCards()).toBe(0);
    expect(session.matchReport().decisions.filter(item => item.kind === "deploy" && item.owner === 1)).toEqual([]);

    for (let guard = 0; session.pendingCount || session.state.choice; guard++) {
      if (guard > 4000) throw new Error("Resolution stalled.");
      if (session.state.choice) session.choose(firstLegalSelection(session.state.choice), session.state.choice.owner);
      else session.step();
    }
    expect(session.state.turn).toBe(2);
    const before = playable();
    expect(before).toBeGreaterThan(0);
    session.endTurn(0);
    expect(boardCards()).toBeGreaterThan(0);
    expect(session.matchReport().decisions.some(item => item.kind === "deploy" && item.owner === 1 && item.turn === 2)).toBe(true);
  });
});

describe("AI strategic in-game choices", () => {
  it("counts immediate Power effects and lane multipliers when looking for a Node flip", () => {
    const boost = { ...byId("slash-dot"), power: 1, onReveal: [{ action: "changePower", amount: 3, target: { type: "card", who: "self", where: "thisNode" } }] } as Card;
    const multiplier = { ...byId("slash-dot"), power: 1, triggers: [{ kind: "multiplyNode", min: 2, max: 2, random: false }] } as Card;
    expect(lanePowerSwing(boost)).toBe(4);
    expect(lanePowerSwing(boost, [multiplier], 1)).toBe(8);
  });

  it("resolves transferPower with a deterministic AI pick instead of logging random", () => {
    const session = createSession({
      carryover: true, priorityPreference: "higher", strategicMarket: true, evaluationContent: true,
      random: seededRandom(3), aiSeats: [1], recordDecisions: true, midCycleDraw: false,
    });
    session.state.nodeOrder = [0, 1, 2, 3, 4];
    session.state.players.forEach(player => { player.hand = []; player.draw = []; player.discard = []; });
    const shifter: Card = {
      id: "ai-shifter", definitionId: "ai-shifter", name: "AI Shifter", type: "Character", power: 6, cost: 0, art: "",
      effect: "Push or pull",
      onReveal: [{ action: "transferPower", amount: 2, direction: "choice", flow: "push", target: { type: "node", which: "neighbours" } }],
    };
    // Face-down on the AI seat so endTurn reveals it and the AI must pick a transfer direction.
    session.state.nodes[2].cards[1].push({ card: shifter, owner: 1, node: 2, order: 1, revealed: false });
    session.endTurn(0);
    const events: { kind: string }[] = [];
    for (let guard = 0; session.pendingCount || session.state.choice; guard++) {
      if (guard > 2000) throw new Error("Resolution stalled.");
      if (session.state.choice) throw new Error(`AI left a human choice pending: ${session.state.choice.prompt}`);
      events.push(session.step()!.event);
    }
    expect(events.some(event => event.kind === "power")).toBe(true);
    const choices = session.matchReport().decisions.filter(item => item.kind === "choice" && item.source === "AI Shifter");
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.every(item => item.kind === "choice" && item.method === "brain")).toBe(true);
  });
});
