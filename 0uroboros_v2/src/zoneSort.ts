import type { Card } from '@0uroboros/engine/game';

export type ZoneSort = 'name' | 'cost' | 'subtype';
export const ZONE_SORTS: readonly { id: ZoneSort; label: string }[] = [
  { id: 'name', label: 'A-Z' },
  { id: 'cost', label: 'Cost' },
  { id: 'subtype', label: 'Subtype' },
];

const byName = (a: Card, b: Card) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id);
const subtype = (card: Card) => card.cardClass ?? card.type;

/** A copy of `cards` in the chosen order; ties fall back to name, so the order never hints at a pile's sequence. */
export function sortZoneCards(cards: readonly Card[], sort: ZoneSort): Card[] {
  const compare = sort === 'cost'
    ? (a: Card, b: Card) => (a.cost ?? 0) - (b.cost ?? 0) || byName(a, b)
    : sort === 'subtype'
      ? (a: Card, b: Card) => subtype(a).localeCompare(subtype(b), undefined, { numeric: true, sensitivity: 'base' }) || byName(a, b)
      : byName;
  return [...cards].sort(compare);
}
