import { canDeploy, type Card, type Servers } from '../../game';
import type { EffectStep } from '../../effects/types';
import type { RuntimeHackDefinition } from '../../runtimeHacks';
import {
  cardSteps, comboValue, cryptoPlays, deployPriority, keepValue, lanePowerSwing, locationStakes, matchesWhenPlayed, playsEarly,
  type LocationRules, type StrategyContext, type StrategyProfile,
} from '../strategy';
import { visibleEnemyPowerFromObservation, type BotObservation } from './observe';
import { drainHitsOf, simulateTurn, type DrainHit, type SimEvent, type SimResult } from './simulate';
import {
  availableCombos, boardKeepValue, definitionOf, destroysNextOwn, edgeKey, realizedCombos, reflectPercent, silencesEnemy, tallyEdges, whenPlayedHosts,
  type ComboTally,
} from './valuation';

export const LOCATION_POINT = 3;
export const LOCATION_SCORE_CAP = 45;
const SILENCE_BONUS = 42;
const HOST_BONUS = 45;
const HACK_PAIR_BONUS = 18;
const DEFAULT_BEAM = 12;
const EXHAUSTIVE_UP_TO = 5;

type OrderHint = { support: Set<string>; lethal: string | null };

function applyDrain(servers: Servers, amount: number, slot: 'auto' | 'primary' | 'backup'): { servers: Servers; destroyed: keyof Servers | null } {
  const next = { ...servers };
  const chosen: keyof Servers = slot === 'auto' ? (next.primary > 0 ? 'primary' : 'backup') : slot;
  if (next[chosen] <= 0) return { servers: next, destroyed: null };
  next[chosen] = Math.max(0, next[chosen] - amount);
  return { servers: next, destroyed: next[chosen] === 0 ? chosen : null };
}

function destructionVp(hits: readonly DrainHit[], servers: Servers, reward: Servers): number {
  let total = 0;
  let state = { ...servers };
  for (const hit of hits) {
    const slots = hit.slot === 'both' ? (['primary', 'backup'] as const) : [hit.slot];
    for (const slot of slots) {
      const result = applyDrain(state, hit.amount, slot === 'auto' ? 'auto' : slot);
      state = result.servers;
      if (result.destroyed) total += reward[result.destroyed];
    }
  }
  return total;
}

function immediateVpGain(card: Card, wallet: number): { vp: number; nextWallet: number } {
  const selfDestroys = cardSteps(card.onReveal).some(function walk(step: EffectStep): boolean {
    return ((step.action === 'destroyCard' || step.action === 'trashCard') && step.target?.type === 'card' && step.target.relation === 'self')
      || (step.then ?? []).some(walk);
  });
  // A card that destroys itself takes its printed VP out of the score.
  let vp = selfDestroys ? -(card.vp ?? 0) : 0;
  let nextWallet = wallet;
  for (const step of cardSteps(card.onReveal)) {
    if (step.action === 'gainVP' && step.target?.type === 'player' && step.target.who === 'self') vp += step.amount ?? 0;
    if (step.action === 'payCrypto' && step.target?.type === 'player' && step.target.who === 'self') {
      const cost = step.amount ?? 0;
      if (nextWallet < cost) continue;
      nextWallet -= cost;
      for (const follow of step.then ?? []) if (follow.action === 'gainVP' && follow.target?.type === 'player' && follow.target.who === 'self') vp += follow.amount ?? 0;
    }
  }
  return { vp, nextWallet };
}

/**
 * If a card's reveal destroys the enemy's final Server, pre-kill VP reveals go ahead of it and the lethal reveal
 * fires before cards that cannot matter after game end. The legacy deploy order uses this as its first sort key.
 */
export function terminalKillOrderHint(observation: BotObservation, hand: readonly Card[]): OrderHint {
  const lethal = hand.find(card => destructionVp(drainHitsOf(cardSteps(card.onReveal)), observation.them.servers, observation.rules.serverVP) > 0);
  if (!lethal) return { support: new Set(), lethal: null };
  const support = new Set<string>();
  let wallet = observation.me.wallet;
  for (const card of hand) {
    if (card.id === lethal.id) continue;
    const gain = immediateVpGain(card, wallet);
    if (gain.vp > 0) {
      support.add(card.id);
      wallet = gain.nextWallet;
    }
  }
  return { support, lethal: lethal.id };
}

