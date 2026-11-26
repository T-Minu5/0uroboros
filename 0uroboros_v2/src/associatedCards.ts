import type { Card } from '@0uroboros/engine/game';

const defId = (card: Card) => card.definitionId ?? card.id;

/** Collect morph formIds and gainCard cardId / cardIds from a card's effect trees. */
export function associatedIdsFromCard(card: Card): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id !== 'string' || !id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.formIds)) record.formIds.forEach(add);
    add(record.cardId);
    if (Array.isArray(record.cardIds)) record.cardIds.forEach(add);
    for (const [key, field] of Object.entries(record)) {
      if (key === 'formIds' || key === 'cardId' || key === 'cardIds') continue;
      walk(field);
    }
  };
  walk({
    onReveal: card.onReveal,
    recurring: card.recurring,
    schedule: card.schedule,
    onCollapse: card.onCollapse,
    triggers: card.triggers,
    ifs: card.ifs,
  });
  return ids;
}

export type AssociatedFamily = {
  /** Host first, then associated forms / gained cards in discovery order. */
  cards: Card[];
  /** Index of the inspected member within `cards`. */
  selectedIndex: number;
};

/**
 * Resolve the morph / gainCard family for inspect UI.
 * Host → [host, ...associated]. Form → [host, ...all associated] with the form pre-selected.
 * Single-card cards return a one-member family.
 */
export function associatedCardFamily(card: Card, catalog: readonly Card[]): AssociatedFamily {
  const byId = new Map(catalog.map(entry => [defId(entry), entry]));
  const outbound = new Map<string, string[]>();
  const inbound = new Map<string, string[]>();
  for (const entry of catalog) {
    const host = defId(entry);
    const refs = associatedIdsFromCard(entry).filter(id => id !== host && byId.has(id));
    if (!refs.length) continue;
    outbound.set(host, refs);
    for (const ref of refs) {
      const hosts = inbound.get(ref) ?? [];
      hosts.push(host);
      inbound.set(ref, hosts);
    }
  }

  const resolve = (hostId: string, preferId: string): AssociatedFamily => {
    const host = byId.get(hostId);
    if (!host) return { cards: [card], selectedIndex: 0 };
    const members: Card[] = [host];
    const seen = new Set([hostId]);
    for (const id of outbound.get(hostId) ?? []) {
      if (seen.has(id)) continue;
      const member = byId.get(id);
      if (!member) continue;
      seen.add(id);
      members.push(member);
    }
    const selectedIndex = Math.max(0, members.findIndex(member => defId(member) === preferId));
    return { cards: members, selectedIndex: selectedIndex < 0 ? 0 : selectedIndex };
  };

  const id = defId(card);
  if (outbound.has(id)) return resolve(id, id);
  const hosts = inbound.get(id);
  if (hosts?.length) return resolve(hosts[0]!, id);
  return { cards: [byId.get(id) ?? card], selectedIndex: 0 };
}
