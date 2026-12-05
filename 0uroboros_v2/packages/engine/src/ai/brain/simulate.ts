import type { Card, Servers } from '../../game';
import type { CardIf } from '../../effects/cardIfs';
import type { EffectStep } from '../../effects/types';
import { cardSteps, ifMatchRate, matchesWhenPlayed, optionalWorth, optionValue, type StrategyContext, type StrategyProfile } from '../strategy';
import type { BotObservation } from './observe';
import { boardKeepValue, destroyPayouts, destroysNextOwn, reflectPercent, whenPlayedHosts } from './valuation';

export type DrainHit = { amount: number; slot: 'auto' | 'primary' | 'backup' | 'both' };

/** One of this seat's reveals this turn, in the order it is planned. */
export type SimEvent =
  | { kind: 'place'; id: string; card: Card; node: number }
  | { kind: 'activate'; id: string; card: Card; node: number; hits: readonly DrainHit[] };

export type SimResult = {
  score: number;
  /** Set when the turn ends the game: a last-Server kill on either side. */
  terminal: 'win' | 'loss' | 'tie' | null;
  kills: number;
  dealt: number;
  reflected: number;
  vp: number;
  /** Events after the game ended; they never resolve. */
  wasted: number;
};

export type SimSetup = {
  observation: BotObservation;
  profile: StrategyProfile;
  context: StrategyContext;
};

const TERMINAL = 1000;
const MAX_DEPTH = 6;

export function drainHitsOf(steps: readonly EffectStep[] | undefined): DrainHit[] {
  return (steps ?? []).flatMap(step => {
    const target = step.target;
    if (step.action !== 'damageServer' || target?.type !== 'server' || target.who !== 'opponent') return [];
    const slot = target.server === 'primary' || target.server === 'backup' || target.server === 'both' ? target.server : 'auto';
    return [{ amount: step.amount ?? 0, slot }];
  });
}

/** Auto Drain hits the Primary while it stands; excess is not carried into the Backup. */
function drainServers(servers: Servers, amount: number, slot: 'auto' | 'primary' | 'backup'): { servers: Servers; destroyed: keyof Servers | null; dealt: number } {
  const next = { ...servers };
  const chosen: keyof Servers = slot === 'auto' ? (next.primary > 0 ? 'primary' : 'backup') : slot;
  if (next[chosen] <= 0 || amount <= 0) return { servers: next, destroyed: null, dealt: 0 };
  const dealt = Math.min(next[chosen], amount);
  next[chosen] -= dealt;
  return { servers: next, destroyed: next[chosen] === 0 ? chosen : null, dealt };
}

const alive = (servers: Servers) => servers.primary > 0 || servers.backup > 0;

type Host = { card: Card; node: number };

