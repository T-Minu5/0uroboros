import { describe, expect, it } from 'vitest';
import { buildContentLock, describeLockChanges, diffContentLock, type ContentLock } from '@0uroboros/content/lock';
import authored from '../content/authored-content.json';
import committedLock from '../content/content-lock.json';

const document = (authored as { document: Record<string, unknown> }).document;

describe('content lock', () => {
  it('matches the authored pack; card behaviour only changes through the Content Studio or content:approve', () => {
    const changes = diffContentLock(committedLock as ContentLock, document);
    if (changes.length) {
      throw new Error(`Card content changed outside the Content Studio:\n${describeLockChanges(changes)}\n`
        + 'Do not edit tests or content to make this pass. If the change is intended, run: npm run content:approve');
    }
  });

  it('names the exact entry and field that moved, and ignores presentation-only fields', () => {
    const edited = structuredClone(document) as { cards: Record<string, unknown>[] };
    const card = edited.cards[0];
    const base = buildContentLock(edited);
    card.power = Number(card.power ?? 0) + 1;
    card.art = 'somewhere-else.webp';
    card.storyText = 'A new story.';
    expect(diffContentLock(base, edited)).toEqual([{ key: `cards/${card.id}`, change: 'changed', fields: ['power'] }]);
  });

  it('reports added and removed entries and a switched starting deck', () => {
    const edited = structuredClone(document) as { cards: Record<string, unknown>[]; startingDecks: { id: string }[]; activeStartingDeckId: string };
    const base = buildContentLock(edited);
    const removed = edited.cards.shift()!;
    edited.cards.push({ ...removed, id: 'lock-test-new-card' });
    const other = edited.startingDecks.find(deck => deck.id !== edited.activeStartingDeckId);
    if (other) edited.activeStartingDeckId = other.id;
    const keys = diffContentLock(base, edited).map(change => `${change.change} ${change.key}`);
    expect(keys).toContain(`removed cards/${removed.id}`);
    expect(keys).toContain('added cards/lock-test-new-card');
    if (other) expect(keys).toContain('changed startingDeck');
  });
});
