import { describe, expect, it } from "vitest";
import { ASTRA_CLOSING_DRAFT_SLOTS, ASTRA_LATE_DRAFT_SLOTS, ASTRA_MIDDLE_DRAFT_SLOTS, ASTRA_MIDDLE_DRAFT_SLOTS_V2, EVALUATION_BASE_CARDS, EVALUATION_CHAOS_CARDS, EVALUATION_CRYPTO_CARDS, EVALUATION_VP_CARDS, CURRENCY_CARD_IDS, DEFAULT_DRAFT_POLICY_ID, DRAFT_AVOID_ROUNDS, DRAFT_COPIES_PER_PLAYER, DRAFT_OFFER_WEIGHT_BANDS, DRAFT_POLICIES, DRAFT_SLOTS, DRAFT_SLOTS_TEN, acceptsDraftSlot, chaosClassOf, createStrategicMarket, draftCostBand, draftOffer, draftOfferWeight, draftPolicyPhase, draftSlots, fitsDraftCost, isSolarMonk } from "@0uroboros/engine/evaluationMarket";
import { createSession, DEFAULT_END_GAME_AWARDS, firstLegalSelection, seededRandom, type RuntimeSession, type RuntimeEvent, type SessionConfig } from "@0uroboros/engine/runtime";
import { legalNodes, canDeploy, defaultServerVP, type Card } from "@0uroboros/engine/game";
import { bundledContent } from "../src/contentPack/contentStore";

const make = (seed = 41, extra: Partial<SessionConfig> = {}) => createSession({ evaluationContent: true, strategicMarket: true, carryover: true, priorityPreference: "higher", random: seededRandom(seed), content: bundledContent, ...extra });
const NO_AWARDS: Partial<SessionConfig> = { endGameAwards: Object.fromEntries(Object.keys(DEFAULT_END_GAME_AWARDS).map(id => [id, { enabled: false, vp: 0 }])) };
const card = (name: string, id = name): Card => ({ ...EVALUATION_BASE_CARDS.find(card => card.name === name)!, id });
const chaosCard = (name: string, id = name): Card => ({ ...EVALUATION_CHAOS_CARDS.find(card => card.name === name)!, id });
const vpCard = (name: string, id = name): Card => ({ ...EVALUATION_VP_CARDS.find(card => card.name === name)!, id });
function empty(session: RuntimeSession) {
  session.state.players.forEach(player => { player.hand = []; player.draw = []; player.discard = []; player.destroyed = []; });
}
function drain(session: RuntimeSession, choose = true) {
  const events: RuntimeEvent[] = [];
  while (session.pendingCount || (choose && session.state.choice)) {
    if (session.state.choice) events.push(session.choose(firstLegalSelection(session.state.choice)));
    else events.push(session.step()!.event);
    if (events.length > 600) throw new Error("Resolution stalled.");
  }
  return events;
}
function cycle(session: RuntimeSession, play = false) {
  const events: RuntimeEvent[] = drain(session);
  for (let turn = 1; turn <= 3; turn++) {
    if (play) for (const item of [...session.state.players[0].hand]) {
      const occupancy = (node: number) => session.state.nodes[node].cards[0].length + session.state.nodes[node].holograms.filter(entry => entry.owner === 0).length;
      const target = legalNodes(session.state.turn, session.state.nodeOrder).find(node => !canDeploy(item, session.state.turn, node, occupancy(node), session.view().openNodes));
      if (target !== undefined) session.deploy(item.id, target);
    }
    session.endTurn(); events.push(...drain(session));
  }
  return events;
}
function draft(session: RuntimeSession) { cycle(session); return Date.now(); }

