/**
 * Rebuilds a game from its replay: the same seed, rules and seat names, then every recorded command at its recorded
 * time. AI decisions draw from the seeded random source, so the rebuilt Log matches the one the table produced.
 */
import type { PlayerId } from "@0uroboros/engine/game";
import type { CompiledContent } from "@0uroboros/engine/authoring/contentModel";
import type { StrategyProfile } from "@0uroboros/engine/ai/strategy";
import { pickOpponent } from "@0uroboros/engine/ai/opponents";
import { createSession, mergeEndGameAwards, seededRandom, type RuntimeEvent, type RuntimeSession } from "@0uroboros/engine/runtime";
import type { Command } from "@0uroboros/protocol/messages";
import type { ReplayRecord, SystemCommand } from "./store";

export type ReplayResult = { session: RuntimeSession; events: RuntimeEvent[] };

/** `strategy` overrides the profile; otherwise an `ai` table replays with the pack opponent its settings recorded. */
export function replayGame(replay: ReplayRecord, content: CompiledContent, strategy?: StrategyProfile): ReplayResult {
  const clock = { now: replay.startedAt };
  const opponent = replay.mode === "ai" ? pickOpponent(content.opponents, replay.settings.opponent) : null;
  const profile = strategy ?? opponent?.profile;
  const session = createSession({
    content, strategicMarket: true, evaluationContent: true,
    carryover: replay.settings.carryover, priorityPreference: replay.settings.priorityPreference,
    ...(replay.settings.serverVP ? { serverVP: { ...replay.settings.serverVP } } : {}),
    ...(replay.settings.serverPower ? { serverPower: { ...replay.settings.serverPower } } : {}),
    lastCycle: replay.settings.lastCycle,
    noLocations: replay.settings.noLocations,
    noCircuitRewards: replay.settings.noCircuitRewards, noTrailingRewards: replay.settings.noTrailingRewards,
    noRuntimeHacks: replay.settings.noRuntimeHacks === true,
    midCycleDraw: replay.settings.midCycleDraw,
    middleNodesOnly: replay.settings.middleNodesOnly,
    tenCardDraft: replay.settings.tenCardDraft,
    draftSeconds: replay.settings.draftSeconds > 0 ? replay.settings.draftSeconds : null,
    choiceSeconds: replay.settings.choiceSeconds,
    mostCircuitsBonusVP: 0,
    nodeWinVP: replay.settings.nodeWinVP,
    nodePowerVPTiers: replay.settings.nodePowerVPTiers ?? [],
    nodeWinMarginVP: replay.settings.nodeWinMarginVP ?? null,
    draftToDrawTop: replay.settings.draftToDrawTop,
    draftPolicy: replay.settings.draftPolicy,
    endGameAwards: mergeEndGameAwards(replay.settings.endGameAwards),
    random: seededRandom(replay.seed),
    draftRandom: seededRandom((replay.seed ^ 0x27d4eb2d) >>> 0),
    skillRandom: seededRandom((replay.seed ^ 0x5bd1e995) >>> 0),
    aiSeats: replay.aiSeats, seatNames: replay.seatNames, recordDecisions: false,
    ...(profile ? { strategy: profile } : {}),
    ...(opponent?.skill ? { skill: opponent.skill } : {}),
    now: () => clock.now,
  });
  const events: RuntimeEvent[] = [];
  const drain = () => {
    for (let guard = 0; !session.state.choice && session.pendingCount; guard++) {
      if (guard > 10_000) throw new Error("Replay resolution failed to terminate.");
      events.push(session.step()!.event);
    }
  };
  drain();
  for (const record of replay.commands) {
    clock.now = record.at;
    const event = record.command.type === "system"
      ? runSystem(session, record.command, clock.now)
      : runCommand(session, record.seat as PlayerId, record.command, clock.now);
    if (event) events.push(event);
    drain();
    if (session.state.phase === "gameover") break;
  }
  return { session, events };
}

function runCommand(session: RuntimeSession, seat: PlayerId, command: Command, now: number): RuntimeEvent | null {
  switch (command.type) {
    case "deploy": return session.deploy(command.cardId, command.node, seat);
    case "relocate": return session.relocateCard(command.cardId, command.node, seat);
    case "activate": return session.activate(command.cardId, seat);
    case "undoPlanning": return session.undoAllPlanning(seat);
    case "undoLastPlanning": return session.undoLastPlanning(seat);
    case "endTurn": return session.endTurn(seat);
    case "undoEndTurn": return session.undoEndTurn(seat);
    case "choose": return session.choose(command.selection, seat);
    case "claimCircuit": return session.claimCircuitReward(seat, now);
    case "buy": return session.buy(command.pileId, now, seat);
    case "endDraft": return session.endDraft(seat);
    case "undoEndDraft": return session.undoEndDraft(seat, now);
    case "concede": return session.resign(seat);
  }
}

function runSystem(session: RuntimeSession, command: SystemCommand, now: number): RuntimeEvent | null {
  switch (command.action) {
    case "expireDraft": return session.expireDraft(now);
    case "nextCycle": return session.nextCycle();
    case "choiceTimeout": return session.resolveChoiceTimeout();
    case "autoEndTurn": return session.endTurn(command.seat!);
    case "inactivityConcede": return session.concedeForInactivity(command.seat!);
    case "aiDraftStep": return session.opponentDraftStep(now, command.seat!);
    case "forfeit": return session.resign(command.seat!, command.reason);
    case "abandon": return session.endSessionNow();
  }
}