/** Simulates this seat's reveals in order (Level A: own reveals only, enemy face-down cards are not guessed). */
export function simulateTurn(setup: SimSetup, events: readonly SimEvent[], options: { partial?: boolean } = {}): SimResult {
  const { observation, profile, context } = setup;
  const w = profile.weights;
  const reward = observation.rules.serverVP;
  const silenced = new Set(observation.silencedCardIds);
  let enemy = { ...observation.them.servers };
  let mine = { ...observation.me.servers };
  let myVP = observation.me.totalVP, theirVP = observation.them.totalVP;
  let wallet = observation.me.wallet;
  let kills = 0, dealt = 0, reflected = 0, value = 0, wasted = 0;
  let terminal: SimResult['terminal'] = null;

  const reflectors = observation.nodes.flatMap((state, node) => state.cards[1]
    .filter(entry => entry.revealed && !silenced.has(entry.card.id))
    .map(entry => ({ node, pct: reflectPercent(entry.card as Card) }))
    .filter(entry => entry.pct > 0));
  const hosts: Host[] = observation.nodes.flatMap((state, node) => state.cards[0]
    .filter(entry => entry.revealed)
    .map(entry => ({ card: entry.card as Card, node })));
  const revealedAt = observation.nodes.map(state => state.cards[0].some(entry => entry.revealed) || state.cards[1].some(entry => entry.revealed));
  const enemyFaceDown = observation.nodes.map(state => state.cards[1].some(entry => !entry.revealed));
  const pending: { then: EffectStep[] }[] = [];

  const endCheck = () => {
    if (terminal) return;
    if (!alive(enemy) || !alive(mine)) terminal = myVP > theirVP ? 'win' : myVP < theirVP ? 'loss' : 'tie';
  };

  const drain = (hits: readonly DrainHit[]) => {
    for (const hit of hits) {
      for (const slot of hit.slot === 'both' ? (['primary', 'backup'] as const) : [hit.slot]) {
        if (terminal) return;
        const result = drainServers(enemy, hit.amount, slot);
        enemy = result.servers;
        dealt += result.dealt;
        if (result.destroyed) { kills++; myVP += reward[result.destroyed]; }
        endCheck();
        if (terminal || !result.dealt) continue;
        // Reflect reacts to the Drain; it never resolves after the blow that ends the game.
        const pct = reflectors.reduce((sum, entry) => sum + entry.pct, 0);
        const back = Math.floor(result.dealt * Math.min(100, pct) / 100);
        if (back > 0) {
          const hurt = drainServers(mine, back, 'auto');
          mine = hurt.servers;
          reflected += hurt.dealt;
          if (hurt.destroyed) theirVP += reward[hurt.destroyed];
          endCheck();
        }
      }
    }
  };

  const resolve = (steps: readonly EffectStep[], event: SimEvent, depth = 0) => {
    if (depth > MAX_DEPTH) return;
    for (const step of steps) {
      if (terminal) return;
      const who = step.target && 'who' in step.target ? step.target.who : undefined;
      if (step.action === 'damageServer' && who === 'opponent') drain(drainHitsOf([step]));
      else if (step.action === 'gainVP' && who === 'self') myVP += step.amount ?? 0;
      else if (step.action === 'gainCrypto' && who === 'self') { wallet += step.amount ?? 0; value += w.crypto * (step.amount ?? 0); }
      else if (step.action === 'payCrypto' && who === 'self') {
        const cost = step.amount ?? 0;
        if (wallet < cost) continue;
        const { optional, then: _then, ...head } = step;
        // Same rule as the runtime's optional prompt: take it when the pay plus its follow-up is worth something.
        if (optional && optionalWorth([{ ...head, then: step.then }], profile, context, event.card) <= 0.05) continue;
        wallet -= cost;
        value += optionValue([head], profile, context);
        resolve(step.then ?? [], event, depth + 1);
        continue;
      } else if (step.action === 'silenceOngoing' && who === 'opponent') {
        for (let index = reflectors.length - 1; index >= 0; index--) if (reflectors[index].node === event.node) reflectors.splice(index, 1);
      } else if (destroysNextOwn({ onReveal: [step] } as unknown as Card)) {
        pending.push({ then: [...(step.then ?? [])] });
        continue;
      } else if ((step.action === 'destroyCard' || step.action === 'trashCard') && step.target?.type === 'card' && step.target.who === 'self' && step.target.relation === 'self') {
        destroyed(event);
      } else if (step.action === 'draw' && who === 'self') value += w.draw * (step.amount ?? 1);
      if (step.then?.length && !step.optional) resolve(step.then, event, depth + 1);
    }
  };

  // A destroyed card leaves the active zones, so its printed VP stops counting.
  const destroyed = (event: SimEvent) => {
    if (event.kind === 'place') myVP -= event.card.vp ?? 0;
    for (const host of hosts) for (const payout of destroyPayouts(host.card)) {
      value += optionValue(payout, profile, context);
      resolve(payout.filter(step => step.action === 'damageServer' || step.action === 'gainVP'), event, 1);
    }
  };

  const ifSteps = (rule: CardIf, event: SimEvent, earlierHere: boolean): EffectStep[] => {
    if (rule.kind === 'firstRevealed') {
      const first = rule.scope === 'thisNode' ? !revealedAt[event.node] && !earlierHere && !enemyFaceDown[event.node]
        : rule.scope === 'turn' ? events.indexOf(event) === 0 && !enemyFaceDown.some(Boolean)
          : events.indexOf(event) === 0;
      return first ? rule.then : rule.else ?? [];
    }
    return ifMatchRate(rule) >= 0.5 ? rule.then : rule.else ?? [];
  };

  for (const [index, event] of events.entries()) {
    if (terminal) { wasted++; continue; }
    const earlierHere = events.slice(0, index).some(entry => entry.kind === 'place' && entry.node === event.node);
    if (event.kind === 'activate') {
      drain(event.hits);
      continue;
    }
    const card = event.card;
    // Only destroy-next effects armed by earlier reveals claim this card; its own arm waits for the next one.
    const armedBefore = pending.length;
    resolve(cardSteps(card.onReveal), event);
    for (const rule of card.ifs ?? []) if (!terminal) resolve(ifSteps(rule, event, earlierHere), event);
    for (const host of hosts) {
      if (terminal) break;
      for (const trigger of whenPlayedHosts(host.card)) {
        if (!matchesWhenPlayed(trigger, card) || (trigger.scope === 'thisNode' && host.node !== event.node)) continue;
        value += optionValue(trigger.then, profile, context);
        resolve(trigger.then.filter(step => step.action === 'damageServer' || step.action === 'gainVP'), event, 1);
      }
    }
    revealedAt[event.node] = true;
    hosts.push({ card, node: event.node });
    // A pending "destroy your next card" claims this reveal after its own effects resolve.
    const claim = armedBefore ? pending.shift() : undefined;
    if (claim && !terminal) {
      value -= boardKeepValue(card, profile);
      hosts.splice(hosts.findIndex(host => host.card.id === card.id), 1);
      destroyed(event);
      value += optionValue(claim.then, profile, context);
      resolve(claim.then, event, 1);
    }
  }
  // A destroy-next with nothing left to claim waits for next turn's first card, which it will cost.
  if (!options.partial) for (const claim of pending) value -= Math.max(0, optionValue(claim.then, profile, context)) * 0.5 + 2;

  const vp = myVP - observation.me.totalVP;
  let score = value + w.drain * (dealt / 100) - w.restore * (reflected / 100) + w.vp * (vp - (theirVP - observation.them.totalVP));
  if (terminal === 'win') score += TERMINAL + 10 * (myVP - theirVP);
  else if (terminal === 'loss') score -= TERMINAL - 10 * (myVP - theirVP);
  else if (terminal === 'tie') score += TERMINAL / 5;
  return { score, terminal, kills, dealt, reflected, vp, wasted };
}

