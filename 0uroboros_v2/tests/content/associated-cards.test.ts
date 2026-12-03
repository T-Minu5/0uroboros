import { describe, expect, it } from 'vitest';
import { compileContent, normalizeDocument, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import authored from '../../content/authored-content.json';
import { associatedCardFamily, associatedIdsFromCard } from '../../src/associatedCards';

const content = compileContent(normalizeDocument((authored as { document: ContentDocument }).document));
const catalog = content.cards;
const byId = (id: string) => {
  const card = catalog.find(entry => (entry.definitionId ?? entry.id) === id);
  if (!card) throw new Error(`Missing ${id}`);
  return card;
};

describe('associated cards', () => {
  it('lists Entropic Infantry with Alpha / Bravo / Charlie', () => {
    const family = associatedCardFamily(byId('card-ofxi9tfh'), catalog);
    expect(family.cards.map(card => card.definitionId ?? card.id)).toEqual([
      'card-ofxi9tfh',
      'card-uaj2a23p',
      'card-wwvja4dh',
      'card-y2q9a5mt',
    ]);
    expect(family.selectedIndex).toBe(0);
  });

  it('opens Alpha Team inside the Entropic family with Alpha selected', () => {
    const family = associatedCardFamily(byId('card-uaj2a23p'), catalog);
    expect(family.cards.map(card => card.definitionId ?? card.id)).toEqual([
      'card-ofxi9tfh',
      'card-uaj2a23p',
      'card-wwvja4dh',
      'card-y2q9a5mt',
    ]);
    expect(family.selectedIndex).toBe(1);
  });

  it('lists Bitten Brittin with Batz from gainCard cardIds', () => {
    const bitten = byId('card-t8s915o7');
    expect(associatedIdsFromCard(bitten)).toContain('card-v25fcky3');
    const family = associatedCardFamily(bitten, catalog);
    expect(family.cards.map(card => card.definitionId ?? card.id)).toEqual([
      'card-t8s915o7',
      'card-v25fcky3',
    ]);
  });

  it('returns a single member for ordinary cards', () => {
    const slash = catalog.find(card => card.name === 'Slash-Dot') ?? catalog.find(card => !associatedIdsFromCard(card).length)!;
    const family = associatedCardFamily(slash, catalog);
    expect(family.cards).toHaveLength(1);
    expect(family.selectedIndex).toBe(0);
  });
});
