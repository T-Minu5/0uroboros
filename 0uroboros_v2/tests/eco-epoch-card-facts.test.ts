import { describe, expect, it } from 'vitest';
import { CARD_TEXT_RULE, epochCardFacts } from '../server/agents/ecoStrat';

const change = (edited: string[], added: string[] = []) => ({
  at: '', afterGames: 0, fromRevision: 1, toRevision: 2, added, removed: [], edited, otherChanged: false, draftCostChanged: null,
});

describe('Eco-Strat epoch card facts', () => {
  const facts = {
    cards: [
      { id: 'card-85izaeru', name: 'Dot-Slash', pool: 'Base', type: 'Character', cost: 5, power: 2, text: 'Ongoing: When the enemy draws a card, +1 Card.', effects: { triggers: [] } },
      { id: 'holly-hedge', name: 'Holly Hedge', pool: 'Base', type: 'Character', cost: 7, power: 3, text: '+1 Crypto every time your enemy draws a card.' },
      { id: 'jab', name: 'Jab', pool: 'Base', type: 'Character', cost: 2, power: 1, text: 'Drain 100.' },
    ],
  };

  it('gives every added or edited card its real text and effects', () => {
    const out = epochCardFacts(facts, [change(['Dot-Slash']), null, change([], ['Holly Hedge'])]);
    expect(out.changed.map(card => card.name)).toEqual(['Dot-Slash', 'Holly Hedge']);
    expect(out.changed[0]).toMatchObject({ text: 'Ongoing: When the enemy draws a card, +1 Card.', effects: { triggers: [] } });
  });

  it('lists the whole pool with text so proposals can name a card that fits', () => {
    const out = epochCardFacts(facts, []);
    expect(out.changed).toEqual([]);
    expect(out.pool.find(card => card.name === 'Jab')?.text).toBe('Drain 100.');
  });

  it('tells the model not to read abilities from card names', () => {
    expect(CARD_TEXT_RULE).toMatch(/names do not describe/i);
  });
});