export type ActivateOption = { cardId: string; card: Card; node: number; hits: readonly DrainHit[] };

export type PlannerInput = {
  observation: BotObservation;
  profile: StrategyProfile;
  context: StrategyContext;
  strategicMarket: boolean;
  /** Own slots used per Node, holograms included. */
  occupancy: readonly number[];
  /** Location wins so far, this seat first. */
  locationWins: readonly [number, number];
  /** Attack cards that bring a kill-shot Activate into reach; they deploy whatever else holds. */
  forced: ReadonlySet<string>;
  /** Kill-shot Activates the seat can pay for now. */
  activates: readonly ActivateOption[];
  hacks: readonly RuntimeHackDefinition[];
  /** Skill-tier pick among candidate Node scores (best first). */
  pickIndex: (scores: readonly number[]) => number;
  relocate?: boolean;
  beamWidth?: number;
  /** False lifts the early-turn filter that only deploys cards which take a lane (an Expert alternative). */
  selective?: boolean;
  /** Tier blind spot `revealOrder`: false keeps priority order, without ordering buckets or the reveal-order search. */
  orderSearch?: boolean;
  /** Tier look-ahead 0: false scores each card on its own, without combo partners or hosts. */
  combos?: boolean;
  /** Tier blind spot `enemyCounters`: false plans as if the other seat's reflect, protect and block were not there. */
  enemyCounters?: boolean;
  /** Tier blind spot `locations`: false values every Node as if it had no Location. */
  locations?: boolean;
  /** Tier mistake: given the number of legal Nodes, an index to place on instead of the scored pick, or null. */
  mistake?: (legal: number) => number | null;
};

const COUNTER_TRIGGERS = new Set(['reflectDrain', 'protectPower', 'protectDestroy', 'protectCrypto', 'protectDeckAccess', 'blockPlays']);

/** The observation with the other seat's revealed counter triggers removed (the `enemyCounters` blind spot). */
function withoutEnemyCounters(observation: BotObservation): BotObservation {
  return {
    ...observation,
    nodes: observation.nodes.map(state => ({
      ...state,
      cards: [state.cards[0], state.cards[1].map(entry => {
        const card = entry.card as Card;
        if (!entry.revealed || !card.triggers?.some(trigger => COUNTER_TRIGGERS.has(trigger.kind))) return entry;
        return { ...entry, card: { ...card, triggers: card.triggers.filter(trigger => !COUNTER_TRIGGERS.has(trigger.kind)) } };
      })],
    })) as BotObservation['nodes'],
  };
}

export type PlacePlan = {
  kind: 'place';
  cardId: string;
  card: Card;
  node: number;
  priority: number;
  nodeScore: number;
  locationStake: number | null;
  options: number;
};
export type PlanStep =
  | PlacePlan
  | { kind: 'activate'; cardId: string; card: Card; node: number }
  | { kind: 'relocate'; cardId: string; card: Card; from: number; node: number; gain: number };

export type RuntimePlan = {
  steps: PlanStep[];
  available: ComboTally;
  realized: ComboTally;
  /** Available edges the plan does not line up, with the reason (for logs and replay review). */
  missed: string[];
  edges: string[];
  realizedEdges: string[];
  hand: string[];
  sim: SimResult | null;
  /** The beam search changed the legacy reveal order. */
  reordered: boolean;
  holding: boolean;
};

type BoardNode = { own: number; cards: Card[]; occupancy: number; enemy: number; enemyAll: number };

const moveListeners = (observation: BotObservation) => observation.nodes.some(state => state.cards[1].some(entry => entry.revealed
  && ((entry.card as Card).triggers ?? []).some(trigger => trigger.kind === 'when' && (trigger.event === 'cardMoved' || trigger.event === 'cardMovedHere'))));

const anchorsNode = (card: Card) => (card.triggers ?? []).some(trigger =>
  (trigger.kind === 'whenPlayed' && trigger.scope === 'thisNode') || ((trigger.kind === 'protectPower' || trigger.kind === 'protectDestroy') && trigger.scope === 'thisNode')
  || trigger.kind === 'multiplyNode');