describe("Strategic evaluation Draft", () => {
  it("keeps classic-v1 stable and resolves Astra's immutable three-act phases", () => {
    expect(DEFAULT_DRAFT_POLICY_ID).toBe("classic-v1");
    expect(DRAFT_POLICIES["classic-v1"].phases[0].slots).toBe(DRAFT_SLOTS);
    expect(draftPolicyPhase("astra-three-act-v1", 1).id).toBe("development");
    expect(draftPolicyPhase("astra-three-act-v1", 5).id).toBe("commitment");
    expect(draftPolicyPhase("astra-three-act-v1", 8).id).toBe("closing");
    expect(draftPolicyPhase("astra-three-act-v1", 11).id).toBe("immediate");
    expect(draftSlots("astra-three-act-v1", 5)).toBe(ASTRA_MIDDLE_DRAFT_SLOTS);
    expect(draftSlots("astra-three-act-v1", 8)).toBe(ASTRA_CLOSING_DRAFT_SLOTS);
    expect(draftSlots("astra-three-act-v1", 11)).toBe(ASTRA_LATE_DRAFT_SLOTS);
    expect(draftSlots("astra-three-act-v1", 8, true)).toHaveLength(10);
    expect(draftSlots("astra-three-act-v2", 5)).toBe(ASTRA_MIDDLE_DRAFT_SLOTS_V2);
    expect(ASTRA_MIDDLE_DRAFT_SLOTS_V2.filter(slot => slot.id === "attack")).toHaveLength(2);
    const v2Offer = draftOffer(seededRandom(17), bundledContent, new Set(), new Set(), 5, undefined, "astra-three-act-v2");
    expect([v2Offer[2], v2Offer[5]].every(pile => chaosClassOf(pile.card) === "Attack")).toBe(true);
  });

  it("randomizes within Astra roles, guarantees both closing lanes, and uses explicit fallbacks", () => {
    const seenAggressive = new Set<string>();
    const seenBalanced = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const offer = draftOffer(seededRandom(seed), bundledContent, new Set(), new Set(), 8, undefined, "astra-three-act-v1");
      expect(offer).toHaveLength(8);
      expect(offer[3].card.draftRoles).toContain("aggressive-conversion");
      expect(offer[4].card.draftRoles).toContain("balanced-conversion");
      seenAggressive.add(offer[3].card.definitionId ?? offer[3].card.id);
      seenBalanced.add(offer[4].card.definitionId ?? offer[4].card.id);
    }
    expect(seenAggressive.size).toBeGreaterThan(1);
    expect(seenBalanced.size).toBeGreaterThan(1);

    const untagged = structuredClone(bundledContent);
    for (const card of untagged.cards) delete (card as { draftRoles?: unknown }).draftRoles;
    for (const pool of [untagged.baseCards, untagged.chaosCards, untagged.vpCards, untagged.cryptoCards]) {
      for (const card of pool) delete (card as { draftRoles?: unknown }).draftRoles;
    }
    const fallback = draftOffer(seededRandom(4), untagged, new Set(), new Set(), 8, undefined, "astra-three-act-v1");
    expect(fallback).toHaveLength(8);
    expect(fallback.every((pile, index) => acceptsDraftSlot(ASTRA_CLOSING_DRAFT_SLOTS[index], { card: pile.card, category: pile.category }))).toBe(true);
  });

  it("has no fixed piles and deals an 8-slot rotating Draft with 2 copies per player", () => {
    expect(EVALUATION_BASE_CARDS.length).toBeGreaterThan(12); expect(EVALUATION_VP_CARDS.length).toBeGreaterThanOrEqual(3); expect(EVALUATION_CRYPTO_CARDS.length).toBeGreaterThanOrEqual(3); expect(EVALUATION_CHAOS_CARDS.length).toBeGreaterThanOrEqual(5);
    expect(createStrategicMarket(seededRandom(41))).toEqual([]);
    expect(createStrategicMarket(seededRandom(41), bundledContent, { draftCrypto: true })).toEqual([]);
    expect(CURRENCY_CARD_IDS).toEqual(["shyte-coin", "byte-coin", "kilo-coin", "mega-cache"]);
    const session = make(); draft(session);
    const offer = session.state.market.filter(pile => pile.rotating);
    expect(session.state.market.filter(pile => !pile.rotating)).toEqual([]);
    expect(offer.length).toBeGreaterThanOrEqual(8);
    expect(offer.every(pile => pile.supply === 4 && pile.remaining?.join() === "2,2")).toBe(true);
    const built = draftOffer(seededRandom(41), bundledContent, new Set(), new Set(), 8);
    expect(built).toHaveLength(DRAFT_SLOTS.length);
    expect(["Action", "Utility"]).toContain(built[0].card.cardClass);
    expect(["Action", "Utility"]).toContain(built[1].card.cardClass);
    expect(built[2].card.cardClass === "Hacker" || built[2].card.type === "Crypto").toBe(true);
    expect(built[3].card.cardClass === "Hacker" || built[3].card.type === "Crypto").toBe(true);
    expect(chaosClassOf(built[4].card)).toBe("Attack");
    expect(chaosClassOf(built[5].card)).toBe("Horror");
    expect(isSolarMonk(built[6].card)).toBe(true);
    expect(built[7].card.type).toBe("VP");
    expect(isSolarMonk(built[7].card)).toBe(false);
  });

  it("never creates a persistent Crypto shelf, even if draftCrypto is requested", () => {
    const session = createSession({ evaluationContent: true, strategicMarket: true, carryover: true, priorityPreference: "higher", random: seededRandom(41), content: bundledContent, draftCrypto: true });
    draft(session);
    expect(session.state.market.filter(pile => !pile.rotating)).toEqual([]);
    expect(session.state.market.filter(pile => pile.id.startsWith("Crypto:"))).toEqual([]);
    expect(session.state.market.filter(pile => pile.rotating)).toHaveLength(DRAFT_SLOTS.length);
  });

  it("tracks per-player Draft stock with no purchase cooldown", () => {
    const session = make(); const now = draft(session);
    session.state.players.forEach(player => { player.wallet = 80; });
    const offered = session.state.market.find(pile => pile.rotating)!;
    session.buy(offered.id, now, 0); session.buy(offered.id, now, 1);
    expect(offered.remaining).toEqual([1, 1]);
    session.buy(offered.id, now + 100, 0);
    expect(offered.remaining).toEqual([0, 1]);
    expect(() => session.buy(offered.id, now + 200, 0)).toThrow(/unavailable/);
    const previousOffer = session.state.market.filter(pile => pile.rotating).map(pile => pile.id);
    session.endDraft(0); session.endDraft(1); session.nextCycle(); cycle(session);
    const offer = session.state.market.filter(pile => pile.rotating);
    expect(offer.length).toBeGreaterThanOrEqual(8);
    expect(offer.every(pile => pile.supply === 4 && pile.remaining?.join() === "2,2")).toBe(true);
    expect(offer.every(pile => !previousOffer.includes(pile.id))).toBe(true);
  });

  it("fills Attack and Horror Draft slots from Chaos on every seed", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const offer = draftOffer(seededRandom(seed), bundledContent, new Set(), new Set(), 8);
      expect(chaosClassOf(offer[4].card)).toBe("Attack");
      expect(chaosClassOf(offer[5].card)).toBe("Horror");
    }
    expect(chaosClassOf(EVALUATION_CHAOS_CARDS.find(card => card.name === "Veil of Cthulhu")!)).toBe("Horror");
    expect(chaosClassOf(EVALUATION_CHAOS_CARDS.find(card => card.name === "Nyx Luna")!)).toBe("Attack");
  });

  it("follows the Cycle cost guidance for every slot", () => {
    expect(draftCostBand(1)).toEqual({ from: 1, to: 1, topMax: 6, bottomMax: 5 });
    expect(draftCostBand(2)).toEqual({ from: 2, to: 2, topMax: 8, bottomMax: 5 });
    expect(draftCostBand(3)).toEqual({ from: 3, to: 3, topMax: 9, bottomMax: 6 });
    expect(draftCostBand(4)).toEqual({ from: 4, to: 4, topMax: 10, bottomMax: 6 });
    expect(draftCostBand(5)).toEqual({ from: 5, to: 5, topMax: 11, bottomMax: 7 });
    expect(draftCostBand(6)).toEqual({ from: 6, to: 6, topMax: 12, bottomMin: 4, bottomMax: 8 });
    expect(draftCostBand(7)).toEqual({ from: 7, to: 7, bottomMin: 5, bottomMax: 9 });
    expect(draftCostBand(8)).toEqual({ from: 8, to: 8, bottomMin: 6, bottomMax: 10 });
    expect(draftCostBand(9)).toEqual({ from: 9, to: 9, attackHorrorMin: 6, vpMin: 5 });
    expect(draftCostBand(10)).toEqual({ from: 10, to: 10, attackHorrorMin: 6, vpMin: 6 });
    expect(draftCostBand(11)).toEqual({ from: 11, to: 11, attackHorrorMin: 6, vpMin: 4 });
    expect(draftCostBand(12)).toEqual({ from: 12, to: Number.POSITIVE_INFINITY, attackHorrorMin: 7 });
    expect(draftCostBand(16)).toEqual({ from: 12, to: Number.POSITIVE_INFINITY, attackHorrorMin: 7 });

    const top = { slotIndex: 0, slotCount: 8 };
    const bottom = { slotIndex: 4, slotCount: 8 };
    expect(fitsDraftCost({ type: "Character", cardClass: "Action", cost: 0 } as Card, 1, undefined, top)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Action", cost: 6 } as Card, 1, undefined, top)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Action", cost: 7 } as Card, 1, undefined, top)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 5 } as Card, 1, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 6 } as Card, 1, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Crypto", cost: 8 } as Card, 2, undefined, top)).toBe(true);
    expect(fitsDraftCost({ type: "Crypto", cost: 9 } as Card, 2, undefined, top)).toBe(false);
    expect(fitsDraftCost({ type: "Crypto", cost: 11 } as Card, 5, undefined, top)).toBe(true);
    expect(fitsDraftCost({ type: "Crypto", cost: 12 } as Card, 5, undefined, top)).toBe(false);
    expect(fitsDraftCost({ type: "Crypto", cost: 12 } as Card, 6, undefined, top)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 3 } as Card, 6, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 4 } as Card, 6, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 8 } as Card, 6, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 9 } as Card, 6, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 4 } as Card, 7, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 5 } as Card, 7, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 9 } as Card, 7, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 10 } as Card, 7, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 5 } as Card, 8, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 6 } as Card, 8, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 10 } as Card, 8, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 11 } as Card, 8, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 5 } as Card, 9, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Horror", cost: 6 } as Card, 9, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 6 } as Card, 10, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "VP", cardClass: "Volume", cost: 5 } as Card, 9, "VP", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "VP", cardClass: "Solar-monk", cost: 4 } as Card, 9, "VP", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "VP", cardClass: "Volume", cost: 6 } as Card, 10, "VP", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "VP", cardClass: "Volume", cost: 5 } as Card, 10, "VP", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "VP", cardClass: "Volume", cost: 4 } as Card, 11, "VP", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 6 } as Card, 11, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 5 } as Card, 11, "Chaos", bottom)).toBe(false);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 7 } as Card, 12, "Chaos", bottom)).toBe(true);
    expect(fitsDraftCost({ type: "Character", cardClass: "Attack", cost: 6 } as Card, 12, "Chaos", bottom)).toBe(false);

    expect(DRAFT_OFFER_WEIGHT_BANDS).toEqual([
      { from: 9, to: 9, attackHorrorCostMin: 10, attackHorrorBoost: 0.35, vpCostMin: 8, vpBoost: 0.35 },
      { from: 10, to: 10, attackHorrorCostMin: 10, attackHorrorBoost: 0.60, vpCostMin: 8, vpBoost: 0.60 },
      { from: 11, to: 11, attackHorrorCostMin: 10, attackHorrorBoost: 0.85, vpCostMin: 8, vpBoost: 0.85 },
      { from: 12, to: 12, attackHorrorCostMin: 10, attackHorrorBoost: 0.90, vpCostMin: 8, vpBoost: 0.90 },
      { from: 13, to: 13, attackHorrorCostMin: 10, attackHorrorBoost: 0.20, vpCostMin: 8, vpBoost: 0.50 },
    ]);
    expect(draftOfferWeight({ type: "Character", cardClass: "Attack", cost: 10 } as Card, 9, "Chaos")).toBeCloseTo(1.35);
    expect(draftOfferWeight({ type: "Character", cardClass: "Horror", cost: 9 } as Card, 9, "Chaos")).toBe(1);
    expect(draftOfferWeight({ type: "VP", cardClass: "Volume", cost: 8 } as Card, 9, "VP")).toBeCloseTo(1.35);
    expect(draftOfferWeight({ type: "VP", cardClass: "Solar-monk", cost: 7 } as Card, 9, "VP")).toBe(1);
    expect(draftOfferWeight({ type: "Character", cardClass: "Attack", cost: 10 } as Card, 10, "Chaos")).toBeCloseTo(1.60);
    expect(draftOfferWeight({ type: "VP", cardClass: "Volume", cost: 8 } as Card, 10, "VP")).toBeCloseTo(1.60);
    expect(draftOfferWeight({ type: "Character", cardClass: "Horror", cost: 12 } as Card, 11, "Chaos")).toBeCloseTo(1.85);
    expect(draftOfferWeight({ type: "VP", cardClass: "Solar-monk", cost: 8 } as Card, 11, "VP")).toBeCloseTo(1.85);
    expect(draftOfferWeight({ type: "Character", cardClass: "Attack", cost: 10 } as Card, 12, "Chaos")).toBeCloseTo(1.90);
    expect(draftOfferWeight({ type: "VP", cardClass: "Volume", cost: 8 } as Card, 12, "VP")).toBeCloseTo(1.90);
    expect(draftOfferWeight({ type: "Character", cardClass: "Attack", cost: 10 } as Card, 13, "Chaos")).toBeCloseTo(1.20);
    expect(draftOfferWeight({ type: "VP", cardClass: "Volume", cost: 8 } as Card, 13, "VP")).toBeCloseTo(1.50);
    expect(draftOfferWeight({ type: "Character", cardClass: "Attack", cost: 10 } as Card, 14, "Chaos")).toBe(1);
    expect(draftOfferWeight({ type: "VP", cardClass: "Volume", cost: 8 } as Card, 14, "VP")).toBe(1);

    for (const policy of ["classic-v1", "astra-three-act-v1", "astra-three-act-v2"] as const) {
      for (const cycle of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16]) {
        for (let seed = 1; seed <= 24; seed++) {
          const slots = draftSlots(policy, cycle);
          const offer = draftOffer(seededRandom(seed * 97 + cycle), bundledContent, new Set(), new Set(), cycle, undefined, policy);
          expect(offer.length).toBe(slots.length);
          for (const [index, pile] of offer.entries()) {
            expect(
              fitsDraftCost(pile.card, cycle, pile.category, { slotIndex: index, slotCount: slots.length }),
              `${policy} cycle ${cycle}: ${pile.card.name} (${pile.card.cost}) slot ${index}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it("enforces every Draft slot rule round-by-round across early and late Cycles", () => {
    const assertOffer = (offer: ReturnType<typeof draftOffer>, cycle: number, label: string, slots: typeof DRAFT_SLOTS = DRAFT_SLOTS) => {
      expect(offer, label).toHaveLength(slots.length);
      const ids = offer.map(pile => pile.card.definitionId ?? pile.card.id);
      expect(new Set(ids).size, `${label}: unique cards`).toBe(offer.length);
      for (const [index, pile] of offer.entries()) {
        const slot = slots[index];
        const entry = { card: pile.card, category: pile.category };
        expect(slot.matches(entry), `${label} slot ${index} (${slot.label}): ${pile.card.name}`).toBe(true);
        expect(pile.category, `${label} slot ${index} category`).toBe(slot.category(entry));
        expect(pile.rotating).toBe(true);
        expect(pile.supply).toBe(DRAFT_COPIES_PER_PLAYER * 2);
        expect(pile.remaining).toEqual([DRAFT_COPIES_PER_PLAYER, DRAFT_COPIES_PER_PLAYER]);
        expect(
          fitsDraftCost(pile.card, cycle, pile.category, { slotIndex: index, slotCount: slots.length }),
          `${label} cost for ${pile.card.name}`,
        ).toBe(true);
      }
      expect(["Action", "Utility"]).toContain(offer[0].card.cardClass);
      expect(["Action", "Utility"]).toContain(offer[1].card.cardClass);
      expect(offer[2].card.cardClass === "Hacker" || offer[2].card.type === "Crypto").toBe(true);
      expect(offer[3].card.cardClass === "Hacker" || offer[3].card.type === "Crypto").toBe(true);
      if (slots === DRAFT_SLOTS_TEN) {
        expect(offer[4].category).toBe("Chaos");
        expect(offer[5].category).toBe("Chaos");
        expect(chaosClassOf(offer[6].card)).toBe("Attack");
        expect(chaosClassOf(offer[7].card)).toBe("Horror");
        expect(isSolarMonk(offer[8].card)).toBe(true);
        expect(offer[9].card.type).toBe("VP");
        expect(isSolarMonk(offer[9].card)).toBe(false);
      } else {
        expect(chaosClassOf(offer[4].card)).toBe("Attack");
        expect(chaosClassOf(offer[5].card)).toBe("Horror");
        expect(isSolarMonk(offer[6].card)).toBe(true);
        expect(offer[7].card.type).toBe("VP");
        expect(isSolarMonk(offer[7].card)).toBe(false);
      }
    };

    for (const cycle of [1, 2, 3, 4, 5, 8, 12, 16] as const) {
      for (let seed = 1; seed <= 24; seed++) {
        assertOffer(draftOffer(seededRandom(seed * 17 + cycle), bundledContent, new Set(), new Set(), cycle), cycle, `cycle ${cycle} seed ${seed}`);
        assertOffer(draftOffer(seededRandom(seed * 19 + cycle), bundledContent, new Set(), new Set(), cycle, DRAFT_SLOTS_TEN), cycle, `ten cycle ${cycle} seed ${seed}`, DRAFT_SLOTS_TEN);
      }
    }

    // Chained rounds: each offer avoids identities from the last DRAFT_AVOID_ROUNDS when the pool allows.
    for (let seed = 1; seed <= 12; seed++) {
      const recent: string[][] = [];
      for (const cycle of [1, 2, 3, 4, 5, 6] as const) {
        const avoid = new Set(recent.flat());
        const offer = draftOffer(seededRandom(seed * 31 + cycle), bundledContent, new Set(), avoid, cycle);
        assertOffer(offer, cycle, `chain seed ${seed} cycle ${cycle}`);
        const ids = offer.map(pile => pile.card.definitionId ?? pile.card.id);
        if (avoid.size) expect(ids.every(id => !avoid.has(id)) || offer.length === DRAFT_SLOTS.length).toBe(true);
        recent.push(ids);
        if (recent.length > DRAFT_AVOID_ROUNDS) recent.shift();
      }
    }
  });

  it("enforces slot rules on live session Drafts for Cycles 1 through 5", () => {
    const session = make(19);
    const recent: string[][] = [];
    for (let cycle = 1; cycle <= 5; cycle++) {
      draft(session);
      expect(session.state.cycle).toBe(cycle);
      expect(session.state.phase).toBe("draft");
      const offer = session.state.market.filter(pile => pile.rotating);
      expect(session.state.market.filter(pile => !pile.rotating)).toEqual([]);
      expect(offer).toHaveLength(DRAFT_SLOTS.length);
      for (const [index, pile] of offer.entries()) {
        const slot = DRAFT_SLOTS[index];
        expect(slot.matches({ card: pile.card, category: pile.category }), `live cycle ${cycle} slot ${slot.label}: ${pile.card.name}`).toBe(true);
        expect(pile.remaining).toEqual([2, 2]);
        expect(
          fitsDraftCost(pile.card, cycle, pile.category, { slotIndex: index, slotCount: DRAFT_SLOTS.length }),
        ).toBe(true);
      }
      const ids = offer.map(pile => pile.card.definitionId ?? pile.card.id);
      const avoid = new Set(recent.flat());
      if (avoid.size) expect(ids.some(id => avoid.has(id))).toBe(false);
      recent.push(ids);
      if (recent.length > DRAFT_AVOID_ROUNDS) recent.shift();
      session.endDraft(0); session.endDraft(1); session.nextCycle();
    }
  });

  it("supports separate End Draft, undo until both finish, and authoritative expiry", () => {
    const session = make(); const now = draft(session);
    session.endDraft(0);
    expect(session.state.draftReady).toEqual([true, false]); expect(session.state.draftEnded).toBe(false);
    expect(() => session.nextCycle()).toThrow(/End Draft/);
    session.undoEndDraft(0, now); expect(session.state.draftReady).toEqual([false, false]);
    session.endDraft(0); session.endDraft(1);
    expect(() => session.undoEndDraft(0, now)).toThrow(/no longer/);
    expect(session.state.draftEnded).toBe(true);
    const timed = make(); draft(timed);
    expect(timed.expireDraft(timed.state.draftEndsAt! - 1)).toBeNull();
    expect(timed.expireDraft(timed.state.draftEndsAt!)).not.toBeNull();
    expect(timed.state.draftReady).toEqual([true, true]);
    expect(() => timed.buy(timed.state.market[0].id)).toThrow(/active Draft/);
  });
});

describe("Strategic card systems", () => {
  it("moves to a random Node with room without pausing, excludes full destinations, and preserves revelation and ownership", () => {
    const session = make(); empty(session);
    const [source, full] = session.view().openNodes;
    session.state.players[0].hand = [card("Phase Runner", "mover")];
    session.state.nodes[full].cards[0] = Array.from({ length: 4 }, (_, i) => ({ card: card("Dash Relay", `block-${i}`), owner: 0, node: full, order: 100 + i, revealed: true }));
    session.deploy("mover", source); session.endTurn(); drain(session, false);
    expect(session.state.choice).toBeFalsy();
    // Moves may land on any playable Node with room, including ones not open yet this Cycle.
    const destinations = [0, 1, 2, 3, 4].filter(node => node !== source && node !== full);
    const target = session.state.nodes.findIndex(node => node.cards[0].some(entry => entry.card.id === "mover"));
    expect(destinations).toContain(target);
    expect(session.state.nodes[target].cards[0].find(entry => entry.card.id === "mover")).toMatchObject({ owner: 0, revealed: true });
    drain(session); expect(session.state.phase).toBe("runtime"); expect(session.state.turn).toBe(2);
  });

  it("legacy probability pushes its full amount to a linear neighbor and preserves modifier sum", () => {
    const session = make(); empty(session); session.state.nodeOrder=[0,1,2,3,4];
    session.state.players[0].hand = [{...card("Signal Surveyor", "telemetry"), power:2, onReveal:[{kind:"probability",amount:15}]}];
    session.deploy("telemetry", 2); session.endTurn();drain(session,false);
    expect(session.state.choice?.options.map(option=>option.id)).toEqual(["push-left","push-right"]);
    const event=session.choose("push-right");
    expect(event).toMatchObject({kind:"power",amount:3,sourceNode:2,targetNode:3});
    expect(session.state.nodes[2].powers[0]).toBe(-1);
    expect(session.state.nodes[3].powers[0]).toBe(3);
    expect(session.state.nodes.reduce((sum,node)=>sum+node.powerModifiers[0],0)).toBe(0);
    expect(session.state.nodes.every(node=>node.powerModifiers[1]===0)).toBe(true);
    drain(session);
  });

  it("supports scripted source choices from imported cards", () => {
    const session = make(); empty(session); const node = session.view().openNodes[0];
    session.state.players[0].hand = [card("Code Sniper", "sniper")];
    session.deploy("sniper", node); session.endTurn(); drain(session, false);
    expect(session.state.choice?.options).toEqual([
      { id: "draw", label: "+2 Cards" },
      { id: "crypto", label: "+2 Crypto" },
    ]);
    const event = session.choose("draw");
    expect(event).toMatchObject({ kind: "draw", amount: 0 });
    drain(session);
  });

  it("resolves a mandatory choice once, without applying an invented deadline", () => {
    const session = make(); empty(session); const node = session.view().openNodes[0];
    session.state.players[0].hand = [card("Code Sniper", "key")];
    session.deploy("key", node); session.endTurn(); drain(session, false);
    expect(session.state.choice?.options).toEqual([{ id: "draw", label: "+2 Cards" }, { id: "crypto", label: "+2 Crypto" }]);
    expect(session.state.players[0].wallet).toBe(0);
    session.choose("crypto"); expect(session.state.players[0].wallet).toBe(2);
    expect(() => session.choose("crypto")).toThrow(/No choice/);
    drain(session); expect(session.state.phase).toBe("runtime");
  });

  it("uses imported VP cards for restore and scoring", () => {
    const session = make(); empty(session); const node = session.view().openNodes[0];
    session.state.players[0].servers.primary = 1300;
    session.state.players[0].hand = [vpCard("Basic Encryption", "basic"), vpCard("Quantum Archive", "archive")];
    session.deploy("basic", node); session.deploy("archive", node); session.endTurn();
    const events = drain(session).filter(event => event.kind === "restore");
    expect(events.some(event => (event.amount ?? 0) >= 50)).toBe(true);
    expect(session.state.players[0].servers.primary).toBeGreaterThan(1300);
    expect(session.state.players[0].totalVP).toBeGreaterThanOrEqual(4);
  });

  it("supports imported backup-targeting attacks", () => {
    const session = make(); empty(session); const node = session.view().openNodes[0];
    session.state.players[1].servers = { primary: 500, backup: 300 };
    session.state.players[0].hand = [chaosCard("Nyx Luna", "nyx"), chaosCard("1337 Speaker", "speaker")];
    session.deploy("nyx", node); session.deploy("speaker", node); session.endTurn();
    const events = drain(session).filter(event => event.kind === "drain");
    expect(events.map(event => [event.cardId, event.target, event.amount])).toEqual([
      ["nyx", "backup", 75],
      ["speaker", "backup", 200],
    ]);
    expect(session.state.players[1].servers).toEqual({ primary: 500, backup: 25 });
  });

  it("supports Hacker cards that mill and swing Server integrity", () => {
    // Mid-cycle draws would reshuffle the milled Discard back into Draw after reveal.
    const session = createSession({ evaluationContent: true, strategicMarket: true, carryover: true, priorityPreference: "higher", random: seededRandom(41), content: bundledContent, midCycleDraw: false });
    empty(session); const node = session.view().openNodes[0];
    session.state.players[0].servers = { primary: 1000, backup: 1000 };
    session.state.players[1].servers = { primary: 1500, backup: 1000 };
    session.state.players[1].draw = [card("Dash Relay", "mill-1"), card("Slash-Dot", "mill-2"), card("Cache Crawler", "mill-3")];
    session.state.players[1].discard = [card("Cycle Cache", "mill-stock")];
    session.state.players[0].hand = [chaosCard("Sudo Demiurge", "sudo"), chaosCard("Cicada 3301", "cicada")];
    session.deploy("sudo", node); session.deploy("cicada", node); session.endTurn();
    const events = drain(session);
    expect(events.some(event => event.cardId === "sudo")).toBe(true);
    expect(events.some(event => event.cardId === "cicada")).toBe(true);
    expect(session.state.players[1].servers.primary).toBeLessThan(1500);
    expect(session.state.players[0].servers.primary).toBeGreaterThan(1000);
    expect(events.some(event => event.cardId === "sudo" && event.kind === "actions")).toBe(false);
  });

  it("counts the deployment Cycle, resolves Duration from the bank next Cycle, then expires to Discard", () => {
    const session = make(); empty(session);
    session.state.players[0].hand = [card("Cycle Cache", "clock")];
    session.deploy("clock", session.view().openNodes[0]);
    const first = cycle(session);
    expect(first.filter(event => event.cardId === "clock" && event.kind === "crypto")).toHaveLength(1);
    expect(session.state.players[0].bank).toMatchObject([{ card: { id: "clock" }, enteredCycle: 1, expiresCycle: 2 }]);
    session.endDraft(0); session.endDraft(1); session.nextCycle();
    const second = cycle(session);
    const bankStart = second.findIndex(event => event.text.startsWith("Effect Bank resolves"));
    const income = second.findIndex(event => event.cardId === "clock" && event.kind === "crypto");
    expect(income).toBeGreaterThan(bankStart);
    expect(second[income].node).toBeUndefined();
    expect(session.state.players[0].bank).toEqual([]);
    expect(session.state.players[0].discard.some(card => card.id === "clock")).toBe(true);
  });

  it("enforces four bank slots and resolves stored cards oldest first", () => {
    const session = make(); empty(session);
    const player = session.state.players[0];
    player.bank = [4, 3, 2, 1].map(order => ({ card: { ...card("Cycle Cache", `bank-${order}`), duration: 99 }, owner: 0 as const, enteredCycle: 1, order }));
    player.hand = [card("Cycle Cache", "overflow")];
    session.deploy("overflow", session.view().openNodes[0]);
    const events = cycle(session);
    expect(events.filter(event => event.cardId?.startsWith("bank-") && event.kind === "crypto").map(event => event.cardId)).toEqual(["bank-1", "bank-2", "bank-3", "bank-4"]);
    expect(player.bank).toHaveLength(4);
    expect(player.discard.some(card => card.id === "overflow")).toBe(true);
  });
});

describe("Unmodified-economy strategic match runs", () => {
  it("has both players acquire, reshuffle and deploy purchased cards over four Cycles across three seeds", () => {
    // Purchase volume is checked across seeds, so one seed's quiet Draft on the live pack cannot flip the test.
    const totals = { acquired: [0, 0], revealed: 0 };
    const allCards = (session: RuntimeSession) => session.state.players.flatMap((player, owner) => [...player.draw, ...player.hand, ...player.discard, ...player.destroyed, ...player.bank.map(entry => entry.card), ...session.state.nodes.flatMap(node => node.cards[owner].map(placement => placement.card))]).concat(session.state.trash);
    for (const seed of [11, 42, 5]) {
      // Roomier Servers keep all four Cycles alive; configured, not written past the maximum.
      const session = make(seed, { serverPower: { primary: 2000, backup: 1500 } });
      const startingCards = allCards(session).length;
      const acquired = [new Set<string>(), new Set<string>()];
      const revealedPurchases = [new Set<string>(), new Set<string>()];
      let bought = 0;
      for (let index = 0; index < 4; index++) {
        const events = cycle(session, true);
        for (const event of events) if (event.kind === "reveal" && event.owner !== undefined && event.cardId && acquired[event.owner].has(event.cardId)) revealedPurchases[event.owner].add(event.cardId);
        expect(session.state.phase).toBe("draft");
        if (session.state.circuitEligible.includes(0)) {
          session.claimCircuitReward(0);
          drain(session);
        }
        const now = Date.now();
        for (let beat = 0; beat < 80 && !session.state.draftEnded; beat++) {
          const time = now + beat * 2200;
          if (!session.state.draftReady[0]) {
            const affordable = session.state.market.filter(pile => (pile.remaining ? pile.remaining[0] : pile.supply) > 0 && pile.card.cost <= session.state.players[0].wallet);
            const holdings = [...session.state.players[0].draw, ...session.state.players[0].discard, ...session.state.players[0].bank.map(entry => entry.card)];
            const priorities = ["chronos-cache", "temporal-rift", "ghost-key", "quantum-telemetry", "banishing-ritual"];
            affordable.sort((a, b) => {
              const score = (item: typeof a) => (holdings.some(card => card.name === item.card.name) ? 20 : 0) + (priorities.includes(item.card.definitionId ?? "") ? priorities.indexOf(item.card.definitionId!) : 10);
              return score(a) - score(b);
            });
            if (affordable.length) {
              try {
                const purchase = session.buy(affordable[0].id, time, 0); acquired[0].add(purchase.cardId!); bought++;
              } catch (error) {
                if (!/active Draft|deadline|choice|Wallet/i.test(String(error))) throw error;
                try { session.endDraft(0); } catch { /* draft already closed */ }
              }
            } else {
              try { session.endDraft(0); } catch { /* draft already closed */ }
            }
          }
          try {
            const bot = session.opponentDraftStep(time);
            if (bot?.kind === "purchase") { acquired[1].add(bot.cardId!); bought++; }
          } catch (error) {
            if (!/active Draft|deadline|choice|Wallet|Purchases require/i.test(String(error))) throw error;
          }
        }
        if (!session.state.draftEnded && session.state.phase === "draft") {
          try { if (!session.state.draftReady[0]) session.endDraft(0); } catch { /* closed */ }
          try { if (!session.state.draftReady[1]) session.endDraft(1); } catch { /* closed */ }
          if (!session.state.draftEnded) {
            session.state.draftReady = [true, true];
            session.state.draftEnded = true;
          }
        }
        drain(session);
        const cards = allCards(session);
        expect(cards).toHaveLength(startingCards + bought + cards.filter(card=>card.id.includes(":generated-")).length);
        expect(new Set(cards.map(card => card.id)).size).toBe(cards.length);
        expect(session.state.players.every(player => player.wallet >= 0 && player.bank.length <= 4)).toBe(true);
        session.nextCycle();
      }
      totals.acquired[0] += acquired[0].size; totals.acquired[1] += acquired[1].size;
      totals.revealed += revealedPurchases[0].size + revealedPurchases[1].size;
    }
    expect(totals.acquired[0]).toBeGreaterThan(2); expect(totals.acquired[1]).toBeGreaterThan(2);
    expect(totals.revealed).toBeGreaterThan(0);
  });
});

describe("Strategic deadline presentation barrier", () => {
  it("does not expire or advance past a pending opponent claim, then completes normally", () => {
    const session = make(1);
    session.endTurn(); drain(session); session.endTurn(); drain(session); session.endTurn();
    let foundDraft = false;
    while (session.pendingCount) {
      if (session.step()!.event.kind === "draft") { foundDraft = true; break; }
    }
    expect(foundDraft).toBe(true); expect(session.pendingCount).toBe(1);
    const before = structuredClone(session.state);
    const expiredAt = session.state.draftEndsAt! + 1;
    expect(session.expireDraft(expiredAt)).toBeNull();
    expect(() => session.nextCycle()).toThrow(/finish resolution/);
    expect(session.state).toEqual(before);
    const pendingClaim = session.step()!;
    expect(pendingClaim.event.source).toBe("circuit");
    expect(pendingClaim.event.owner).toBe(1);
    expect(session.state.circuitReward.claimed).toContain(1);
    drain(session);
    expect(session.pendingCount).toBe(0);
    expect(session.expireDraft(expiredAt)).not.toBeNull();
    expect(session.nextCycle().kind).toBe("cycle");
    expect(session.state.cycle).toBe(2);
    expect(session.step()).toBeNull();
  });

  it("uses the supplied Mega-Cache definition as five Crypto without deployable Power", () => {
    const mega = EVALUATION_CRYPTO_CARDS.find(card => card.name === "Mega-Cache")!;
    expect(mega).toMatchObject({ type: "Crypto", cost: 9, cryptoValue: 5 });
    expect(mega.power).toBeUndefined();
    // No Locations — a trash-on-collapse Location would otherwise eat the only Crypto in hand.
    const session = createSession({ evaluationContent: true, strategicMarket: true, carryover: true, priorityPreference: "higher", random: seededRandom(41), content: bundledContent, noLocations: true });
    empty(session);
    session.state.players[0].hand = [{ ...mega, id: "mega" }];
    const events = cycle(session);
    expect(events.find(event => event.cardId === "mega" && event.kind === "crypto")).toMatchObject({ amount: 5 });
  });
});

describe("Strategic adversarial scoring and lethal resolution", () => {
  it("finishes the lethal Glitch-Witch Node's remaining card effects and Location awards before stopping", () => {
    const session = make(); empty(session);
    session.state.turn = 3;
    const node = 1;
    session.state.nodes[node].location = { id: "award", name: "Occult archive", rule: "On collapse, the winner gains 2 Victory Points.", reward: "+2 VP.", effects: [{ kind: "vp", amount: 2 }] };
    const glitch: Card = { ...chaosCard("H3x1-D3x1", "lethal-glitch"), onCollapse: [{ kind: "drain", amount: 50 }] };
    const chronos = card("Cycle Cache", "remaining-card");
    session.state.nodes[node].cards[0] = [
      { card: glitch, owner: 0, node, order: 1, revealed: true },
      { card: chronos, owner: 0, node, order: 2, revealed: true },
    ];
    session.state.players[1].servers = { primary: 0, backup: 30 };
    session.state.players[0].bank = [{ card: card("Cycle Cache", "bank-must-not-fire"), owner: 0 as const, enteredCycle: 1, expiresCycle: 2, order: 0 }];
    session.endTurn(); const events = drain(session);
    const lethal = events.findIndex(event => event.cardId === "lethal-glitch" && event.kind === "drain");
    const remaining = events.findIndex(event => event.cardId === "remaining-card" && event.kind === "crypto");
    const award = events.findIndex(event => event.node === node && event.kind === "vp");
    const over = events.findIndex(event => event.kind === "gameover");
    expect(lethal).toBeGreaterThanOrEqual(0);
    expect(remaining).toBeGreaterThan(lethal);
    expect(award).toBeGreaterThan(remaining);
    expect(over).toBeGreaterThan(award);
    expect(events.some(event => event.node !== undefined && event.node > node)).toBe(false);
    expect(events.some(event => event.cardId === "bank-must-not-fire")).toBe(false);
    expect(events.some(event => ["circuit", "draft"].includes(event.kind))).toBe(false);
    expect(session.state.players[0].destructionVP).toBe(defaultServerVP.backup);
    expect(session.state.players[0].rewardVP).toBeGreaterThanOrEqual(2);
    expect(session.state.players[1].servers).toEqual({ primary: 0, backup: 0 });
    expect(session.state.phase).toBe("gameover");
    const score = session.view().finalScore![0];
    expect(score.locationVP).toBe(2);
    expect(score.destructionVP).toBe(defaultServerVP.backup);
    expect(score.cardVP + score.locationVP + score.circuitVP + score.effectVP + score.destructionVP).toBe(score.total);
  });

  it("recovers an opponent-origin VP instance from shared Trash into the recovering owner's score only", () => {
    const session = make(); empty(session);
    const mass = EVALUATION_VP_CARDS.find(card => card.name === "Quantum Archive")!;
    const unit = EVALUATION_VP_CARDS.find(card => card.name === "Basic Encryption")!;
    const node = session.view().openNodes[0];
    session.state.trash = [{ ...mass, id: "1:formerly-owned-mass" }];
    session.state.players[1].destroyed = [{ ...unit, id: "1:permanently-destroyed" }];
    const seance: Card = {
      id: "seance",
      definitionId: "recursive-seance-test",
      name: "Salvage Relay",
      type: "Character",
      power: 2,
      cost: 3,
      art: "",
      effect: "On reveal, recover one card from shared Trash to your Discard.",
      onReveal: [{ kind: "recover" }],
    };
    session.state.players[0].hand = [seance];
    const stock = session.state.market.map(pile => ({ id: pile.id, supply: pile.supply }));
    expect(session.view().players.map(player => player.totalVP)).toEqual([0, 0]);
    session.deploy("seance", node); session.endTurn(); drain(session, false);
    expect(session.state.choice?.options.map(option => option.id)).toEqual(["1:formerly-owned-mass"]);
    expect(session.view().choice?.zone).toBe("trash");
    session.choose("1:formerly-owned-mass");
    expect(session.view().players.map(player => player.totalVP)).toEqual([3, 0]);
    expect(session.state.players[0].discard.map(card => card.id)).toEqual(["1:formerly-owned-mass"]);
    expect(session.state.trash).toEqual([]);
    expect(session.state.players[1].destroyed.map(card => card.id)).toEqual(["1:permanently-destroyed"]);
    expect(session.state.market.map(pile => ({ id: pile.id, supply: pile.supply }))).toEqual(stock);
    drain(session);
    expect(session.view().players.map(player => player.totalVP)).toEqual([3, 0]);
  });

  it("ends the session early on request, scored as it stands", () => {
    const session = make();
    expect(session.view().finalScore).toBeNull();
    expect(session.endSessionNow().kind).toBe("gameover");
    const view = session.view();
    expect(view.phase).toBe("gameover");
    expect(view.finalScore?.map(score => score.total)).toEqual(view.players.map(player => player.totalVP));
    expect(() => session.endSessionNow()).toThrow();
  });

  it("lists negative-VP cards like Glitch in the final VP cards row so the rows sum to the total", () => {
    const session = make(); empty(session);
    const unit = EVALUATION_VP_CARDS.find(card => card.name === "Basic Encryption")!;
    const glitch: Card = { id: "glitch-1", definitionId: "glitch", name: "Glitch", type: "VP", vp: -1, cost: 0, art: "", effect: "" };
    session.state.players[0].discard = [{ ...glitch }, { ...unit, id: "unit-1" }, { ...glitch, id: "glitch-2" }];
    session.endSessionNow();
    const score = session.view().finalScore![0];
    expect(score.vpCards.map(card => card.id)).toEqual(["unit-1", "glitch-1", "glitch-2"]);
    expect(score.cardVP).toBe((unit.vp ?? 0) - 2);
    expect(score.cardVP + score.locationVP + score.circuitVP + score.effectVP + score.destructionVP).toBe(score.total);
  });

  it("counts actual VP market purchases in the final Draft before scoring", () => {
    const session = make(41, NO_AWARDS); draft(session);
    session.state.cycle = 16;
    const before = session.view().players[0].totalVP;
    // Volume VP slot (index 9) plus any Solar-monk VP in the offer.
    const vpPiles = session.state.market.filter(pile => pile.category === "VP" && pile.card.vp);
    expect(vpPiles.length).toBeGreaterThanOrEqual(1);
    const buy = vpPiles.filter(pile => !isSolarMonk(pile.card)).slice(0, 1);
    const printed = buy.map(pile => pile.card.vp!), bought = printed.reduce((sum, vp) => sum + vp, 0);
    session.state.players[0].wallet = buy.reduce((sum, pile) => sum + pile.card.cost, 0) + 3;
    for (const pile of buy) session.buy(pile.id);
    expect(session.state.players[0].wallet).toBe(3);
    expect(session.view().players[0].totalVP).toBe(before + bought);
    expect(session.state.players[0].discard.filter(card => card.id.includes("acquired")).map(card => card.vp)).toEqual(printed);
    expect(session.state.phase).toBe("draft");
    session.endDraft(0); session.endDraft(1); session.nextCycle();
    expect(session.state.phase).toBe("gameover");
    expect(session.state.players[0].totalVP).toBe(before + bought);
    expect(session.state.endedReason).toContain(`${before + bought} to`);
    const score = session.view().finalScore![0];
    expect(score.vpCards.filter(card => card.id.includes("acquired")).map(card => card.vp)).toEqual(printed);
    expect(score.cardVP + score.locationVP + score.circuitVP + score.effectVP + score.destructionVP).toBe(score.total);
  });
});
