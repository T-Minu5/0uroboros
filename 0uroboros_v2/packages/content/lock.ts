/**
 * The content lock: a committed fingerprint of every rule-bearing field in the authored pack. The Content Studio
 * rewrites it on each save, so author edits pass; any other change to card behaviour (an agent, a script, a merge)
 * leaves the lock stale and the content-lock test reports exactly which entries and fields moved.
 *
 * Plain erasable TypeScript with a `.ts` import so `node scripts/content-lock.ts` can load it without a build.
 */
import { packHash } from './hash.ts';

/** Presentation-only card fields; changing them never changes how a card plays. */
const PRESENTATION_FIELDS = new Set(['art', 'storyText']);
const LOCKED_COLLECTIONS = ['cards', 'locations', 'circuitRewards', 'mods', 'runtimeHacks'] as const;

type Entry = Record<string, unknown>;

export type ContentLock = {
  schema: 1;
  /** Field hashes per locked entry, keyed `collection/id`. */
  entries: Record<string, Record<string, string>>;
  /** Active starting deck id and its card counts. */
  startingDeck: string;
};

export type LockChange = { key: string; change: 'added' | 'removed' | 'changed'; fields?: string[] };

const byKey = <T>(pairs: [string, T][]) => pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

function fieldHashes(collection: string, entry: Entry): Record<string, string> {
  const fields = Object.entries(entry).filter(([field, value]) =>
    value !== undefined && !(collection === 'cards' && PRESENTATION_FIELDS.has(field)));
  return Object.fromEntries(byKey(fields.map(([field, value]) => [field, packHash(value)])));
}

function startingDeckOf(document: Entry) {
  const decks = Array.isArray(document.startingDecks) ? document.startingDecks as Entry[] : [];
  const active = decks.find(deck => deck.id === document.activeStartingDeckId);
  return { id: document.activeStartingDeckId ?? null, cards: active?.cards ?? document.startingDeck ?? null };
}

export function buildContentLock(document: unknown): ContentLock {
  const doc = (document && typeof document === 'object' ? document : {}) as Entry;
  const entries: [string, Record<string, string>][] = [];
  for (const collection of LOCKED_COLLECTIONS) {
    const list = doc[collection];
    if (!Array.isArray(list)) continue;
    list.forEach((raw, index) => {
      const entry = (raw && typeof raw === 'object' ? raw : {}) as Entry;
      entries.push([`${collection}/${typeof entry.id === 'string' ? entry.id : `#${index}`}`, fieldHashes(collection, entry)]);
    });
  }
  return { schema: 1, entries: Object.fromEntries(byKey(entries)), startingDeck: packHash(startingDeckOf(doc)) };
}

/** Entries that differ between a committed lock and the current document, naming the fields that moved. */
export function diffContentLock(lock: ContentLock, document: unknown): LockChange[] {
  const current = buildContentLock(document);
  const changes: LockChange[] = [];
  for (const key of new Set([...Object.keys(lock.entries ?? {}), ...Object.keys(current.entries)])) {
    const before = lock.entries?.[key], after = current.entries[key];
    if (!before) { changes.push({ key, change: 'added' }); continue; }
    if (!after) { changes.push({ key, change: 'removed' }); continue; }
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(field => before[field] !== after[field]).sort();
    if (fields.length) changes.push({ key, change: 'changed', fields });
  }
  if (lock.startingDeck !== current.startingDeck) changes.push({ key: 'startingDeck', change: 'changed' });
  return changes.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

export const serializeContentLock = (lock: ContentLock) => `${JSON.stringify(lock, null, 2)}\n`;

export function describeLockChanges(changes: readonly LockChange[]): string {
  return changes.map(change => `  ${change.change.padEnd(7)} ${change.key}${change.fields ? ` (${change.fields.join(', ')})` : ''}`).join('\n');
}
