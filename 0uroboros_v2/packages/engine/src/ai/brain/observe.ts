import type { Card, PlayerId, Servers } from '../../game';
import type { SessionView } from '../../runtime';
import type { RuntimeHackDefinition } from '../../runtimeHacks';
import type { StrategyContext } from '../strategy';

/**
 * Bot-facing slice of game state. Built from `view(seat)` plus the seat's own deck contents as a multiset:
 * enough to plan legally, but never enough to peek at hidden enemy cards or deck order.
 */
export type BotObservation = {
  seat: PlayerId;
  phase: SessionView['phase'];
  cycle: number;
  turn: number;
  lastCycle: number;
  rules: {
    serverPower: Servers;
    serverVP: Servers;
  };
  openNodes: number[];
  playableNodes: number[];
  playBlockedNodes: number[];
  me: {
    hand: Card[];
    deckContents: Card[];
    discard: Card[];
    destroyed: Card[];
    bank: Card[];
    wallet: number;
    servers: Servers;
    totalVP: number;
  };
  them: {
    handSize: number;
    discard: Card[];
    destroyed: Card[];
    bank: Card[];
    wallet: number;
    servers: Servers;
    totalVP: number;
  };
  nodes: SessionView['nodes'];
  /** Revealed board cards whose Ongoing is silenced right now (either side). */
  silencedCardIds: string[];
  /** Own revealed cards that may relocate now, with their legal destination Nodes. */
  movable: Record<string, number[]>;
};

/** Build a fog-safe observation for one AI seat from its mirrored session view and its own known deck contents. */
export function createBotObservation(
  view: SessionView,
  ownDeckContents: readonly Card[],
  rules: { serverPower: Servers; serverVP: Servers },
): BotObservation {
  return {
    seat: view.seat,
    phase: view.phase,
    cycle: view.cycle,
    turn: view.turn,
    lastCycle: view.lastCycle,
    rules,
    openNodes: [...view.openNodes],
    playableNodes: [...view.playableNodes],
    playBlockedNodes: [...view.playBlockedNodes],
    me: {
      hand: view.players[0].hand as Card[],
      deckContents: [...ownDeckContents],
      discard: view.players[0].discard as Card[],
      destroyed: view.players[0].destroyed as Card[],
      bank: view.players[0].bank.map(entry => entry.card),
      wallet: view.players[0].wallet,
      servers: { ...view.players[0].servers },
      totalVP: view.players[0].totalVP,
    },
    them: {
      handSize: view.players[1].hand.length,
      discard: view.players[1].discard as Card[],
      destroyed: view.players[1].destroyed as Card[],
      bank: view.players[1].bank.map(entry => entry.card),
      wallet: view.players[1].wallet,
      servers: { ...view.players[1].servers },
      totalVP: view.players[1].totalVP,
    },
    nodes: view.nodes,
    silencedCardIds: [...(view.silencedCardIds ?? [])],
    movable: Object.fromEntries(Object.entries(view.moveDestinations ?? {}).map(([id, nodes]) => [id, [...nodes]])),
  };
}

/** What the current heuristics know from the observation: own cards plus public scoreboard state. */
export function strategyContextFromObservation(
  observation: BotObservation,
  serverMax: number,
  lookup?: (id: string) => Card | undefined,
  opponentBoughtIds?: readonly string[],
  runtimeHacks?: readonly RuntimeHackDefinition[],
): StrategyContext {
  return {
    cycle: observation.cycle,
    finalCycle: observation.lastCycle,
    owned: [...observation.me.deckContents, ...observation.me.bank],
    ownServers: observation.me.servers.primary + observation.me.servers.backup,
    ownServersMax: serverMax,
    enemyServers: observation.them.servers.primary + observation.them.servers.backup,
    enemyServersMax: serverMax,
    ...(opponentBoughtIds?.length ? { opponentBoughtIds } : {}),
    ...(lookup ? { lookup } : {}),
    ...(runtimeHacks?.length ? { runtimeHacks } : {}),
  };
}

/** Public enemy Power at a Node: revealed Power plus one point per face-down enemy card. */
export function visibleEnemyPowerFromObservation(observation: BotObservation, node: number): number {
  const state = observation.nodes[node];
  const revealed = state?.powers[1] ?? 0;
  const faceDown = (state?.cards[1] ?? []).filter(placement => !placement.revealed).length;
  return revealed + faceDown;
}
