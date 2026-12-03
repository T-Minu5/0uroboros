import { describe, expect, it } from 'vitest';
import { compileContent, normalizeDocument, validateContent } from '@0uroboros/engine/authoring/contentModel';
import { liveDocument } from '../fixtures/liveContent';

describe('live content pack integrity', () => {
  it('validates with no errors', () => {
    expect(validateContent(normalizeDocument(liveDocument()))).toEqual([]);
  });

  it('normalizes to a fixed point, so loading the pack never rewrites card effects', () => {
    const once = normalizeDocument(liveDocument());
    const twice = normalizeDocument(structuredClone(once));
    for (const card of once.cards) expect(twice.cards.find(item => item.id === card.id), card.id).toEqual(card);
    expect(twice).toEqual(once);
  });

  it('compiles identically after a save round trip', () => {
    const document = normalizeDocument(liveDocument());
    const reloaded = normalizeDocument(JSON.parse(JSON.stringify(document)));
    expect(compileContent(reloaded)).toEqual(compileContent(document));
  });
});
