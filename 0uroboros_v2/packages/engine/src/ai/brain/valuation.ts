import type { Card } from '../../game';
import type { CardTrigger } from '../../effects/triggers';
import type { EffectStep } from '../../effects/types';
import type { RuntimeHackDefinition } from '../../runtimeHacks';
import { cardSteps, matchesWhenPlayed, type StrategyProfile } from '../strategy';

export type ComboKind = 'hosts' | 'feeds' | 'completes';
export type ComboTally = Record<ComboKind, number>;
export type ComboEdge = { kind: ComboKind; from: string; to: string; hack?: string; /** Feeds: every payoff host the destroy could pay. */ hosts?: string[] };

type WhenPlayed = Extract<CardTrigger, { kind: 'whenPlayed' }>;
type BoardCard = { card: Card; node: number };
type PlacedCard = { card: Card; node: number };

export const emptyTally = (): ComboTally => ({ hosts: 0, feeds: 0, completes: 0 });
export const definitionOf = (card: Card) => card.definitionId ?? card.id;

/** Own whenPlayed Ongoings the card hosts (the enemy's plays do not pay this seat). */
export const whenPlayedHosts = (card: Card): WhenPlayed[] =>
  (card.triggers ?? []).filter((trigger): trigger is WhenPlayed => trigger.kind === 'whenPlayed' && trigger.actor !== 'opponent');

/** `when anyCardDestroyed` Ongoings: they pay whenever a card is destroyed while the host stands. */
export const destroyPayouts = (card: Card): EffectStep[][] =>
  (card.triggers ?? []).flatMap(trigger => trigger.kind === 'when' && trigger.event === 'anyCardDestroyed' ? [trigger.then] : []);

/** The step that destroys the seat's next own reveal (Ghetto Blaster), if the card has one. */
export const destroysNextOwn = (card: Card): EffectStep | null =>
  cardSteps(card.onReveal).find(step => (step.action === 'destroyCard' || step.action === 'trashCard')
    && step.target?.type === 'card' && step.target.who === 'self' && step.target.relation === 'next') ?? null;

export const silencesEnemy = (card: Card) =>
  cardSteps(card.onReveal).some(step => step.action === 'silenceOngoing' && step.target?.type === 'card' && step.target.who === 'opponent');

/** Expected Drain reflect percent a revealed card hosts (random rolls use the midpoint). */
export const reflectPercent = (card: Card): number =>
  (card.triggers ?? []).reduce((sum, trigger) => trigger.kind === 'reflectDrain' ? sum + (trigger.random ? 30 : trigger.percent) : sum, 0);

/** What losing this card from the board costs: its Power plus any Ongoing it was hosting. */
export function boardKeepValue(card: Card, profile: StrategyProfile): number {
  const ongoing = (card.triggers?.length ?? 0) + (card.recurring?.length ?? 0);
  return Math.max(0, card.power ?? 0) * profile.weights.power + ongoing * 2;
}

/**
 * Combos the seat can make this turn: each edge has at least one half in hand, the other half in hand or already
 * standing on the seat's side of the board, and room to play it. `slots[node]` is the seat's free deploy slots at
 * each Node this turn (0 when closed or blocked); without it room is not checked.
 */
export function availableCombos(
  hand: readonly Card[],
  board: readonly BoardCard[],
  hacks: readonly RuntimeHackDefinition[] = [],
  slots?: readonly number[],
  /** Whether a hand card would be deployed at all (plain coins stay for the Draft), so it can serve as a feed target. */
  deploys?: (card: Card) => boolean,
): ComboEdge[] {
  const edges: ComboEdge[] = [];
  const room = (node: number, count: number) => !slots || (slots[node] ?? 0) >= count;
  const anyRoom = (count: number) => !slots || slots.some(free => free >= count);
  const hostNode = new Map(board.map(entry => [entry.card.id, entry.node]));
  const hosts = [...hand, ...board.map(entry => entry.card)];
  const handIdsSet = new Set(hand.map(card => card.id));
  for (const payoff of hand) {
    if (deploys && !deploys(payoff)) continue;
    for (const host of hosts) {
      if (host.id === payoff.id) continue;
      const trigger = whenPlayedHosts(host).find(entry => matchesWhenPlayed(entry, payoff));
      if (!trigger) continue;
      // Two hand cards that host each other make one combo: only one can reveal first.
      if (handIdsSet.has(host.id) && edges.some(edge => edge.kind === 'hosts' && edge.from === payoff.id && edge.to === host.id)) continue;
      const standing = hostNode.get(host.id);
      const fits = trigger.scope === 'cycle' ? anyRoom(1) : standing !== undefined ? room(standing, 1) : anyRoom(2);
      if (fits) edges.push({ kind: 'hosts', from: host.id, to: payoff.id });
    }
  }
  const freeTotal = slots ? slots.reduce((sum, free) => sum + Math.max(0, free), 0) : Infinity;
  for (const source of hand) {
    if (!destroysNextOwn(source) || freeTotal < 2) continue;
    const targets = hand.filter(card => card.id !== source.id && (!deploys || deploys(card)));
    // One feed per destroy-next source: any live payoff host pays on the same destroy.
    const payoffs = hosts.filter(host => host.id !== source.id && destroyPayouts(host).length && targets.some(target => target.id !== host.id));
    if (payoffs.length) edges.push({ kind: 'feeds', from: source.id, to: payoffs[0].id, hosts: payoffs.map(host => host.id) });
  }
  const handIds = new Set(hand.map(definitionOf));
  const boardIds = new Set(board.map(entry => definitionOf(entry.card)));
  for (const hack of hacks) {
    const inHand = hack.cards.filter(id => handIds.has(id));
    if (!inHand.length) continue;
    const covered = hack.window === 'turn' ? inHand.length === hack.cards.length : hack.cards.every(id => handIds.has(id) || boardIds.has(id));
    const needed = hack.cards.filter(id => !boardIds.has(id)).length;
    const anchors = board.filter(entry => hack.cards.includes(definitionOf(entry.card))).map(entry => entry.node);
    const fits = hack.window !== 'locationCycle' ? anyRoom(1) : anchors.length ? anchors.some(node => room(node, needed)) : anyRoom(needed);
    if (covered && fits) edges.push({ kind: 'completes', from: hack.cards[0], to: hack.cards[hack.cards.length - 1], hack: hack.id });
  }
  return edges;
}