/** Whether reveal order can change this turn's outcome; otherwise the legacy order stands without a search. */
function orderSensitive(observation: BotObservation, events: readonly SimEvent[], base: SimResult): boolean {
  if (events.length < 2) return false;
  if (base.kills || base.terminal) return true;
  const boardHosts = observation.nodes.flatMap(state => state.cards[0].filter(entry => entry.revealed).map(entry => entry.card as Card));
  const enemyReflects = observation.nodes.some(state => state.cards[1].some(entry => entry.revealed && reflectPercent(entry.card as Card) > 0));
  const cards = events.filter(event => event.kind === 'place').map(event => event.card);
  return events.some(event => event.kind === 'activate') || cards.some(card =>
    destroysNextOwn(card)
    || (enemyReflects && silencesEnemy(card))
    || (card.ifs ?? []).some(rule => rule.kind === 'firstRevealed')
    || cardSteps(card.onReveal).some(step => step.action === 'payCrypto')
    || [...cards, ...boardHosts].some(host => host.id !== card.id && whenPlayedHosts(host).some(trigger => matchesWhenPlayed(trigger, card))));
}

/** Best reveal order under the Level A simulator; ties keep the earlier (legacy) order. */
function searchOrder(setup: Parameters<typeof simulateTurn>[0], events: readonly SimEvent[], width: number): { order: SimEvent[]; result: SimResult } {
  type Beam = { seq: SimEvent[]; rest: SimEvent[]; score: number };
  let beams: Beam[] = [{ seq: [], rest: [...events], score: 0 }];
  for (let depth = 0; depth < events.length; depth++) {
    const next: Beam[] = [];
    for (const beam of beams) {
      for (const [index, event] of beam.rest.entries()) {
        const seq = [...beam.seq, event];
        // A prefix's armed destroy-next is still waiting for a later card, so it is not scored as wasted yet.
        next.push({ seq, rest: beam.rest.filter((_, at) => at !== index), score: simulateTurn(setup, seq, { partial: depth < events.length - 1 }).score });
      }
    }
    beams = next.sort((a, b) => b.score - a.score).slice(0, width);
  }
  const best = beams[0];
  return { order: best.seq, result: simulateTurn(setup, best.seq) };
}

