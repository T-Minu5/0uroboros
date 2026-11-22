import type { Card } from '@0uroboros/engine/game';
import type { CardFilter } from '@0uroboros/engine/effects/types';
import { matchesFilter, type SessionView } from '@0uroboros/engine/runtime';

type CardTarget = { type: 'card'; who?: string; where?: string; filter?: CardFilter };

/** Filters of every "destroy a revealed enemy card here" reveal step on `card`. */
function destroyHereFilters(card: Card): (CardFilter | undefined)[] {
  return (card.onReveal ?? []).flatMap(step => {
    if (!('action' in step) || step.action !== 'destroyCard') return [];
    const target = step.target as CardTarget | string | undefined;
    if (!target || typeof target !== 'object' || target.type !== 'card' || target.who !== 'opponent' || target.where !== 'thisNode') return [];
    return [target.filter];
  });
}

/**
 * Enemy cards a dragged card would destroy on reveal at `node` (Marlie Murder style:
 * `destroyCard` on a revealed enemy card here). Cycle Silence is not in the view, so a
 * silenced `protectDestroy` still blocks the preview.
 */
export function destroyPreviewIds(view: SessionView | null, card: Card | null, node: number | null): Set<string> {
  const ids = new Set<string>();
  if (!view || !card || node === null) return ids;
  const filters = destroyHereFilters(card);
  if (!filters.length) return ids;
  const here = view.nodes[node];
  if (!here || here.location?.passives?.immuneDestroy) return ids;
  // Revealed enemy protectDestroy hosts with their Node; scope decides which cards each one covers.
  const guards = view.nodes.flatMap((state, at) => state.location?.passives?.suppressOngoing ? [] : state.cards[1].flatMap(entry => {
    if (!entry.revealed || 'hidden' in entry.card) return [];
    const host = entry.card as Card;
    return (host.triggers ?? []).flatMap(trigger => trigger.kind === 'protectDestroy' ? [{ at, id: host.id, scope: trigger.scope ?? 'all' }] : []);
  }));
  const guarded = (target: Card) => guards.some(guard => guard.scope === 'all' || (guard.scope === 'self' ? guard.id === target.id : guard.at === node));
  for (const entry of here.cards[1]) {
    if (!entry.revealed || 'hidden' in entry.card) continue;
    const target = entry.card as Card;
    if (guarded(target)) continue;
    if (filters.some(filter => matchesFilter(target, filter, card))) ids.add(target.id);
  }
  return ids;
}