/** Why an available edge was not realized; short labels for decision logs and replay review. */
export type ComboMiss = { kind: ComboKind; from: string; to: string; reason: string };

/** How many of the available edges this ordered placement list realizes, and why the rest were missed. */
export function realizedCombos(
  edges: readonly ComboEdge[],
  placed: readonly PlacedCard[],
  board: readonly BoardCard[],
  hacks: readonly RuntimeHackDefinition[] = [],
): { tally: ComboTally; missed: ComboMiss[]; realized: ComboEdge[] } {
  const tally = emptyTally();
  const missed: ComboMiss[] = [];
  const hit = (edge: ComboEdge) => { tally[edge.kind]++; realized.push(edge); };
  const realized: ComboEdge[] = [];
  const at = new Map(placed.map((entry, index) => [entry.card.id, { ...entry, index }]));
  const standing = new Map(board.map(entry => [entry.card.id, entry]));
  const placedIndex = (entry: unknown) => (entry as { index?: number }).index;
  const miss = (edge: ComboEdge, reason: string) => { missed.push({ kind: edge.kind, from: edge.from, to: edge.to, reason }); };
  for (const edge of edges) {
    if (edge.kind === 'hosts') {
      const payoff = at.get(edge.to);
      if (!payoff) { miss(edge, 'payoff held'); continue; }
      const host = standing.get(edge.from) ?? at.get(edge.from);
      if (!host) { miss(edge, 'host held'); continue; }
      const hostIndex = placedIndex(host);
      if (hostIndex !== undefined && hostIndex > payoff.index) { miss(edge, 'host after payoff'); continue; }
      const trigger = whenPlayedHosts(host.card).find(entry => matchesWhenPlayed(entry, payoff.card));
      if (trigger && (trigger.scope === 'cycle' || host.node === payoff.node)) hit(edge);
      else miss(edge, `other Node: host ${host.node + 1}, payoff ${payoff.node + 1}`);
    } else if (edge.kind === 'feeds') {
      const source = at.get(edge.from);
      if (!source) { miss(edge, 'source held'); continue; }
      const target = placed[source.index + 1];
      if (!target) { miss(edge, 'nothing after source'); continue; }
      const live = (edge.hosts ?? [edge.to]).filter(id => id !== target.card.id).some(id => {
        if (standing.has(id)) return true;
        const index = at.get(id)?.index;
        return index !== undefined && index <= source.index + 1;
      });
      if (live) hit(edge);
      else miss(edge, (edge.hosts ?? [edge.to]).includes(target.card.id) ? 'ate the host' : (edge.hosts ?? [edge.to]).some(id => at.has(id)) ? 'host after destroy' : 'host held');
    } else {
      const hack = hacks.find(entry => entry.id === edge.hack);
      if (!hack) continue;
      const nodesFor = (id: string) => [
        ...placed.filter(entry => definitionOf(entry.card) === id).map(entry => entry.node),
        ...(hack.window === 'turn' ? [] : board.filter(entry => definitionOf(entry.card) === id).map(entry => entry.node)),
      ];
      const nodes = hack.cards.map(nodesFor);
      if (nodes.some(list => !list.length)) { miss(edge, 'member held'); continue; }
      if (hack.window === 'locationCycle' && !nodes[0].some(node => nodes.every(list => list.includes(node)))) { miss(edge, 'other Node'); continue; }
      hit(edge);
    }
  }
  return { tally, missed, realized };
}

/** Stable key for one edge within a game (card instance ids, or the hack id for completes). */
export const edgeKey = (edge: ComboEdge) => edge.kind === 'completes' ? `completes:${edge.hack}` : edge.kind === 'feeds' ? `feeds:${edge.from}` : `${edge.kind}:${edge.from}>${edge.to}`;

export function tallyEdges(edges: readonly ComboEdge[]): ComboTally {
  const tally = emptyTally();
  for (const edge of edges) tally[edge.kind]++;
  return tally;
}