/** Plans one AI seat's Runtime turn: relocations, deploys with Nodes, kill-shot Activates, and their reveal order. */
export function planRuntimeTurn(input: PlannerInput): RuntimePlan {
  const { profile, context } = input;
  const observation = input.enemyCounters === false ? withoutEnemyCounters(input.observation) : input.observation;
  const ordering = input.orderSearch !== false;
  const comboAware = input.combos !== false;
  const turn = observation.turn;
  const hand = observation.me.hand;
  const setup = { observation, profile, context };
  const holding = Boolean(profile.holdUntilTurn && turn < profile.holdUntilTurn);
  const ownBoard = observation.nodes.flatMap((state, node) => state.cards[0].filter(entry => entry.revealed).map(entry => ({ card: entry.card as Card, node })));
  const slots = observation.nodes.map((_, node) => observation.openNodes.includes(node) && observation.playableNodes.includes(node) && !observation.playBlockedNodes.includes(node)
    ? Math.max(0, 4 - (input.occupancy[node] ?? 0)) : 0);
  const deploys = (card: Card) => input.forced.has(card.id) || cryptoPlays(card, context);
  const edges = availableCombos(hand, ownBoard, input.hacks, slots, deploys);
  const available = tallyEdges(edges);
  if (holding && !input.forced.size) return { steps: [], available, realized: { hosts: 0, feeds: 0, completes: 0 }, missed: [], edges: edges.map(edgeKey), realizedEdges: [], hand: hand.map(card => card.name), sim: null, reordered: false, holding };

  const majorityBias = Boolean(profile.holdUntilTurn);
  const board: BoardNode[] = observation.nodes.map((state, node) => ({
    own: state.powers[0],
    cards: state.cards[0].map(entry => entry.card as Card),
    occupancy: input.occupancy[node] ?? state.cards[0].length,
    enemy: majorityBias ? visibleEnemyPowerFromObservation(observation, node) : state.powers[1],
    enemyAll: visibleEnemyPowerFromObservation(observation, node),
  }));
  const stakes = new Map(observation.nodes.map((state, node) => [node, state.location && input.locations !== false ? locationStakes(state.location as LocationRules, profile, context, turn) : null]));
  const steps: PlanStep[] = [];

  if (input.relocate !== false && !holding && !moveListeners(observation)) {
    const weight = (node: number) => 1 + Math.max(0, stakes.get(node)?.stake ?? 0);
    for (const [cardId, destinations] of Object.entries(observation.movable)) {
      const from = board.findIndex((_, node) => observation.nodes[node].cards[0].some(entry => entry.card.id === cardId));
      if (from < 0) continue;
      const card = observation.nodes[from].cards[0].find(entry => entry.card.id === cardId)!.card as Card;
      if (anchorsNode(card)) continue;
      const power = Math.max(0, card.power ?? 0);
      if (!power) continue;
      let best: { node: number; gain: number } | null = null;
      for (const node of destinations) {
        if (board[node].occupancy >= 4) continue;
        const source = board[from], dest = board[node];
        const gain = ((source.own - power > source.enemy ? 1 : 0) - (source.own > source.enemy ? 1 : 0)) * weight(from)
          + ((dest.own + power > dest.enemy ? 1 : 0) - (dest.own > dest.enemy ? 1 : 0)) * weight(node);
        if (gain > 0.5 && (!best || gain > best.gain)) best = { node, gain };
      }
      if (!best) continue;
      board[from].own -= power; board[from].occupancy--; board[from].cards = board[from].cards.filter(entry => entry.id !== cardId);
      board[best.node].own += power; board[best.node].occupancy++; board[best.node].cards.push(card);
      steps.push({ kind: 'relocate', cardId, card, from, node: best.node, gain: Math.round(best.gain * 100) / 100 });
    }
  }

  const terminal = terminalKillOrderHint(observation, hand);
  const silence = new Set(hand.filter(silencesEnemy).map(card => card.id));
  // A destroy-next feed also needs a cheap card to eat: the hand card that costs least to lose from the board.
  const feedTarget = (source: string, host: string) => hand
    .filter(card => card.id !== source && card.id !== host && deploys(card))
    .sort((a, b) => boardKeepValue(a, profile) - boardKeepValue(b, profile))[0]?.id;
  const planned = comboAware ? edges : [];
  const comboCards = new Set(planned.flatMap(edge => edge.kind === 'completes'
    ? hand.filter(card => input.hacks.find(hack => hack.id === edge.hack)?.cards.includes(definitionOf(card))).map(card => card.id)
    : edge.kind === 'feeds' ? [edge.from, ...(edge.hosts ?? [edge.to]), feedTarget(edge.from, edge.to) ?? edge.from] : [edge.from, edge.to]));
  const priority = new Map(hand.map(card => [card.id, deployPriority(card, profile, context)]));
  const hosting = (card: Card) => planned.some(edge => edge.kind === 'hosts' && edge.from === card.id) ? 1 : 0;
  const orderBucket = (card: Card) => !ordering ? 0 : terminal.support.has(card.id) ? 4 : terminal.lethal === card.id ? 3 : silence.has(card.id) ? 2 : input.forced.has(card.id) ? 1 : 0;
  // Combo halves pick Nodes before filler so a host's Node still has room for its payoffs.
  const inCombo = (card: Card) => comboCards.has(card.id) ? 1 : 0;
  const sorted = [...hand].sort((a, b) => orderBucket(b) - orderBucket(a) || inCombo(b) - inCombo(a) || hosting(b) - hosting(a) || priority.get(b.id)! - priority.get(a.id)!);
  const [ownWins, enemyWins] = input.locationWins;
  const earlyTurn = input.strategicMarket && turn < 3;
  const selective = earlyTurn && input.selective !== false && profile.laneFilter !== false;
  const enemyOngoing = (node: number) => observation.nodes[node].cards[1].some(entry => entry.revealed && !!((entry.card as Card).triggers?.length || (entry.card as Card).recurring?.length));
  const hackBonus = (card: Card, allies: readonly Card[]) => {
    const id = definitionOf(card);
    const allyIds = new Set(allies.map(definitionOf));
    return input.hacks.reduce((sum, hack) => sum + (hack.cards.includes(id) && hack.cards.some(other => other !== id && allyIds.has(other)) ? HACK_PAIR_BONUS : 0), 0);
  };
  const sameNodeHack = (card: Card, allies: readonly Card[]) => {
    const id = definitionOf(card);
    const allyIds = new Set(allies.map(definitionOf));
    return input.hacks.some(hack => hack.window === 'locationCycle' && hack.cards.includes(id) && hack.cards.some(other => other !== id && allyIds.has(other)));
  };
  const hostBonus = (card: Card, allies: readonly Card[]) =>
    allies.some(host => host.id !== card.id && whenPlayedHosts(host).some(trigger => trigger.scope === 'thisNode' && matchesWhenPlayed(trigger, card))) ? HOST_BONUS : 0;
  const placed: PlacePlan[] = [];
  // Without the lane filter, the cards this turn's own-hand trash effects would take still stay in hand to be trashed.
  const handTrashes = (card: Card) => cardSteps(card.onReveal).reduce((sum, step) => sum + (step.action === 'trashCards'
    && typeof step.target === 'object' && step.target.type === 'card' && step.target.who === 'self' && step.target.where === 'hand' ? step.amount ?? 1 : 0), 0);
  const trashSlots = earlyTurn && !selective ? hand.reduce((sum, card) => sum + handTrashes(card), 0) : 0;
  const fodder = new Set(hand
    .filter(card => !handTrashes(card) && !playsEarly(card, profile, context) && !input.forced.has(card.id) && terminal.lethal !== card.id && !terminal.support.has(card.id) && !comboCards.has(card.id))
    .sort((a, b) => keepValue(a, profile, context, true) - keepValue(b, profile, context, true))
    .slice(0, trashSlots).map(card => card.id));

  for (const card of sorted) {
    const forced = input.forced.has(card.id);
    if (holding && !forced) continue;
    if (fodder.has(card.id)) continue;
    if (!forced && !cryptoPlays(card, context)) continue;
    const open = observation.openNodes.filter(node => !canDeploy(card, turn, node, board[node].occupancy, observation.playableNodes) && !observation.playBlockedNodes.includes(node));
    const locationScore = (node: number, swing: number) => {
      const read = stakes.get(node);
      return read ? Math.max(-LOCATION_SCORE_CAP, Math.min(LOCATION_SCORE_CAP, LOCATION_POINT * (swing * read.stake + read.reveal))) : 0;
    };
    const tactical = (node: number) => {
      const { own, cards: ownCards, enemy } = board[node];
      const after = own + lanePowerSwing(card, ownCards, own);
      const flips = own <= enemy && after > enemy, ties = own <= enemy && after === enemy;
      const outcome = flips ? 3 : ties ? 1.5 : own < enemy ? .7 : .25;
      const swing = flips ? 1 : ties ? .5 : own < enemy ? .15 : .05;
      let score = 20 * outcome - ownCards.length * 3 + locationScore(node, swing)
        + (comboAware ? LOCATION_POINT * comboValue(card, ownCards, own, profile) + hackBonus(card, ownCards) + hostBonus(card, ownCards) : 0);
      if (silence.has(card.id) && enemyOngoing(node)) score += SILENCE_BONUS;
      if (majorityBias) {
        const leadBefore = ownWins - enemyWins;
        if (flips) {
          const leadAfter = (ownWins + 1) - Math.max(0, enemyWins - (observation.nodes[node].winner === 1 ? 1 : 0));
          score += leadAfter > leadBefore ? 28 : leadAfter > 0 ? 18 : 10;
        } else if (ties) {
          score += leadBefore > 0 ? 8 : 4;
        } else if (own < enemy) {
          score -= 6;
        }
      }
      const read = stakes.get(node);
      const worthHolding = board[node].enemyAll > 0 || Boolean(read && (read.stake >= 0.5 || read.reveal >= 0.5));
      const takesLane = majorityBias ? flips || ties : flips && worthHolding;
      return { score, takesLane, after };
    };
    const reads = new Map(open.map(node => [node, tactical(node)]));
    const exempt = forced || terminal.lethal === card.id || terminal.support.has(card.id) || playsEarly(card, profile, context) || comboCards.has(card.id);
    // A payoff goes where its host or hack partner already stands, whatever an empty lane would score.
    const comboNodes = comboAware ? open.filter(node => hostBonus(card, board[node].cards) > 0 || sameNodeHack(card, board[node].cards)) : [];
    const candidates = comboNodes.length ? comboNodes : selective && !exempt ? open.filter(node => reads.get(node)!.takesLane) : open;
    candidates.sort((a, b) => input.strategicMarket ? reads.get(b)!.score - reads.get(a)!.score || a - b : board[a].cards.length - board[b].cards.length || a - b);
    if (!candidates.length) continue;
    const choice = input.strategicMarket ? input.pickIndex(candidates.map(candidate => reads.get(candidate)!.score)) : 0;
    const slip = input.mistake?.(open.length);
    const node = slip !== null && slip !== undefined && open[slip] !== undefined ? open[slip] : candidates[choice] ?? candidates[0];
    const read = reads.get(node)!;
    placed.push({
      kind: 'place', cardId: card.id, card, node,
      priority: Math.round(priority.get(card.id)! * 100) / 100,
      nodeScore: Math.round(read.score * 100) / 100,
      locationStake: stakes.get(node)?.stake ?? null,
      options: candidates.length,
    });
    board[node].own = read.after;
    board[node].cards.push(card);
    board[node].occupancy++;
  }

  const placeEvents: SimEvent[] = placed.map(step => ({ kind: 'place', id: step.cardId, card: step.card, node: step.node }));
  const activateEvents: SimEvent[] = [];
  for (const option of input.activates) {
    const without = simulateTurn(setup, [...activateEvents, ...placeEvents]);
    const event: SimEvent = { kind: 'activate', id: option.cardId, card: option.card, node: option.node, hits: option.hits };
    const withShot = simulateTurn(setup, [...activateEvents, event, ...placeEvents]);
    if (withShot.kills > without.kills || (withShot.terminal === 'win' && without.terminal !== 'win')) activateEvents.push(event);
  }
  const legacy = [...activateEvents, ...placeEvents];
  let order = legacy;
  let sim = legacy.length ? simulateTurn(setup, legacy) : null;
  let reordered = false;
  if (sim && ordering && orderSensitive(observation, legacy, sim)) {
    const searched = searchOrder(setup, legacy, legacy.length <= EXHAUSTIVE_UP_TO ? Number.MAX_SAFE_INTEGER : input.beamWidth ?? DEFAULT_BEAM);
    if (searched.result.score > sim.score + 1e-6) {
      order = searched.order;
      sim = searched.result;
      reordered = order.some((event, index) => event !== legacy[index]);
    }
  }
  const byId = new Map(placed.map(step => [step.cardId, step]));
  for (const event of order) {
    if (event.kind === 'activate') steps.push({ kind: 'activate', cardId: event.id, card: event.card, node: event.node });
    else steps.push(byId.get(event.id)!);
  }
  const orderedPlaced = order.filter(event => event.kind === 'place').map(event => ({ card: event.card, node: event.node }));
  const combos = realizedCombos(edges, orderedPlaced, ownBoard, input.hacks);
  const name = (id: string) => hand.find(card => card.id === id)?.name ?? ownBoard.find(entry => entry.card.id === id)?.card.name ?? id;
  const missed = combos.missed.map(entry => `${entry.kind}: ${name(entry.from)} > ${name(entry.to)} (${entry.reason})`);
  return { steps, available, realized: combos.tally, missed, edges: edges.map(edgeKey), realizedEdges: combos.realized.map(edgeKey), hand: hand.map(card => card.name), sim, reordered, holding };
}

/** Enemy Server Drain a card deals on Reveal (follow-ups of a declinable cost are not counted on). */
export const revealDrain = (card: Card): DrainHit[] =>
  cardSteps(card.onReveal).flatMap((step: EffectStep) => drainHitsOf(step.optional ? [step] : [step, ...(step.then ?? [])]));
