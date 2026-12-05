import { beforeEach, describe, expect, it } from 'vitest';
import authored from '../content/authored-content.json';
import { compileContent, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { createSession, seededRandom, type DecisionRecord, type SessionConfig } from '@0uroboros/engine/runtime';
import { DEFAULT_OPPONENTS } from '@0uroboros/engine/ai/opponents';
import type { Card } from '@0uroboros/engine/game';
import { draftScore } from '@0uroboros/engine/ai/strategy';
import { TIERS, type Tier } from '@0uroboros/engine/ai/brain/skill';

const content = compileContent(structuredClone((authored as { document: ContentDocument }).document));
let serial = 0;
/** A fresh instance of a card definition with its own instance id, as the engine deals them. */
const byId = (id: string): Card => {
  const card = content.cards.find(entry => (entry.definitionId ?? entry.id) === id);
  if (!card) throw new Error(`Missing card ${id}`);
  const copy = structuredClone(card);
  return { ...copy, definitionId: copy.definitionId ?? copy.id, id: `${copy.definitionId ?? copy.id}#${++serial}` };
};
const opponent = (id: string) => DEFAULT_OPPONENTS.find(entry => entry.id === id)!;

type Session = ReturnType<typeof createSession>;
const deploy = (owner: 0 | 1, node: number, card: Card, order = 1) => ({ owner, node, card, revealed: true, order });
const finish = (session: Session) => {
  for (let guard = 0; (session.pendingCount || session.state.choice) && guard < 1000; guard++) {
    if (session.state.choice) session.choose(session.state.choice.options[0].id, session.state.choice.owner);
    else session.step();
  }
};
const decisionsOf = <K extends DecisionRecord['kind']>(session: Session, kind: K, owner = 1) => session.matchReport().decisions
  .filter((decision): decision is Extract<DecisionRecord, { kind: K }> => decision.kind === kind && 'owner' in decision && decision.owner === owner);
/** Totals are derived (destruction + reward + card VP), so a fixture VP lands in rewardVP. */
const setVP = (session: Session, seat: 0 | 1, total: number) => {
  (session as any).refreshScores();
  session.state.players[seat].rewardVP += total - session.state.players[seat].totalVP;
  (session as any).refreshScores();
};
const deploysOf = (session: Session) => decisionsOf(session, 'deploy').map(decision => ({ card: decision.card, node: decision.node }));

/** Tier under test, set per suite in `beforeEach`. */
let tier: Tier = 'intermediate';
const make = (profileId: string, seed: number, extra: Partial<SessionConfig> = {}) => {
  const bot = opponent(profileId);
  return createSession({
    seatTiers: { 1: tier },
    carryover: true,
    priorityPreference: 'higher',
    strategicMarket: true,
    evaluationContent: true,
    content,
    random: seededRandom(seed),
    aiSeats: [1],
    recordDecisions: true,
    noLocations: true,
    noCircuitRewards: true,
    midCycleDraw: false,
    seatStrategies: { 1: bot.profile },
    ...extra,
  });
};

function terminalKill(enemyVP: number, vpCard = 'card-tyhihejn') {
  const session = make('t-5', 17, { serverVP: { primary: 12, backup: 20 }, lastCycle: 14 });
  session.state.cycle = 14;
  session.state.turn = 3;
  session.state.players[1].servers = { primary: 0, backup: 300 };
  session.state.players[0].servers = { primary: 0, backup: 500 };
  session.state.players[1].wallet = 6;
  session.state.players[1].hand = [byId('veil-of-cthulhu'), byId(vpCard), byId('crypto-shyte')];
  session.state.players[0].hand = [];
  session.state.players[0].draw = [];
  session.state.players[0].discard = [];
  session.state.nodes[2].cards[0] = [deploy(0, 2, byId('card-5dex4abw'))];
  session.state.nodes[0].cards[0] = [deploy(0, 0, byId('card-eaiximbv'))];
  session.state.nodes[4].cards[0] = [deploy(0, 4, byId('card-b7tslfo7'))];
  (session as any).recalculate();
  setVP(session, 1, 30);
  setVP(session, 0, enemyVP);
  session.endTurn(0);
  return session;
}

for (const suite of TIERS) describe(`AI roadmap scenarios (${suite})`, () => {
  beforeEach(() => { tier = suite; });
  const outcome = (session: Session) => {
    const [enemy, ai] = [session.state.players[0].totalVP, session.state.players[1].totalVP];
    return ai > enemy ? 'win' : ai < enemy ? 'loss' : 'tie';
  };
  const indexOf = (session: Session, card: string) => deploysOf(session).findIndex(entry => entry.card === card);

  // Rip Pack is a 3-VP card whose paid line destroys it: +1 VP, -3 card VP. Under engine scoring the Rip-first
  // line is 48 vs 50, so the best line is the tie with Veil first (Rip Pack never reveals and keeps its VP).
  it('E1 finds the best terminal line and its predicted result matches the engine', () => {
    const session = terminalKill(50);
    expect(deploysOf(session).every(entry => entry.node !== 4)).toBe(true);
    expect(indexOf(session, 'Veil of Cthulhu')).toBeGreaterThanOrEqual(0);
    const rip = indexOf(session, 'Rip Pack');
    if (rip >= 0) expect(rip).toBeGreaterThan(indexOf(session, 'Veil of Cthulhu'));
    const plan = decisionsOf(session, 'plan')[0];
    expect(plan).toMatchObject({ method: 'brain', terminal: 'tie' });
    finish(session);
    expect(session.state.phase).toBe('gameover');
    expect(outcome(session)).toBe(plan?.terminal);
  });

  it('E1q orders a pre-kill VP reveal before the lethal Drain and wins', () => {
    const session = terminalKill(50, 'card-9sqb8wxx');
    if (tier === 'novice') {
      // revealOrder blind spot: Veil first and a tie is recorded, not failed (VALIDATION E1.4).
      expect(deploysOf(session).every(entry => entry.node !== 4)).toBe(true);
      finish(session);
      expect(session.state.phase).toBe('gameover');
      return;
    }
    expect(indexOf(session, 'Quark')).toBeLessThan(indexOf(session, 'Veil of Cthulhu'));
    const plan = decisionsOf(session, 'plan')[0];
    expect(plan?.terminal).toBe('win');
    finish(session);
    expect(outcome(session)).toBe('win');
  });

  it('E1b scores every kill line as a loss and keeps the smallest losing margin', () => {
    const session = terminalKill(52);
    expect(decisionsOf(session, 'plan')[0]?.terminal).toBe('loss');
    const rip = indexOf(session, 'Rip Pack');
    if (rip >= 0) expect(rip).toBeGreaterThan(indexOf(session, 'Veil of Cthulhu'));
    finish(session);
    expect(session.state.players[0].totalVP - session.state.players[1].totalVP).toBe(2);
  });

  it('O1 trashes Basic Encryption and deploys Rezz Razor on turn 1', () => {
    const session = make('strat-g', 23);
    session.state.cycle = 1;
    session.state.turn = 1;
    session.state.players[1].hand = [byId('rezz-razor'), byId('night-scythe'), byId('basic-encryption'), byId('crypto-shyte'), byId('crypto-shyte')];
    session.state.players[0].hand = [];
    session.endTurn(0);
    finish(session);

    const deploys = deploysOf(session).map(entry => entry.card);
    expect(deploys).toContain('Rezz Razor');
    expect(deploys).toContain('Night Scythe');
    expect(deploys.some(card => card === 'Crypto-Shyte')).toBe(true);
    expect(session.state.trash.some(card => (card.definitionId ?? card.id) === 'basic-encryption')).toBe(true);
    expect(decisionsOf(session, 'ai-illegal')).toHaveLength(0);
  });

  it('T1 silences the reflect host before the drain sequence', () => {
    const session = make('t-5', 31, { serverVP: { primary: 12, backup: 20 } });
    session.state.cycle = 10;
    session.state.turn = 3;
    session.state.players[0].servers = { primary: 250, backup: 1200 };
    session.state.players[1].hand = [byId('card-jr76r2hk'), byId('rezz-blade'), byId('card-y7nje0x2'), byId('crypto-shyte')];
    session.state.players[0].hand = [];
    session.state.nodes[1].cards[0] = [deploy(0, 1, byId('card-2mm5hacu'))];
    (session as any).recalculate();

    session.endTurn(0);

    const deploys = deploysOf(session);
    if (tier === 'novice') {
      // enemyCounters and revealOrder blind spots may skip Banishing or misorder; the visible kill still lands.
      expect(deploys.some(entry => entry.card === 'Spit Jackal')).toBe(true);
      expect(decisionsOf(session, 'ai-illegal')).toHaveLength(0);
      return;
    }
    expect(deploys[0]).toEqual({ card: 'Banishing-3R14N', node: 1 });
    expect(deploys.find(entry => entry.card === 'Spit Jackal')?.node).not.toBe(1);
    expect(deploys.findIndex(entry => entry.card === 'Spit Jackal')).toBeLessThan(deploys.findIndex(entry => entry.card === 'Rezz Blade'));
  });

  for (const profileId of ['strat-g', 'dv-8']) {
    it(`C1 (${profileId}) feeds the Box to Ghetto Blaster while Crypto-Echo stands`, () => {
      const session = make(profileId, 41);
      session.state.cycle = 8;
      session.state.turn = 2;
      session.state.players[0].hand = [];
      const echo = byId('card-aro3pgdc');
      session.state.nodes[0].cards[1] = [deploy(1, 0, echo)];
      const box = byId('card-4ozi9vtu');
      session.state.players[1].hand = [box, byId('jinx-001'), byId('card-jr76r2hk')];
      session.state.players[1].wallet = 0;
      (session as any).recalculate();

      session.endTurn(0);
      const deploys = deploysOf(session).map(entry => entry.card);
      const blaster = deploys.indexOf('Ghetto Blaster');
      expect(blaster).toBeGreaterThanOrEqual(0);
      expect(deploys[blaster + 1]).toBe('Schrödinger Box');
      expect(decisionsOf(session, 'combo').at(-1)?.realized.feeds).toBeGreaterThan(0);

      finish(session);
      // Blaster pays +3 Crypto on its destroy and Echo pays +2 when the Box goes.
      expect(session.state.players[1].wallet).toBeGreaterThanOrEqual(5);
      expect(session.state.nodes.flatMap(node => node.cards[1]).some(entry => entry.card.id === box.id)).toBe(false);
      expect(session.state.nodes[0].cards[1].some(entry => entry.card.id === echo.id)).toBe(true);
    });
  }

  for (const profileId of ['t-5', 'last-2go']) {
    it(`C2 (${profileId}) places both Batz at Bitten Brittin's Node`, () => {
      let hits = 0;
      const seeds = [51, 52, 53, 54, 55, 56, 57, 58, 59, 60];
      for (const seed of seeds) {
        const session = make(profileId, seed);
        session.state.cycle = 6;
        session.state.turn = 2;
        session.state.players[0].hand = [];
        session.state.nodes[2].cards[1] = [deploy(1, 2, byId('card-t8s915o7'))];
        session.state.players[1].hand = [byId('card-v25fcky3'), byId('card-v25fcky3')];
        (session as any).recalculate();
        session.endTurn(0);
        const batz = deploysOf(session).filter(entry => entry.card === 'Batz');
        if (batz.length === 2 && batz.every(entry => entry.node === 2)) hits++;
        expect(decisionsOf(session, 'ai-illegal')).toHaveLength(0);
      }
      // createdCards blind spot: Novice may split the Batz, recorded, not failed (VALIDATION C2.3).
      if (tier !== 'novice') expect(hits / seeds.length).toBeGreaterThanOrEqual(0.9);
    });
  }

  it('C3 draft scoring rewards a Runtime Hack completion', () => {
    const t5 = opponent('t-5');
    const rezzBlade = byId('rezz-blade');
    const base = { cycle: 6, finalCycle: 14, ownServers: 2800, ownServersMax: 2800, enemyServers: 2800, enemyServersMax: 2800, runtimeHacks: content.runtimeHacks };
    const scoreWithHack = draftScore(rezzBlade, t5.profile, { ...base, owned: [byId('rezz-razor')] });
    const scoreWithoutHack = draftScore(rezzBlade, t5.profile, { ...base, owned: [] });
    expect(scoreWithHack).toBeGreaterThan(scoreWithoutHack);
  });

  it('C3 deploys Rezz Razor and Rezz Blade together so the hack completes', () => {
    const session = make('t-5', 61);
    session.state.cycle = 6;
    session.state.turn = 3;
    session.state.players[0].hand = [];
    session.state.players[1].hand = [byId('rezz-razor'), byId('rezz-blade')];
    session.endTurn(0);
    const deploys = deploysOf(session);
    const razor = deploys.find(entry => entry.card === 'Rezz Razor');
    const blade = deploys.find(entry => entry.card === 'Rezz Blade');
    expect(razor?.node).toBeDefined();
    expect(blade?.node).toBeDefined();
    if (tier === 'novice') return;
    expect(blade?.node).toBe(razor?.node);
    expect(decisionsOf(session, 'combo').at(-1)?.realized.completes).toBe(1);
  });
});
