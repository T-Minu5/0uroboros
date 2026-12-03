import { compileContent, normalizeDocument, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card } from '@0uroboros/engine/game';
import authored from '../../content/authored-content.json';

/** A fresh copy of the authored pack; content tests may mutate it freely. */
export const liveDocument = (): ContentDocument => structuredClone((authored as unknown as { document: ContentDocument }).document);

/** The pack as the engine runs it. Tests under tests/content/ assert against this, never against copied card text. */
export const liveContent = compileContent(normalizeDocument(liveDocument()));

/** A fresh copy of one live card, looked up by definition id, card id or name. */
export function liveCard(key: string): Card {
  const card = liveContent.cards.find(item => item.definitionId === key || item.id === key || item.name === key);
  if (!card) throw new Error(`Card "${key}" is not in content/authored-content.json. If it was renamed or removed in Studio, update this content test.`);
  return structuredClone(card);
}

/** A neutral rules fixture: a Program with no effects. Engine-rule tests build on this, not on live cards. */
export const fixtureCard = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });
