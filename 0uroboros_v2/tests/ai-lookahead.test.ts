import { describe, expect, it } from 'vitest';
import authored from '../content/authored-content.json';
import settings from '../ai-agents/settings.json';
import { compileContent, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import { DEFAULT_OPPONENTS } from '@0uroboros/engine/ai/opponents';
import { sanitizeSelfPlayRules } from '@0uroboros/engine/ai/selfPlay';
import { hiddenPool, sampleHidden } from '@0uroboros/engine/ai/brain/opponentModel';
import type { Card } from '@0uroboros/engine/game';

const content = compileContent(structuredClone((authored as { document: ContentDocument }).document));
const rules = sanitizeSelfPlayRules((settings as { leagueRules: unknown }).leagueRules as never);

/** Private planner entry points the tests drive directly. */
type Internals = {
  planAiTurn(owner: number): { steps: { kind: string; cardId: string; node: number }[] };
  expertPlan(owner: number): { steps: { kind: string; cardId: string; node: number }[] };
  forkScore(owner: number, plan: unknown, pool: readonly Card[], seed: number): number;
  hiddenPoolFor(owner: number): Card[];
  turnCommitted: number[];
  decisions: { kind: string }[];
  config: Record<string, unknown>;
};
const internals = (session: RuntimeSession) => session as unknown as Internals;

const league = (seed: number, a: number, b: number) => createSession({
  serverVP: { ...rules.serverVP }, serverPower: { ...rules.serverPower }, lastCycle: rules.lastCycle,
  noLocations: rules.noLocations, noCircuitRewards: rules.noCircuitRewards, draftToDrawTop: rules.draftToDrawTop,
  nodeWinVP: rules.nodeWinVP, nodePowerVPTiers: rules.nodePowerVPTiers,
  carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true, content,
  random: seededRandom(seed), draftRandom: seededRandom(seed ^ 0x27d4eb2d), skillRandom: seededRandom(seed ^ 0x5bd1e995),
  strategy: DEFAULT_OPPONENTS[a].profile, seatStrategies: { 0: DEFAULT_OPPONENTS[a].profile, 1: DEFAULT_OPPONENTS[b].profile },
  aiSeats: [0, 1], recordDecisions: false,
});
const resolve = (session: RuntimeSession) => { for (let guard = 0; session.pendingCount && guard < 20_000; guard++) session.advance(); };

/** Quiet Runtime planning points from a few league games, at several Cycles and every turn. */
function snapshots(): RuntimeSession[] {
  const found: RuntimeSession[] = [];
  for (const [seed, a, b] of [[101, 0, 1], [102, 2, 3], [103, 4, 0]]) {
    const session = league(seed, a, b);
    for (let cycle = 1; cycle <= 11 && session.state.phase !== 'gameover'; cycle++) {
      resolve(session);
      for (let turn = 1; turn <= 3 && session.state.phase === 'runtime'; turn++) {
        if (cycle % 3 === 2) found.push(session.fork(0, internals(session).hiddenPoolFor(0), cycle * 10 + turn));
        session.endTurn(); resolve(session);
      }
      if (session.state.phase !== 'draft') break;
      let time = 0;
      for (let beat = 0; beat < 60 && !session.state.draftEnded; beat++) { time += 1500; session.opponentDraftStep(time, 0); resolve(session); session.opponentDraftStep(time, 1); resolve(session); }
      session.nextCycle();
    }
  }
  return found;
}

/** A copy of `snapshot` whose other seat holds a different hidden hand, deck and face-down cards, ready to plan seat 0. */
function variant(snapshot: RuntimeSession, seed: number, tier: 1 | 2): RuntimeSession {
  const copy = snapshot.fork(0, internals(snapshot).hiddenPoolFor(0), seed);
  Object.assign(internals(copy).config, { skillRandom: seededRandom(77), random: seededRandom(78), recordDecisions: true, seatLookahead: { 0: tier } });
  internals(copy).turnCommitted = [];
  return copy;
}
const planOf = (plan: { steps: { kind: string; cardId: string; node: number }[] }) => plan.steps.map(step => `${step.kind}:${step.cardId}@${step.node}`).join('|');

describe('Phase 5: engine fork and Expert look-ahead', () => {
  const points = snapshots();

  it('collects quiet planning points', () => {
    expect(points.length).toBeGreaterThanOrEqual(20);
  });

  it('a fork is deterministic and leaves the source session untouched', () => {
    for (const point of points.slice(0, 8)) {
      const session = variant(point, 5, 1);
      const before = JSON.stringify(session.state);
      const plan = internals(session).planAiTurn(0);
      const pool = internals(session).hiddenPoolFor(0);
      const first = internals(session).forkScore(0, plan, pool, 1234);
      const second = internals(session).forkScore(0, plan, pool, 1234);
      expect(second).toBe(first);
      expect(JSON.stringify(session.state)).toBe(before);
      const a = session.fork(0, pool, 99), b = session.fork(0, pool, 99);
      for (const fork of [a, b]) { fork.endTurn(); resolve(fork); }
      expect(JSON.stringify(b.state)).toBe(JSON.stringify(a.state));
    }
  });

  it('determinization re-samples every hidden card of the other seat and keeps public zones', () => {
    const point = points[points.length - 1];
    const fork = point.fork(0, internals(point).hiddenPoolFor(0), 7);
    const enemy = fork.state.players[1];
    expect([...enemy.hand, ...enemy.draw].every(card => card.id.startsWith('1:fork-'))).toBe(true);
    expect(fork.state.players[1].discard.map(card => card.id)).toEqual(point.state.players[1].discard.map(card => card.id));
    expect(fork.state.players[0].hand.map(card => card.id)).toEqual(point.state.players[0].hand.map(card => card.id));
  });

  for (const tier of [1, 2] as const) {
    it(`H1 fog: ${tier === 2 ? 'Expert' : 'Intermediate'} plans the same turn whatever the other seat hides`, () => {
      let compared = 0, looked = 0;
      for (const point of points) {
        const [a, b] = [variant(point, 1, tier), variant(point, 2, tier)];
        const hidden = (session: RuntimeSession) => [...session.state.players[1].hand, ...session.state.players[1].draw].map(card => card.definitionId).join(',');
        if (hidden(a) === hidden(b)) continue;
        const plan = tier === 2 ? 'expertPlan' : 'planAiTurn';
        expect(planOf(internals(b)[plan](0))).toBe(planOf(internals(a)[plan](0)));
        const records = (session: RuntimeSession) => JSON.stringify(internals(session).decisions.filter(entry => entry.kind === 'lookahead').map(({ ms: _ms, ...rest }: any) => rest));
        expect(records(b)).toBe(records(a));
        if (records(a) !== '[]') looked++;
        compared++;
      }
      expect(compared).toBeGreaterThanOrEqual(15);
      if (tier === 2) expect(looked).toBeGreaterThan(0);
    }, 60_000);
  }

  it('the opponent model keeps owned cards that are out of sight and pads short pools', () => {
    const card = (id: string) => ({ id, definitionId: id, name: id, type: 'Crypto', cost: 0, power: 0 } as unknown as Card);
    const pool = hiddenPool({ starting: [card('a'), card('a'), card('b')], bought: [card('c')], visible: [card('a')], removed: [card('b')] });
    expect(pool.map(entry => entry.definitionId).sort()).toEqual(['a', 'c']);
    const sample = sampleHidden(pool, [card('z')], 4, seededRandom(3));
    expect(sample).toHaveLength(4);
    expect(sample.every(entry => ['a', 'c'].includes(entry.definitionId!))).toBe(true);
  });
});