/** Level B: one seat's view of an engine fork before and after a turn, this seat first in every pair. */
export type ForkOutcome = {
  servers: [Servers, Servers];
  vp: [number, number];
  wallet: [number, number];
  hand: [number, number];
  /** Node Power, this seat first. */
  lanes: [number, number][];
  gameOver: boolean;
  /** 0 = this seat, 1 = the other, null = tie or still running. */
  winner: 0 | 1 | null;
};

const integrity = (servers: Servers) => servers.primary + servers.backup;
const lead = (lane: readonly [number, number]) => Math.sign(lane[0] - lane[1]);

/**
 * Scores a fork in Level A's units (personality weights per 100 Drain, per VP, per Crypto, per card drawn) so the
 * two levels rank plans on one scale. Before Collapse, Node leads count toward the Node VP they are on course for.
 */
export function evaluateFork(before: ForkOutcome, after: ForkOutcome, input: { profile: StrategyProfile; placed: number; nodeWinVP: number; collapsed: boolean }): number {
  const w = input.profile.weights;
  const margin = after.vp[0] - after.vp[1];
  if (after.gameOver) {
    if (after.winner === 0) return TERMINAL + 10 * margin;
    if (after.winner === 1) return -TERMINAL + 10 * margin;
    return TERMINAL / 5;
  }
  const dealt = integrity(before.servers[1]) - integrity(after.servers[1]);
  const lost = integrity(before.servers[0]) - integrity(after.servers[0]);
  const vp = (after.vp[0] - before.vp[0]) - (after.vp[1] - before.vp[1]);
  const crypto = after.wallet[0] - before.wallet[0];
  const drawn = Math.max(0, after.hand[0] - before.hand[0] + input.placed);
  const lanes = input.collapsed ? 0 : after.lanes.reduce((sum, lane, node) => sum + lead(lane) - lead(before.lanes[node] ?? [0, 0]), 0);
  return w.drain * (dealt / 100) - w.restore * (lost / 100) + w.vp * vp + w.crypto * crypto + w.draw * drawn
    + w.vp * (input.nodeWinVP + 0.5) * 0.5 * lanes;
}
