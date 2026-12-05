import { describe, expect, it } from 'vitest';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import { starterCards, type Card } from '@0uroboros/engine/game';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });

function make() {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(17), aiSeats: [1], midCycleDraw: false, noLocations: true, noCircuitRewards: true, recordDecisions: true,
  });
  game.state.phase = 'runtime';
  game.state.turn = 2;
  const host = { card: pad('host'), owner: 1 as const, node: 0, order: 1, revealed: true };
  game.state.nodes[0].cards[1].push(host);
  return { game, host };
}

function flush(game: RuntimeSession) {
  for (let n = 0; game.pendingCount && n < 20; n++) game.step();
}

describe('AI choice legality and deterministic fallbacks', () => {
  it('validates aiPick output and falls back to the first legal option on failure', () => {
    const { game, host } = make();
    const event = (game as any).event.bind(game) as (kind: string, text: string, detail?: object) => unknown;
    let picked: string[] | null = null;
    (game as any).openChoice(host, {
      prompt: 'Pick one',
      options: [{ id: 'good', label: 'Good' }, { id: 'bad', label: 'Bad', disabled: true }],
      aiPick: () => ({ ids: ['bad'], method: 'brain' }),
      resolve: (ids: string[]) => { picked = ids; return event('choice', 'resolved', { owner: 1 }); },
    });
    flush(game);
    expect(picked).toEqual(['good']);
    expect(game.matchReport().decisions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'ai-illegal', owner: 1, attempted: ['bad'] }),
      expect.objectContaining({ kind: 'choice', owner: 1, picked: ['Good'], method: 'fallback-first' }),
    ]));
  });

  it('uses the deterministic first-legal fallback when a choice has no aiPick', () => {
    const { game, host } = make();
    const event = (game as any).event.bind(game) as (kind: string, text: string, detail?: object) => unknown;
    let picked: string[] | null = null;
    (game as any).openChoice(host, {
      prompt: 'Pick one',
      options: [{ id: 'alpha', label: 'Alpha' }, { id: 'beta', label: 'Beta' }],
      resolve: (ids: string[]) => { picked = ids; return event('choice', 'resolved', { owner: 1 }); },
    });
    flush(game);
    expect(picked).toEqual(['alpha']);
    expect(game.matchReport().decisions).toContainEqual(expect.objectContaining({
      kind: 'choice', owner: 1, picked: ['Alpha'], method: 'fallback-first',
    }));
    expect(game.matchReport().decisions.some(entry => entry.kind === 'choice' && entry.method === 'random')).toBe(false);
  });
});
