import { describe, expect, it } from 'vitest';
import { createSession, seededRandom, type SessionConfig } from '@0uroboros/engine/runtime';
import { createBotObservation } from '@0uroboros/engine/ai/brain/observe';

const make = (seed = 17, extra: Partial<SessionConfig> = {}) => createSession({
  carryover: true,
  priorityPreference: 'higher',
  random: seededRandom(seed),
  aiSeats: [1],
  midCycleDraw: false,
  noLocations: true,
  noCircuitRewards: true,
  recordDecisions: true,
  ...extra,
});

describe('Bot observation boundary', () => {
  it('exposes only enemy hand size, not enemy hand identities', () => {
    const session = make();
    const hiddenCount = (session as any).state.players[0].hand.length;
    const observation = createBotObservation(session.view(1), (session as any).deckList(1), {
      serverPower: { primary: 1600, backup: 1200 },
      serverVP: { primary: 12, backup: 20 },
    });

    expect(observation.them.handSize).toBe(hiddenCount);
    expect('hand' in observation.them).toBe(false);
  });

  it('keeps AI deploy decisions stable when only the hidden enemy hand changes', () => {
    const baseline = make(29);
    const mutated = make(29);
    const replacement = (mutated as any).state.players[0].hand.map((card: Record<string, unknown>, index: number) => ({
      ...card,
      id: `hidden-${index}`,
      definitionId: `hidden-${index}`,
      name: `Hidden ${index}`,
      cost: 99,
      power: 0,
    }));
    (mutated as any).state.players[0].hand = replacement;

    baseline.endTurn(0);
    mutated.endTurn(0);

    const deploys = (session: ReturnType<typeof make>) => session.matchReport().decisions
      .flatMap(decision => decision.kind === 'deploy' && decision.owner === 1 ? [{ definitionId: decision.definitionId, node: decision.node }] : []);

    expect(deploys(mutated)).toEqual(deploys(baseline));
  });
});
