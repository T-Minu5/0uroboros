import { DRAFT_AVOID_ROUNDS, EVALUATION_ALL_CARDS, createStrategicMarket, draftOffer, draftSlots, type MarketPile } from "./evaluationMarket";
import {
  describeConditionPredicate, meetsLocationCondition, revealedHere, type LocationCondition,
} from "./locationConditions";
import {
  describeEventPredicate, eventAwardScope, eventOncePerSeat, matchesCardPlayFilter, matchesPlayIdentity,
  type LocationEvent, type LocationEventKind, type LocationPassives,
} from "./locationEvents";
import {
  meetsLocationWhile, revealedAtNode, revealedForOwner, whilePowerBonus, type LocationWhile,
} from "./locationWhiles";
import { unlockedRuntimeHacks, type RevealRecord, type RuntimeHackDefinition } from "./runtimeHacks";
import { EVALUATION_LOCATIONS, EVALUATION_CIRCUIT_REWARDS, NO_MANS_LAND, type LocationRewardEffect, type CircuitRewardDefinition } from "./content";
import type { CompiledContent } from './authoring/contentModel';
import {
  type Card, type CardClass, type CardType, type CardModifier, type CardDeathrattle, type PlayerId, type RandomSource, type Deployment, type Servers,
  type OpeningSchedule,
  applyServerEffect, serverMaximums, defaultServerVP, DEFAULT_LAST_CYCLE, drawCards,
  initialWeights, legalNodes, playableNodes, mirroredOpening, nodeWinner, projectedEndGameAwardVP, TRAILING_REWARDS_FROM_CYCLE, trailingPlayer,
  selectCircuitNode, revealOrder, starterEffects, canDeploy,
  shuffleCards, reshuffleDiscard, effectiveCardPower, cardPowerFloor, expandDeck, DEFAULT_STARTING_DECK, setPowerDelta, isCharacterCard,
} from "./game";
import { ACTIONS, describeCard, describeStep, describeSteps, inspectActionsFor, modBadge, optionText } from "./effects/catalog";
import { migrateEffects } from "./effects/migrate";
import { builtinMod } from "./builtinMods";
import { DECK_ENDS, filterClasses, isBuiltinModifier, isStep, type ActionId, type AnyEffect, type CardFilter, type CardWhere, type ChoiceOption as ChoiceOptionStep, type EffectStep, type InspectAction, type ModDefinition, type ModHook, type ModifierRef, type Scope, type ServerSlot, type Target, type Who } from "./effects/types";
import { isUnsilenceableWhenTrigger, MULTIPLY_MAX, MULTIPLY_MIN, REFLECT_PERCENTS, type CardTrigger, type ListenWhose, type TriggerEvent } from "./effects/triggers";
import type { CardIf } from "./effects/cardIfs";
import { formatAmount, transferFlow, transferText } from "./transferText";
import { comboValue, cryptoPlays, DEFAULT_STRATEGY, deployPriority, draftScore, effectTotal, handValue, JUNK_KEEP_VALUE, keepValue, lanePowerSwing, locationStakes, optionalWorth, optionValue, greedyDraft, planDraft, playsEarly, rewardedRemovalPicks, strategyPhase, thinningPicks, type OpponentRead, type PivotMode, type PivotStance, type StrategyContext, type StrategyProfile } from "./ai/strategy";
import { blind, nearBestIndex, tierKnobs, type Tier, type TierKnobs } from "./ai/brain/skill";
import { createBotObservation, strategyContextFromObservation, visibleEnemyPowerFromObservation } from "./ai/brain/observe";
import { planRuntimeTurn, terminalKillOrderHint, type PlanStep, type RuntimePlan } from "./ai/brain/planner";
import { hiddenPool, readOpponent, sampleHidden } from "./ai/brain/opponentModel";
import { decidePivot, PACE_WINDOW, projectRace, stanceProfile, type RaceProjection, type RaceSnapshot } from "./ai/brain/pivot";
import { evaluateFork, type ForkOutcome } from "./ai/brain/simulate";
import { TelemetryCollector, type GameTelemetry } from "./ai/telemetry";

export type SessionPhase = "runtime" | "reveal" | "collapse" | "draft" | "gameover";
export type LocationDefinition = {
  id: string;
  name: string;
  rule: string;
  reward: string;
  effects?: readonly LocationRewardEffect[];
  ongoing?: readonly LocationRewardEffect[];
  onPlay?: readonly LocationRewardEffect[];
  startTurn2?: readonly LocationRewardEffect[];
  startTurn3?: readonly LocationRewardEffect[];
  conditions?: readonly LocationCondition[];
  events?: readonly LocationEvent[];
  /** Continuous While: live Power bonus and/or effects that fire with Ongoing cadence. */
  whiles?: readonly LocationWhile[];
  passives?: LocationPassives;
};
/**
 * The last reveal position (0-based) a Location may be dealt to.
 * Standard: start of turn 2 needs the first 3 reveals, start of turn 3 the first 4.
 * Middle-three: start of turn 2 needs the first 2 opens, start of turn 3 any of the three.
 */
export const latestRevealSlot = (
  location: Pick<LocationDefinition, "startTurn2" | "startTurn3">,
  _schedule: OpeningSchedule = "standard",
) => location.startTurn2?.length ? 2 : location.startTurn3?.length ? 3 : 4;
export type SessionConfig = {
  content?: CompiledContent;
  strategicMarket?: boolean;
  evaluationContent?: boolean;
  carryover: boolean;
  priorityPreference: "higher" | "lower";
  random: RandomSource;
  /** VP for destroying an enemy Primary / Backup Server. Defaults to `defaultServerVP`. */
  serverVP?: Servers;
  /** Starting and maximum integrity for each Server. Defaults to `serverMaximums`. */
  serverPower?: Servers;
  /** Final Cycle; its Draft completes before the game ends. Defaults to 16. */
  lastCycle?: number;
  // An explicit development fixture, never described as the canonical full market.
  practiceMarket?: Card[];
  locations?: LocationDefinition[];
  /** The opponent's plan of play, written by the Strat-G agent. */
  strategy?: StrategyProfile;
  /** Per-seat overrides for self-play experiments; seats without one play `strategy`. */
  seatStrategies?: Partial<Record<PlayerId, StrategyProfile>>;
  /**
   * Difficulty tier per AI seat (SPEC Section 9), orthogonal to the profile's style. A seat without one plays the
   * untiered baseline: the Level A plan with no noise and no blind spots (tests and tools).
   */
  seatTiers?: Partial<Record<PlayerId, Tier>>;
  /** Separate RNG stream: skill variation must never perturb cards, board, Draft or effects. */
  skillRandom?: RandomSource;
  /** Separate Draft-offer RNG stream so offer comparisons preserve all non-Draft randomness. */
  draftRandom?: RandomSource;
  /** The Strat-G experiment `strategy` belongs to, echoed in the match report; null for its current best profile. */
  strategyExperiment?: string | null;
  /** Seats played by the AI; every other seat is human. Defaults to [1]; `[]` seats two humans. */
  aiSeats?: PlayerId[];
  /** Keep a log of the AI's Draft, deploy and choice decisions for later review. Defaults to true. */
  recordDecisions?: boolean;
  /** Expert search budget over the tier's: hidden-card samples per plan, plans sent to forks, and the wall-clock cap that falls back to Level A. */
  lookaheadBudget?: { determinizations?: number; planCandidates?: number; capMs?: number };
  /**
   * Board reading for AI seats (default on): the race-projection pivot, opponent-aware counter values and Last2Go's
   * buy denial. False keeps the fixed phase Cycles and flat values; the projection is still logged for comparison.
   */
  aiReadBoard?: boolean;
  /**
   * How the Log names the seats. Unset, events speak to seat 0 ("You acquire…", "Opponent acquires…"), as the solo
   * client expects. Set, events name both seats in the third person so one text serves every reader.
   */
  seatNames?: [string, string];
  /** Every Node is No Man's Land for the whole session. */
  noLocations?: boolean;
  /**
   * When true, skip the per-Cycle Circuit Reward lottery entirely (no Draft privilege).
   * End-game Most Circuits VP is separate (`mostCircuitsBonusVP`). Configure defaults this on.
   */
  noCircuitRewards?: boolean;
  /** When true, Circuit Rewards that go to the trailing player are never drawn. Configure defaults this on. */
  noTrailingRewards?: boolean;
  /** When true, the pack's Runtime Hacks never unlock or award. Configure defaults this off (Hacks on). */
  noRuntimeHacks?: boolean;
  /** Each player draws 1 at the start of Runtime turns 2 and 3. Fixed rule (defaults on; tests may opt out). */
  midCycleDraw?: boolean;
  /** @deprecated Crypto shelf removed; ignored. Crypto is offered in rotating Hacker/Crypto slots. */
  draftCrypto?: boolean;
  /**
   * When true, Draft purchases go on top of the draw pile instead of Discard, so they can be drawn
   * before the current draw pile runs out. League / self-play toggle; default false (Discard).
   */
  draftToDrawTop?: boolean;
  /** When true, Draft uses the optional 10-slot offer; default is the 8-slot offer. */
  tenCardDraft?: boolean;
  /**
   * Draft-phase deadline in seconds. `null` or `0` = no Draft timer; unset defaults to 90 for
   * harness/replay compat. Configure passes null (Off) by default.
   */
  draftSeconds?: number | null;
  /** Retired legacy setting. Circuit-win standings remain, but this always awards 0 VP. */
  mostCircuitsBonusVP?: number;
  /**
   * VP awarded on Collapse to the seat that controls a Node (strict Power lead). Ties award nothing.
   * 0 or unset awards nothing; Configure defaults to 1.
   */
  nodeWinVP?: number;
  /**
   * Extra Collapse VP when the winner's Power strictly exceeds a tier threshold.
   * Only the highest matching tier awards VP (tiers do not stack).
   */
  nodePowerVPTiers?: readonly { exceedsPower: number; vp: number }[];
  /**
   * Seconds to answer a mandatory choice before auto-picking a legal option.
   * `null` or `0` disables; unset defaults to 50. Peek uses its own `autoResolveMs`.
   */
  choiceSeconds?: number | null;
  /** Retired legacy settings. Achievement standings remain, but always award 0 VP. */
  endGameAwards?: Partial<EndGameAwards>;
  /** The clock Draft deadlines read; defaults to Date.now. Inject for tests and servers. */
  now?: () => number;
};

/** End-game achievement keys Mel can toggle in Configure. */
export type EndGameAwardId =
  | "mostDestroyed"
  | "mostTrashed"
  | "mostPowerRemoved"
  | "mostPowerBoosted"
  | "mostCryptoBanked"
  | "mostCryptoStolen"
  | "mostServerRepair"
  | "mostDeckAttacks";
export type EndGameAwardSetting = { enabled: boolean; vp: number };
export type EndGameAwards = Record<EndGameAwardId, EndGameAwardSetting>;
export const DEFAULT_END_GAME_AWARDS: EndGameAwards = {
  mostDestroyed: { enabled: true, vp: 4 },
  mostTrashed: { enabled: true, vp: 2 },
  mostPowerRemoved: { enabled: true, vp: 4 },
  mostPowerBoosted: { enabled: true, vp: 2 },
  mostCryptoBanked: { enabled: true, vp: 2 },
  mostCryptoStolen: { enabled: true, vp: 4 },
  mostServerRepair: { enabled: true, vp: 2 },
  mostDeckAttacks: { enabled: true, vp: 4 },
};
export const END_GAME_AWARD_LABELS: Record<EndGameAwardId, string> = {
  mostDestroyed: "Most cards destroyed",
  mostTrashed: "Most cards trashed",
  mostPowerRemoved: "Most power removed from cards",
  mostPowerBoosted: "Most card power boosted",
  mostCryptoBanked: "Most crypto banked",
  mostCryptoStolen: "Most crypto stolen/bumped",
  mostServerRepair: "Most server repair",
  mostDeckAttacks: "Most attacks on enemy deck",
};
/** Merge Configure / room overrides onto the default achievement slate. */
export function mergeEndGameAwards(raw?: Partial<EndGameAwards> | null): EndGameAwards {
  const awards = { ...DEFAULT_END_GAME_AWARDS };
  if (!raw) return awards;
  for (const id of Object.keys(awards) as EndGameAwardId[]) {
    const next = raw[id];
    if (!next) continue;
    const vp = Math.max(0, Math.round(typeof next.vp === "number" ? next.vp : awards[id].vp));
    awards[id] = {
      enabled: (next.enabled ?? awards[id].enabled) !== false && vp > 0,
      vp,
    };
  }
  return awards;
}
export type EndGameStandingId = EndGameAwardId | "mostCircuits";
/** Compact HUD labels for the live end-game standings column. */
export const END_GAME_STANDING_LABELS: Record<EndGameStandingId, string> = {
  mostCircuits: "Circuits Won",
  mostDestroyed: "Cards Destroyed",
  mostTrashed: "Cards Trashed",
  mostPowerRemoved: "Power Removed",
  mostPowerBoosted: "Power Boosted",
  mostCryptoBanked: "Crypto Banked",
  mostCryptoStolen: "Crypto Stolen",
  mostServerRepair: "Server Repair",
  mostDeckAttacks: "Attacks on Enemy Deck",
};
/** Live end-game award race: scores are seat-indexed like SessionView (viewer at 0). */
export type EndGameStanding = {
  id: EndGameStandingId;
  label: string;
  vp: number;
  scores: [number, number];
  /** Strict lead; null when tied (including 0–0). */
  leader: PlayerId | null;
};
export type PurchaseRecord = {
  cycle: number; owner: PlayerId; instanceId?: string; definitionId: string; name: string; category: MarketPile["category"]; cost: number;
  /** Printed Victory Points on the bought card (0 for non-VP cards). */
  vp?: number;
};
export type CycleRecord = {
  cycle: number; vp: [number, number]; servers: [number, number]; wallet: [number, number]; locationsWon: [number, number];
  locations: { id: string; name: string; winner: PlayerId | null }[];
  circuit: { rewardId: string; name: string; eligible: PlayerId[]; claimed: PlayerId[] } | null;
  /**
   * Weight-lottery Node highlighted for the ControlledWeight UI after Collapse (`selectCircuitNode`).
   * Independent of Circuit Reward eligibility. Absent on older reports.
   */
  particleNode?: number | null;
  /** Winner of `particleNode` after Collapse (`null` = tie); absent on older reports. */
  particleWinner?: PlayerId | null;
  /** Cards owned outside the board at the end of the Cycle, before Draft purchases. */
  deckSize: [number, number];
  /** The Draft's market as it opened; `stock` is what each seat could still buy. */
  market?: { id: string; name: string; category: MarketPile["category"]; cost: number; stock: [number, number] }[];
};
/** What an AI seat decided and the scores it weighed; written for review, never read back by the AI. */
export type DecisionRecord =
  | { kind: "deploy"; cycle: number; turn: number; owner: PlayerId; card: string; definitionId: string; node: number; location: string | null; priority: number; nodeScore: number; locationStake: number | null; options: number }
  | { kind: "draft"; cycle: number; owner: PlayerId; wallet: number; phase: string; bought: string; cost: number; plan: string[]; alternatives: { name: string; cost: number; score: number }[];
      /** Every affordable pile and its score; null means the AI's rules refuse that card outright. */
      offered?: { id: string; score: number | null }[] }
  | { kind: "draft-end"; cycle: number; owner: PlayerId; walletLeft: number; phase: string }
  | { kind: "circuit"; cycle: number; owner: PlayerId; rewardId: string; name: string }
  | { kind: "choice"; cycle: number; turn: number; owner: PlayerId; source: string; prompt: string; picked: string[]; method: "brain" | "fallback-fast" | "fallback-first" | "random" }
  | { kind: "ai-illegal"; cycle: number; turn: number; owner: PlayerId; source: string; prompt: string; attempted: string[]; reason: string }
  | { kind: "relocate"; cycle: number; turn: number; owner: PlayerId; card: string; definitionId: string; from: number; node: number; gain: number }
  | { kind: "activate"; cycle: number; turn: number; owner: PlayerId; card: string; definitionId: string; node: number }
  /** Expert look-ahead: Level B ranked `candidates` turn plans in engine forks; plan 0 is Level A's best. */
  | { kind: "lookahead"; cycle: number; turn: number; owner: PlayerId; candidates: number; chosen: number; levelARank: number; forks: number; ms: number; scores: number[]; method: "brain" | "fallback-fast";
      /** How each candidate was built: `levelA`, `flip` (one Node pick to the runner-up), `all` (no lane filter), `hold` (one card held). */
      kinds: string[];
      /** When Level B overrules Level A: both plans as `Card @Node` lists, for the disagreement report. */
      overruled?: { levelA: string[]; chosen: string[] } }
  | { kind: "ai-timeout"; cycle: number; turn: number; owner: PlayerId; source: string; ms: number }
  | { kind: "pivot"; cycle: number; owner: PlayerId; mode: PivotMode; previous: PivotStance; stance: PivotStance; applied: boolean; losing: boolean; inWindow: boolean;
      projection: { kill: [number | null, number | null]; ender: RaceProjection["ender"]; endsAt: number; vp: [number, number]; margin: number; pace: [number, number] } }
  /** Plan-level combo accounting: edges with both halves on hand (or board) versus edges the committed plan lines up. */
  | { kind: "combo"; cycle: number; turn: number; owner: PlayerId; available: { hosts: number; feeds: number; completes: number }; realized: { hosts: number; feeds: number; completes: number }; edges?: string[]; realizedEdges?: string[]; missed?: string[]; holding?: boolean; plan?: string[]; hand?: string[] }
  | { kind: "plan"; cycle: number; turn: number; owner: PlayerId; method: "brain" | "fallback-fast" | "fallback-first"; steps: number; reordered: boolean; terminal: "win" | "loss" | "tie" | null; kills: number }
  | { kind: "human-deploy"; cycle: number; turn: number; owner: PlayerId; card: string; definitionId: string; node: number; legalNodes: number[] }
  | { kind: "human-draft"; cycle: number; owner: PlayerId; wallet: number; bought: string; definitionId: string; cost: number; offers: { id: string; name: string; cost: number; stock: number; affordable: boolean }[]; affordable: { id: string; name: string; cost: number }[] }
  | { kind: "human-draft-end"; cycle: number; owner: PlayerId; walletLeft: number; reason: "pass" | "timeout"; offers: { id: string; name: string; cost: number; stock: number; affordable: boolean }[] }
  | { kind: "human-choice"; cycle: number; turn: number; owner: PlayerId; prompt: string; picked: string[]; options: string[] }
  | { kind: "human-undo"; cycle: number; turn: number; owner: PlayerId; scope: "last" | "all" | "turn" | "draft" };
/** Everything the strategist needs to learn from a session; the local deck is only revealed after the fact. */
export type MatchReport = {
  strategyVersion: number; strategyExperiment?: string | null; cycle: number; phase: SessionPhase; winner: PlayerId | null; endedReason: string | null;
  /** Rules that define full Server integrity and a complete scheduled game. Absent on older reports. */
  serverPower?: Servers; lastCycle?: number;
  finalVP: [number, number]; servers: [number, number];
  /** End-of-game VP by source per seat (destruction vs card/market vs location/circuit/effect). Absent on older reports. */
  finalScore?: [ScoreBreakdown, ScoreBreakdown];
  /** Sum of printed VP on market purchases per seat (VP-category buys). Absent on older reports. */
  marketVp?: [number, number];
  purchases: PurchaseRecord[]; cycles: CycleRecord[];
  decks: [Record<string, number>, Record<string, number>];
  aiSeats: PlayerId[];
  telemetry: GameTelemetry;
  /** Empty unless decision recording is on. */
  decisions: DecisionRecord[];
};
export type BankEntry = {
  card: Card;
  /** Card owner / caster. Host seat is whichever `players[host].bank` holds this entry. */
  owner: PlayerId;
  enteredCycle: number; expiresCycle?: number; remainingTurns?: number; order: number;
  /** View only: effect steps still to resolve from the Bank; null when they never run out. */
  effectsLeft?: number | null;
};
/** `card` is shown as the option's thumbnail; `node` marks an option picked on the board; `group` ties it to one of the choice's groups. */
/** A `disabled` option is shown but cannot be picked, such as one whose cost cannot be paid. */
export type ChoiceOption = { id: string; label: string; card?: Card; node?: number; group?: string; disabled?: boolean };
export type ChoiceGroup = { id: string; label: string; card?: Card };
/**
 * Without `select` or `groups` one option resolves immediately. With `select` the player picks
 * min..max options; with `groups` exactly one option per group. Either way nothing resolves
 * until the whole selection is submitted.
 */
export type TransferMove = { from: number; to: number; amount: number };
/** A Power transfer drawn as the chooser's Power at this Node and its neighbours; each option id maps to the moves it makes. */
export type TransferChoice = { amount: number; center: number; nodes: { node: number; name: string; power: number }[]; moves: Record<string, TransferMove[]> };
/** `zone` names the pile the options are drawn from, so the choice can be made inside that pile's drawer. */
export type ChoiceZone = "trash" | "discard";
export type RuntimeChoice = {
  id: number; owner: PlayerId; prompt: string; sourceName: string; node?: number; icon?: string;
  options: ChoiceOption[]; select?: { min: number; max: number }; groups?: ChoiceGroup[];
  transfer?: TransferChoice; zone?: ChoiceZone; /** Whose Discard when `zone` is `discard`. */ zoneOwner?: PlayerId; verb?: string;
  /** Whose cards the options are, when they all belong to one seat; the client tints the choice in that seat's colour. */
  targetOwner?: PlayerId;
  /** Peek: look-only deck inspection; client auto-resolves after `autoResolveMs`. */
  mode?: "peek";
  autoResolveMs?: number;
  /** Absolute deadline (ms) for answering; client/server auto-resolve when reached. Peek uses `autoResolveMs` instead. */
  endsAt?: number;
};
/** `aiPick` returns a legal selection when the opponent chooses; without it the engine falls back deterministically. */
type AiChoiceMethod = "brain" | "fallback-fast" | "fallback-first";
type AiChoiceResult = string[] | { ids: string[]; method: AiChoiceMethod };
type ChoiceRequest = {
  prompt: string; options: ChoiceOption[]; icon?: string; verb?: string;
  select?: { min: number; max: number }; groups?: ChoiceGroup[]; transfer?: TransferChoice;
  zone?: ChoiceZone; zoneOwner?: PlayerId; targetOwner?: PlayerId;
  mode?: "peek"; autoResolveMs?: number;
  resolve: (ids: string[]) => RuntimeEvent; aiPick?: () => AiChoiceResult;
};
export type PlayerState = {
  bank: BankEntry[];
  draw: Card[]; hand: Card[]; discard: Card[]; destroyed: Card[];
  wallet: number;
  servers: Servers; destructionVP: number; rewardVP: number; totalVP: number;
  /** Cards this player has moved this game, by relocating or with their cards' effects. */
  moved: number;
};
/** Board hologram: occupies a deployment slot, adds Power, cannot be targeted, cleared after its Node's Collapse. `card` is a visual snapshot of the source at creation. */
export type NodeHologram = { id: string; owner: PlayerId; power: number; sourceCardId: string; card: Card };
export type NodeState = {
  cards: [Deployment[], Deployment[]];
  holograms: NodeHologram[];
  location: LocationDefinition | null;
  powerModifiers: [number, number];
  powers: [number, number]; winner: PlayerId | null;
};
export type SessionState = {
  phase: SessionPhase; turn: number; cycle: number; priority: PlayerId;
  nodeOrder: number[]; players: [PlayerState, PlayerState]; nodes: NodeState[]; weights: number[];
  selectedNode: number | null; circuitEligible: PlayerId[];
  circuitReward: { definition: CircuitRewardDefinition | null; claimed: PlayerId[] };
  market: MarketPile[];
  trash: Card[]; choice: RuntimeChoice | null; draftReady: [boolean, boolean];
  /** Human seats that have committed their Runtime plan; the reveal starts once every human seat has. */
  turnReady: [boolean, boolean];
  unresolved: string[]; endedReason: string | null; winner: PlayerId | null;
  draftEndsAt: number | null; draftEnded: boolean;
  /** Cards moved this game by anyone, Location effects included. */
  movedTotal: number;
  /** Locations won this Cycle, frozen when Draft begins; null outside Draft. The board is cleared by then. */
  circuitLocations: [number, number] | null;
};
export type RuntimeEvent = {
  id: number; kind: "move" | "probability" | "trash" | "bank" | "choice" | "vp" | "deploy" | "reveal" | "draw" | "actions" | "crypto" | "drain" | "restore" | "morph" | "turn" | "collapse" | "location" | "power" | "reward" | "circuit" | "draft" | "purchase" | "cycle" | "gameover" | "runtimeHack";
  text: string; node?: number; owner?: PlayerId; cardId?: string; targetCardId?: string; definitionId?: string;
  /** The text other seats see when `text` names something only `owner` may know (a face-down placement); see redactEvent. */
  publicText?: string;
  sourceNode?: number; targetNode?: number;
  source?: "card" | "location" | "circuit" | "runtimeHack"; sourceName?: string;
  target?: "primary" | "backup" | "hand" | "actions" | "wallet" | "vp" | "trash" | "discard" | "destroyed";
  amount?: number; before?: number; after?: number; targetOwner?: PlayerId;
  stage?: "node-start" | "node-award" | "node-close";
  /** Where in the session the event happened; stamped by the engine for the Log. */
  cycle?: number; turn?: number; phase?: SessionPhase;
  /** Runtime Hack unlock: formula shown in the award modal. */
  formula?: string;
  /** Runtime Hack unlock: definition id of the granted card when the reward is a single gainCard. */
  rewardCardId?: string;
  /** Runtime Hack unlock: display name of the granted card. */
  rewardCardName?: string;
};
export type VisibleCard = Card | { id: string; hidden: true };
export type VisiblePlacement = Omit<Deployment, "card"> & { card: VisibleCard };
/** Node threshold bonuses shown under VP from achievements on the end screen. */
export type AchievementVPDetail = {
  /** Per configured power threshold: VP awarded when that tier was the highest match. */
  powerTiers: { exceedsPower: number; vp: number }[];
};

/** End-of-session VP tally by source; the parts always sum to `total`. */
export type ScoreBreakdown = {
  total: number;
  /** Every owned card in an active zone that changes the score (VP cards, then negative ones like Glitch), both players revealed. */
  vpCards: Card[];
  /** Full revealed deck at gameover (zones + board + holograms), for the end-screen accordion. */
  ownedDeck: Card[];
  cardVP: number; locationVP: number; circuitVP: number; effectVP: number; destructionVP: number;
  /**
   * Node-power threshold VP (also included in `circuitVP`). Used by the end-screen
   * achievements accordion; absent when no threshold rules were configured.
   */
  achievements?: AchievementVPDetail;
};
/**
 * What one seat may see, with that seat at index 0 everywhere a value is indexed by seat (players, node cards and
 * Powers, priority, winners, readiness) and the other seat at index 1. `seat` records whose view it is; a seat-1 view
 * is the mirror of the table, so one client renders either seat. See RuntimeSession.view.
 */
export type SessionView = Omit<SessionState, "players" | "nodes" | "nodeOrder"> & {
  seat: PlayerId;
  /** Only populated once the session is over. */
  finalScore: [ScoreBreakdown, ScoreBreakdown] | null;
  openNodes: number[];
  /** Nodes that may receive deploys this session (sorted). Does not reveal opening order. */
  playableNodes: number[];
  canUndoPlanning: boolean;
  planningCardIds: string[];
  movableCardIds: string[];
  /** Legal relocate Nodes for each id in `movableCardIds` (open, in play, with a free slot counting holograms). */
  moveDestinations: Record<string, number[]>;
  /** The viewing seat's live cards (draw, hand, Discard, owned Bank, board), sorted by name: contents only, no pile or order. */
  deck: Card[];
  /** VP for destroying each Server in this game. */
  serverVP: Servers;
  /** Starting and maximum integrity for each Server in this game. */
  serverPower: Servers;
  /** Final scheduled Cycle. */
  lastCycle: number;
  /** Nodes where a revealed Blockaid stops both seats playing cards; moves still arrive. */
  playBlockedNodes: number[];
  /** Revealed board cards that have an Ongoing which is currently silenced (Silence effect or a suppressing Location). */
  silencedCardIds: string[];
  /** Card instance ids that have already spent their once-per-game Activate. */
  activatedCardIds: string[];
  /** Ids the viewing seat may Activate right now (revealed owned board cards with unused activate). */
  activatableCardIds: string[];
  /** End-game standings for the HUD (stats only; VP awards retired). Viewer at scores[0]. */
  endGameStandings: EndGameStanding[];
  players: [Omit<PlayerState, "draw"> & { draw: { id: string; hidden: true }[] }, Omit<PlayerState, "draw" | "hand"> & { draw: { id: string; hidden: true }[]; hand: { id: string; hidden: true }[] }];
  nodes: (Omit<NodeState, "cards"> & { cards: [VisiblePlacement[], VisiblePlacement[]] })[];
};

type MorphTrigger = { effect: EffectStep; cadence: "recurring" | "scheduled"; origin: string; sourceStartAge: number; slot: string; at?: number; timing?: "start" | "end"; expiresAt: number };
/**
 * `age` counts the card's Runtime turns, or its Cycles when `cycleBound` (the reveal turn or Cycle is 1).
 * A Cycle-bound timer's start steps fire as each later Cycle opens and its end steps after Runtime turn 3;
 * the Effect Bank's Cycle expiry decides when the card leaves.
 */
type RuntimeTimer = { placement: Deployment; age: number; formStartAge: number; formExpiresAt: number; morphTriggers: MorphTrigger[]; cycleBound?: boolean; firedSlot?: number };
/** A "next revealed card" effect waiting for one of `owners` to reveal a card. */
type NextRevealTrigger = { ctx: EffectContext; step: EffectStep; owners: PlayerId[] };
/** Who an effect list belongs to; it decides which players `who` names and who acts on them. */
type EffectContext = {
  scope: Scope;
  /** The resolving card, or a stand-in for a Location or Circuit; its owner is the controller. */
  source: Deployment;
  /** Deathrattle source has already moved to Trash/Destroyed, but may still modify itself. */
  departedSource?: boolean;
  /** The `then` steps waiting on the step now resolving, so the AI can weigh what paying its cost earns. */
  followUp?: readonly EffectStep[];
  /** The Location's Node (Location scopes). */
  node?: number;
  /** The Node's winner when the list started (Location scopes); null on a tie. */
  winner?: PlayerId | null;
  /** Owner of the card whose reveal triggered an On Play effect. */
  played?: PlayerId;
  /** Board placement that fired an Ongoing (relation `trigger`). */
  triggerPlacement?: Deployment;
  /** Used by relation `trigger` when `triggerPlacement` is not a legal target (e.g. the mover of an enemy-moved card). */
  triggerFallback?: Deployment;
  /** Event source for Location, Circuit and Runtime Hack effects. */
  label?: { source: "location" | "circuit" | "runtimeHack"; sourceName: string; node?: number };
};
/** Outcomes that break a chain: nothing to act on, an optional step skipped, a cost declined or unpaid. */
const FAILED_OUTCOME = /: No target\.$|: No Power to shift\.$| skipped\.$|payment declined\.$|chained effects cancelled\.$|: cannot pay \d+ Crypto\.$|: Not enough cards[^.]*\.$|: (?:Shared Trash|Discard|Destroyed pile) is empty\.$/;
const STEP_EVENT: Partial<Record<ActionId, RuntimeEvent["kind"]>> = {
  draw: "draw", gainCrypto: "crypto", payCrypto: "crypto", gainVP: "vp", gainCard: "draw",
  damageServer: "drain", repairServer: "restore", destroyServer: "drain",
  discardCards: "trash", trashCards: "trash", mill: "trash", scry: "choice", recover: "trash", stealCrypto: "crypto", bump: "trash",
  moveCard: "move", changePower: "power", healCard: "power", restoreCard: "power", destroyCard: "trash", trashCard: "trash", attachModifier: "power", removeModifier: "power", transferPower: "power", morph: "morph",
  createHologram: "power", copyPreviousOnReveal: "choice", sacrificeCards: "trash",
  stealDeckCard: "draw", deckSwap: "draw", placeCard: "move", copyText: "choice", silenceOngoing: "power",
  reclaimStolen: "move", merge: "trash", absorbPower: "power",
  choice: "choice", random: "choice",
};
/** The confirm button's verb when a player picks targets for a card step. */
const CHOICE_VERBS: Partial<Record<ActionId, string>> = { moveCard: "Move", healCard: "Heal", restoreCard: "Reset", destroyCard: "Destroy", trashCard: "Trash", attachModifier: "Attach", sacrificeCards: "Sacrifice", merge: "Merge" };
const CARD_VERBS: Partial<Record<ActionId, string>> = { moveCard: "move", changePower: "change Power", healCard: "heal", restoreCard: "restore", destroyCard: "destroy", trashCard: "trash", attachModifier: "attach a mod to", removeModifier: "remove mods from", sacrificeCards: "sacrifice", merge: "merge with" };
const ZONE_PLACE_TEXT: Partial<Record<CardWhere, string>> = { hand: "hand", wallet: "wallet", bank: "Effect Bank", deck: "deck", discard: "Discard", handOrDiscard: "hand or Discard" };
/** A card off the board and the player who owns it. */
type ZoneCard = { card: Card; owner: PlayerId };
/** An Activate spent during planning: `order` shares the placement counter, so it reveals in sequence with cards. */
type ArmedActivate = { owner: PlayerId; cardId: string; order: number; bodies: (() => RuntimeEvent)[] };
/** Expert look-ahead defaults, human build (SPEC Sections 5 and 9); the league passes 12 samples and a 5 s cap. */
const EXPERT_DETERMINIZATIONS = 8;
const EXPERT_PLAN_CANDIDATES = 4;
const EXPERT_CAP_MS = 1500;
/** Level B ranks plans by mean fork score minus this share of its spread across samples. */
const EXPERT_RISK = 0.1;
/** Session fields a fork rebuilds instead of copying: closures, caches, logs and the fork's own script. */
const FORK_FRESH = new Set(["queue", "config", "choiceResolver", "telemetry", "migrated", "lookupDefinition", "deferredMoves", "armedActivates", "decisions", "forkScript"]);
/** A fork replays a fixed plan; combo accounting is not needed there. */
const scriptedPlan = (steps: readonly PlanStep[]): RuntimePlan => ({
  steps: [...steps], available: { hosts: 0, feeds: 0, completes: 0 }, realized: { hosts: 0, feeds: 0, completes: 0 },
  missed: [], edges: [], realizedEdges: [], hand: [], sim: null, reordered: false, holding: false,
});
/** One enemy Server Drain the AI expects to land. */
type DrainHit = { amount: number; slot: ServerSlot };
const drainHits = (steps: readonly EffectStep[]): DrainHit[] => steps
  .filter(step => step.action === "damageServer" && step.target?.type === "server" && step.target.who === "opponent" && (step.amount ?? 0) > 0)
  .map(step => ({ amount: step.amount!, slot: step.target?.type === "server" ? step.target.server : "auto" }));
/** A reveal counted toward Location play conditions / events. */
type NodePlayRecord = { node: number; owner: PlayerId; definitionId: string; cardClass?: CardClass; turn: number };
/** Actions that handle `optional` themselves rather than through a yes/skip prompt. */
const OPTIONAL_INSIDE = new Set<ActionId>(["discardCards", "trashCards", "sacrificeCards", "placeCard", "copyText"]);
export const matchesFilter = (card: Card, filter?: CardFilter, source?: Card) => {
  if (!filter) return true;
  if (filter.others && source && card.id === source.id) return false;
  const classes = filterClasses(filter), cardClass = card.cardClass ?? (card.type === "VP" ? "Volume" : undefined);
  const identity = card.definitionId ?? card.id;
  const cost = card.cost ?? 0;
  const named = [
    ...(filter.definitionId ? [filter.definitionId] : []),
    ...(filter.definitionIds ?? []),
  ];
  const sameAsSource = !!filter.this && !!source
    && identity === (source.definitionId ?? source.id);
  const idOk = !named.length && !filter.this
    ? true
    : (named.length ? named.includes(identity) : false) || sameAsSource;
  return (!filter.cardType || card.type === filter.cardType || filter.cardType === "Character" && isCharacterCard(card))
    && (!classes.length || cardClass !== undefined && classes.includes(cardClass))
    && idOk
    && (filter.minCost === undefined || cost >= filter.minCost)
    && (filter.maxCost === undefined || cost <= filter.maxCost);
};

export function seededRandom(seed: number): RandomSource {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}

export function createSession(config: SessionConfig): RuntimeSession { return new RuntimeSession(config); }

/** The first option in each group, or the leading options a `select` choice accepts; always legal to submit. */
export function firstLegalSelection(choice: Pick<RuntimeChoice, "options" | "select" | "groups" | "mode">): string[] {
  if (choice.mode === "peek") return [choice.options.find(option => !option.disabled)!.id];
  if (choice.groups) return choice.groups.map(group => choice.options.find(option => option.group === group.id)!.id);
  const count = choice.select ? Math.min(choice.select.max, Math.max(choice.select.min, 1)) : 1;
  return choice.options.filter(option => !option.disabled).slice(0, count).map(option => option.id);
}

const otherSeat = (seat: PlayerId): PlayerId => (1 - seat) as PlayerId;
const swapPair = <T>(pair: [T, T]): [T, T] => [pair[1], pair[0]];

/**
 * `event` as `seat` may see it. A human seat's face-down placement names its card only to that seat; everyone else
 * reads the public wording. Events are otherwise public: reveals, Powers, purchases and choices are table knowledge.
 */
export function redactEvent(event: RuntimeEvent, seat: PlayerId): RuntimeEvent {
  if (event.publicText === undefined) return event;
  const { publicText, cardId, ...rest } = event;
  if (event.owner === seat) return { ...rest, ...(cardId !== undefined ? { cardId } : {}) };
  return { ...rest, text: publicText };
}

/** `event` with the seats swapped, for a reader whose view puts seat 1 at index 0 (see SessionView). */
export function mirrorEvent(event: RuntimeEvent): RuntimeEvent {
  const flipped = { ...event };
  if (event.owner !== undefined) flipped.owner = otherSeat(event.owner);
  if (event.targetOwner !== undefined) flipped.targetOwner = otherSeat(event.targetOwner);
  return flipped;
}

/** A seat-0-indexed view re-indexed so the other seat sits at index 0. Node order and card data are unchanged. */
export function mirrorView(view: SessionView): SessionView {
  const flip = (seat: PlayerId | null) => seat === null ? null : otherSeat(seat);
  const flipBank = (entries: SessionView["players"][0]["bank"]) =>
    entries.map(entry => ({ ...entry, owner: otherSeat(entry.owner) }));
  return {
    ...view,
    seat: otherSeat(view.seat),
    priority: otherSeat(view.priority),
    winner: flip(view.winner),
    players: [
      { ...view.players[1], bank: flipBank(view.players[1].bank) },
      { ...view.players[0], bank: flipBank(view.players[0].bank) },
    ] as unknown as SessionView["players"],
    nodes: view.nodes.map(node => ({
      ...node,
      cards: swapPair(node.cards),
      holograms: node.holograms.map(entry => ({ ...entry, owner: otherSeat(entry.owner) })),
      powerModifiers: swapPair(node.powerModifiers),
      powers: swapPair(node.powers),
      winner: flip(node.winner),
    })),
    circuitEligible: view.circuitEligible.map(otherSeat),
    circuitReward: { ...view.circuitReward, claimed: view.circuitReward.claimed.map(otherSeat) },
    draftReady: swapPair(view.draftReady),
    turnReady: swapPair(view.turnReady),
    circuitLocations: view.circuitLocations ? swapPair(view.circuitLocations) : null,
    finalScore: view.finalScore ? swapPair(view.finalScore) : null,
    endGameStandings: view.endGameStandings.map(row => ({
      ...row,
      scores: swapPair(row.scores),
      leader: row.leader === null ? null : otherSeat(row.leader),
    })),
    choice: view.choice ? {
      ...view.choice, owner: otherSeat(view.choice.owner),
      ...(view.choice.zoneOwner !== undefined ? { zoneOwner: otherSeat(view.choice.zoneOwner) } : {}),
      ...(view.choice.targetOwner !== undefined ? { targetOwner: otherSeat(view.choice.targetOwner) } : {}),
    } : null,
    market: view.market.map(pile => pile.remaining ? { ...pile, remaining: swapPair(pile.remaining) } : pile),
  };
}

export const BLOCKAID_REASON = "Blockaid: no more cards can be played here.";
const cardVP = (card: Card) => card.vp ?? (card.name === "Vault Encryption" ? 2 : 0);
const AI_JUNK_VALUE = JUNK_KEEP_VALUE;
/** Node-choice units per hand point of Location value; a flipped Node is worth 60, so a Location can outweigh it only when capped near that. */
const LOCATION_POINT = 3;
const LOCATION_SCORE_CAP = 45;

// One session is the sole authority, whether it runs in the player's browser or on a game server. Presentation
// advances one queued event at a time; input cannot bypass a reveal/Collapse barrier. Every seat-specific entry point
// takes the acting seat, and `view(seat)` / `redactEvent` decide what each seat may see.
/** A seat's planning state at its first placement or move of the turn, restored by Undo all actions. */
type PlanningSnapshot = {
  hand: Card[]; nodes: Deployment[][]; order: number;
  relocatedThisTurn: string[]; relocatedThisCycle: string[]; moved: number;
  /** Deferred move side effects this seat had queued when the snapshot was taken. */
  deferred: number;
  /** Cards this seat had already Activated this turn. */
  activated: string[];
};

export class RuntimeSession {
  readonly state: SessionState;
  private queue: (() => RuntimeEvent)[] = [];
  private serial = 0;
  private order = 0;
  private acquired = 0;
  private config: SessionConfig;
  private choiceResolver: ((ids: string[]) => RuntimeEvent) | null = null;
  private botDraftAt: [number, number] = [0, 0];
  private runtimeTimers = new Map<string, RuntimeTimer>();
  /** Turn-timed cards whose duration ended on the board: they keep their Power until Collapse, then go to Discard. */
  private expiredOnBoard = new Set<string>();
  private morphProgress = new Map<string, Map<string, number>>();
  /** Pre-morph card snapshots for morphs with `resetAfterCycle`; restored during end-of-Cycle cleanup. */
  private morphOrigins = new Map<string, Card>();
  /** Sequential evolve recipes attached to a physical card id (persist across forms). */
  private morphRecipes = new Map<string, { formIds: readonly string[]; cycleForms?: boolean }>();
  /** Sequential morphs that resolved during play; applied at end-of-Cycle cleanup. */
  private pendingEvolve = new Set<string>();
  /** Card instances revealed this Cycle — eligible for recipe auto-advance at cleanup. */
  private playedThisCycle = new Set<string>();
  /** Physical cards that already advanced via an immediate sequential Morph this Cycle (skip cleanup re-advance). */
  private evolvedThisCycle = new Set<string>();
  private collapseStartedNodes = new Set<number>();
  private collapseResolvedNodes = new Set<number>();
  private collapseEffectCards = new Set<string>();
  private planningSnapshot: [PlanningSnapshot | null, PlanningSnapshot | null] = [null, null];
  /** One snapshot per reversible planning action this turn, for step-by-step undo. */
  private planningSteps: [PlanningSnapshot[], PlanningSnapshot[]] = [[], []];
  /** Per moving seat, so one seat's undo never touches the other seat's move limits. */
  private relocatedThisTurn: [Set<string>, Set<string>] = [new Set(), new Set()];
  private relocatedThisCycle: [Set<string>, Set<string>] = [new Set(), new Set()];
  /**
   * Location and Ongoing reactions to planning relocates, held until the turn reveals so Undo has nothing to roll back.
   * Each entry re-checks that the card is still where it moved before firing.
   */
  private deferredMoves: [(() => void)[], (() => void)[]] = [[], []];
  /**
   * Card Ongoing silenced for the rest of this Cycle (survives the silencer leaving).
   * `node` null = every Location; otherwise only that Node. Cleared in `nextCycle`.
   */
  private ongoingSilence: { node: number | null; owners: readonly PlayerId[] }[] = [];
  private nextRevealTriggers: NextRevealTrigger[] = [];
  private migrated = new WeakMap<readonly AnyEffect[], EffectStep[]>();
  private failedOutcomes = 0;
  private revealCounter = 0;
  /** Reveal counts for card-level If (first/last). Reset each Cycle / Turn. */
  private revealCountCycle = 0;
  private revealCountTurn = 0;
  private revealCountNodeCycle: number[] = [0, 0, 0, 0, 0];
  /** Slices of `rewardVP` by where the VP came from; card effects are the remainder. */
  private rewardSources: [{ location: number; circuit: number }, { location: number; circuit: number }] = [{ location: 0, circuit: 0 }, { location: 0, circuit: 0 }];
  /** Node threshold bonuses credited under achievements (`circuitVP`), not Locations. */
  private thresholdVP: [
    { power: Record<number, number> },
    { power: Record<number, number> },
  ] = [{ power: {} }, { power: {} }];
  private purchases: PurchaseRecord[] = [];
  private cycleRecords: CycleRecord[] = [];
  private bankResolvedCycle = 0;
  private decisions: DecisionRecord[] = [];
  private telemetry: TelemetryCollector;
  private skillState = 0x9e3779b9;
  /** Location condition awards this Cycle: `node:conditionId:owner`. */
  private awardedLocationConditions = new Set<string>();
  /** Location event awards: `node:eventId:owner:cycle|turn`. */
  private awardedLocationEvents = new Set<string>();
  /** Drain dealt from each Node by each seat this Cycle. */
  private nodeDrainThisCycle: [number, number][] = Array.from({ length: 5 }, () => [0, 0]);
  /** Reveals at Nodes this Cycle (for cardPlayedHere / playsThisTurn / cardPlayed). */
  private nodePlaysThisCycle: NodePlayRecord[] = [];
  /** `enemyPlayedHereThisTurn` Ifs already resolved: `cardId:turn`. */
  private resolvedEnemyPlayedHereThisTurn = new Set<string>();
  /** Reveals counted toward Runtime Hack combos (definitionId + node/cycle/turn). */
  private revealLog: RevealRecord[] = [];
  /** Runtime Hacks already awarded: `hackId:owner`. */
  private awardedRuntimeHacks = new Set<string>();
  /** Rotating Draft identities from the last few rounds (avoided when the pool allows). */
  private recentDraftOffers: string[][] = [];
  /** Physical card ids that have spent their once-per-game Activate this match. */
  private activatedCardIds = new Set<string>();
  /**
   * Activate arming: choices are collected during Runtime planning; effect bodies land here and
   * only run once both seats end the turn (start of the reveal/resolve window).
   */
  private collectingActivateChoices = false;
  /** This turn's armed Activates; each resolves in its seat's action sequence, after the cards placed before it. */
  private armedActivates: ArmedActivate[] = [];
  /** Seats whose Runtime turn is already committed in the current `endTurn` (human seats, then AI seats as they plan). */
  private turnCommitted: PlayerId[] = [];
  /** Set only on an engine fork: the seat whose plan is under test, its steps, and seats that had already committed. */
  private forkScript: { seat: PlayerId; steps: readonly PlanStep[]; committed: readonly PlayerId[] } | null = null;
  /** Public scoreboard after each Collapse, Server by Server (seat order), for the race projection. */
  private raceLog: { cycle: number; servers: [Servers, Servers]; vp: [number, number] }[] = [];
  /** Each AI seat's pivot stance and the Draft Cycle it was last decided in. */
  private pivotStance: [PivotStance, PivotStance] = ["race", "race"];
  private pivotCycle: [number, number] = [0, 0];

  constructor(config: SessionConfig) {
    if (typeof config.carryover !== "boolean" || !["higher", "lower"].includes(config.priorityPreference)) throw new Error("Explicit Action carryover and priority policy are required.");
    if (config.practiceMarket?.some(card => !starterEffects[card.name])) throw new Error("Practice market only supports the canonical starter cards.");
    const serverPower = { ...(config.serverPower ?? serverMaximums) };
    const lastCycle = config.lastCycle ?? DEFAULT_LAST_CYCLE;
    if (Object.values(serverPower).some(value => !Number.isInteger(value) || value <= 0)) throw new Error("Server Power must use positive integers.");
    if (!Number.isInteger(lastCycle) || lastCycle <= 0) throw new Error("Last Cycle must be a positive integer.");
    this.config = { ...config, serverPower, lastCycle, content: config.content ? structuredClone(config.content) : undefined };
    const deck = this.config.content?.startingDeck ?? expandDeck(DEFAULT_STARTING_DECK, EVALUATION_ALL_CARDS);
    const opening = mirroredOpening(config.random, deck);
    const player = (owner: PlayerId): PlayerState => ({ ...opening[owner], destroyed: [], bank: [], wallet: 0, servers: { ...serverPower }, destructionVP: 0, rewardVP: 0, totalVP: 0, moved: 0 });
    this.state = {
      phase: "runtime", turn: 1, cycle: 1, priority: config.random() < 0.5 ? 0 : 1,
      players: [player(0), player(1)],
      nodes: Array.from({ length: 5 }, (_, i) => ({ cards: [[], []], holograms: [], location: config.locations?.[i] ?? null, powerModifiers: [0, 0], powers: [0, 0], winner: null })),
      nodeOrder: [0,1,2,3,4], weights: [...initialWeights], selectedNode: null, circuitEligible: [], circuitReward: { definition: null, claimed: [] },
      market: config.strategicMarket ? [] : (config.practiceMarket ?? []).map((card, i) => ({ id: `practice-${i}`, card: { ...card }, category: "Base" as const, supply: 8 })),
      trash: [], choice: null, draftReady: [false, false], turnReady: [false, false],
      unresolved: [...(config.strategicMarket ? ["Market additions are provisional evaluation content, not final balance."] : ["Complete approved market content is unavailable."]), ...(config.evaluationContent ? [] : ["Location mechanics and Location Rewards are not implemented without approved content.", "Circuit Reward content is unavailable; only eligibility is computed."])],
      endedReason: null, winner: null, draftEndsAt: null, draftEnded: false, movedTotal: 0, circuitLocations: null,
    };
    this.randomizeBoard();
    this.setupEvaluationLocations();
    // After board/location shuffle so seeded location layouts stay stable.
    if (config.strategicMarket) this.state.market = createStrategicMarket(this.config.random, this.config.content);
    this.refreshScores();
    this.telemetry = new TelemetryCollector(() => ({ cycle: this.state.cycle, turn: this.state.turn }), cardId => {
      const card = this.findCard(cardId);
      return card ? { definitionId: card.definitionId ?? card.id.replace(/^[01]:/, "").replace(/-\d+$/, ""), name: card.name, cost: card.cost, type: card.type, cardClass: card.cardClass } : undefined;
    });
  }

  private get aiSeats(): PlayerId[] { return this.config.aiSeats ?? [1]; }
  private get humanSeats(): PlayerId[] { return ([0, 1] as PlayerId[]).filter(seat => !this.aiSeats.includes(seat)); }
  private now(): number { return this.config.now?.() ?? Date.now(); }
  private assertHuman(owner: PlayerId) { if (this.aiSeats.includes(owner)) throw new Error("That seat is played by the AI."); }
  /** The seat's tier knobs; null for an untiered seat (Level A, no noise, no blind spots). */
  private knobsOf(owner: PlayerId): TierKnobs | null {
    const tier = this.config.seatTiers?.[owner];
    return tier ? tierKnobs(tier) : null;
  }
  /** Ranked-candidate pick for the seat's tier: near-best noise from the skill stream, or the best. */
  private pickFor(owner: PlayerId): (scores: readonly number[]) => number {
    const knobs = this.knobsOf(owner);
    return knobs ? scores => nearBestIndex(scores, knobs, () => this.skillRandom()) : () => 0;
  }
  private skillRandom(): number {
    if (this.config.skillRandom) return this.config.skillRandom();
    this.skillState = (Math.imul(this.skillState, 1664525) + 1013904223) >>> 0;
    return this.skillState / 0x100000000;
  }

  // Log narration. Unnamed, texts speak to seat 0 as the solo client always has; named, they use the names.
  /** The seat as a sentence subject: "You", "Opponent" or its name. */
  private subject(owner: PlayerId): string { return this.config.seatNames?.[owner] ?? (owner === 0 ? "You" : "Opponent"); }
  /** `firstPerson` for seat 0 when it is still "You" ("You acquire"); otherwise the subject with `thirdPerson` ("Ada acquires"). */
  private say(owner: PlayerId, firstPerson: string, thirdPerson: string): string {
    const subject = this.subject(owner);
    if (subject === 'You') return firstPerson;
    return `${subject} ${thirdPerson}`;
  }
  /** Possessive for `owner` as read by `reader`: "your", the seat's name with 's, or `other` for an unnamed opponent. */
  private whose(owner: PlayerId, reader: PlayerId = 0, other = "the opponent's"): string {
    if (owner === reader) return "your";
    return this.config.seatNames ? `${this.config.seatNames[owner]}'s` : other;
  }
  /** The Circuit Reward's name is public only when every reader may know it: unnamed, seat 0; named, both seats. */
  private circuitNamePublic(): boolean {
    const eligible = this.state.circuitEligible;
    return this.config.seatNames ? eligible.length === 2 : eligible.includes(0);
  }

  private findCard(cardId: string): Card | undefined {
    const zones = [...this.activeCards(0), ...this.activeCards(1), ...this.state.trash, ...this.state.players.flatMap(player => player.destroyed)];
    return zones.find(card => card.id === cardId);
  }

  private recordDecision(decision: DecisionRecord) {
    if (this.config.recordDecisions === false || this.decisions.length >= 3000) return;
    this.decisions.push(decision);
  }

  /** Draw through one instrumented path so acquired-card latency is instance-accurate. */
  private drawFor(owner: PlayerId, count: number): number {
    const player = this.state.players[owner];
    const before = new Set(player.hand.map(card => card.id));
    const reshuffles = player.draw.length < count && player.discard.length > 0;
    Object.assign(player, drawCards(player, count, this.config.random));
    if (reshuffles) this.telemetry.noteReshuffle(owner);
    const drawn = player.hand.filter(card => !before.has(card.id));
    for (const card of drawn) this.telemetry.noteDraw(card.id);
    return drawn.length;
  }

  private draftOffersFor(owner: PlayerId) {
    const wallet = this.state.players[owner].wallet;
    return this.state.market.map(item => {
      const stock = item.remaining ? item.remaining[owner] : item.supply;
      const cost = Math.max(0, item.card.cost);
      return { id: item.card.definitionId ?? item.card.id, name: item.card.name, cost, stock, affordable: stock > 0 && cost <= wallet };
    });
  }

  private openingSchedule(): OpeningSchedule {
    return "standard";
  }

  private openNodes(turn = this.state.turn): number[] {
    return legalNodes(turn, this.state.nodeOrder, this.openingSchedule());
  }

  private playableNodeList(): readonly number[] {
    return playableNodes(this.openingSchedule());
  }

  private randomizeBoard() {
    const shuffled = <T,>(values: T[]) => {
      for (let i = values.length - 1; i > 0; i--) {
        const j = Math.floor(this.config.random() * (i + 1));
        [values[i], values[j]] = [values[j], values[i]];
      }
      return values;
    };
    // Weights follow open order: first three Nodes to open get 30/25/20, then 15 and 10.
    this.state.nodeOrder = shuffled([0, 1, 2, 3, 4]);
    const weights = [0, 0, 0, 0, 0];
    this.state.nodeOrder.forEach((node, i) => { weights[node] = initialWeights[i]; });
    this.state.weights = weights;
  }

  private setupEvaluationLocations() {
    // Reveal-window counters are per Cycle even when Location text is disabled (League's common mode).
    this.awardedLocationConditions.clear();
    this.awardedLocationEvents.clear();
    this.nodeDrainThisCycle = Array.from({ length: 5 }, () => [0, 0] as [number, number]);
    this.nodePlaysThisCycle = [];
    this.resolvedEnemyPlayedHereThisTurn.clear();
    this.revealCountCycle = 0;
    this.revealCountTurn = 0;
    this.revealCountNodeCycle = [0, 0, 0, 0, 0];
    if (!this.config.evaluationContent) return;
    if (this.config.noLocations) {
      const empty = this.config.content?.locations.find(location => location.id === NO_MANS_LAND.id) ?? NO_MANS_LAND;
      const playable = new Set(this.playableNodeList());
      this.state.nodes.forEach((node, i) => { node.location = playable.has(i) ? structuredClone(empty) : null; });
      return;
    }
    const pool: LocationDefinition[] = (this.config.content?.locations ?? EVALUATION_LOCATIONS).map(location => structuredClone(location));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(this.config.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const schedule = this.openingSchedule();
    const order = this.state.nodeOrder;
    // One Location per playable Node (nodeOrder); ends stay empty in middle-three. Extra pool entries stay unused.
    const byNode: (LocationDefinition | undefined)[] = Array.from({ length: 5 });
    order.forEach((node, slot) => { byNode[node] = pool[slot]; });
    // A start-of-turn Location must already be open when its turn starts. Later reveal slots are fixed first,
    // from earlier slots and then the unused pool; deals without such Locations stay exactly as shuffled.
    for (let slot = order.length - 1; slot >= 0; slot--) {
      const at = order[slot];
      if (!byNode[at] || latestRevealSlot(byNode[at]!, schedule) >= slot) continue;
      const earlier = order.slice(0, slot).find(index => byNode[index] && latestRevealSlot(byNode[index]!, schedule) >= slot);
      const unused = pool.findIndex((location, index) => index >= order.length && latestRevealSlot(location, schedule) >= slot);
      if (earlier !== undefined) [byNode[at], byNode[earlier]] = [byNode[earlier], byNode[at]];
      else if (unused >= 0) { const unfit = byNode[at]!; byNode[at] = pool[unused]; pool[unused] = unfit; }
    }
    this.state.nodes.forEach((node, i) => { node.location = byNode[i] ?? null; });
  }

  get pendingCount() { return this.state.choice ? 0 : this.queue.length; }

  /** Every card a player owns outside the board, sorted so it reveals their deck list but not its draw order. */
  deckList(owner: PlayerId): Card[] {
    const player = this.state.players[owner];
    return [...player.draw, ...player.hand, ...player.discard].map(card => this.shownCard(card)).sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * The table as `seat` may see it, with `seat` at index 0 (see SessionView). Only this seat's hand, face-down
   * placements and planning are shown; the other seat's hand, draw order and face-down cards are hidden, as is a
   * Circuit Reward this seat is not eligible for.
   */
  view(seat: PlayerId = 0): SessionView {
    this.refreshScores();
    const me = seat, them = (1 - seat) as PlayerId;
    const {nodeOrder, ...snapshot} = structuredClone(this.state);
    const planning = this.planningSnapshot[me];
    const moveDestinations: Record<string, number[]> = {};
    if (this.state.phase === "runtime" && !this.queue.length && !this.state.choice && !this.state.turnReady[me]) {
      for (const placement of this.state.nodes.flatMap(node => node.cards[me])) {
        if (this.relocateBlocker(placement)) continue;
        const destinations = this.moveDestinations(placement);
        if (destinations.length) moveDestinations[placement.card.id] = destinations;
      }
    }
    const movableCardIds = Object.keys(moveDestinations);
    // Built seat-0-indexed with `me` redaction; a seat-1 reader gets the mirror below.
    // Absolute-seat standings; mirrorView reindexes when the reader is seat 1 (same as players/nodes).
    const activatableCardIds = this.state.phase === "runtime" && !this.queue.length && !this.state.choice && !this.state.turnReady[me]
      ? this.state.nodes.flatMap(node => node.cards[me]).filter(placement => this.canActivate(placement, me)).map(placement => placement.card.id)
      : [];
    const view = {...snapshot, seat: 0 as PlayerId, finalScore: this.state.phase === "gameover" ? [this.scoreBreakdown(0), this.scoreBreakdown(1)] : null, openNodes: this.openNodes(), playableNodes: [...this.playableNodeList()], canUndoPlanning: this.state.phase === "runtime" && !this.queue.length && !this.state.turnReady[me] && !!planning, planningCardIds: planning ? this.state.nodes.flatMap(node => node.cards[me]).filter(card => card.order > planning.order).map(card => card.card.id) : [], movableCardIds, moveDestinations, serverVP: { ...(this.config.serverVP ?? defaultServerVP) }, playBlockedNodes: [0, 1, 2, 3, 4].filter(node => this.playsBlocked(node)), silencedCardIds: this.silencedCardIds(), activatedCardIds: [...this.activatedCardIds], activatableCardIds, deck: structuredClone(this.activeCards(me).map(card => this.shownCard(card))).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), endGameStandings: this.endGameStandings()} as unknown as SessionView;
    view.serverPower = { ...(this.config.serverPower ?? serverMaximums) };
    view.lastCycle = this.config.lastCycle ?? DEFAULT_LAST_CYCLE;
    if (!this.state.circuitEligible.includes(me)) view.circuitReward.definition = null;
    view.players.forEach((player,owner)=>player.bank.forEach((entry,index)=>{const timer=this.runtimeTimers.get(entry.card.id);if(timer&&Number.isFinite(this.timerUntil(timer)))entry.remainingTurns=Math.max(0,this.timerUntil(timer)-timer.age);entry.effectsLeft=this.bankEffectsLeft(this.state.players[owner].bank[index]);}));
    const hidden = (_card: Card, index: number) => ({ id: `hidden-${index}`, hidden: true as const });
    // The other seat's uncommitted planning is its secret: until every seat has ended the turn, this view shows that
    // side as it stood when its planning began (hand size, where its cards sit), so neither where nor when
    // it places or moves cards is visible. Once the reveal starts the snapshot is gone and the placements show face down.
    const theirPlanning = this.state.phase === "runtime" ? this.planningSnapshot[them] : null;
    view.players[0].draw = this.state.players[0].draw.map(hidden);
    view.players[1].draw = this.state.players[1].draw.map(hidden);
    (view.players[them] as { hand: VisibleCard[] }).hand = (theirPlanning?.hand ?? this.state.players[them].hand).map(hidden);
    (view.players[me] as { hand: VisibleCard[] }).hand = this.state.players[me].hand.map(card => this.shownCard(card));
    view.players.forEach((player, owner) => {
      const state = this.state.players[owner];
      player.discard = state.discard.map(card => this.shownCard(card));
      player.destroyed = state.destroyed.map(card => this.shownCard(card));
      player.bank.forEach((entry, index) => { entry.card = this.shownCard(state.bank[index].card); });
    });
    view.trash = this.state.trash.map(card => this.shownCard(card));
    const visiblePower = (placement: Deployment): VisiblePlacement => ({
      ...structuredClone(placement),
      card: placement.revealed ? this.shownCard(placement.card, this.cardPower(placement)) : { id: `hidden-placement-${placement.order}`, hidden: true },
    });
    view.nodes.forEach((node, i) => {
      // Closed Nodes reveal neither Location identity nor its rules/rewards to the client.
      if (!this.openNodes().includes(i)) node.location = null;
      node.cards[me] = this.state.nodes[i].cards[me].map(placement => placement.revealed ? visiblePower(placement) : { ...structuredClone(placement), card: this.shownCard(placement.card) });
      if (theirPlanning) {
        // A relocated card keeps the Node it had when planning began; its Power counts there too.
        const theirs = theirPlanning.nodes[i].map(placement => ({ ...placement, node: i }));
        node.cards[them] = theirs.map(visiblePower);
        const holo = this.state.nodes[i].holograms.reduce((sum, entry) => sum + (entry.owner === them ? entry.power : 0), 0);
        node.powers[them] = theirs.reduce((sum, placement) => sum + (placement.revealed ? this.cardPower(placement) : 0), this.state.nodes[i].powerModifiers[them] + holo);
        node.winner = nodeWinner(node.powers);
      } else node.cards[them] = this.state.nodes[i].cards[them].map(visiblePower);
    });
    return seat === 0 ? view : mirrorView(view);
  }

  private event(kind: RuntimeEvent["kind"], text: string, detail: Omit<RuntimeEvent, "id" | "kind" | "text"> = {}): RuntimeEvent {
    if (FAILED_OUTCOME.test(text)) this.failedOutcomes++;
    const output: RuntimeEvent = { id: ++this.serial, kind, text, ...detail, cycle: this.state.cycle, turn: this.state.turn, phase: this.state.phase };
    // Telemetry is observation only; a fault there must never interrupt play.
    try { this.telemetry?.record(output); } catch { /* ignored */ }
    return output;
  }

  /** Host seat for a Duration card entering the Effect Bank after Collapse. */
  private bankHostFor(owner: PlayerId, card: Pick<Card, "foreignBank">): PlayerId {
    return card.foreignBank ? (1 - owner) as PlayerId : owner;
  }

  /** Locate a Bank entry by card id across both seats. */
  private findBank(cardId: string): { host: PlayerId; index: number; entry: BankEntry } | null {
    for (const host of [0, 1] as const) {
      const index = this.state.players[host].bank.findIndex(entry => entry.card.id === cardId);
      if (index >= 0) return { host, index, entry: this.state.players[host].bank[index] };
    }
    return null;
  }

  private makeBankEntry(placement: Deployment): BankEntry {
    const timer = this.runtimeTimers.get(placement.card.id);
    const expiresCycle = timer && !timer.cycleBound || placement.card.duration === 99 || placement.card.durationPeriod === "runtime"
      ? undefined
      : this.state.cycle + placement.card.duration! - 1;
    return { card: placement.card, owner: placement.owner, enteredCycle: this.state.cycle, expiresCycle, order: placement.order };
  }

  /** Cards in any Effect Bank whose caster is `owner`. */
  private ownedBankCards(owner: PlayerId): Card[] {
    return this.state.players.flatMap(player => player.bank.filter(entry => entry.owner === owner).map(entry => entry.card));
  }

  /**
   * Effect Bank removal candidates for Bump / Trash / Destroy.
   * Self-bank cleanse (`foreign`) only hits infectors; enemy bank uses all occupants.
   */
  private bankRemovalCandidates(host: PlayerId, mode: "all" | "foreign"): BankEntry[] {
    const entries = this.state.players[host].bank;
    return mode === "foreign" ? entries.filter(entry => entry.owner !== host) : [...entries];
  }

  private bankRemovalMode(host: PlayerId, acting: PlayerId): "all" | "foreign" {
    return host === acting ? "foreign" : "all";
  }

  private activeCards(owner: PlayerId): Card[] {
    const player = this.state.players[owner];
    return [...player.draw, ...player.hand, ...player.discard, ...this.ownedBankCards(owner), ...this.state.nodes.flatMap(node => node.cards[owner].map(placement => placement.card))];
  }

  private refreshScores() {
    this.state.players.forEach((player, owner) => {
      player.totalVP = player.destructionVP + player.rewardVP + this.activeCards(owner as PlayerId).reduce((sum, card) => sum + cardVP(card), 0);
    });
  }

  private scoreBreakdown(owner: PlayerId): ScoreBreakdown {
    const player = this.state.players[owner], sources = this.rewardSources[owner];
    const active = this.activeCards(owner);
    const holograms = this.state.nodes.flatMap(node => node.holograms.filter(holo => holo.owner === owner).map(holo => holo.card));
    const ownedDeck = structuredClone([...active, ...holograms].map(card => this.shownCard(card)));
    const vpCards = structuredClone(active.filter(card => cardVP(card) !== 0).sort((a, b) => Number(cardVP(a) < 0) - Number(cardVP(b) < 0)));
    const tiers = this.config.nodePowerVPTiers ?? [];
    const tracked = this.thresholdVP[owner];
    const achievements: AchievementVPDetail | undefined =
      tiers.length
        ? {
          powerTiers: tiers.map(tier => ({
            exceedsPower: tier.exceedsPower,
            vp: tracked.power[tier.exceedsPower] ?? 0,
          })),
        }
        : undefined;
    return {
      total: player.totalVP, vpCards, ownedDeck,
      cardVP: vpCards.reduce((sum, card) => sum + cardVP(card), 0),
      locationVP: sources.location, circuitVP: sources.circuit,
      effectVP: player.rewardVP - sources.location - sources.circuit,
      destructionVP: player.destructionVP,
      ...(achievements ? { achievements } : {}),
    };
  }

  private locationWins(): [number, number] {
    return [this.state.nodes.filter(node => node.winner === 0).length, this.state.nodes.filter(node => node.winner === 1).length];
  }

  private auraBonus(placement: Deployment): number {
    if (placement.node < 0 || !placement.revealed) return 0;
    const allies = this.state.nodes[placement.node]?.cards[placement.owner] ?? [];
    return allies.reduce((sum, other) => {
      if (other.card.id === placement.card.id || !other.revealed) return sum;
      return sum + (other.card.aura ?? 0) + (other.card.modifiers ?? []).filter(modifier => modifier.kind === 'powerAuraAtLocation').reduce((total, modifier) => total + (modifier.amount ?? 0), 0);
    }, 0);
  }

  private sourcedPower(card: Card, owner?: PlayerId): number {
    switch (card.powerSource) {
      case "trash": return this.state.trash.length;
      case "destroyed": return this.state.players.reduce((sum, player) => sum + player.destroyed.length, 0);
      case "moved": return this.state.movedTotal;
      case "movedByOwner": {
        const seat = owner ?? this.cardOwner(card);
        return seat === undefined ? 0 : this.state.players[seat].moved;
      }
      default: return 0;
    }
  }

  /** Printed Power plus any live count the card draws its Power from, before lasting changes. */
  private printedPower(card: Card): number {
    return (card.power ?? 0) + this.sourcedPower(card);
  }

  /** Power a card has off the board: printed, live bonus and lasting change, never below its floor. */
  private livePower(card: Card): number {
    return Math.max(cardPowerFloor(card), this.printedPower(card) + (card.powerDelta ?? 0));
  }

  /** A copy for the client showing live Power; `basePower` marks any difference from the printed value. */
  private shownCard(card: Card, live = this.livePower(card)): Card {
    const copy = structuredClone(card);
    const withPower = (() => {
      if (card.power === undefined && !card.powerDelta && !card.powerSource) return copy;
      const printed = card.power ?? 0;
      return { ...copy, power: live, ...(live !== printed ? { basePower: printed } : {}) };
    })();
    return withPower;
  }

  private cardPower(placement: Deployment, withAura = true): number {
    const node = placement.node >= 0 ? this.state.nodes[placement.node] : undefined;
    const solo = node ? whilePowerBonus(node.location?.whiles, revealedAtNode(node.cards.flat()), placement) : 0;
    return effectiveCardPower(placement, (withAura ? this.auraBonus(placement) : 0) + this.sourcedPower(placement.card, placement.owner) + solo);
  }

  private recalculate() {
    this.state.nodes.forEach((node, nodeIndex) => {
      node.powers = node.cards.map((cards, owner) => {
        const fromCards = cards.reduce((sum, placement) => sum + (placement.revealed ? this.cardPower(placement) : 0), node.powerModifiers[owner]);
        const fromHolograms = node.holograms.reduce((sum, hologram) => sum + (hologram.owner === owner ? hologram.power : 0), 0);
        const base = fromCards + fromHolograms;
        const factor = this.nodePowerFactor(nodeIndex, owner as PlayerId);
        return factor === 1 ? base : Math.round(base * factor * 100) / 100;
      }) as [number, number];
      node.winner = nodeWinner(node.powers);
    });
  }

  /** Live × factor from multiplyNode triggers and multiplyNodePower mods on your revealed cards here. */
  private nodePowerFactor(node: number, owner: PlayerId): number {
    let factor = 1;
    for (const placement of this.activeTriggerHosts()) {
      if (placement.owner !== owner || placement.node !== node) continue;
      for (const trigger of this.activeCardTriggers(placement)) {
        if (trigger.kind !== "multiplyNode") continue;
        if (trigger.random && trigger.rolled === undefined) {
          // Discrete 10% steps (e.g. 1.1, 1.2, …, 2.0) so Expo-Net lands on 10–100%.
          const step = 0.1;
          const minSteps = Math.round(trigger.min / step);
          const maxSteps = Math.round(trigger.max / step);
          const span = Math.max(0, maxSteps - minSteps);
          const picked = minSteps + (span > 0 ? Math.floor(this.config.random() * (span + 1)) : 0);
          (trigger as { rolled?: number }).rolled = Math.round(picked * step * 100) / 100;
        }
        factor *= trigger.random ? (trigger.rolled ?? trigger.min) : trigger.min;
      }
      if (!this.ongoingSuppressed(placement)) for (const mod of placement.card.modifiers ?? []) {
        if (mod.kind === "multiplyNodePower" && typeof mod.amount === "number" && mod.amount > 0) factor *= mod.amount;
      }
    }
    return factor;
  }

  /** Cards plus holograms for one seat at a Node (capacity 4). */
  private occupancy(node: number, owner: PlayerId): number {
    const state = this.state.nodes[node];
    return state.cards[owner].length + state.holograms.filter(entry => entry.owner === owner).length;
  }

  /** Mirrored Node for Superpositioning: N1↔N5, N2↔N4; N3 is null (no-op). */
  private mirroredNode(node: number): number | null {
    if (node === 0) return 4;
    if (node === 1) return 3;
    if (node === 3) return 1;
    if (node === 4) return 0;
    return null;
  }

  private stripModifiers(card: Card) {
    if (card.modifiers?.length) delete card.modifiers;
  }

  /** Runtime / ephemeral cards leave the game instead of entering Discard, Trash, Destroyed, or Bank. */
  private isRuntimeCard(card: Card): boolean {
    return card.cardClass === "Runtime" || !!card.ephemeral;
  }

  /** Cards that count Runtime turns: turn durations, plus any duration carrying Recurring or Scheduled steps. */
  private turnTimed(card: Card): boolean {
    return card.durationPeriod === "runtime" || !!card.duration && (!!card.recurring?.length || !!card.schedule?.length);
  }

  /**
   * Sends a card that left play to `zone`; returns false when a Runtime card was removed from the
   * game instead of entering Trash/Destroyed/Discard. Destroy/trash of Runtime still counts as a
   * destroy/trash for Ongoing listeners and telemetry — callers must fire those even when false.
   */
  private retire(card: Card, owner: PlayerId, zone: "trash" | "destroyed" | "discard"): boolean {
    this.runtimeTimers.delete(card.id);
    this.expiredOnBoard.delete(card.id);
    if (this.isRuntimeCard(card)) { this.stripModifiers(card); return false; }
    if (zone === "trash") this.state.trash.push(card);
    else if (zone === "destroyed") this.state.players[owner].destroyed.push(card);
    else this.state.players[owner].discard.push(card);
    return true;
  }

  /** Log line for destroy/trash when the card may or may not enter the destination pile. */
  private retireVerb(action: "destroys" | "trashes", sourceName: string, cardName: string, kept: boolean, from?: string): string {
    const where = from ? ` from ${from}` : "";
    if (kept) return `${sourceName} ${action} ${cardName}${where}.`;
    return `${sourceName} ${action} ${cardName}${where} (removed from the game).`;
  }

  private timerUntil(timer: RuntimeTimer) {
    return Math.max(timer.formExpiresAt, ...timer.morphTriggers.map(trigger => trigger.expiresAt));
  }

  /**
   * Effect steps a banked card still has to resolve: Recurring and Scheduled steps on the Runtime
   * turns it stays active, plus its On Collapse steps at each Effect Bank resolution it remains for.
   * Null when either kind never runs out.
   */
  private bankEffectsLeft(entry: BankEntry): number | null {
    const { card } = entry, timer = this.runtimeTimers.get(card.id);
    const { cycle, turn, phase } = this.state;
    const thisCollapseDone = this.bankResolvedCycle === cycle || phase === "draft" || phase === "gameover";
    const firstCollapse = thisCollapseDone ? 1 : 0;
    const collapseSteps = this.hookEffects(card, "onCollapse").length;
    const timeBound = !!timer && !timer.cycleBound;
    let collapses: number;
    if (timeBound) {
      const until = this.timerUntil(timer!);
      if (!Number.isFinite(until)) collapses = Infinity;
      else { const atTurn3 = timer!.age + 3 - turn; collapses = until < atTurn3 ? 0 : Math.max(0, Math.floor((until - atTurn3) / 3) + 1 - firstCollapse); }
    } else collapses = entry.expiresCycle === undefined ? Infinity : Math.max(0, entry.expiresCycle - cycle + 1 - firstCollapse);
    if (collapseSteps && !Number.isFinite(collapses)) return null;
    let total = collapseSteps * collapses;
    if (!timer) return total;
    const lastAge = timeBound ? this.timerUntil(timer) : entry.expiresCycle === undefined ? Infinity : timer.age + entry.expiresCycle - cycle;
    if (!Number.isFinite(lastAge) && (this.steps(card.recurring, "card").length || timer.morphTriggers.some(trigger => trigger.cadence === "recurring" && !Number.isFinite(trigger.expiresAt)))) return null;
    const horizon = Number.isFinite(lastAge) ? lastAge : timer.age + 48;
    for (let age = timer.age; age <= horizon; age++) for (const timing of ["start", "end"] as const) {
      if (age * 2 + (timing === "end" ? 1 : 0) <= (timer.firedSlot ?? -1)) continue;
      total += this.scheduledEffects({ ...timer, age }, timing).length;
    }
    return total;
  }

  private rememberMorphTriggers(timer: RuntimeTimer, card: Card) {
    if (!this.turnTimed(card) || !card.duration) return;
    const origin = card.definitionId ?? card.id;
    const expiresAt = card.duration === 99 || card.durationPeriod !== "runtime" ? Infinity : timer.formStartAge + card.duration - 1;
    const add = (trigger: MorphTrigger) => {
      if (!timer.morphTriggers.some(existing => existing.origin===trigger.origin && existing.sourceStartAge===trigger.sourceStartAge && existing.cadence===trigger.cadence && existing.slot===trigger.slot)) timer.morphTriggers.push(trigger);
    };
    this.steps(card.recurring,"card").forEach((effect,index)=>{if(effect.action==="morph")add({effect,cadence:"recurring",origin,sourceStartAge:timer.formStartAge,slot:`recurring-${index}`,expiresAt});});
    (card.schedule??[]).forEach((entry,entryIndex)=>this.steps(entry.effects,"card").forEach((effect,effectIndex)=>{if(effect.action==="morph")add({effect,cadence:"scheduled",origin,sourceStartAge:timer.formStartAge,slot:`schedule-${entryIndex}-${effectIndex}`,at:timer.formStartAge+entry.at-1,timing:entry.timing??"start",expiresAt});}));
  }

  private scheduledEffects(timer: RuntimeTimer, timing: "start" | "end") {
    const { card } = timer.placement;
    const formAge=timer.age-timer.formStartAge+1;
    const live = [
      ...(timing === "start" && formAge>=1 ? this.steps(card.recurring, "card") : []),
      ...(card.schedule ?? []).filter(entry => entry.at === formAge && (entry.timing ?? "start") === timing).flatMap(entry => this.steps(entry.effects, "card")),
    ];
    const retained=timer.morphTriggers.filter(trigger=>timer.age<=trigger.expiresAt &&
      (trigger.cadence==="recurring"?timing==="start":trigger.at===timer.age&&trigger.timing===timing));
    const signature=(effect:EffectStep)=>JSON.stringify([effect.formIds,effect.selection??"sequential"]);
    const liveCounts=new Map<string,number>();
    for(const effect of live)if(effect.action==="morph"){
      const key=signature(effect);
      liveCounts.set(key,(liveCounts.get(key)??0)+1);
    }
    const perOrigin=new Map<string,Map<string,number>>();
    for(const trigger of retained){
      const key=signature(trigger.effect), origin=`${trigger.origin}:${trigger.sourceStartAge}`;
      const origins=perOrigin.get(key)??new Map<string,number>();
      origins.set(origin,(origins.get(origin)??0)+1);
      perOrigin.set(key,origins);
    }
    const desired=new Map<string,number>(liveCounts);
    for(const [key,origins] of perOrigin)desired.set(key,Math.max(desired.get(key)??0,...origins.values()));
    const emitted=new Map(liveCounts);
    const appended=retained.filter(trigger=>{
      const key=signature(trigger.effect);
      if((emitted.get(key)??0)>=(desired.get(key)??0))return false;
      emitted.set(key,(emitted.get(key)??0)+1);
      return true;
    }).map(trigger=>trigger.effect);
    return [...live,...appended];
  }

  addEvaluationCard(definitionId: string, owner:PlayerId=0): RuntimeEvent {
    if(!this.config.strategicMarket || this.state.phase!=="runtime" || this.queue.length || this.state.choice || this.planningSnapshot.some(Boolean))throw new Error("Add evaluation cards only before planning placements at a Runtime boundary.");
    const definition=(this.config.content?.cards??EVALUATION_ALL_CARDS).find(card=>(card.definitionId ?? card.id)===definitionId);
    if(!definition)throw new Error("Unknown evaluation card.");
    const card={...structuredClone(definition),id:`${owner}:evaluation-${++this.acquired}`};
    const player=this.state.players[owner],before=player.hand.length;
    player.hand.push(card);this.refreshScores();
    return this.event("draw",`Added ${card.name} to evaluation hand.`,{owner,targetOwner:owner,cardId:card.id,definitionId,target:"hand",amount:1,before,after:player.hand.length});
  }

  /** A human seat places a card from its hand face down; reversible with undoAllPlanning until the seat commits. */
  deploy(cardId: string, node: number, owner: PlayerId = 0): RuntimeEvent {
    if (this.state.phase !== "runtime" || this.queue.length) throw new Error("Deployment is only available during Runtime.");
    this.assertHuman(owner);
    if (this.state.turnReady[owner]) throw new Error("This seat has committed its turn.");
    const card = this.state.players[owner].hand.find(item => item.id === cardId);
    if (card) {
      const legalNodes = this.openNodes().filter(candidate => !canDeploy(card, this.state.turn, candidate, this.occupancy(candidate, owner), this.playableNodeList()) && !this.playsBlocked(candidate));
      this.recordDecision({ kind: "human-deploy", cycle: this.state.cycle, turn: this.state.turn, owner, card: card.name, definitionId: card.definitionId ?? card.id, node, legalNodes });
    }
    const step = this.takePlanningSnapshot(owner);
    const snapshot = this.planningSnapshot[owner] ?? step;
    const event = this.place(owner, cardId, node);
    this.planningSnapshot[owner] = snapshot;
    this.planningSteps[owner].push(step);
    return event;
  }

  /** Spend a revealed board card's once-per-game Activate ability. */
  activate(cardId: string, owner: PlayerId = 0): RuntimeEvent {
    if (this.state.phase !== "runtime" || this.queue.length || this.state.choice) throw new Error("Activate is only available during Runtime with no open effects.");
    this.assertHuman(owner);
    if (this.state.turnReady[owner]) throw new Error("This seat has committed its turn.");
    const placement = this.findLivePlacement(cardId);
    if (!placement || !this.canActivate(placement, owner)) throw new Error("That card cannot Activate.");
    // Activate is a planning action like a placement: Undo takes it back, and it resolves in sequence with the cards.
    const step = this.takePlanningSnapshot(owner);
    const snapshot = this.planningSnapshot[owner] ?? step;
    this.armActivate(placement, owner, ++this.order);
    this.planningSnapshot[owner] = snapshot;
    this.planningSteps[owner].push(step);
    return this.event("actions", `${placement.card.name}: Activate.`, {
      owner, cardId: placement.card.id, node: placement.node, source: "card", sourceName: placement.card.name, amount: 1,
    });
  }

  /** Spends the Activate and queues its steps: choices run now, mutations wait for its slot in the reveal sequence. */
  private armActivate(placement: Deployment, owner: PlayerId, order: number, bodies: (() => RuntimeEvent)[] = []): void {
    this.activatedCardIds.add(placement.card.id);
    this.armedActivates.push({ owner, cardId: placement.card.id, order, bodies });
    const steps = this.steps(placement.card.activate, "card");
    if (!steps.length) return;
    const ctx = this.cardContext(placement);
    this.collectingActivateChoices = true;
    this.queue.unshift(
      ...steps.map(step => () => this.resolveStep(ctx, step)),
      () => {
        this.collectingActivateChoices = false;
        return this.event("actions", `${placement.card.name}: Activate locks in. Effect resolves in turn order after both players end their turn.`, {
          owner, cardId: placement.card.id, node: placement.node, source: "card", sourceName: placement.card.name, amount: 0,
        });
      },
    );
  }

  /** Mutations an armed Activate holds until its slot; they join the Activate currently being armed. */
  private deferActivate(body: () => RuntimeEvent) {
    this.armedActivates.at(-1)?.bodies.push(body);
  }

  /** Arms an AI kill-shot Activate at `order` in the seat's reveal sequence and settles its choices at once. */
  private fireAiActivate(placement: Deployment, owner: PlayerId, order: number) {
    this.recordDecision({ kind: "choice", cycle: this.state.cycle, turn: this.state.turn, owner, source: placement.card.name, prompt: "Activate", picked: ["kill shot"], method: "brain" });
    const announce = () => this.event("actions", `${placement.card.name}: Activate.`, {
      owner, cardId: placement.card.id, node: placement.node, source: "card", sourceName: placement.card.name, amount: 1,
    });
    const held = this.queue;
    this.queue = [];
    this.armActivate(placement, owner, order, [announce]);
    for (let guard = 0; this.queue.length && guard < 1000; guard++) this.queue.shift()!();
    this.queue = held;
    this.collectingActivateChoices = false;
  }

  /**
   * Whether this Activate destroys an enemy Server this turn. Its Drain lands first, then the seat's cards placed this
   * turn reveal, so their Drain finishes what the Activate leaves; the Activate must add a kill those cards lack alone.
   */
  private activateKillsServer(placement: Deployment, owner: PlayerId): boolean {
    const shot = this.killShotHits(placement, owner);
    if (!shot) return false;
    const enemy = (1 - owner) as PlayerId;
    const incoming = this.state.nodes.flatMap(node => node.cards[owner]).filter(entry => !entry.revealed).flatMap(entry => this.revealDrainHits(entry.card));
    return this.serverKills(enemy, [...shot, ...incoming]) > this.serverKills(enemy, incoming);
  }

  /** Enemy Server Drain an Activate buys, or null when it has none or its sacrifice cannot be paid right now. */
  private killShotHits(placement: Deployment, owner: PlayerId): DrainHit[] | null {
    const hits: DrainHit[] = [];
    for (const step of this.steps(placement.card.activate, "card")) {
      if (step.action === "sacrificeCards") {
        const revealedHere = this.state.nodes[placement.node].cards[owner].filter(entry => entry.revealed).length;
        if (revealedHere < (step.pick?.count ?? 1)) return null;
      }
      hits.push(...drainHits([step, ...(step.then ?? [])]));
    }
    return hits.length ? hits : null;
  }

  /** Enemy Server Drain a card deals on Reveal (follow-ups of a declinable cost are not counted on). */
  private revealDrainHits(card: Card): DrainHit[] {
    return this.steps(card.onReveal, "card").flatMap(step => drainHits(step.optional ? [step] : [step, ...(step.then ?? [])]));
  }

  /** How many of the target's Servers the hits destroy, applied in order. */
  private serverKills(target: PlayerId, hits: readonly DrainHit[]): number {
    let servers = this.state.players[target].servers, kills = 0;
    for (const hit of hits) {
      for (const slot of hit.slot === "both" ? ["primary", "backup"] as const : [hit.slot]) {
        const result = this.applyTargetedServerEffect(servers, "drain", hit.amount, slot === "auto" ? undefined : slot);
        servers = result.servers;
        if (result.destructionVP > 0) kills++;
      }
    }
    return kills;
  }

  /**
   * Attack cards in hand the seat should place this turn because, with a ready kill-shot Activate, their Reveal Drain
   * brings an enemy Server into reach. Empty when the Activate kills alone or the hand cannot close the gap.
   */
  private killShotSupport(owner: PlayerId, hand: readonly Card[]): Set<string> {
    const enemy = (1 - owner) as PlayerId;
    const shot = this.state.nodes.flatMap(node => node.cards[owner])
      .filter(placement => this.canActivate(placement, owner))
      .map(placement => this.killShotHits(placement, owner)).find(Boolean);
    if (!shot || this.serverKills(enemy, shot)) return new Set();
    const total = (hits: readonly DrainHit[]) => hits.reduce((sum, hit) => sum + hit.amount, 0);
    const attackers = hand.map(card => ({ card, hits: this.revealDrainHits(card) }))
      .filter(entry => entry.hits.length && this.openNodes().some(node => !canDeploy(entry.card, this.state.turn, node, this.occupancy(node, owner), this.playableNodeList()) && !this.playsBlocked(node)))
      .sort((a, b) => total(b.hits) - total(a.hits));
    const support = new Set<string>(), hits = [...shot];
    for (const { card, hits: drain } of attackers) {
      support.add(card.id);
      hits.push(...drain);
      if (this.serverKills(enemy, hits)) return support;
    }
    return new Set();
  }

  private canActivate(placement: Deployment, owner: PlayerId): boolean {
    if (placement.owner !== owner || !placement.revealed || placement.node < 0) return false;
    if (this.activatedCardIds.has(placement.card.id)) return false;
    if (this.collapseResolvedNodes.has(placement.node)) return false;
    return this.steps(placement.card.activate, "card").length > 0;
  }

  /**
   * After a lasting Power change on a board card, enqueue edge-triggered power-threshold Ongoings
   * on that same card (doubled / tripled / lost X / reached X).
   */
  private enqueuePowerThresholdReactions(card: Card, before: number, after: number): void {
    if (before === after) return;
    const host = this.findLivePlacement(card.id);
    if (!host?.revealed || host.node < 0 || this.collapseResolvedNodes.has(host.node)) return;
    if (!this.activeTriggerHosts().some(entry => entry.card.id === host.card.id)) return;
    const printed = this.printedPower(card);
    const callbacks: (() => RuntimeEvent)[] = [];
    // A Power-threshold listener is triggered by its own host, so relation:"trigger" means this card.
    const ctx = { ...this.cardContext(host), triggerPlacement: host };
    for (const trigger of this.activeCardTriggers(host)) {
      let fire = false;
      switch (trigger.kind) {
        case "powerDoubled":
          fire = printed > 0 && before < printed * 2 && after >= printed * 2;
          break;
        case "powerTripled":
          fire = printed > 0 && before < printed * 3 && after >= printed * 3;
          break;
        case "powerLost":
          fire = before > printed - trigger.amount && after <= printed - trigger.amount;
          break;
        case "powerReached":
          fire = before < trigger.power && after >= trigger.power;
          break;
        default:
          break;
      }
      if (!fire || !("then" in trigger)) continue;
      for (const step of trigger.then) callbacks.push(() => this.resolveStep(ctx, step));
    }
    if (callbacks.length) this.queue.unshift(...callbacks);
  }

  /** setPowerDelta + power-threshold Ongoing reactions when live Power actually changes. */
  private applyPowerDelta(card: Card, nextDelta: number): void {
    const before = this.livePower(card);
    setPowerDelta(card, nextDelta);
    this.enqueuePowerThresholdReactions(card, before, this.livePower(card));
  }

  private takePlanningSnapshot(owner: PlayerId): PlanningSnapshot {
    const player = this.state.players[owner];
    return {
      hand: [...player.hand],
      nodes: this.state.nodes.map(node => [...node.cards[owner]]), order: this.order,
      relocatedThisTurn: [...this.relocatedThisTurn[owner]], relocatedThisCycle: [...this.relocatedThisCycle[owner]],
      moved: player.moved, deferred: this.deferredMoves[owner].length,
      activated: this.armedActivates.filter(entry => entry.owner === owner).map(entry => entry.cardId),
    };
  }

  undoAllPlanning(owner: PlayerId = 0): RuntimeEvent {
    const snapshot = this.planningSnapshot[owner];
    if (this.state.phase !== "runtime" || this.queue.length || this.state.choice || !snapshot || this.state.turnReady[owner]) throw new Error("No reversible planning actions are available.");
    this.restorePlanning(owner, snapshot);
    this.planningSnapshot[owner] = null;
    this.planningSteps[owner] = [];
    this.recalculate();
    this.recordDecision({ kind: "human-undo", cycle: this.state.cycle, turn: this.state.turn, owner, scope: "all" });
    return this.event("turn", "All planning actions undone. Moved cards return, and hand order is restored.", {owner});
  }

  /** Steps back one deploy or relocate; the last step back also clears the turn's planning snapshot. */
  undoLastPlanning(owner: PlayerId = 0): RuntimeEvent {
    const step = this.planningSteps[owner].at(-1);
    if (this.state.phase !== "runtime" || this.queue.length || this.state.choice || !step || !this.planningSnapshot[owner] || this.state.turnReady[owner]) throw new Error("No reversible planning actions are available.");
    this.planningSteps[owner].pop();
    this.restorePlanning(owner, step);
    if (!this.planningSteps[owner].length) this.planningSnapshot[owner] = null;
    this.recalculate();
    this.recordDecision({ kind: "human-undo", cycle: this.state.cycle, turn: this.state.turn, owner, scope: "last" });
    return this.event("turn", "Last planning action undone.", {owner});
  }

  private restorePlanning(owner: PlayerId, snapshot: PlanningSnapshot) {
    const player = this.state.players[owner];
    player.hand = [...snapshot.hand];
    this.state.nodes.forEach((node, index) => {
      node.cards[owner] = [...snapshot.nodes[index]];
      node.cards[owner].forEach(placement => { placement.node = index; });
    });
    // Activates armed after the snapshot are taken back and can be used again.
    const kept = new Set(snapshot.activated);
    for (const entry of this.armedActivates.filter(item => item.owner === owner && !kept.has(item.cardId))) this.activatedCardIds.delete(entry.cardId);
    this.armedActivates = this.armedActivates.filter(item => item.owner !== owner || kept.has(item.cardId));
    // `order` only rewinds while no later placement or Activate by the other seat depends on it.
    const otherLater = this.state.nodes.some(node => node.cards[1 - owner].some(placement => placement.order > snapshot.order))
      || this.armedActivates.some(item => item.owner !== owner && item.order > snapshot.order);
    if (!otherLater) this.order = snapshot.order;
    this.relocatedThisTurn[owner] = new Set(snapshot.relocatedThisTurn);
    this.relocatedThisCycle[owner] = new Set(snapshot.relocatedThisCycle);
    this.state.movedTotal = Math.max(0, this.state.movedTotal - (player.moved - snapshot.moved));
    player.moved = snapshot.moved;
    this.deferredMoves[owner].length = Math.min(this.deferredMoves[owner].length, snapshot.deferred);
  }

  /** Why a board card cannot relocate itself now, or null when it can. The movable mod allows once per Runtime turn;
      a card's own self-move allows once per turn or once per Cycle. Location `revealedCanMove` matches the per-turn cadence. */
  private relocateBlocker(placement: Deployment): string | null {
    if (!placement.revealed) return "Movable card is not on the board.";
    const card = placement.card;
    const freeMove = !!this.state.nodes[placement.node]?.location?.passives?.revealedCanMove;
    const perTurn = (card.modifiers ?? []).some(modifier => modifier.kind === 'movableEachTurn') || card.selfMove === "turn" || freeMove;
    if (perTurn) return this.relocatedThisTurn[placement.owner].has(card.id) ? "This card already moved this turn." : null;
    if (card.selfMove === "cycle") return this.relocatedThisCycle[placement.owner].has(card.id) ? "This card already moved this Cycle." : null;
    return "This card is not movable.";
  }

  /** Free relocate for a revealed card with the movable mod or its own self-move. */
  relocateCard(cardId: string, destination: number, owner: PlayerId = 0): RuntimeEvent {
    if (this.state.phase !== "runtime" || this.queue.length || this.state.choice) throw new Error("Finish the current resolution first.");
    const placement = this.state.nodes.flatMap(node => node.cards[owner]).find(item => item.card.id === cardId);
    if (!placement) throw new Error("Movable card is not on the board.");
    const blocker = this.relocateBlocker(placement);
    if (blocker) throw new Error(blocker);
    if (!this.moveDestinations(placement).includes(destination)) throw new Error("Destination Node is unavailable.");
    if (this.state.turnReady[owner]) throw new Error("This seat has committed its turn.");
    const human = !this.aiSeats.includes(owner);
    const step = human ? this.takePlanningSnapshot(owner) : null;
    const snapshot = human ? this.planningSnapshot[owner] ?? step : null;
    const event = this.movePlacement(placement, destination, placement, true);
    this.relocatedThisTurn[owner].add(cardId);
    this.relocatedThisCycle[owner].add(cardId);
    if (snapshot && step) { this.planningSnapshot[owner] = snapshot; this.planningSteps[owner].push(step); }
    return { ...event, text: `${placement.card.name} relocates to Node ${destination + 1}.` };
  }

  /** Fire the held reactions to this turn's planning relocates, ahead of the reveal window. */
  private flushDeferredMoves() {
    const held = [...this.deferredMoves[0], ...this.deferredMoves[1]];
    this.deferredMoves = [[], []];
    for (const fire of held) fire();
  }

  private place(owner: PlayerId, cardId: string, node: number): RuntimeEvent {
    const player = this.state.players[owner];
    const card = player.hand.find(item => item.id === cardId);
    if (!card) throw new Error("Card is not in this player's hand.");
    if (!this.state.nodes[node]) throw new Error("Unknown Node.");
    const reason = canDeploy(card, this.state.turn, node, this.occupancy(node, owner), this.playableNodeList());
    if (reason) throw new Error(reason);
    if (this.playsBlocked(node)) throw new Error(BLOCKAID_REASON);
    player.hand = player.hand.filter(item => item.id !== cardId);
    this.state.nodes[node].cards[owner].push({ card, owner, node, order: ++this.order, revealed: false });
    this.recalculate();
    // The card's identity is the owner's secret until it reveals: the AI's placements are announced face down, and a
    // human's placement carries the public wording for the other seat (see redactEvent).
    const publicText = `${this.subject(owner)} deployed a face-down card.`;
    if (this.aiSeats.includes(owner)) return this.event("deploy", publicText, { node, owner });
    return this.event("deploy", `${card.name} placed. End Turn to commit your plan.`, { node, owner, cardId, publicText });
  }

  private get strategy(): StrategyProfile { return this.config.strategy ?? DEFAULT_STRATEGY; }
  private baseStrategyOf(owner: PlayerId): StrategyProfile { return this.config.seatStrategies?.[owner] ?? this.strategy; }
  /** The seat's playing profile: its own, reweighted by its pivot stance while board reading is on. */
  private strategyOf(owner: PlayerId): StrategyProfile {
    const profile = this.baseStrategyOf(owner);
    const stance = this.pivotStance[owner];
    if (stance === "race" || !this.readsBoard(owner)) return profile;
    return stanceProfile(profile, stance, {
      enemyPrimaryDown: this.state.players[1 - owner].servers.primary <= 0,
      theirKillProjected: this.raceProjection(owner).kill[1] !== null,
    });
  }

  /** Card definitions by id for the AI (morph forms); published content and built-in catalog are public. */
  private readonly lookupDefinition = (id: string): Card | undefined =>
    (this.config.content?.cards ?? EVALUATION_ALL_CARDS).find(card => (card.definitionId ?? card.id) === id);

  /** Only the owner's own cards and the public scoreboard; the local hand and draw order stay hidden. */
  private strategyContext(owner: PlayerId = 1): StrategyContext {
    const own = this.state.players[owner], enemy = this.state.players[1 - owner];
    const configuredPower = this.config.serverPower ?? serverMaximums;
    const max = configuredPower.primary + configuredPower.backup;
    const enemySeat = (1 - owner) as PlayerId;
    const opponentBoughtIds = this.purchases
      .filter(purchase => purchase.cycle === this.state.cycle && purchase.owner === enemySeat)
      .map(purchase => purchase.definitionId);
    return {
      cycle: this.state.cycle, finalCycle: this.config.lastCycle ?? DEFAULT_LAST_CYCLE,
      owned: [...own.draw, ...own.hand, ...own.discard, ...this.ownedBankCards(owner)],
      ownServers: own.servers.primary + own.servers.backup, ownServersMax: max,
      enemyServers: enemy.servers.primary + enemy.servers.backup, enemyServersMax: max,
      opponentBoughtIds,
      lookup: this.lookupDefinition,
      runtimeHacks: this.runtimeHacks(),
      ...this.boardRead(owner),
    };
  }

  /** Strategy context built from the seat's fog-safe view plus its own known deck contents. */
  private observedStrategyContext(owner: PlayerId, extras?: { opponentBoughtIds?: readonly string[] }): StrategyContext {
    const configuredPower = this.config.serverPower ?? serverMaximums;
    return {
      ...strategyContextFromObservation(
        createBotObservation(this.view(owner), this.deckList(owner), {
          serverPower: { ...(this.config.serverPower ?? serverMaximums) },
          serverVP: { ...(this.config.serverVP ?? defaultServerVP) },
        }),
        configuredPower.primary + configuredPower.backup,
        this.lookupDefinition,
        extras?.opponentBoughtIds,
        this.runtimeHacks(),
      ),
      ...this.boardRead(owner),
    };
  }

  /** Visible enemy Power at a Node: revealed Power plus occupancy of face-down enemy cards (unknown strength). */
  private visibleEnemyPower(node: number, enemy: PlayerId): number {
    const state = this.state.nodes[node];
    const revealed = state.powers[enemy];
    const faceDown = state.cards[enemy].filter(placement => !placement.revealed).length;
    return revealed + faceDown;
  }

  /** Reward same-node deploys that complete a public Runtime Hack recipe with an ally already queued here. */
  private runtimeHackPairBonus(card: Card, allies: readonly Card[]): number {
    const id = card.definitionId ?? card.id;
    const allyIds = new Set(allies.map(ally => ally.definitionId ?? ally.id));
    return this.runtimeHacks().reduce((sum, hack) => sum + (hack.cards.includes(id) && hack.cards.some(other => other !== id && allyIds.has(other)) ? 18 : 0), 0);
  }

  private silencesEnemyOngoing(card: Card): boolean {
    return this.steps(card.onReveal, "card").some(step => step.action === "silenceOngoing" && step.target?.type === "card" && step.target.who === "opponent");
  }

  private enemyOngoingAtNode(node: number, enemy: PlayerId): boolean {
    return this.state.nodes[node].cards[enemy].some(placement => placement.revealed && !!(placement.card.triggers?.length || placement.card.recurring?.length));
  }

  /**
   * One AI seat's Runtime turn: the brain's plan. If planning throws, the Level A plan stands in for an Expert plan;
   * if that throws too, the seat places nothing this turn (SPEC Section 5 ladder, levels 2 and 4).
   */
  private aiRuntimeTurn(owner: PlayerId) {
    const script = this.forkScript;
    if (script?.committed.includes(owner)) return;
    if (script?.seat === owner) { this.commitAiPlan(owner, scriptedPlan(script.steps)); return; }
    const failed = (error: unknown) => this.recordDecision({ kind: "ai-illegal", cycle: this.state.cycle, turn: this.state.turn, owner, source: "planner", prompt: "Runtime turn", attempted: [], reason: error instanceof Error ? error.message : String(error) });
    const expert = !script && this.knobsOf(owner)?.lookahead === 2;
    let plan: RuntimePlan;
    try {
      plan = expert ? this.expertPlan(owner) : this.planAiTurn(owner);
    } catch (error) {
      failed(error);
      try {
        if (!expert) throw error;
        plan = this.planAiTurn(owner);
      } catch (inner) {
        if (inner !== error) failed(inner);
        this.recordDecision({ kind: "plan", cycle: this.state.cycle, turn: this.state.turn, owner, method: "fallback-first", steps: 0, reordered: false, terminal: null, kills: 0 });
        return;
      }
      this.commitAiPlan(owner, plan, "fallback-fast");
      return;
    }
    this.commitAiPlan(owner, plan);
  }

  private planAiTurn(owner: PlayerId, options: { pickIndex?: (scores: readonly number[]) => number; selective?: boolean } = {}): RuntimePlan {
    const profile = this.strategyOf(owner);
    const observation = createBotObservation(this.view(owner), this.deckList(owner), {
      serverPower: { ...(this.config.serverPower ?? serverMaximums) },
      serverVP: { ...(this.config.serverVP ?? defaultServerVP) },
    });
    const configuredPower = this.config.serverPower ?? serverMaximums;
    const knobs = this.knobsOf(owner);
    const context = {
      ...strategyContextFromObservation(observation, configuredPower.primary + configuredPower.backup, this.lookupDefinition),
      ...(blind(knobs, "createdCards") ? { ignoreCreated: true } : {}),
    };
    const wins = this.locationWins();
    const activates = blind(knobs, "activate") ? [] : this.state.nodes.flatMap(node => node.cards[owner]).flatMap(placement => {
      if (!this.canActivate(placement, owner)) return [];
      const hits = this.killShotHits(placement, owner);
      return hits ? [{ cardId: placement.card.id, card: placement.card, node: placement.node, hits }] : [];
    });
    return planRuntimeTurn({
      observation, profile, context,
      strategicMarket: Boolean(this.config.strategicMarket),
      occupancy: [0, 1, 2, 3, 4].map(node => this.occupancy(node, owner)),
      locationWins: [wins[owner], wins[1 - owner]],
      forced: blind(knobs, "activate") ? new Set() : this.killShotSupport(owner, observation.me.hand),
      activates,
      hacks: this.runtimeHacks(),
      pickIndex: options.pickIndex ?? this.pickFor(owner),
      ...(options.selective === false ? { selective: false } : {}),
      ...(knobs ? {
        beamWidth: knobs.beamWidth,
        relocate: !blind(knobs, "relocate"),
        orderSearch: !blind(knobs, "revealOrder"),
        combos: knobs.lookahead > 0,
        enemyCounters: !blind(knobs, "enemyCounters") || knobs.opponentModel !== "none",
        locations: !blind(knobs, "locations"),
        ...(knobs.mistakeRate > 0 && !options.pickIndex ? { mistake: (legal: number) => this.skillRandom() < knobs.mistakeRate ? Math.floor(this.skillRandom() * legal) : null } : {}),
      } : {}),
    });
  }

  /**
   * Expert turn plan: Level A's best plan plus its closest alternatives, scored in engine forks over the same
   * hidden-card samples. Alternatives: flip the most near-tied Node pick to the runner-up, deploy every card on turns
   * 1-2 (no lane filter), hold the lowest-priority card back (turns 1-2), then further Node flips. Noise is off:
   * Level A's Node picks are argmax. Over the wall-clock cap with no complete sample, Level A's plan stands.
   */
  private expertPlan(owner: PlayerId): RuntimePlan {
    const started = this.now();
    const budget = this.config.lookaheadBudget ?? {};
    const knobs = this.knobsOf(owner);
    const samples = Math.max(1, budget.determinizations ?? (knobs?.determinizations || EXPERT_DETERMINIZATIONS));
    const width = Math.max(1, budget.planCandidates ?? (knobs?.planCandidates || EXPERT_PLAN_CANDIDATES));
    const cap = budget.capMs ?? EXPERT_CAP_MS;
    const picks: number[][] = [];
    const base = this.planAiTurn(owner, { pickIndex: scores => { picks.push([...scores]); return 0; } });
    const signature = (plan: RuntimePlan) => plan.steps.map(step => `${step.kind}:${step.cardId}@${step.node}`).join("|");
    const candidates = [base];
    const kinds = ["levelA"];
    const seen = new Set([signature(base)]);
    const add = (plan: RuntimePlan | null, kind: string) => {
      if (!plan || candidates.length >= width || seen.has(signature(plan))) return;
      seen.add(signature(plan));
      candidates.push(plan);
      kinds.push(kind);
    };
    const close = picks
      .map((scores, index) => ({ index, gap: scores.length > 1 ? (scores[0] - scores[1]) / Math.max(1, Math.abs(scores[0])) : Infinity }))
      .filter(entry => Number.isFinite(entry.gap))
      .sort((a, b) => a.gap - b.gap || a.index - b.index);
    const flip = (index: number) => { let at = 0; return this.planAiTurn(owner, { pickIndex: () => (at++ === index ? 1 : 0) }); };
    const early = this.state.turn < 3;
    if (close[0]) add(flip(close[0].index), "flip");
    if (early) add(this.planAiTurn(owner, { pickIndex: () => 0, selective: false }), "all");
    if (early) {
      const places = base.steps.filter((step): step is Extract<PlanStep, { kind: "place" }> => step.kind === "place");
      const held = places.length > 1 ? places.reduce((low, step) => (step.priority < low.priority ? step : low)) : null;
      if (held) add({ ...base, steps: base.steps.filter(step => step !== held) }, "hold");
    }
    for (const { index } of close.slice(1)) add(flip(index), "flip");
    if (candidates.length < 2) return base;
    const { cycle, turn } = this.state;
    const pool = this.hiddenPoolFor(owner);
    const salt = Math.floor(this.skillRandom() * 0x100000000) >>> 0;
    const totals = candidates.map(() => [] as number[]);
    sampling: for (let sample = 0; sample < samples; sample++) {
      const seed = (salt ^ Math.imul(sample + 1, 0x9e3779b1)) >>> 0;
      for (const [index, plan] of candidates.entries()) {
        if (this.now() - started > cap) break sampling;
        totals[index].push(this.forkScore(owner, plan, pool, seed));
      }
    }
    const ms = this.now() - started;
    const complete = Math.min(...totals.map(list => list.length));
    const forks = totals.reduce((sum, list) => sum + list.length, 0);
    if (complete < samples) this.recordDecision({ kind: "ai-timeout", cycle, turn, owner, source: "expert deploy plan", ms });
    if (!complete) {
      this.recordDecision({ kind: "lookahead", cycle, turn, owner, candidates: candidates.length, chosen: 0, levelARank: 0, forks, ms, scores: [], method: "fallback-fast", kinds });
      return base;
    }
    const scores = totals.map(list => {
      const used = list.slice(0, complete);
      const mean = used.reduce((sum, value) => sum + value, 0) / used.length;
      const spread = Math.sqrt(used.reduce((sum, value) => sum + (value - mean) ** 2, 0) / used.length);
      return mean - EXPERT_RISK * spread;
    });
    const ranked = candidates.map((_, index) => index).sort((a, b) => scores[b] - scores[a] || a - b);
    const describe = (plan: RuntimePlan) => plan.steps.map(step => step.kind === "relocate" ? `move ${step.card.name} ${step.from + 1}>${step.node + 1}` : step.kind === "activate" ? `activate ${step.card.name}` : `${step.card.name} @${step.node + 1}`);
    this.recordDecision({
      kind: "lookahead", cycle, turn, owner, candidates: candidates.length, chosen: ranked[0], levelARank: ranked.indexOf(0), forks, ms,
      scores: scores.map(value => Math.round(value * 100) / 100), method: "brain", kinds,
      ...(ranked[0] !== 0 ? { overruled: { levelA: describe(base), chosen: describe(candidates[ranked[0]]) } } : {}),
    });
    return candidates[ranked[0]];
  }

  /** Plays one candidate plan to the end of this turn (through Collapse on turn 3) in a determinized fork and scores it. */
  private forkScore(owner: PlayerId, plan: RuntimePlan, pool: readonly Card[], seed: number): number {
    const fork = this.fork(owner, pool, seed);
    const before = fork.forkOutcome(owner);
    fork.forkScript = { seat: owner, steps: plan.steps, committed: [...this.turnCommitted] };
    fork.endTurn();
    for (let guard = 0; fork.pendingCount; guard++) {
      if (guard > 20_000) throw new Error("Fork resolution stalled.");
      fork.advance();
    }
    return evaluateFork(before, fork.forkOutcome(owner), {
      profile: this.strategyOf(owner),
      placed: plan.steps.filter(step => step.kind === "place").length,
      nodeWinVP: this.config.nodeWinVP ?? 0,
      collapsed: this.state.turn === 3,
    });
  }

  /** The other seat's hidden cards as the opponent model sees them: owned per public record, minus what is in sight. */
  private hiddenPoolFor(owner: PlayerId): Card[] {
    const enemy = (1 - owner) as PlayerId;
    const player = this.state.players[enemy];
    return hiddenPool({
      starting: this.startingDeck(),
      bought: this.purchases.filter(item => item.owner === enemy).flatMap(item => this.lookupDefinition(item.definitionId) ?? []),
      visible: [...player.discard, ...player.destroyed, ...player.bank.map(entry => entry.card), ...this.state.nodes.flatMap(node => node.cards[enemy].filter(entry => entry.revealed).map(entry => entry.card))],
      removed: this.state.trash.filter(card => card.id.startsWith(`${enemy}:`)),
    });
  }

  private startingDeck(): Card[] {
    return this.config.content?.startingDeck ?? expandDeck(DEFAULT_STARTING_DECK, EVALUATION_ALL_CARDS);
  }

  /** The race projection from `owner`'s side, from the public scoreboard history. */
  private raceProjection(owner: PlayerId): RaceProjection {
    const mine = (entry: { servers: [Servers, Servers]; vp: [number, number] }) => ({
      servers: [entry.servers[owner], entry.servers[1 - owner]] as const,
      vp: [entry.vp[owner], entry.vp[1 - owner]] as const,
    });
    const full = { ...(this.config.serverPower ?? serverMaximums) };
    const start: RaceSnapshot = { cycle: 0, servers: [full, full], vp: [0, 0] };
    const history: RaceSnapshot[] = this.raceLog.map(entry => ({ cycle: entry.cycle, ...mine(entry) }));
    return projectRace(history, start, { serverVP: this.config.serverVP ?? defaultServerVP, finalCycle: this.config.lastCycle ?? DEFAULT_LAST_CYCLE });
  }

  /** Once per Draft for an AI seat with a pivot mode: project the race, decide the stance, log it. */
  private updatePivot(owner: PlayerId): void {
    const profile = this.baseStrategyOf(owner);
    if (!profile.pivotMode || this.pivotCycle[owner] === this.state.cycle) return;
    this.pivotCycle[owner] = this.state.cycle;
    const projection = this.raceProjection(owner);
    const previous = this.pivotStance[owner];
    const decision = decidePivot(profile, projection, previous, this.state.cycle);
    const applied = this.readsBoard(owner);
    this.pivotStance[owner] = decision.stance;
    const round = (value: number) => Math.round(value * 10) / 10;
    this.recordDecision({
      kind: "pivot", cycle: this.state.cycle, owner, mode: profile.pivotMode, previous, stance: decision.stance, applied, losing: decision.losing, inWindow: decision.inWindow,
      projection: { kill: projection.kill, ender: projection.ender, endsAt: projection.endsAt, vp: [round(projection.vp[0]), round(projection.vp[1])], margin: round(projection.margin), pace: [round(projection.pace[0]), round(projection.pace[1])] },
    });
  }

  /** What `owner` reads off the board for its values: pivot stance and the opponent read. Empty when board reading is off. */
  private boardRead(owner: PlayerId): Pick<StrategyContext, "stance" | "opponent" | "ignoreCreated"> {
    const knobs = this.knobsOf(owner);
    const created = blind(knobs, "createdCards") ? { ignoreCreated: true } : {};
    if (this.config.aiReadBoard === false || !this.aiSeats.includes(owner) || knobs?.opponentModel === "none") return created;
    const stance = this.pivotStance[owner];
    const opponent = this.opponentRead(owner, knobs?.opponentModel === "pace");
    return { ...created, ...(stance !== "race" && this.readsBoard(owner) ? { stance } : {}), opponent };
  }

  /** Whether the seat's pivot stance applies: board reading on, an AI seat, and no `pivot` blind spot. */
  private readsBoard(owner: PlayerId): boolean {
    return this.config.aiReadBoard !== false && this.aiSeats.includes(owner) && !blind(this.knobsOf(owner), "pivot");
  }

  private opponentReadCache: { key: string; read: OpponentRead } | null = null;
  /** The opponent read for `owner`, rebuilt when the public record changes (new Cycle, buy or trash). */
  private opponentRead(owner: PlayerId, paceOnly = false): OpponentRead {
    const enemy = (1 - owner) as PlayerId;
    const key = `${owner}:${paceOnly}:${this.state.cycle}:${this.purchases.length}:${this.state.trash.length}:${this.raceLog.length}`;
    if (this.opponentReadCache?.key === key) return this.opponentReadCache.read;
    const bought = this.purchases.filter(item => item.owner === enemy).flatMap(item => this.lookupDefinition(item.definitionId) ?? []);
    // The `pace` opponent model reads only the scoreboard and public buys; `full` also estimates the deck.
    const deck = paceOnly ? [] : hiddenPool({ starting: this.startingDeck(), bought, visible: [], removed: this.state.trash.filter(card => card.id.startsWith(`${enemy}:`)) });
    const recent = this.raceLog.slice(-(PACE_WINDOW + 1));
    const full = this.config.serverPower ?? serverMaximums;
    const integrity = (servers: Servers) => servers.primary + servers.backup;
    const first = recent.length > 1 ? integrity(recent[0].servers[owner]) : full.primary + full.backup;
    const last = recent.length ? integrity(recent[recent.length - 1].servers[owner]) : first;
    const span = recent.length > 1 ? recent[recent.length - 1].cycle - recent[0].cycle : Math.max(1, recent.length);
    const read = readOpponent({ deck, bought, drainPace: Math.max(0, (first - last) / Math.max(1, span)) });
    this.opponentReadCache = { key, read };
    return read;
  }

  /**
   * A private copy for look-ahead, allowed only at a quiet planning point (nothing queued, no open choice). Every data
   * field is deep-copied in one pass so shared references stay shared; RNGs are replaced by seeded copies, both seats
   * become AI, and nothing is logged. The other seat's hidden cards are re-sampled and this seat's deck is reshuffled,
   * so the copy holds nothing `owner` could not know. Closures the other seat queued while committing earlier in this
   * `endTurn` (armed Activates, deferred move reactions) cannot be copied and are dropped.
   */
  fork(owner: PlayerId, pool: readonly Card[], seed: number): RuntimeSession {
    if (this.queue.length || this.choiceResolver || this.state.choice) throw new Error("A fork needs a quiet planning point.");
    const source = this as unknown as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    for (const key of Object.keys(source)) if (!FORK_FRESH.has(key)) data[key] = source[key];
    const copy = Object.assign(Object.create(RuntimeSession.prototype), structuredClone(data)) as RuntimeSession;
    const random = seededRandom(seed);
    const clock = this.now();
    Object.assign(copy as unknown as Record<string, unknown>, {
      config: {
        ...this.config, random, draftRandom: seededRandom((seed ^ 0x27d4eb2d) >>> 0), skillRandom: seededRandom((seed ^ 0x5bd1e995) >>> 0),
        now: () => clock, aiSeats: [0, 1], recordDecisions: false, seatTiers: undefined,
      },
      queue: [], choiceResolver: null, migrated: new WeakMap(), lookupDefinition: this.lookupDefinition,
      deferredMoves: [[], []], armedActivates: [], decisions: [], forkScript: null,
      telemetry: new TelemetryCollector(() => ({ cycle: copy.state.cycle, turn: copy.state.turn }), () => undefined),
    });
    copy.determinize(owner, pool, random);
    return copy;
  }

  private determinize(owner: PlayerId, pool: readonly Card[], random: RandomSource) {
    const enemy = (1 - owner) as PlayerId;
    const player = this.state.players[enemy];
    const faceDown = this.state.nodes.flatMap(node => node.cards[enemy].filter(entry => !entry.revealed));
    const count = player.hand.length + player.draw.length + faceDown.length;
    const cards = sampleHidden(pool, this.startingDeck(), count, random)
      .map((card, index) => ({ ...card, definitionId: card.definitionId ?? card.id, id: `${enemy}:fork-${index}` }));
    const handSize = player.hand.length;
    player.hand = cards.slice(0, handSize);
    faceDown.forEach((entry, index) => { entry.card = cards[handSize + index]; });
    player.draw = cards.slice(handSize + faceDown.length);
    // The seat knows its deck's contents, not their order: start the shuffle from a canonical order so none leaks in.
    const own = this.state.players[owner];
    own.draw = shuffleCards([...own.draw].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), random);
  }

  /** This seat's view of the scoreboard, Node Power and hand for Level B scoring. */
  private forkOutcome(owner: PlayerId): ForkOutcome {
    this.refreshScores();
    const enemy = (1 - owner) as PlayerId;
    const pair = <T,>(read: (seat: PlayerId) => T): [T, T] => [read(owner), read(enemy)];
    const players = this.state.players;
    return {
      servers: pair(seat => ({ ...players[seat].servers })),
      vp: pair(seat => players[seat].totalVP),
      wallet: pair(seat => players[seat].wallet),
      hand: pair(seat => players[seat].hand.length),
      lanes: this.state.nodes.map(node => [node.powers[owner], node.powers[enemy]] as [number, number]),
      gameOver: this.state.phase === "gameover",
      winner: this.state.winner === null ? null : this.state.winner === owner ? 0 : 1,
    };
  }

  /** Applies a turn plan step by step, re-checking each against live state; a step that no longer holds is logged and skipped. */
  private commitAiPlan(owner: PlayerId, plan: RuntimePlan, method: "brain" | "fallback-fast" = "brain") {
    const { cycle, turn } = this.state;
    const illegal = (source: string, prompt: string, attempted: string[], reason: string) =>
      this.recordDecision({ kind: "ai-illegal", cycle, turn, owner, source, prompt, attempted, reason });
    let committed = 0;
    for (const step of plan.steps) {
      if (step.kind === "relocate") {
        const placement = this.state.nodes.flatMap(node => node.cards[owner]).find(entry => entry.card.id === step.cardId);
        const reason = !placement ? "Card is not on the board." : this.relocateBlocker(placement) ?? (this.moveDestinations(placement).includes(step.node) ? null : "Destination Node is unavailable.");
        if (reason) { illegal(step.card.name, "Relocate", [String(step.node)], reason); continue; }
        this.recordDecision({ kind: "relocate", cycle, turn, owner, card: step.card.name, definitionId: step.card.definitionId ?? step.card.id, from: step.from, node: step.node, gain: step.gain });
        this.relocateCard(step.cardId, step.node, owner);
        committed++;
      } else if (step.kind === "activate") {
        const placement = this.state.nodes.flatMap(node => node.cards[owner]).find(entry => entry.card.id === step.cardId);
        if (!placement || !this.canActivate(placement, owner) || !this.killShotHits(placement, owner)) { illegal(step.card.name, "Activate", ["kill shot"], "Activate is no longer available."); continue; }
        this.recordDecision({ kind: "activate", cycle, turn, owner, card: step.card.name, definitionId: step.card.definitionId ?? step.card.id, node: placement.node });
        this.fireAiActivate(placement, owner, ++this.order);
        committed++;
      } else {
        const card = this.state.players[owner].hand.find(entry => entry.id === step.cardId);
        const reason = !card ? "Card is not in this player's hand."
          : !this.openNodes().includes(step.node) ? "That Node is not open."
            : this.playsBlocked(step.node) ? "Plays are blocked at that Node."
              : canDeploy(card, this.state.turn, step.node, this.occupancy(step.node, owner), this.playableNodeList());
        if (reason) { illegal(step.card.name, "Deploy", [String(step.node)], reason); continue; }
        this.recordDecision({ kind: "deploy", cycle, turn, owner, card: step.card.name, definitionId: step.card.definitionId ?? step.card.id, node: step.node, location: this.state.nodes[step.node].location?.name ?? null, priority: step.priority, nodeScore: step.nodeScore, locationStake: step.locationStake, options: step.options });
        this.place(owner, step.cardId, step.node);
        committed++;
      }
    }
    this.recordDecision({ kind: "plan", cycle, turn, owner, method, steps: committed, reordered: plan.reordered, terminal: plan.sim?.terminal ?? null, kills: plan.sim?.kills ?? 0 });
    if (plan.available.hosts || plan.available.feeds || plan.available.completes) {
      const planned = plan.steps.map(step => step.kind === "relocate" ? `move ${step.card.name} ${step.from + 1}>${step.node + 1}` : step.kind === "activate" ? `activate ${step.card.name}` : `${step.card.name} @${step.node + 1}`);
      this.recordDecision({ kind: "combo", cycle, turn, owner, available: plan.available, realized: plan.realized, plan: planned, hand: plan.hand, edges: plan.edges, realizedEdges: plan.realizedEdges, ...(plan.missed.length ? { missed: plan.missed } : {}), ...(plan.holding ? { holding: true } : {}) });
    }
  }

  /**
   * A human seat commits its Runtime plan. The reveal starts once every human seat has committed and the AI seats have
   * placed; until then the committed seat waits and may undoEndTurn. Returns the waiting event, or null when the reveal
   * window begins (its events follow through step()).
   */
  endTurn(owner: PlayerId = 0): RuntimeEvent | null {
    if (this.state.phase !== "runtime" || this.queue.length) throw new Error("Finish the current resolution first.");
    // With no human seat (headless self-play) the caller is the table clock and the turn ends at once.
    if (this.humanSeats.length) {
      this.assertHuman(owner);
      if (this.state.turnReady[owner]) throw new Error("This seat has already committed its turn.");
      this.state.turnReady[owner] = true;
      const waiting = this.humanSeats.filter(seat => !this.state.turnReady[seat]);
      if (waiting.length) return this.event("turn", `${this.say(owner, "You commit", "commits")} the turn; waiting for ${this.subject(waiting[0])}.`, { owner });
    }
    this.planningSnapshot = [null, null]; this.planningSteps = [[], []];
    this.turnCommitted = [...this.humanSeats];
    for (const seat of this.aiSeats) { this.aiRuntimeTurn(seat); this.turnCommitted.push(seat); }
    this.state.phase = "reveal";
    this.flushDeferredMoves();
    const armed = this.armedActivates;
    this.armedActivates = [];
    this.collectingActivateChoices = false;
    this.enqueueRevealWindow(armed);
    this.queue.push(() => this.enqueueEnemyPlayedHereThisTurnIfs());
    this.queue.push(() => this.enqueueRuntimeSchedule("end"));
    this.queue.push(() => {
      this.recalculate();
      const wins = this.locationWins();
      if (wins[0] !== wins[1]) this.state.priority = wins[0] > wins[1] ? 0 : 1;
      if (this.state.turn < 3) {
        this.state.turn++;
        this.revealCountTurn = 0;
        for (const key of [...this.resolvedEnemyPlayedHereThisTurn]) {
          if (key.endsWith(`:${this.state.turn - 1}`)) this.resolvedEnemyPlayedHereThisTurn.delete(key);
        }
        // Turn-window matching scopes to the new turn; keep the full reveal log for game / cycle / location hacks.
        this.relocatedThisTurn.forEach(set => set.clear());
        for (const key of [...this.awardedLocationEvents]) {
          if (key.endsWith(":turn")) this.awardedLocationEvents.delete(key);
        }
        // Turns 2 and 3: each player draws 1 before planning (fixed rule; tests may opt out with midCycleDraw: false).
        // Draw inside the event callback so the UI sees a before/after hand diff and can animate arrivals.
        if (this.config.midCycleDraw !== false) {
          const turn = this.state.turn;
          for (const owner of [0, 1] as PlayerId[]) {
            this.queue.push(() => {
              const player = this.state.players[owner];
              const before = player.hand.length;
              const drawn = this.drawFor(owner, 1);
              return this.event("draw", `${this.say(owner, "You draw", "draws")} ${drawn} for Runtime turn ${turn}.`, {
                owner, targetOwner: owner, target: "hand", amount: drawn, before, after: player.hand.length,
              });
            });
          }
        }
        this.queue.push(() => this.enqueueLocationStartTurn());
        this.queue.push(() => this.enqueueLocationOngoing());
        // Opening-window effects resolve before the next planning boundary.
        // Actions earned here belong to the following Runtime turn.
        this.expireRuntimeTimers();
        if(this.runtimeTimers.size)this.queue.push(() => this.enqueueRuntimeSchedule("start", true));
        if(this.revealedWithMods("recurring").length)this.queue.push(() => this.enqueueModRecurring());
        this.enqueueRevealWindow();
        this.queue.push(() => {
          this.state.phase = "runtime";
          this.state.turnReady = [false, false];
          return this.event("turn", `Runtime turn ${this.state.turn} planning begins.`);
        });
        const opened = this.openNodes();
        return this.event("turn", `Runtime turn ${this.state.turn}. Node ${opened[opened.length - 1] + 1} opens.`);
      }
      this.state.phase = "collapse";
      this.collapseStartedNodes.clear(); this.collapseResolvedNodes.clear(); this.collapseEffectCards.clear();
      this.enqueueCollapse();
      return this.event("collapse", "Wave Collapse begins. Resolve Nodes 1 through 5.");
    });
    return null;
  }

  /** A committed seat takes its turn back while the other human seat is still planning. */
  undoEndTurn(owner: PlayerId = 0): RuntimeEvent {
    if (this.state.phase !== "runtime" || this.queue.length || !this.state.turnReady[owner]) throw new Error("This seat has not committed a turn to take back.");
    this.state.turnReady[owner] = false;
    this.recordDecision({ kind: "human-undo", cycle: this.state.cycle, turn: this.state.turn, owner, scope: "turn" });
    return this.event("turn", `${this.say(owner, "You resume", "resumes")} planning.`, { owner });
  }

  /**
   * Each seat's actions resolve in the order it took them, alternating seats from the priority seat: a placed card
   * reveals in its slot, and an armed Activate resolves in its slot, after the cards placed before it.
   */
  private enqueueRevealWindow(armed: readonly ArmedActivate[] = []) {
    const ordered = revealOrder(this.state.nodes.flatMap(node => node.cards.flat()), this.state.turn, this.state.priority, this.openNodes());
    type Action = { order: number; placement?: Deployment; activate?: ArmedActivate };
    const seats = ([0, 1] as PlayerId[]).map(owner => [
      ...ordered.filter(placement => placement.owner === owner).map((placement): Action => ({ order: placement.order, placement })),
      ...armed.filter(entry => entry.owner === owner).map((activate): Action => ({ order: activate.order, activate })),
    ].sort((a, b) => a.order - b.order));
    const sequence: Action[] = [];
    while (seats[0].length || seats[1].length) {
      const first = seats[this.state.priority].shift(), second = seats[1 - this.state.priority].shift();
      if (first) sequence.push(first);
      if (second) sequence.push(second);
    }
    const lastReveal = sequence.filter(action => action.placement).at(-1)?.placement;
    for (const action of sequence) {
      if (action.activate) for (const body of action.activate.bodies) this.queue.push(body);
      else this.enqueueReveal(action.placement!, action.placement === lastReveal);
    }
  }

  private enqueueReveal(placement: Deployment, isLastInWindow: boolean) {
    const revealEffects=this.hookEffects(placement.card, 'onReveal');
    const locationOnPlay=(this.state.nodes[placement.node]?.location?.onPlay?.length ?? 0) > 0;
    const runtimeOpening=this.turnTimed(placement.card) && ((placement.card.recurring?.length ?? 0)>0 || (placement.card.schedule ?? []).some(entry=>entry.at===1&&(entry.timing ?? "start")==="start") || revealEffects.some(effect=>effect.action==="morph"));
    // If bus runs before On Reveal so “two at Location → Merge” can still see the other copy.
    const followers=1+revealEffects.length+(locationOnPlay?1:0)+(runtimeOpening?1:0); // +1 for fireRevealIfs
    this.queue.push(() => {
      placement.revealed = true;
      this.telemetry.notePlay(placement.card.id);
      placement.revealSequence = ++this.revealCounter;
      this.revealCountCycle++;
      this.revealCountTurn++;
      if (placement.node >= 0 && placement.node < this.revealCountNodeCycle.length) this.revealCountNodeCycle[placement.node]++;
      this.playedThisCycle.add(placement.card.id);
      if(this.turnTimed(placement.card)) {
        const duration=placement.card.duration ?? 0, cycleBound=placement.card.durationPeriod !== "runtime";
        const timer:RuntimeTimer={placement,age:1,formStartAge:1,formExpiresAt:duration===99||cycleBound?Infinity:duration,morphTriggers:[],...(cycleBound?{cycleBound}:{})};
        this.rememberMorphTriggers(timer,placement.card);
        this.runtimeTimers.set(placement.card.id,timer);
        this.expiredOnBoard.delete(placement.card.id);
      }
      this.recalculate();
      // This card's own reveal steps are still at the head of the queue; waiting triggers land after them.
      const triggered=this.claimNextRevealTriggers(placement);
      if(triggered.length)this.queue.splice(followers,0,...triggered);
      return this.event("reveal", `${placement.card.name} reveals.`, { node: placement.node, owner: placement.owner, cardId: placement.card.id });
    });
    const ctx = this.cardContext(placement);
    this.queue.push(() => this.fireRevealIfs(placement, isLastInWindow));
    for (const effect of revealEffects) this.queue.push(() => this.resolveStep(ctx, effect));
    // Location on-play: when a card reveals here.
    if (locationOnPlay) {
      this.queue.push(() => this.enqueueLocationOnPlay(placement));
    }
    this.queue.push(() => this.recordNodePlay(placement));
    if(runtimeOpening)this.queue.push(()=>{
      const timer=this.runtimeTimers.get(placement.card.id);
      const effects=timer?this.scheduledEffects(timer,"start"):[];
      if (timer && effects.length) this.telemetry.noteTrigger(`${placement.card.definitionId ?? placement.card.id}:duration:start`, true);
      if(timer)timer.firedSlot=timer.age*2;
      if(!effects.length)return this.event("bank",`${placement.card.name}: no opening Runtime effects.`);
      this.queue.unshift(...effects.slice(1).map(effect=>()=>effect.action==="morph"?this.resolveMorph(placement,effect,true):this.resolveStep(ctx,effect)));
      return effects[0].action==="morph"?this.resolveMorph(placement,effects[0],true):this.resolveStep(ctx,effects[0]);
    });
    if (this.state.nodes[placement.node]?.location?.conditions?.length) {
      this.queueLocationConditionCheck(placement.node);
    }
    if (this.runtimeHacks().length) this.queue.push(() => this.enqueueRuntimeHackCheck(placement));
  }

  /** Card-level If bus: first/last reveal and two-at-location, evaluated on this card’s reveal. */
  private fireRevealIfs(placement: Deployment, lastInWindow: boolean): RuntimeEvent {
    const rules = placement.card.ifs ?? [];
    const callbacks: (() => RuntimeEvent)[] = [];
    const ctx = this.cardContext(placement);
    const fire = (ctxLocal: typeof ctx, steps: readonly EffectStep[] | undefined) => {
      for (const step of steps ?? []) callbacks.push(() => this.resolveStep(ctxLocal, step));
    };
    const branch = (ctxLocal: typeof ctx, matched: boolean, rule: { then: readonly EffectStep[]; else?: readonly EffectStep[] }, key: string) => {
      this.telemetry.noteTrigger(key, matched);
      fire(ctxLocal, matched ? rule.then : rule.else);
    };
    for (const [ruleIndex, rule] of rules.entries()) {
      const key = `${placement.card.definitionId ?? placement.card.id}:if:${rule.kind}:${ruleIndex}`;
      if (rule.kind === "firstRevealed") {
        const count = rule.scope === "turn" ? this.revealCountTurn
          : rule.scope === "cycle" ? this.revealCountCycle
          : this.revealCountNodeCycle[placement.node] ?? 0;
        branch(ctx, count === 1, rule, key);
      } else if (rule.kind === "lastRevealed") {
        branch(ctx, !!(lastInWindow && this.state.turn >= 3), rule, key);
      } else if (rule.kind === "twoAtLocation") {
        branch(ctx, this.matchingRevealedAtNode(placement, rule) === 2, rule, key);
      }
    }
    // Hosts already on the board: enemyPlayedHere / cardPlayedHere / selfPlayedHere.
    // twoAtLocation fires solely on the revealing card (the second copy) — never on the first,
    // or both would Merge each other and vanish.
    for (const host of this.state.nodes[placement.node]?.cards.flat() ?? []) {
      if (host.card.id === placement.card.id || !host.revealed) continue;
      for (const [ruleIndex, rule] of (host.card.ifs ?? []).entries()) {
        if (rule.kind !== "enemyPlayedHere" && rule.kind !== "cardPlayedHere" && rule.kind !== "selfPlayedHere") continue;
        const hostCtx = { ...this.cardContext(host), triggerPlacement: placement };
        const sideOk = rule.kind === "cardPlayedHere" ? true
          : rule.kind === "selfPlayedHere" ? placement.owner === host.owner
            : placement.owner !== host.owner;
        const matched = sideOk && this.matchesIfIdentity(placement.card, rule.match);
        branch(hostCtx, matched, rule, `${host.card.definitionId ?? host.card.id}:if:${rule.kind}:${ruleIndex}`);
      }
    }
    if (callbacks.length) this.queue.unshift(...callbacks);
    return this.event("reward", callbacks.length ? `${placement.card.name}: If rules fire.` : `${placement.card.name}: no If rules.`, {
      node: placement.node, owner: placement.owner, cardId: placement.card.id, amount: callbacks.length,
    });
  }

  private matchesIfIdentity(
    card: Card,
    match: { definitionId?: string; cardClass?: CardClass; cardType?: import("./game").CardType; this?: boolean },
    host?: Deployment,
  ): boolean {
    if (match.this && host) {
      const hostId = host.card.definitionId ?? host.card.id;
      return (card.definitionId ?? card.id) === hostId;
    }
    const identity = card.definitionId ?? card.id;
    if (match.definitionId && identity !== match.definitionId) return false;
    if (match.cardClass && card.cardClass !== match.cardClass) return false;
    if (match.cardType && card.type !== match.cardType) return false;
    if (!match.definitionId && !match.cardClass && !match.cardType && !match.this) return true;
    return !!(match.definitionId || match.cardClass || match.cardType);
  }

  private matchingRevealedAtNode(host: Deployment, rule: Extract<CardIf, { kind: "twoAtLocation" }>): number {
    const match = rule.match ?? { this: true };
    return (this.state.nodes[host.node]?.cards[host.owner] ?? [])
      .filter(entry => entry.revealed && this.matchesIfIdentity(entry.card, match, host))
      .length;
  }

  /** True when an enemy play was recorded at `host`'s Node during the current Runtime turn. */
  private enemyPlayedAtNodeThisTurn(
    host: Deployment,
    match: { definitionId?: string; cardClass?: CardClass; cardType?: CardType },
  ): boolean {
    const turn = this.state.turn;
    const catalog = this.config.content?.cards ?? EVALUATION_ALL_CARDS;
    return this.nodePlaysThisCycle.some(play => {
      if (play.node !== host.node || play.owner === host.owner || play.turn !== turn) return false;
      if (match.definitionId && play.definitionId !== match.definitionId) return false;
      if (match.cardClass && play.cardClass !== match.cardClass) return false;
      if (match.cardType) {
        const definition = catalog.find(card => (card.definitionId ?? card.id) === play.definitionId);
        if (!definition || definition.type !== match.cardType) return false;
      }
      return true;
    });
  }

  /**
   * After this turn’s reveal window: resolve `enemyPlayedHereThisTurn` on revealed hosts
   * (Then if an enemy played here this turn, Else if not).
   */
  private enqueueEnemyPlayedHereThisTurnIfs(): RuntimeEvent {
    const callbacks: (() => RuntimeEvent)[] = [];
    const turn = this.state.turn;
    for (const node of this.state.nodes) {
      for (const host of node.cards.flat()) {
        if (!host.revealed) continue;
        for (const rule of host.card.ifs ?? []) {
          if (rule.kind !== "enemyPlayedHereThisTurn") continue;
          const key = `${host.card.id}:${turn}`;
          if (this.resolvedEnemyPlayedHereThisTurn.has(key)) continue;
          this.resolvedEnemyPlayedHereThisTurn.add(key);
          const matched = this.enemyPlayedAtNodeThisTurn(host, rule.match);
          const steps = matched ? rule.then : rule.else;
          if (!steps?.length) continue;
          const ctx = this.cardContext(host);
          for (const step of steps) callbacks.push(() => this.resolveStep(ctx, step));
        }
      }
    }
    if (callbacks.length) this.queue.unshift(...callbacks);
    return this.event("reward", callbacks.length
      ? `Enemy-played-here-this-turn Ifs resolve (${callbacks.length}).`
      : "No enemy-played-here-this-turn Ifs.", { amount: callbacks.length, turn });
  }

  private fireNodeOutcomeIfs(node: number): RuntimeEvent {
    const winner = this.state.nodes[node].winner;
    const callbacks: (() => RuntimeEvent)[] = [];
    for (const placement of this.state.nodes[node].cards.flat().filter(entry => entry.revealed)) {
      for (const rule of placement.card.ifs ?? []) {
        if (rule.kind !== "nodeOutcome") continue;
        const outcome = winner === null ? "tie" : winner === placement.owner ? "win" : "lose";
        const matched = rule.outcome === outcome;
        const steps = matched ? rule.then : rule.else;
        if (!steps?.length) continue;
        const ctx = this.cardContext(placement);
        for (const step of steps) callbacks.push(() => this.resolveStep(ctx, step));
      }
    }
    if (callbacks.length) this.queue.unshift(...callbacks);
    return this.event("reward", callbacks.length ? `Node ${node + 1}: If nodeOutcome fires.` : `Node ${node + 1}: no nodeOutcome If.`, { node, amount: callbacks.length });
  }

  /** Record a reveal for Location play conditions / events, then fire matching events. */
  private recordNodePlay(placement: Deployment): RuntimeEvent {
    const definitionId = placement.card.definitionId ?? placement.card.id;
    const cardClass = placement.card.cardClass ?? (placement.card.type === "VP" ? "Volume" : undefined);
    this.nodePlaysThisCycle.push({
      node: placement.node, owner: placement.owner, definitionId, cardClass, turn: this.state.turn,
    });
    this.queueLocationEvent("cardPlayed", placement.node, placement.owner, placement.card);
    this.queueLocationEvent("playsThisTurn", placement.node, placement.owner, placement.card);
    this.queueLocationConditionCheck(placement.node);
    this.emitCardTriggers("cardPlayed", { actor: placement.owner, node: placement.node, card: placement.card });
    return this.event("reward", `${placement.card.name}: Location play recorded.`, {
      node: placement.node, owner: placement.owner, cardId: placement.card.id, amount: 1,
    });
  }

  private runtimeHacks(): readonly RuntimeHackDefinition[] {
    return this.config.noRuntimeHacks ? [] : this.config.content?.runtimeHacks ?? [];
  }

  /** After a card's reveal chain finishes, record it and award any newly unlocked Runtime Hacks. */
  private enqueueRuntimeHackCheck(placement: Deployment): RuntimeEvent {
    const definitionId = placement.card.definitionId ?? placement.card.id;
    const at: RevealRecord = {
      definitionId, node: placement.node, cycle: this.state.cycle, turn: this.state.turn, owner: placement.owner,
    };
    this.revealLog.push(at);
    const unlocked = unlockedRuntimeHacks(this.runtimeHacks(), this.revealLog, this.awardedRuntimeHacks, at);
    if (!unlocked.length) {
      return this.event("bank", "No Runtime Hack.", {
        node: placement.node, owner: placement.owner, cardId: placement.card.id, amount: 0,
      });
    }
    for (const hack of unlocked) this.awardedRuntimeHacks.add(`${hack.id}:${placement.owner}`);
    this.queue.unshift(...unlocked.slice(1).map(hack => () => this.awardRuntimeHack(hack, placement.owner)));
    return this.awardRuntimeHack(unlocked[0], placement.owner);
  }

  private runtimeHackContext(owner: PlayerId, name: string): EffectContext {
    return {
      scope: "runtimeHack",
      source: { card: { id: `runtimeHack:${name}`, name, type: "Character", cost: 0, art: "", effect: name }, owner, node: -1, order: 0, revealed: true },
      label: { source: "runtimeHack", sourceName: name },
    };
  }

  private awardRuntimeHack(hack: RuntimeHackDefinition, owner: PlayerId): RuntimeEvent {
    const effects = this.steps(hack.effects, "runtimeHack");
    const reward = hack.effects.find(step => step.action === "gainCard");
    const rewardCardId = typeof reward?.cardId === "string" ? reward.cardId : reward?.cardIds?.[0];
    const rewardCard = rewardCardId ? this.config.content?.cards.find(card => (card.definitionId ?? card.id) === rewardCardId) : undefined;
    const name = this.config.seatNames?.[owner] ?? (owner === 0 ? "You" : "Opponent");
    const announce = () => this.event("runtimeHack", `Runtime Hack: ${hack.name} (${name}).`, {
      owner, source: "runtimeHack", sourceName: hack.name, definitionId: hack.id, formula: hack.formula,
      ...(rewardCardId ? { rewardCardId } : {}),
      ...(rewardCard ? { rewardCardName: rewardCard.name } : {}),
    });
    // Grant into hand first so the modal can show the award already held; celebration waits behind.
    if (!effects.length) return announce();
    const ctx = this.runtimeHackContext(owner, hack.name);
    this.queue.unshift(announce);
    this.queue.unshift(...effects.slice(1).map(step => () => this.resolveStep(ctx, step)));
    return this.resolveStep(ctx, effects[0]);
  }

  private locationSyntheticPlacement(node: number, owner: PlayerId): Deployment {
    const location = this.state.nodes[node].location!;
    return {
      card: { id: `location:${location.id}`, name: location.name, type: "Character", cost: 0, art: "", effect: location.reward },
      owner, node, order: 0, revealed: true,
    };
  }

  private revealedOnSides(node: number, owners: readonly PlayerId[]): Deployment[] {
    return owners.flatMap(owner => this.state.nodes[node].cards[owner].filter(placement => placement.revealed));
  }

  private movePlacementRandom(source: Deployment, target: Deployment, kind: "card" | "location"): RuntimeEvent {
    const destinations = this.moveDestinations(target);
    if (!destinations.length) return this.event("move", `${source.card.name}: No target.`, {
      owner: source.owner, cardId: source.card.id, targetCardId: target.card.id, targetOwner: target.owner,
      node: source.node >= 0 ? source.node : undefined, source: kind, sourceName: source.card.name, amount: 0,
    });
    const destination = destinations[Math.floor(this.config.random() * destinations.length)];
    const event = this.movePlacement(source, destination, target);
    return { ...event, source: kind, sourceName: source.card.name };
  }

  private expireRuntimeTimers() {
    for(const [id,timer] of this.runtimeTimers) {
      if(timer.age < this.timerUntil(timer))continue;
      const owner=timer.placement.owner;
      const found=this.findBank(id);
      if(found && found.entry.card.duration && found.entry.card.durationPeriod!=="runtime"){
        found.entry.expiresCycle=found.entry.card.duration===99?undefined:this.state.cycle+found.entry.card.duration!-1;
        this.runtimeTimers.delete(id);
        continue;
      }
      const onBoard=this.state.nodes.flatMap(node=>node.cards[owner]).find(item=>item.card.id===id);
      if(onBoard){
        this.expiredOnBoard.add(id);
        this.queue.push(()=>this.event("bank",`${onBoard.card.name}: duration ends. It stays on Node ${onBoard.node+1} until Collapse.`,{node:onBoard.node,owner,cardId:id}));
      }else if(found){
        const removed=this.state.players[found.host].bank.splice(found.index,1)[0];
        this.retire(removed.card,removed.owner,"discard");
      }
      this.runtimeTimers.delete(id);
    }
    this.recalculate();
  }

  private enqueueRuntimeSchedule(timing: "start"|"end", advance=false): RuntimeEvent {
    const callbacks:(()=>RuntimeEvent)[]=[];
    for(const timer of this.runtimeTimers.values()) {
      const {placement}=timer;
      const active=!!this.findBank(placement.card.id)||this.state.nodes.some(node=>node.cards[placement.owner].some(item=>item.card.id===placement.card.id));
      if(!active){this.runtimeTimers.delete(placement.card.id);continue;}
      if(timer.cycleBound&&(timing==="start"?!advance||this.state.turn!==1:this.state.turn!==3))continue;
      if(advance)timer.age++;
      const effects=this.scheduledEffects(timer,timing);
      if (effects.length) this.telemetry.noteTrigger(`${placement.card.definitionId ?? placement.card.id}:duration:${timing}`, true);
      timer.firedSlot=timer.age*2+(timing==="end"?1:0);
      callbacks.push(...effects.map(effect=>()=>this.resolveScheduledEffect(placement,effect,timing)));
    }
    this.queue.unshift(...callbacks);
    return this.event("bank",callbacks.length?`Scheduled ${timing}-of-turn effects resolve.`:"No scheduled Runtime effects.");
  }

  private revealedWithMods(hook: ModHook): Deployment[] {
    return this.state.nodes.flatMap(node => node.cards.flat()).filter(placement => placement.revealed && this.modSteps(placement.card, hook).length);
  }

  /** Each later Runtime turn opens with the every-turn effects of mods on revealed cards. */
  private enqueueModRecurring(): RuntimeEvent {
    const callbacks = this.revealedWithMods("recurring").flatMap(placement => {
      const ctx = this.cardContext(placement);
      return this.modSteps(placement.card, "recurring").map(step => () => this.resolveStep(ctx, step));
    });
    this.queue.unshift(...callbacks);
    return this.event("bank", callbacks.length ? "Mod effects resolve for the new Runtime turn." : "No mod effects this turn.");
  }

  private requestChoice(placement: Deployment, prompt: string, options: (ChoiceOption & { resolve: () => RuntimeEvent })[], icon?: string, zone?: ChoiceZone, verb?: string, zoneOwner?: PlayerId, aiPick?: () => string[]): RuntimeEvent {
    return this.openChoice(placement, {
      prompt, icon, zone, zoneOwner, verb,
      options: options.map(({ resolve: _resolve, ...option }) => option),
      resolve: ([id]) => options.find(option => option.id === id)!.resolve(),
      ...(aiPick ? { aiPick } : {}),
    });
  }

  /** Whether an optional Accept/Resolve is worth taking for this seat (vs Skip/Decline). */
  private aiWantsOptional(chooser: PlayerId, steps: readonly EffectStep[], source?: Card): boolean {
    return optionalWorth([...steps], this.strategyOf(chooser), this.strategyContext(chooser), source) > 0.05;
  }

  /** Rank Nodes by how much adding `power` helps this seat contest them (flips > ties > padding). */
  private aiNodeContestScore(owner: PlayerId, node: number, power: number): number {
    const enemy = (1 - owner) as PlayerId;
    const state = this.state.nodes[node];
    if (!state) return 0;
    const own = state.powers[owner];
    const visibleEnemy = this.visibleEnemyPower(node, enemy);
    const after = own + power;
    const flips = own <= visibleEnemy && after > visibleEnemy;
    const ties = own <= visibleEnemy && after === visibleEnemy;
    const stake = state.location ? locationStakes(state.location, this.strategyOf(owner), this.strategyContext(owner), this.state.turn).stake : 0;
    const outcome = flips ? 3 : ties ? 1.5 : own < visibleEnemy ? 0.7 : 0.25;
    const swing = flips ? 1 : ties ? 0.5 : own < visibleEnemy ? 0.15 : 0.05;
    return 20 * outcome + LOCATION_POINT * swing * stake - state.cards[owner].length * 2;
  }

  private openChoice(placement: Deployment, request: ChoiceRequest): RuntimeEvent {
    const { prompt, options, icon, groups, resolve } = request;
    const select = request.select && !(request.select.min === 1 && request.select.max === 1) ? request.select : undefined;
    if (!options.length) return this.event("choice", `${placement.card.name}: No target.`, { node: placement.node, owner: placement.owner, source: "card", sourceName: placement.card.name, amount: 0 });
    const shape = { options, ...(select ? { select } : {}), ...(groups?.length ? { groups } : {}), ...(request.mode ? { mode: request.mode } : {}) };
    // During Activate arming, lock the pick now and apply the effect body when both seats end turn.
    const apply = this.collectingActivateChoices
      ? (ids: string[]) => {
          this.deferActivate(() => resolve(ids));
          const labels = ids.map(id => options.find(option => option.id === id)?.label).filter(Boolean);
          return this.event("choice", `${placement.card.name}: Activate choice locked in${labels.length ? ` (${labels.join(", ")})` : ""}.`, {
            node: placement.node, owner: placement.owner, source: "card", sourceName: placement.card.name, amount: 0,
          });
        }
      : resolve;
    if (this.aiSeats.includes(placement.owner)) {
      const choice = request.aiPick?.();
      const picked = Array.isArray(choice) ? { ids: choice, method: "brain" as AiChoiceMethod } : choice ?? { ids: this.firstLegalSelection(shape), method: "fallback-first" as AiChoiceMethod };
      let ids = picked.ids;
      let method = picked.method;
      try {
        this.validateSelection(shape, ids);
      } catch (error) {
        this.recordDecision({
          kind: "ai-illegal", cycle: this.state.cycle, turn: this.state.turn, owner: placement.owner,
          source: placement.card.name, prompt, attempted: ids, reason: error instanceof Error ? error.message : String(error),
        });
        ids = this.firstLegalSelection(shape);
        method = "fallback-first";
      }
      this.queue.unshift(() => apply(ids));
      const labels = ids.map(id => options.find(option => option.id === id)!.label);
      this.recordDecision({ kind: "choice", cycle: this.state.cycle, turn: this.state.turn, owner: placement.owner, source: placement.card.name, prompt, picked: labels, method });
      return this.event("choice", `${this.config.seatNames ? this.subject(placement.owner) : placement.owner === 1 ? "Opponent" : "AI"} chooses: ${labels.join(", ") || "nothing"}.`, { node: placement.node, owner: placement.owner, source: "card", sourceName: placement.card.name });
    }
    this.choiceResolver = apply;
    const targetOwner = request.targetOwner ?? request.zoneOwner ?? this.optionsOwner(options);
    const choiceSeconds = this.config.choiceSeconds === undefined ? 50 : this.config.choiceSeconds;
    const timed = request.mode !== "peek" && choiceSeconds !== null && choiceSeconds > 0;
    this.state.choice = {
      id: ++this.serial, owner: placement.owner, prompt, sourceName: placement.card.name, node: placement.node,
      ...(icon ? { icon } : {}), ...shape,
      ...(request.transfer ? { transfer: request.transfer } : {}),
      ...(request.zone ? { zone: request.zone } : {}),
      ...(request.zoneOwner !== undefined ? { zoneOwner: request.zoneOwner } : {}),
      ...(targetOwner !== undefined ? { targetOwner } : {}),
      ...(request.verb ? { verb: request.verb } : {}),
      ...(request.mode ? { mode: request.mode } : {}),
      ...(request.autoResolveMs !== undefined ? { autoResolveMs: request.autoResolveMs } : {}),
      ...(timed ? { endsAt: this.now() + choiceSeconds * 1000 } : {}),
    };
    return this.event("choice", prompt, { node: placement.node, owner: placement.owner, source: "card", sourceName: placement.card.name });
  }

  /** The one seat owning every card among `options`, or undefined when they are mixed, unowned or not cards. */
  private optionsOwner(options: readonly ChoiceOption[]): PlayerId | undefined {
    const ids = options.flatMap(option => option.card && !("hidden" in option.card) ? [option.card.id] : []);
    if (!ids.length || ids.length !== options.filter(option => option.card).length) return undefined;
    const owners = new Set(ids.map(id => ([0, 1] as const).find(owner =>
      this.activeCards(owner).some(card => card.id === id) || this.state.players[owner].destroyed.some(card => card.id === id))));
    if (owners.size !== 1) return undefined;
    const [owner] = owners;
    return owner;
  }

  private randomSelection(choice: Pick<RuntimeChoice, "options" | "select" | "groups" | "mode">): string[] {
    const pick = <T>(items: T[]) => {
      if (!items.length) throw new Error("Choice has no legal option.");
      return items[Math.floor(this.config.random() * items.length)];
    };
    const open = choice.options.filter(option => !option.disabled);
    if (choice.mode === "peek") return [pick(open).id];
    if (choice.groups) return choice.groups.map(group => pick(open.filter(option => option.group === group.id)).id);
    if (!choice.select) return [pick(open).id];
    const pool = [...open];
    const { min, max } = choice.select;
    const count = min + Math.floor(this.config.random() * (max - min + 1));
    return Array.from({ length: Math.min(count, pool.length) }, () => pool.splice(Math.floor(this.config.random() * pool.length), 1)[0].id);
  }

  /** Deterministic selection for AI fallback: first legal by engine order, with minimum required picks only. */
  private firstLegalSelection(choice: Pick<RuntimeChoice, "options" | "select" | "groups" | "mode">): string[] {
    const open = choice.options.filter(option => !option.disabled);
    if (!open.length) throw new Error("Choice has no legal option.");
    if (choice.mode === "peek") return [open[0].id];
    if (choice.groups) return choice.groups.map(group => {
      const pick = open.find(option => option.group === group.id);
      if (!pick) throw new Error("Choice group has no legal option.");
      return pick.id;
    });
    if (!choice.select) return [open[0].id];
    return open.slice(0, choice.select.min).map(option => option.id);
  }

  /** Shared legality check for human and AI selections. Returns the chosen options on success. */
  private validateSelection(choice: Pick<RuntimeChoice, "options" | "select" | "groups" | "mode">, ids: readonly string[]): ChoiceOption[] {
    const chosen = ids.map(id => choice.options.find(option => option.id === id));
    if (chosen.some(option => !option || option.disabled) || new Set(ids).size !== ids.length) throw new Error("Choose a legal option.");
    if (choice.mode === "peek") {
      if (ids.length !== 1) throw new Error("Choose one option.");
    } else if (choice.groups) {
      if (ids.length !== choice.groups.length || choice.groups.some(group => chosen.filter(option => option!.group === group.id).length !== 1)) throw new Error("Choose one option for each card.");
    } else if (choice.select) {
      if (ids.length < choice.select.min || ids.length > choice.select.max) throw new Error(`Choose ${choice.select.min === choice.select.max ? choice.select.min : `${choice.select.min}–${choice.select.max}`} options.`);
    } else if (ids.length !== 1) throw new Error("Choose one option.");
    return chosen as ChoiceOption[];
  }

  /** A single option id, or the complete selection for a `select` / `groups` choice. */
  choose(selection: string | readonly string[], owner: PlayerId = 0): RuntimeEvent {
    const choice = this.state.choice;
    if (!choice || choice.owner !== owner || !this.choiceResolver) throw new Error("No choice is pending for this player.");
    const ids = typeof selection === "string" ? [selection] : [...selection];
    const chosen = this.validateSelection(choice, ids);
    if (!this.aiSeats.includes(owner)) this.recordDecision({
      kind: "human-choice", cycle: this.state.cycle, turn: this.state.turn, owner, prompt: choice.prompt,
      picked: chosen.map(option => option!.label), options: choice.options.filter(option => !option.disabled).map(option => option.label),
    });
    const resolve = this.choiceResolver;
    this.state.choice = null; this.choiceResolver = null;
    const event = resolve(ids);
    this.refreshScores();
    return event;
  }

  resolveChoiceTimeout(): RuntimeEvent {
    if (!this.state.choice) throw new Error("No mandatory choice is pending.");
    const choice = this.state.choice;
    return this.choose(this.randomSelection(choice), choice.owner);
  }

  /** A board card as currently shown, for choice thumbnails. */
  private choiceCard(target: Deployment): Card {
    return this.shownCard(target.card, this.cardPower(target));
  }

  private resolveMorph(placement: Deployment, effect: EffectStep, nextTurn=false): RuntimeEvent {
    const id=placement.card.id, owner=placement.owner;
    const deployed=this.state.nodes.flatMap(node=>node.cards[owner]).find(item=>item.card.id===id);
    const banked=this.findBank(id)?.entry;
    if(!deployed && !banked)return this.event("morph",`${placement.card.name}: card is no longer active.`,{
      owner,cardId:id,targetCardId:id,targetOwner:owner,source:"card",sourceName:placement.card.name,amount:0,
    });
    const formIds=effect.formIds;
    if(!formIds?.length)throw new Error("Morph requires at least one form card.");
    if(effect.selection!==undefined && effect.selection!=="sequential" && effect.selection!=="random")throw new Error("Morph selection must be sequential or random.");
    const selection=effect.selection??"sequential";
    const current=deployed?.card??banked!.card;
    // Evolve (sequential): remember the recipe on this physical card and advance at cleanup after a play.
    // Generator first play (current definition is not yet a form): transform immediately and run the form's On Reveal
    // so Entropic Infantry becomes Alpha on first reveal with Alpha's choice. Cycling recipes then advance
    // Alpha → Bravo at cleanup because that first Alpha use counts as a play. Non-cycling generators hold
    // their newly entered form until a later play. Later plays of a form defer until cleanup via
    // morphRecipes + playedThisCycle. Runtime/scheduled morphs (nextTurn) and Collapse still advance immediately.
    if(selection==="sequential"){
      this.morphRecipes.set(id,{formIds:[...formIds],...(effect.cycleForms?{cycleForms:true}:{})});
      if(effect.resetAfterCycle && !this.morphOrigins.has(id))this.morphOrigins.set(id,structuredClone(current));
      const currentDef=current.definitionId??current.id;
      const alreadyForm=formIds.includes(currentDef);
      const defer=alreadyForm && !nextTurn && this.state.phase!=="collapse";
      if(defer){
        // Seed progress at the live form so cleanup advances to the *next* form (not form 0 again).
        const formIndex=formIds.indexOf(currentDef);
        if(formIndex>=0){
          const key=JSON.stringify(formIds);
          const progress=this.morphProgress.get(id)??new Map<string,number>();
          if(!progress.has(key))progress.set(key,formIndex);
          this.morphProgress.set(id,progress);
        }
        this.pendingEvolve.add(id);
        return this.event("morph",`${current.name} will evolve after this play.`,{
          node:deployed?.node,owner,cardId:id,targetCardId:id,targetOwner:owner,
          source:"card",sourceName:current.name,amount:0,
        });
      }
      // First transform from a generator runs form On Reveal; subsequent/scheduled evolves do not.
      // Non-cycling generators hold the form just entered. cycleForms recipes advance after every use,
      // including Entropic Infantry's first Alpha use.
      const runFormReveal=!alreadyForm;
      const event=this.applyMorphTransform(placement,deployed,banked,formIds,selection,effect.cycleForms,undefined,nextTurn,runFormReveal);
      if(!effect.cycleForms)this.evolvedThisCycle.add(id);
      return event;
    }
    return this.applyMorphTransform(placement,deployed,banked,formIds,selection,effect.cycleForms,effect.resetAfterCycle,nextTurn,true);
  }

  /** Apply a morph/evolve transform onto the live board or Bank card. */
  private applyMorphTransform(
    placement: Deployment,
    deployed: Deployment | undefined,
    banked: BankEntry | undefined,
    formIds: readonly string[],
    selection: "sequential" | "random",
    cycleForms: boolean | undefined,
    resetAfterCycle: boolean | undefined,
    nextTurn: boolean,
    runFormReveal: boolean,
  ): RuntimeEvent {
    const id=placement.card.id, owner=placement.owner;
    const definitions=formIds.map(formId=>{
      const form=(this.config.content?.cards??EVALUATION_ALL_CARDS).find(card=>(card.definitionId??card.id)===formId);
      if(!form)throw new Error(`Morph form unavailable: ${formId}`);
      if(form.type!=="Character" && form.type!=="VP")throw new Error(`Morph form must be Character or VP: ${formId}`);
      return form;
    });
    const current=deployed?.card??banked?.card??placement.card;
    if(resetAfterCycle && !this.morphOrigins.has(id))this.morphOrigins.set(id,structuredClone(current));
    const before=deployed?this.cardPower(deployed,false):this.printedPower(current);
    const key=JSON.stringify(formIds);
    const progress=this.morphProgress.get(id)??new Map<string,number>();
    let index:number;
    if(selection==="random")index=Math.floor(this.config.random()*definitions.length);
    else{
      const prev=progress.get(key)??-1;
      index=cycleForms ? (prev+1)%definitions.length : Math.min(prev+1,definitions.length-1);
      progress.set(key,index);
      this.morphProgress.set(id,progress);
    }
    const next:Card={...structuredClone(definitions[index]),id};
    if(current.powerDelta)next.powerDelta=current.powerDelta;
    let timer=this.runtimeTimers.get(id);
    if(timer)this.rememberMorphTriggers(timer,current);
    if(deployed)deployed.card=next;
    if(banked)banked.card=next;
    placement.card=next;
    if(timer){
      timer.placement.card=next;
      if((current.definitionId??current.id)!==(next.definitionId??next.id)){
        timer.formStartAge=timer.age+(nextTurn||this.state.phase==="collapse"?1:0);
        timer.cycleBound=next.durationPeriod!=="runtime"&&this.turnTimed(next)||undefined;
        timer.formExpiresAt=next.duration===99||timer.cycleBound?Infinity:next.durationPeriod==="runtime"&&next.duration ? timer.formStartAge+next.duration-1 : 0;
      }
      this.rememberMorphTriggers(timer,next);
    }else if(this.turnTimed(next)&&next.duration){
      const age=this.state.phase==="collapse"?0:1;
      const formStartAge=age+1, cycleBound=next.durationPeriod!=="runtime";
      timer={placement:deployed??placement,age,formStartAge,formExpiresAt:next.duration===99||cycleBound?Infinity:formStartAge+next.duration-1,morphTriggers:[],...(cycleBound?{cycleBound}:{})};
      this.rememberMorphTriggers(timer,next);
      this.runtimeTimers.set(id,timer);
    }
    if(banked){
      if(timer&&!timer.cycleBound||next.duration===99)banked.expiresCycle=undefined;
      else if(next.duration)banked.expiresCycle=this.state.cycle+next.duration-1;
      else{
        const found=this.findBank(id);
        if(found)this.state.players[found.host].bank.splice(found.index,1);
        this.state.players[banked.owner].discard.push(next);
      }
    }
    this.recalculate();
    this.refreshScores();
    // Random morph: new form On Reveals as if played. Evolve never does — the next play is that form.
    if(runFormReveal){
      const formReveal=this.hookEffects(next,'onReveal');
      if(formReveal.length){
        const source=deployed??(banked?{card:next,owner,node:-1,order:banked.order,revealed:true}:placement);
        const ctx=this.cardContext(source);
        this.queue.unshift(...formReveal.map(step=>()=>step.action==="morph"?this.resolveMorph(source,step):this.resolveStep(ctx,step)));
      }
    }
    const after=deployed?this.cardPower(deployed,false):this.printedPower(next);
    return this.event("morph",`${current.name} morphs into ${next.name}.`,{
      node:deployed?.node,owner,cardId:id,targetCardId:id,definitionId:next.definitionId??next.id,targetOwner:owner,
      source:"card",sourceName:current.name,before,after,
    });
  }

  /** Advance every card that learned an evolve recipe and was played this Cycle (or explicitly pending). */
  private applyPendingEvolutions(): RuntimeEvent[] {
    const ids=new Set<string>([
      ...this.pendingEvolve,
      ...[...this.playedThisCycle].filter(id=>this.morphRecipes.has(id)&&!this.evolvedThisCycle.has(id)),
    ]);
    this.pendingEvolve.clear();
    this.evolvedThisCycle.clear();
    const events:RuntimeEvent[]=[];
    for(const id of ids){
      const recipe=this.morphRecipes.get(id);
      if(!recipe)continue;
      let deployed:Deployment|undefined;
      let owner:PlayerId=0;
      for(const node of this.state.nodes)for(const side of [0,1] as PlayerId[]){
        const found=node.cards[side].find(item=>item.card.id===id);
        if(found){deployed=found;owner=side;}
      }
      const found=this.findBank(id);
      const banked=found?.entry;
      if(banked)owner=banked.owner;
      if(!deployed&&!banked)continue;
      const placement=deployed??{card:banked!.card,owner,node:-1,order:banked!.order,revealed:true};
      events.push(this.applyMorphTransform(placement,deployed,banked,recipe.formIds,"sequential",recipe.cycleForms,undefined,false,false));
    }
    this.playedThisCycle.clear();
    return events;
  }

  /** Restore morphs marked `resetAfterCycle` to the form they had before morphing. */
  private restoreMorphOrigins(): string[] {
    if(!this.morphOrigins.size)return [];
    const origins=this.morphOrigins;
    const restored=new Set<string>();
    const apply=(card:Card)=>{
      const origin=origins.get(card.id);
      if(!origin||restored.has(card.id)&&card.definitionId===(origin.definitionId??origin.id))return card;
      const next:Card={...structuredClone(origin),id:card.id};
      if(card.powerDelta)next.powerDelta=card.powerDelta;
      restored.add(card.id);
      return next;
    };
    for(const node of this.state.nodes)for(const side of node.cards)for(const placement of side){
      if(origins.has(placement.card.id))placement.card=apply(placement.card);
    }
    for(const player of this.state.players){
      for(const entry of player.bank)if(origins.has(entry.card.id))entry.card=apply(entry.card);
      for(const zone of [player.hand,player.discard,player.draw,player.destroyed]){
        for(let i=0;i<zone.length;i++)if(origins.has(zone[i].id))zone[i]=apply(zone[i]);
      }
    }
    for(const id of origins.keys()){
      this.morphProgress.delete(id);
      const timer=this.runtimeTimers.get(id);
      if(timer)timer.placement.card=apply(timer.placement.card);
    }
    for(const id of restored){this.morphRecipes.delete(id);this.pendingEvolve.delete(id);}
    this.morphOrigins=new Map();
    if(restored.size){this.recalculate();this.refreshScores();}
    return [...restored];
  }

  /* ------------------------------------------------------------------ effect steps */

  /** Steps for a stored effect list; older saved effects are migrated once per list. */
  private steps(list: readonly AnyEffect[] | undefined, scope: Scope): EffectStep[] {
    if (!list?.length) return [];
    let output = this.migrated.get(list);
    if (!output) { output = migrateEffects(list, scope); this.migrated.set(list, output); }
    return output;
  }

  /** Printed hook steps (doubled by the doublePrintedEffects mod), then the hook steps of every authored mod on the card. */
  private hookEffects(card: Card, hook: 'onReveal' | 'onCollapse'): EffectStep[] {
    const base = this.steps(hook === 'onReveal' ? (card.onReveal ?? starterEffects[card.name]) : card.onCollapse, 'card');
    const printed = card.modifiers?.some(modifier => modifier.kind === 'doublePrintedEffects') ? [...base, ...base] : [...base];
    return [...printed, ...this.modSteps(card, hook)];
  }

  private modSteps(card: Card, hook: ModHook): EffectStep[] {
    return (card.modifiers ?? []).flatMap(modifier => modifier.kind === 'authored' ? modifier[hook] ?? [] : []);
  }

  private get mods(): readonly ModDefinition[] {
    return this.config.content?.mods ?? [];
  }

  private cardContext(source: Deployment): EffectContext {
    return { scope: "card", source };
  }

  /** A Location's effects act for the Node's winner; on a tie the stand-in owner is only a placeholder (see `chooserFor`). */
  private locationContext(node: number): EffectContext {
    const location = this.state.nodes[node].location!;
    const winner = this.state.nodes[node].winner;
    return { scope: "location", node, winner, source: this.locationSyntheticPlacement(node, winner ?? 0), label: { source: "location", sourceName: location.name, node } };
  }

  /** On Play effects resolve as the card that revealed here. */
  private locationPlayContext(placement: Deployment): EffectContext {
    const location = this.state.nodes[placement.node].location!;
    return { scope: "locationPlay", node: placement.node, winner: this.state.nodes[placement.node].winner, played: placement.owner, source: placement, label: { source: "location", sourceName: location.name, node: placement.node } };
  }

  /** Condition rewards resolve as the seat that met the formula. */
  private locationConditionContext(node: number, owner: PlayerId): EffectContext {
    const location = this.state.nodes[node].location!;
    return {
      scope: "locationCondition",
      node,
      winner: this.state.nodes[node].winner,
      source: this.locationSyntheticPlacement(node, owner),
      label: { source: "location", sourceName: location.name, node },
    };
  }

  private circuitContext(owner: PlayerId, name: string): EffectContext {
    return { scope: "circuit", source: { card: { id: `circuit:${name}`, name, type: "Character", cost: 0, art: "", effect: name }, owner, node: -1, order: 0, revealed: true }, label: { source: "circuit", sourceName: name } };
  }

  private base(ctx: EffectContext) {
    const { card, owner, node } = ctx.source;
    return { node: node >= 0 ? node : undefined, owner, cardId: card.id, source: "card" as const, sourceName: card.name };
  }

  private noTarget(ctx: EffectContext, step: EffectStep, detail: Omit<RuntimeEvent, "id" | "kind" | "text"> = {}, reason = "No target."): RuntimeEvent {
    return this.event(STEP_EVENT[step.action] ?? "turn", `${ctx.source.card.name}: ${reason}`, { ...this.base(ctx), amount: 0, ...detail });
  }

  /** Skip an optional step that cannot be paid or targeted, without opening a choice. */
  private skipUnmet(ctx: EffectContext, reason: string, detail: Omit<RuntimeEvent, "id" | "kind" | "text"> = {}): RuntimeEvent {
    return this.event("choice", `${ctx.source.card.name}: ${reason}`, { ...this.base(ctx), amount: 0, ...detail });
  }

  private unmetZoneReason(step: EffectStep, where: CardWhere | "hand"): string {
    if (step.action === "discardCards" || (step.action === "trashCards" && where === "hand")) return "Not enough cards in hand for benefit.";
    if (where === "handOrDiscard") return step.optional ? "Not enough cards in hand or Discard for benefit." : "Hand and Discard are empty.";
    if (where === "discard") return step.optional ? "Not enough cards in Discard for benefit." : "Discard is empty.";
    if (where === "trash") return "Shared Trash is empty.";
    if (where === "destroyed") return "Destroyed pile is empty.";
    return "No target.";
  }

  /**
   * Players a `who` names. On a tied Location, `winner` means each player for player, Server and zone
   * targets, and nobody for card targets; `loser` needs a winner either way.
   */
  private whoPlayers(ctx: EffectContext, who: Who, cards: boolean): PlayerId[] {
    const owner = ctx.source.owner, other = (player: PlayerId) => (1 - player) as PlayerId;
    switch (who) {
      case "self": return [owner];
      case "opponent": return [other(owner)];
      case "both": return [owner, other(owner)];
      case "any": return [0, 1];
      case "played": return [ctx.played ?? owner];
      case "other": return [other(ctx.played ?? owner)];
      case "winner": return ctx.winner === undefined ? [owner] : ctx.winner === null ? (cards ? [] : [0, 1]) : [ctx.winner];
      case "loser": return ctx.winner === undefined ? [other(owner)] : ctx.winner === null ? [] : [other(ctx.winner)];
      case "leastVP": {
        this.refreshScores();
        const [first, second] = this.state.players.map(player => player.totalVP);
        return first === second ? (cards ? [] : [0, 1]) : [first < second ? 0 : 1];
      }
    }
  }

  /** Who acts when `recipient` is targeted: the controller, the On Play card's owner, or the Location winner. */
  private actorFor(ctx: EffectContext, recipient: PlayerId, hostile: boolean): PlayerId {
    if (ctx.scope === "card" || ctx.scope === "circuit" || ctx.scope === "locationCondition" || ctx.scope === "locationEvent" || ctx.scope === "runtimeHack") return ctx.source.owner;
    if (ctx.scope === "locationPlay") return ctx.played!;
    return ctx.winner ?? (hostile ? (1 - recipient) as PlayerId : recipient);
  }

  private actingAs(ctx: EffectContext, actor: PlayerId): EffectContext {
    return actor === ctx.source.owner ? ctx : { ...ctx, source: { ...ctx.source, owner: actor } };
  }

  /** Who picks for the controller; a tied Location picks one player at random. */
  private chooserFor(ctx: EffectContext, chooser?: "self" | "opponent"): PlayerId {
    const controller = ctx.scope === "location" && ctx.winner === null ? (this.config.random() < 0.5 ? 0 : 1) as PlayerId : ctx.source.owner;
    return chooser === "opponent" ? (1 - controller) as PlayerId : controller;
  }

  /** Runs `run` once per targeted player, each as the player acting on them. */
  private forEachRecipient(ctx: EffectContext, step: EffectStep, hostile: boolean, run: (ctx: EffectContext, recipient: PlayerId) => RuntimeEvent): RuntimeEvent {
    const who = step.target && "who" in step.target ? step.target.who : "self";
    const recipients = this.whoPlayers(ctx, who, false);
    if (!recipients.length) return this.noTarget(ctx, step);
    // Shared beneficial targets (both / any / leastVP): each seat acts for itself.
    // Otherwise a provisional Location "winner" from recalculate() would steal pay/draw
    // (e.g. Pay to Play on turn 3 when one side already leads on Power).
    const actor = (recipient: PlayerId) =>
      !hostile && (who === "leastVP" || who === "both" || who === "any")
        ? recipient
        : this.actorFor(ctx, recipient, hostile);
    return this.runSteps(recipients.map(recipient => () => this.labelled(ctx, run(this.actingAs(ctx, actor(recipient)), recipient))));
  }

  /** Location and Circuit events name their source even when they resolve from the queue. */
  private labelled(ctx: EffectContext, event: RuntimeEvent): RuntimeEvent {
    return ctx.label ? { ...event, ...ctx.label } : event;
  }

  /** Runs `head`; once it and everything it queued have resolved, runs `then` unless any of it failed or was skipped. */
  private resolveChained(ctx: EffectContext, then: readonly EffectStep[], head: () => RuntimeEvent): RuntimeEvent {
    const failures = this.failedOutcomes;
    this.queue.unshift(() => {
      if (this.collectingActivateChoices) {
        // Head's mutations (and any failure marks) are deferred; run `then` after them in the same order.
        this.deferActivate(() => {
          if (this.failedOutcomes !== failures) {
            return this.event("choice", `${ctx.source.card.name}: chained effects cancelled.`, { owner: ctx.source.owner, cardId: ctx.source.card.id, source: "card", sourceName: ctx.source.card.name, amount: 0 });
          }
          return this.runList(ctx, then);
        });
        return this.event("actions", `${ctx.source.card.name}: Activate follow-up armed.`, {
          owner: ctx.source.owner, cardId: ctx.source.card.id, source: "card", sourceName: ctx.source.card.name, amount: 0,
        });
      }
      if (this.failedOutcomes !== failures) return this.event("choice", `${ctx.source.card.name}: chained effects cancelled.`, { owner: ctx.source.owner, cardId: ctx.source.card.id, source: "card", sourceName: ctx.source.card.name, amount: 0 });
      return this.runList(ctx, then);
    });
    return head();
  }

  /** Resolves a list in order through the queue, returning the first step's event. */
  private runList(ctx: EffectContext, steps: readonly EffectStep[]): RuntimeEvent {
    if (!steps.length) return this.event("choice", `${ctx.source.card.name}: nothing to resolve.`, { owner: ctx.source.owner, source: "card", sourceName: ctx.source.card.name });
    this.queue.unshift(...steps.slice(1).map(step => () => this.resolveStep(ctx, step)));
    return this.resolveStep(ctx, steps[0]);
  }

  /** Whether Activate arming should enter this step now (to open a modal) instead of deferring the whole body. */
  private stepMayOpenChoice(step: EffectStep): boolean {
    if (step.then?.length && step.action !== "discardCards" && step.action !== "trashCards" && !(step.target?.type === "card" && step.target.relation === "next")) {
      return true;
    }
    if (step.optional && !OPTIONAL_INSIDE.has(step.action) && !(step.target?.type === "card" && !DECK_ENDS.includes(step.target.where) && (step.pick?.mode ?? "choose") === "choose")) {
      return true;
    }
    switch (step.action) {
      case "choice":
      case "sacrificeCards":
      case "discardCards":
      case "trashCards":
      case "scry":
      case "peek":
      case "placeCard":
      case "copyText":
      case "reclaimStolen":
      case "copyPreviousOnReveal":
        return true;
      case "moveCard":
      case "changePower":
      case "healCard":
      case "restoreCard":
      case "destroyCard":
      case "trashCard":
      case "attachModifier":
      case "removeModifier":
      case "merge":
        return (step.pick?.mode ?? "choose") === "choose";
      default:
        return false;
    }
  }

  /** Resolves one catalog step. Location and Circuit events carry their source. */
  private resolveStep(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    if (this.collectingActivateChoices && !this.stepMayOpenChoice(step)) {
      this.deferActivate(() => this.resolveStep(ctx, step));
      return this.event("actions", `${ctx.source.card.name}: Activate effect armed.`, {
        ...this.base(ctx), amount: 0,
      });
    }
    return this.labelled(ctx, this.dispatchStep(ctx, step));
  }

  /** Rewrite player targets to `self` so a follow-up runs only for the player who just paid or accepted. */
  private personalizeForActor(step: EffectStep): EffectStep {
    const rewrite = (entry: EffectStep): EffectStep => ({
      ...entry,
      ...(entry.target && "who" in entry.target ? { target: { ...entry.target, who: "self" as const } } : {}),
      ...(entry.then?.length ? { then: entry.then.map(rewrite) } : {}),
      ...(entry.options ? { options: entry.options.map(option => ({
        ...option,
        ...(option.cost ? { cost: option.cost.map(rewrite) } : {}),
        effects: option.effects.map(rewrite),
      })) } : {}),
    });
    return rewrite(step);
  }

  private dispatchStep(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    // Optional pay/gain for several players: each is asked on their own, and `then` runs only for whoever accepts.
    const who = step.target && "who" in step.target ? step.target.who : "self";
    const multiOptional = !!(step.optional && step.then?.length && !OPTIONAL_INSIDE.has(step.action)
      && (step.action === "payCrypto" || step.action === "draw" || step.action === "gainCrypto" || step.action === "gainVP")
      && (who === "both" || who === "any" || (who === "winner" && ctx.winner === null) || (who === "leastVP" && this.whoPlayers(ctx, "leastVP", false).length > 1)));
    if (multiOptional) {
      return this.forEachRecipient(ctx, step, false, (acting, recipient) => {
        const head = this.personalizeForActor({ ...step, optional: false, then: undefined });
        const follow = (step.then ?? []).map(next => this.personalizeForActor(next));
        const label = describeStep(head, ctx.scope, this.config.content?.cards ?? EVALUATION_ALL_CARDS, this.mods).replace(/\.$/, "");
        const accept = step.action === "payCrypto" ? label : "Accept";
        const decline = () => this.event("choice", `${acting.source.card.name}: optional ${ACTIONS[step.action].label.toLowerCase()} skipped.`, { ...this.base(acting), owner: recipient });
        const canAccept = step.action !== "payCrypto" || this.canPay(acting, head);
        const options = [
          ...(canAccept ? [{ id: "resolve", label: accept, resolve: () => this.resolveChained(acting, follow, () => this.dispatchStep(acting, head)) }] : []),
          { id: "skip", label: canAccept ? "Decline" : "Can't pay", resolve: decline },
        ];
        const scored = canAccept ? [head, ...follow] : [];
        return this.requestChoice({ ...acting.source, owner: recipient }, `${acting.source.card.name}: ${label}?`, options, undefined, undefined, undefined, undefined,
          () => [canAccept && this.aiWantsOptional(recipient, scored, acting.source.card) ? "resolve" : "skip"]);
      });
    }
    // Hand and Discard costs run their own `then` once paid; next-reveal targets carry it on the waiting trigger.
    if (step.then?.length && step.action !== "discardCards" && step.action !== "trashCards" && !(step.target?.type === "card" && step.target.relation === "next")) {
      const { then, ...head } = step;
      // resolveStep so Activate arming can defer non-choice heads while still opening choice heads now.
      return this.resolveChained(ctx, then, () => this.resolveStep({ ...ctx, followUp: then }, head));
    }
    if (step.optional && !OPTIONAL_INSIDE.has(step.action) && !(step.target?.type === "card" && !DECK_ENDS.includes(step.target.where) && (step.pick?.mode ?? "choose") === "choose")) {
      const { optional: _optional, ...required } = step;
      const label = describeStep(required, ctx.scope, this.config.content?.cards ?? EVALUATION_ALL_CARDS, this.mods).replace(/\.$/, "");
      const chooser = ctx.source.owner;
      return this.requestChoice(ctx.source, `${ctx.source.card.name}: ${label}?`, [
        { id: "resolve", label: step.action === "payCrypto" ? label : "Resolve", resolve: () => this.resolveStep(ctx, required) },
        { id: "skip", label: step.action === "payCrypto" ? "Decline" : "Skip", resolve: () => this.event("choice", `${ctx.source.card.name}: optional ${ACTIONS[step.action].label.toLowerCase()} skipped.`, this.base(ctx)) },
      ], undefined, undefined, undefined, undefined,
        () => [this.aiWantsOptional(chooser, [required, ...(ctx.followUp ?? [])], ctx.source.card) ? "resolve" : "skip"]);
    }
    switch (step.action) {
      case "draw": case "gainCrypto": case "payCrypto": case "gainVP":
        return this.forEachRecipient(ctx, step, false, (acting, recipient) => this.playerStep(acting, step, recipient));
      case "damageServer": case "repairServer": case "destroyServer": {
        const target = step.target?.type === "server" ? step.target : { who: "opponent" as Who, server: "auto" as ServerSlot };
        return this.forEachRecipient(ctx, step, step.action !== "repairServer", (acting, recipient) =>
          step.action === "destroyServer" ? this.destroyServer(acting, target.server, recipient) : this.serverStep(acting, step.action === "damageServer" ? "drain" : "restore", step.amount ?? 0, target.server, recipient));
      }
      case "gainCard": return this.forEachRecipient(ctx, step, false, (acting, recipient) => this.gainCards(acting, step, recipient));
      case "mill": return this.forEachRecipient(ctx, step, true, (acting, recipient) => this.millStep(acting, step, recipient));
      case "scry": {
        const who = step.target && "who" in step.target ? step.target.who : "self";
        // Both decks: the controller inspects yours + enemy's together (not each seat for itself).
        if (who === "both") return this.resolveScry(ctx.source, step, this.whoPlayers(ctx, "both", false));
        return this.forEachRecipient(ctx, step, false, (acting, recipient) => this.resolveScry(acting.source, step, [recipient]));
      }
      case "peek": {
        const who = step.target && "who" in step.target ? step.target.who : "self";
        if (who === "both") return this.resolvePeek(ctx.source, step.amount ?? 0, this.whoPlayers(ctx, "both", false));
        return this.forEachRecipient(ctx, step, false, (acting, recipient) => this.resolvePeek(acting.source, step.amount ?? 0, [recipient]));
      }
      case "stealCrypto": return this.forEachRecipient(ctx, step, true, (acting, recipient) => this.stealCrypto(acting, step, recipient));
      case "bump": return this.forEachRecipient(ctx, step, true, (acting, recipient) => this.bumpStep(acting, step, recipient));
      case "discardCards": case "trashCards": return this.forEachRecipient(ctx, step, false, (acting, recipient) => this.resolveHandSelection(acting, step, recipient));
      case "recover": return this.forEachRecipient(ctx, step, false, (acting, recipient) => this.recoverStep(acting, step, recipient));
      case "moveCard": case "changePower": case "healCard": case "restoreCard": case "destroyCard": case "trashCard": case "attachModifier": case "removeModifier": case "merge":
        return this.resolveCardStep(ctx, step);
      // Each targeted seat chooses among its own cards here and keeps the Crypto (Consume Pit / Sacrificial Altar use who:both).
      case "sacrificeCards": return this.forEachRecipient(ctx, step, false, acting => this.resolveSacrificeCards(acting, step));
      case "stealDeckCard": return this.forEachRecipient(ctx, step, true, (acting, recipient) => this.stealDeckCard(acting, step, recipient));
      case "deckSwap": return this.deckSwap(ctx, step);
      case "placeCard": return this.resolvePlaceCard(ctx, step);
      case "copyText": return this.resolveCopyText(ctx, step);
      case "silenceOngoing": return this.resolveSilenceOngoing(ctx, step);
      case "reclaimStolen": return this.resolveReclaimStolen(ctx, step);
      case "absorbPower": return this.resolveAbsorbPower(ctx);
      case "transferPower": return this.transferPower(ctx, step);
      case "morph": return this.resolveMorph(ctx.source, step);
      case "createHologram": return this.createHologram(ctx);
      case "copyPreviousOnReveal": return this.copyPreviousOnReveal(ctx);
      case "random": {
        const branches = step.options ?? [];
        if (!branches.length) throw new Error("Random effect requires explicit branches.");
        const selected = branches[Math.floor(this.config.random() * branches.length)];
        this.queue.unshift(...selected.effects.map(next => () => this.resolveStep(ctx, next)));
        return this.event("choice", `${ctx.source.card.name}: random result ${selected.label}.`, { owner: ctx.source.owner, source: "card", sourceName: ctx.source.card.name });
      }
      case "choice": return this.resolveChoiceStep(ctx, step);
    }
  }

  /* ---------------------------------------------------------------- players and Servers */

  private playerStep(ctx: EffectContext, step: EffectStep, recipient: PlayerId): RuntimeEvent {
    const { card } = ctx.source, amount = step.amount ?? 0;
    const credited = this.state.players[recipient];
    const base = { ...this.base(ctx), amount, targetOwner: recipient };
    switch (step.action) {
      case "draw": {
        const before = credited.hand.length;
        const drawn = this.drawFor(recipient, amount);
        if (drawn > 0) this.emitCardTriggers("enemyDraws", { actor: recipient, amount: drawn, ...(ctx.scope === "card" ? { source: card } : {}), sourcePlacement: this.triggerSource(ctx.source).triggerPlacement });
        return this.event("draw", `${card.name}: draw ${drawn}.`, { ...base, amount: drawn, before, after: credited.hand.length, target: "hand" });
      }
      case "gainCrypto": {
        const before = credited.wallet;
        credited.wallet += amount;
        if (amount > 0) this.emitCardTriggers("enemyGainsCrypto", { actor: recipient, amount });
        return this.event("crypto", `${card.name}: +${amount} Crypto for Draft.`, { ...base, before, after: credited.wallet, target: "wallet" });
      }
      case "payCrypto": {
        const before = credited.wallet;
        if (before < amount) return this.event("crypto", `${card.name}: cannot pay ${amount} Crypto.`, { ...base, amount: 0, before, after: before, target: "wallet" });
        credited.wallet -= amount;
        return this.event("crypto", `${card.name}: pay ${amount} Crypto.`, { ...base, before, after: credited.wallet, target: "wallet" });
      }
      default: {
        this.refreshScores();
        const before = credited.totalVP;
        credited.rewardVP += amount;
        const source = card.id.startsWith("location:") ? "location" : card.id.startsWith("circuit:") ? "circuit" : null;
        if (source) this.rewardSources[recipient][source] += amount;
        this.refreshScores();
        return this.event("vp", `${card.name}: ${amount < 0 ? "" : "+"}${amount} VP.`, { ...base, target: "vp", before, after: credited.totalVP });
      }
    }
  }

  private applyTargetedServerEffect(servers: Servers, kind: "drain" | "restore", amount: number, target?: "primary" | "backup") {
    const serverVP = this.config.serverVP ?? defaultServerVP;
    const serverPower = this.config.serverPower ?? serverMaximums;
    if (!target) return applyServerEffect(servers, kind, amount, serverVP, serverPower);
    const before = servers[target];
    const after = before === 0 ? 0 : kind === "drain" ? Math.max(0, before - amount) : Math.min(serverPower[target], before + amount);
    return {
      servers: { ...servers, [target]: after },
      target,
      amount: Math.abs(after - before),
      destructionVP: kind === "drain" && before > 0 && after === 0 ? serverVP[target] : 0,
    };
  }

  /** Damage or repair; destroying an enemy Server credits the acting player with destruction VP. */
  private serverStep(
    ctx: EffectContext,
    kind: "drain" | "restore",
    amount: number,
    slot: ServerSlot,
    targetOwner: PlayerId,
    options?: { reflected?: boolean },
  ): RuntimeEvent {
    if (slot === "both") return this.runSteps([
      () => this.serverStep(ctx, kind, amount, "primary", targetOwner, options),
      () => this.serverStep(ctx, kind, amount, "backup", targetOwner, options),
    ]);
    const { card, owner } = ctx.source;
    const targetPlayer = this.state.players[targetOwner];
    const result = this.applyTargetedServerEffect(targetPlayer.servers, kind, amount, slot === "auto" ? undefined : slot);
    this.telemetry.noteServerEffect(kind, owner, amount, result.amount);
    const before = result.target ? targetPlayer.servers[result.target] : 0;
    targetPlayer.servers = result.servers;
    const destructionVP = targetOwner === owner ? 0 : result.destructionVP;
    this.state.players[owner].destructionVP += destructionVP;
    const sourceNode = ctx.node ?? (ctx.source.node >= 0 ? ctx.source.node : undefined);
    if (kind === "drain" && result.amount > 0 && sourceNode !== undefined && sourceNode >= 0 && sourceNode < this.nodeDrainThisCycle.length) {
      this.nodeDrainThisCycle[sourceNode][owner] += result.amount;
      this.queueLocationConditionCheck(sourceNode);
    }
    const reflectedNote = kind === "drain" && options?.reflected ? " (reflected)" : "";
    const output = this.event(kind, result.target ? `${card.name}: ${kind === "drain" ? "Drain" : "Restore"} ${result.amount} at ${result.target} Server${reflectedNote}.${destructionVP ? ` +${destructionVP} destruction VP.` : ""}` : `${card.name}: No target.`, { ...this.base(ctx), amount: result.amount, before, after: result.target ? result.servers[result.target] : 0, targetOwner, ...(result.target ? { target: result.target } : {}) });
    if (kind === "drain" && result.amount > 0 && targetOwner !== owner) {
      this.emitCardTriggers("enemyDrainsYou", {
        actor: owner, victim: targetOwner, amount: result.amount,
        reflected: options?.reflected,
        sourcePlacement: this.triggerSource(ctx.source).triggerPlacement,
      });
      if (result.target === "backup") {
        this.emitCardTriggers("enemyDrainsBackup", {
          actor: owner, victim: targetOwner, amount: result.amount,
          reflected: options?.reflected,
          sourcePlacement: this.triggerSource(ctx.source).triggerPlacement,
        });
      }
    }
    if (kind === "restore" && result.amount > 0) {
      this.emitCardTriggers("serverRepaired", { actor: owner, victim: targetOwner, amount: result.amount, sourcePlacement: this.triggerSource(ctx.source).triggerPlacement });
    }
    if (kind === "drain" && targetPlayer.servers.primary === 0 && targetPlayer.servers.backup === 0) {
      this.queue = [() => this.gameOver(targetOwner === owner ? "Both Servers destroyed by own effect." : "Both Servers destroyed.")];
    }
    return output;
  }

  private destroyServer(ctx: EffectContext, slot: ServerSlot, targetOwner: PlayerId): RuntimeEvent {
    if (slot === "both" || slot === "auto") return this.runSteps((slot === "both" ? ["primary", "backup"] as const : ["backup"] as const).map(server => () => this.destroyServer(ctx, server, targetOwner)));
    const { card, owner } = ctx.source;
    const player = this.state.players[targetOwner], before = player.servers[slot];
    player.servers[slot] = 0;
    if (player.servers.primary === 0 && player.servers.backup === 0) this.queue = [() => this.gameOver(targetOwner === owner ? "Both Servers destroyed by own effect." : "Both Servers destroyed.")];
    return this.event("drain", `${card.name}: destroy ${targetOwner === owner ? `${this.whose(owner)} own` : this.whose(targetOwner, owner, "opponent")} ${slot === "backup" ? "Backup" : "Primary"}; no destruction VP.`, { owner, targetOwner, target: slot, amount: before, before, after: 0, source: "card", sourceName: card.name, cardId: card.id });
  }

  /* ---------------------------------------------------------------- zones */

  private gainCards(ctx: EffectContext, step: EffectStep, targetOwner: PlayerId): RuntimeEvent {
    const amount = step.amount ?? 1;
    if (!Number.isInteger(amount) || amount < 0 || amount > 100) throw new Error("Gain count must be an integer from 0 to 100.");
    const catalog = this.config.content?.cards ?? EVALUATION_ALL_CARDS;
    const byId = (id: string) => catalog.find(card => (card.definitionId ?? card.id) === id || card.id === id);
    /** Same eligibility as draft piles: Generated cards only arrive through an explicit card id / cardIds list. */
    const draftEligible = (card: Card) => card.generated !== true;
    const poolIds = step.cardIds?.length ? [...step.cardIds] : step.cardId ? [step.cardId] : [];
    const named = poolIds.length
      ? poolIds.map(id => {
        const definition = byId(id);
        if (!definition) throw new Error(`Gain definition unavailable: ${id}`);
        return definition;
      })
      : [];
    // Explicit cardId / cardIds always honor Generated (Glitch Witch's random Glitch art pool, Crypto-Shyte gifts).
    // Open filter / maxCost catalog picks stay draft-eligible only.
    const pool = named.length
      ? named
      : catalog.filter(card => {
        if (!draftEligible(card)) return false;
        if (!matchesFilter(card, step.filter)) return false;
        if (step.maxCost !== undefined && (card.cost ?? 0) > step.maxCost) return false;
        return true;
      });
    if (!pool.length) {
      if (!poolIds.length && (step.filter || step.maxCost !== undefined)) {
        return this.noTarget(ctx, step, { targetOwner }, "No matching card to gain.");
      }
      throw new Error("Gain requires a card or a pool of cards.");
    }
    const pick = () => {
      if (pool.length === 1 || step.selection === "sequential") return pool[0];
      return pool[Math.floor(this.config.random() * pool.length)];
    };
    const zone = step.target?.type === "zone" ? step.target.zone : "deck";
    const player = this.state.players[targetOwner];
    const before = player.hand.length;
    const cards = Array.from({ length: amount }, () => {
      const definition = pick();
      return { ...structuredClone(definition), id: `${targetOwner}:generated-${++this.acquired}` };
    });
    if (zone === "hand") player.hand.push(...cards);
    else if (zone === "discard") player.discard.push(...cards);
    else player.draw.unshift(...cards);
    this.refreshScores();
    if (zone === "deck" || zone === "discard") this.announceDeckAccess(ctx.source.owner, targetOwner, ctx);
    const destination = zone === "hand" ? "hand" : zone === "discard" ? "Discard" : "the top of the deck";
    const names = [...new Set(cards.map(card => card.name))];
    const label = names.length === 1 ? names[0] : names.join(" / ");
    // Keep cardId on the effect source (Deepfake / Glitch-Witch), not the generated copy, so the Runtime log attributes the gain.
    return this.event("draw", `${ctx.source.card.name}: gain ${amount} ${label} to ${destination}.`, {
      ...this.base(ctx), definitionId: cards[0]?.definitionId, amount, targetOwner,
      ...(zone === "hand" ? { target: "hand" as const, before, after: player.hand.length } : zone === "discard" ? { target: "discard" as const } : {}),
    });
  }

  private millStep(ctx: EffectContext, step: EffectStep, targetOwner: PlayerId): RuntimeEvent {
    const toTrash = step.destination === "trash";
    const milled = this.millCards(targetOwner, step.amount ?? 0, toTrash);
    const target = toTrash ? "trash" as const : "discard" as const;
    if (!milled) return this.noTarget(ctx, step, { target, targetOwner });
    this.announceDeckAccess(ctx.source.owner, targetOwner, ctx);
    return this.event("trash", `${ctx.source.card.name}: mill ${milled} from ${this.whose(targetOwner, 0, "opponent")} deck${toTrash ? " to shared Trash" : ""}.`, { ...this.base(ctx), target, targetOwner, amount: milled });
  }

  private millCards(owner: PlayerId, count: number, toTrash = false) {
    const player = this.state.players[owner];
    let moved = 0;
    for (let index = 0; index < count; index++) {
      if (!player.draw.length) {
        if (!player.discard.length) break;
        player.draw = reshuffleDiscard(player.discard, this.config.random);
        player.discard = [];
      }
      const card = player.draw.shift();
      if (!card) break;
      if (toTrash) this.state.trash.push(card); else player.discard.push(card);
      moved++;
    }
    if (toTrash && moved) this.recalculate();
    return moved;
  }

  /** Steal spendable wallet Crypto from the victim into the actor's wallet. */
  /** An enemy card's steal or bump aimed at `victim` lets that seat's Ongoing react, with the attacker as the trigger card. */
  private announceCryptoAttack(ctx: EffectContext, victim: PlayerId): void {
    if (ctx.scope !== "card" || ctx.source.owner === victim) return;
    this.emitCardTriggers("enemyAttacksCrypto", { actor: ctx.source.owner, victim, source: ctx.source.card, sourcePlacement: this.triggerSource(ctx.source).triggerPlacement });
  }

  private stealCrypto(ctx: EffectContext, step: EffectStep, victim: PlayerId): RuntimeEvent {
    const { card, owner } = ctx.source;
    const base = this.base(ctx);
    this.announceCryptoAttack(ctx, victim);
    if (this.ownerHasProtectCrypto(victim) && owner !== victim) {
      return this.event("crypto", `${card.name}: steal blocked (Crypto protected).`, { ...base, target: "wallet", targetOwner: victim, amount: 0 });
    }
    const victimPlayer = this.state.players[victim];
    const want = Math.max(1, step.amount ?? 1);
    const taken = Math.min(want, Math.max(0, victimPlayer.wallet));
    if (!taken) return this.noTarget(ctx, step, { target: "wallet", targetOwner: victim }, "Wallet is empty.");
    victimPlayer.wallet -= taken;
    this.state.players[owner].wallet += taken;
    this.refreshScores();
    return this.event("crypto", `${card.name} steals ${taken} Crypto from ${this.whose(victim, 0, "opponent")} wallet.`, { ...base, target: "wallet", targetOwner: owner, amount: taken, before: this.state.players[owner].wallet - taken, after: this.state.players[owner].wallet });
  }

  /**
   * Bump Effect Bank cards to owner Discard. Self-bank hits Foreign occupants only;
   * enemy bank hits all. Wallet bump burns spendable Crypto (neither player receives it).
   * bankOrWallet does bank cards then burns wallet Crypto.
   */
  private bumpStep(ctx: EffectContext, step: EffectStep, victim: PlayerId): RuntimeEvent {
    const { card } = ctx.source;
    const base = this.base(ctx);
    this.announceCryptoAttack(ctx, victim);
    const player = this.state.players[victim];
    const zone = step.target?.type === "zone" ? step.target.zone : "bankOrWallet";
    const chooser = step.pick?.chooser === "opponent" ? victim : ctx.source.owner;
    const whose = this.whose(victim, chooser);
    const amount = Math.max(1, step.amount ?? 1);
    const cleanse = this.bankRemovalMode(victim, ctx.source.owner) === "foreign";
    if (this.ownerHasProtectCrypto(victim) && ctx.source.owner !== victim && (zone === "wallet" || zone === "bankOrWallet")) {
      if (zone === "wallet") {
        return this.event("crypto", `${card.name}: bump blocked (Crypto protected).`, { ...base, target: "wallet", targetOwner: victim, amount: 0 });
      }
    }

    const burnWallet = (): RuntimeEvent | null => {
      if (this.ownerHasProtectCrypto(victim) && ctx.source.owner !== victim) return null;
      const burned = Math.min(amount, Math.max(0, player.wallet));
      if (!burned) return null;
      player.wallet -= burned;
      this.refreshScores();
      return this.event("crypto", `${card.name} bumps ${burned} Crypto from ${whose} wallet (neither player receives it).`, { ...base, target: "wallet", targetOwner: victim, amount: burned, before: player.wallet + burned, after: player.wallet });
    };

    if (zone === "wallet") {
      return burnWallet() ?? this.noTarget(ctx, step, { target: "wallet", targetOwner: victim }, "Wallet is empty.");
    }

    const candidates = this.bankRemovalCandidates(victim, this.bankRemovalMode(victim, ctx.source.owner))
      .map(entry => ({ card: entry.card, from: "Effect Bank" as const }));
    const bumpBank = (ids: readonly string[]): RuntimeEvent => {
      const bumped: string[] = [];
      let lastOwner: PlayerId = victim;
      for (const id of ids) {
        const bankIndex = player.bank.findIndex(entry => entry.card.id === id);
        if (bankIndex < 0) continue;
        const removed = player.bank.splice(bankIndex, 1)[0];
        this.stripModifiers(removed.card);
        this.retire(removed.card, removed.owner, "discard");
        bumped.push(removed.card.name);
        lastOwner = removed.owner;
      }
      this.recalculate(); this.refreshScores();
      if (!bumped.length) return this.noTarget(ctx, step, { target: "discard", targetOwner: victim });
      const bankEvent = this.event("trash", `${card.name} bumps ${bumped.map(name => `${name} from ${whose} Effect Bank`).join(", ")} to Discard.`, { ...base, target: "discard", targetOwner: lastOwner, amount: bumped.length });
      if (zone !== "bankOrWallet") return bankEvent;
      const walletEvent = burnWallet();
      return walletEvent ?? bankEvent;
    };

    if (!candidates.length) {
      if (zone === "bankOrWallet") return burnWallet() ?? this.noTarget(ctx, step, { target: "discard", targetOwner: victim });
      return this.noTarget(ctx, step, { target: "discard", targetOwner: victim });
    }
    const count = Math.min(amount, candidates.length);
    if (step.pick?.mode === "random" || step.pick?.mode !== "choose") {
      const pool = [...candidates];
      return bumpBank(Array.from({ length: count }, () => pool.splice(Math.floor(this.config.random() * pool.length), 1)[0].card.id));
    }
    const foreign = cleanse ? " foreign" : "";
    const options = candidates.map(entry => ({ id: entry.card.id, label: entry.card.name, card: structuredClone(entry.card) }));
    return this.openChoice({ ...ctx.source, owner: chooser }, {
      prompt: `${card.name}: choose ${count === 1 ? `a${foreign} card` : `${count}${foreign} cards`} to bump from ${whose} Effect Bank to Discard.`,
      options, select: { min: count, max: count }, verb: "Bump",
      resolve: ids => bumpBank(ids),
      aiPick: () => [...candidates]
        .sort((a, b) => this.livePower(b.card) - this.livePower(a.card) || handValue(b.card, this.strategyOf(chooser), this.strategyContext(chooser)) - handValue(a.card, this.strategyOf(chooser), this.strategyContext(chooser)))
        .slice(0, count)
        .map(entry => entry.card.id),
    });
  }

  /** Cards back from the shared Trash, the recipient's Discard, or their destroyed pile. */
  private recoverStep(ctx: EffectContext, step: EffectStep, recipient: PlayerId): RuntimeEvent {
    const { card } = ctx.source;
    const where = step.target?.type === "card" ? step.target.where : "trash";
    const fromDestroyed = where === "destroyed";
    const fromDiscard = where === "discard";
    const pile = fromDestroyed
      ? this.state.players[recipient].destroyed
      : fromDiscard
        ? this.state.players[recipient].discard
        : this.state.trash;
    const filter = step.target?.type === "card" ? step.target.filter : undefined;
    const candidates = pile.filter(item => matchesFilter(item, filter));
    const destination = step.destination ?? (fromDiscard ? "hand" : "discard");
    if (!candidates.length) {
      const where = fromDestroyed ? "destroyed" as const : fromDiscard ? "discard" as const : "trash" as const;
      return this.noTarget(ctx, step, { target: fromDiscard ? "discard" : "trash", targetOwner: fromDiscard || fromDestroyed ? recipient : undefined }, this.unmetZoneReason(step, where));
    }
    const count = Math.min(Math.max(1, step.amount ?? 1), candidates.length);
    const whose = this.whose(recipient, 0, "opponent");
    const placeName = destination === "hand" ? "hand" : destination === "top" ? "deck" : "Discard";
    const sourceLabel = fromDestroyed ? "the destroyed pile" : fromDiscard ? "Discard" : "shared Trash";
    const recover = (ids: readonly string[]) => {
      const names: string[] = [];
      for (const id of ids) {
        const index = pile.findIndex(item => item.id === id);
        if (index < 0) throw new Error(`Card is no longer in ${sourceLabel}.`);
        const [taken] = pile.splice(index, 1);
        const player = this.state.players[recipient];
        if (destination === "hand") player.hand.push(taken); else if (destination === "top") player.draw.unshift(taken); else player.discard.push(taken);
        names.push(taken.name);
      }
      this.recalculate(); this.refreshScores();
      if (destination === "top" || destination === "discard") this.announceDeckAccess(ctx.source.owner, recipient, ctx);
      return this.event("trash", `${card.name} recovers ${names.join(", ")} to ${whose} ${placeName}.`, { ...this.base(ctx), target: destination === "hand" ? "hand" : "discard", targetOwner: recipient, amount: names.length });
    };
    if (step.pick?.mode === "random") {
      const pool = [...candidates];
      return recover(Array.from({ length: count }, () => pool.splice(Math.floor(this.config.random() * pool.length), 1)[0].id));
    }
    const source = fromDestroyed ? "your destroyed pile" : fromDiscard ? "your Discard" : "shared Trash";
    const prompt = count === 1 ? `Recover one card from ${source} to your ${placeName}.` : `Recover ${count} cards from ${source} to your ${placeName}.`;
    const drawerZone: ChoiceZone | undefined = fromDestroyed ? undefined : fromDiscard ? "discard" : "trash";
    const zoneOwner = fromDiscard ? recipient : undefined;
    const rankRecover = () => {
      const profile = this.strategyOf(ctx.source.owner), context = this.strategyContext(ctx.source.owner);
      return [...candidates].sort((a, b) => keepValue(b, profile, context, true) - keepValue(a, profile, context, true) || handValue(b, profile, context) - handValue(a, profile, context));
    };
    if (count === 1) {
      return this.requestChoice(
        ctx.source, prompt,
        candidates.map(target => ({ id: target.id, label: target.name, card: this.shownCard(target), resolve: () => recover([target.id]) })),
        undefined, drawerZone, "Recover", zoneOwner,
        () => [rankRecover()[0].id],
      );
    }
    return this.openChoice(ctx.source, {
      prompt, options: candidates.map(target => ({ id: target.id, label: target.name, card: this.shownCard(target) })),
      select: { min: count, max: count }, verb: "Recover",
      ...(drawerZone ? { zone: drawerZone } : {}),
      ...(zoneOwner !== undefined ? { zoneOwner } : {}),
      resolve: recover,
      aiPick: () => rankRecover().slice(0, count).map(card => card.id),
    });
  }

  /** Discard or trash from hand (or trash from Discard / hand-or-Discard). With `min` and `then` it works as a cost. */
  private resolveHandSelection(ctx: EffectContext, step: EffectStep, victim: PlayerId): RuntimeEvent {
    const placement = ctx.source, owner = placement.owner;
    const chooser = (step.pick?.chooser === "opponent" ? 1 - owner : owner) as PlayerId;
    const player = this.state.players[victim];
    const trash = step.action === "trashCards";
    const where = step.target?.type === "card" ? step.target.where : "hand";
    const fromDiscard = where === "discard", fromDeck = where === "deck", fromHandOrDiscard = where === "handOrDiscard";
    const zone = fromDiscard ? player.discard : fromDeck ? player.draw : fromHandOrDiscard ? null : player.hand;
    const filter = step.target?.type === "card" ? step.target.filter : undefined;
    const maximum = step.amount ?? 1;
    const verb = trash ? "trash" : "discard";
    const poolCards = () => fromHandOrDiscard
      ? [...player.hand, ...player.discard].filter(card => matchesFilter(card, filter))
      : (zone ?? player.hand).filter(card => matchesFilter(card, filter));
    const unmet = () => fromDiscard || fromDeck || fromHandOrDiscard
      ? this.unmetZoneReason(step, where)
      : "Not enough cards in hand for benefit.";
    if (step.optional && step.then?.length) {
      const payable = poolCards().length >= maximum;
      if (!payable) return this.skipUnmet(ctx, unmet(), { owner });
      const options = [
        { id: "decline", label: "Decline", resolve: () => this.event("choice", `${placement.card.name}: optional payment declined.`, { owner }) },
        { id: "pay", label: `${trash ? "Trash" : "Discard"} ${maximum} cards`, resolve: () => this.resolveHandSelection(ctx, { ...step, optional: false, min: maximum }, victim) },
      ];
      return this.requestChoice({ ...placement, owner: chooser }, `${placement.card.name}: pay the optional ${verb} cost?`, options, "discard", undefined, trash ? "Trash" : "Discard", undefined, () => {
        const profile = this.strategyOf(chooser), context = this.strategyContext(victim);
        const pool = poolCards();
        const benefit = optionValue(step.then ?? [], profile, this.strategyContext(chooser));
        if (trash) {
          const thinned = thinningPicks(pool, profile, context, maximum);
          return [thinned.length >= maximum || benefit > 0.5 ? "pay" : "decline"];
        }
        const weakest = [...pool].sort((a, b) => keepValue(a, profile, context, false) - keepValue(b, profile, context, false)).slice(0, maximum);
        const cost = weakest.reduce((sum, card) => sum + Math.max(0, keepValue(card, profile, context, false)), 0);
        return [benefit > cost * 0.35 ? "pay" : "decline"];
      });
    }
    const minimum = step.min ?? (step.optional ? 0 : maximum);
    const finish = (selected: number) => {
      if (selected >= minimum) this.queue.unshift(...(step.then ?? []).map(next => () => this.resolveStep(ctx, next)));
      return this.event("choice", `${placement.card.name}: selection complete (${selected}).`, { owner, source: "card", sourceName: placement.card.name });
    };
    const eligible = poolCards();
    this.announceZoneAccess(ctx, victim, where);
    // Cost-for-benefit: if the seat cannot pay the full minimum, skip the modal and explain why.
    if (minimum > 0 && eligible.length < minimum) {
      if (step.then?.length || !step.optional) {
        return this.skipUnmet(ctx, step.then?.length ? unmet() : `Condition not met: ${verb} ${minimum} cards (have ${eligible.length})`, { owner });
      }
    }
    if (!eligible.length) return finish(0);
    const remove = (id: string) => (): RuntimeEvent => {
      const handIndex = player.hand.findIndex(item => item.id === id);
      const discardIndex = player.discard.findIndex(item => item.id === id);
      const drawIndex = player.draw.findIndex(item => item.id === id);
      let removed: Card | undefined;
      if (fromHandOrDiscard) {
        if (handIndex >= 0) removed = player.hand.splice(handIndex, 1)[0];
        else if (discardIndex >= 0) removed = player.discard.splice(discardIndex, 1)[0];
      } else if (fromDiscard) {
        if (discardIndex >= 0) removed = player.discard.splice(discardIndex, 1)[0];
      } else if (fromDeck) {
        if (drawIndex >= 0) removed = player.draw.splice(drawIndex, 1)[0];
      } else if (handIndex >= 0) {
        removed = player.hand.splice(handIndex, 1)[0];
      }
      if (!removed) throw new Error(`Selected card is no longer in ${fromDiscard ? "Discard" : fromDeck ? "the deck" : fromHandOrDiscard ? "hand or Discard" : "hand"}.`);
      if (trash) {
        this.state.trash.push(removed);
        this.emitCardTriggers("cardTrashedThisCycle", { actor: owner, victim, card: removed, sourcePlacement: this.triggerSource(placement).triggerPlacement });
        if (!fromDeck) this.queueOffBoardDeathrattle(removed, victim, "trash");
      } else {
        player.discard.push(removed);
        this.emitCardTriggers("handDiscarded", { actor: owner, victim, card: removed, sourcePlacement: this.triggerSource(placement).triggerPlacement });
      }
      this.recalculate();
      this.refreshScores();
      return this.event("trash", `${placement.card.name}: ${removed.name} enters ${trash ? "shared Trash" : "Discard"}.`, { owner, cardId: placement.card.id, source: "card", sourceName: placement.card.name, targetOwner: victim, target: trash ? "trash" : "discard", amount: 1 });
    };
    // Optional with no follow-up: `min` bounds a selection the player may still decline outright.
    const max = Math.min(maximum, eligible.length), min = step.optional && !step.then?.length ? 0 : Math.min(minimum, max);
    if (step.pick?.mode === "random") {
      const pool = [...eligible];
      const ids = Array.from({ length: max }, () => pool.splice(Math.floor(this.config.random() * pool.length), 1)[0].id);
      return this.runSteps([...ids.map(remove), () => finish(ids.length)]);
    }
    // Exact set: no real choice — auto-resolve all eligible cards.
    if (min === max && eligible.length === max && max > 0) {
      return this.runSteps([...eligible.map(card => remove(card.id)), () => finish(eligible.length)]);
    }
    const count = min === max ? `${max}` : min ? `${min}–${max}` : `up to ${max}`;
    const place = fromDiscard ? " from Discard" : fromHandOrDiscard ? " from hand or Discard" : "";
    const handIds = new Set(player.hand.map(card => card.id));
    return this.openChoice({ ...placement, owner: chooser }, {
      prompt: `${placement.card.name}: select ${count} card${max === 1 ? "" : "s"} to ${verb}${place}.`,
      options: eligible.map(card => ({
        id: card.id,
        label: fromHandOrDiscard ? `${card.name} · ${handIds.has(card.id) ? "hand" : "Discard"}` : card.name,
        card: this.shownCard(card),
      })),
      select: { min, max }, verb: trash ? "Trash" : "Discard",
      icon: step.action === "discardCards" ? "discard" : undefined,
      ...(fromDiscard ? { zone: "discard" as const, zoneOwner: victim } : {}),
      resolve: ids => this.runSteps([...ids.map(remove), () => finish(ids.length)]),
      aiPick: () => {
        const context = this.strategyContext(victim);
        const value = (card: Card) => keepValue(card, this.strategyOf(chooser), context, trash);
        const ranked = [...eligible].sort((a, b) => value(a) - value(b));
        if (victim !== chooser) return ranked.reverse().slice(0, max).map(card => card.id);
        // Thinning: trash every card the profile counts as dead weight, but never discard more than required.
        const thinned = trash ? thinningPicks(eligible, this.strategyOf(chooser), context, max) : [];
        const required = ranked.filter(card => !thinned.includes(card)).slice(0, Math.max(0, min - thinned.length));
        return [...thinned, ...required].map(card => card.id);
      },
    });
  }

  private resolveScry(placement: Deployment, step: EffectStep, decks: readonly PlayerId[]): RuntimeEvent {
    const amount = step.amount ?? 0;
    const allowed = inspectActionsFor(step);
    const entries = decks.flatMap(owner => this.state.players[owner].draw.slice(0, amount).map(card => ({ owner, card })));
    if (!entries.length) return this.event("choice", `${placement.card.name}: No target.`, { owner: placement.owner, amount: 0 });
    const scryCtx = this.cardContext(placement);
    for (const deckOwner of decks) this.announceDeckAccess(placement.owner, deckOwner, scryCtx);
    const both = decks.length > 1;
    const sideLabel = (owner: PlayerId) => (owner === placement.owner ? "Yours" : "Enemy's");
    const actions = new Map<string, { card: Card; owner: PlayerId; action: InspectAction }>();
    const options = entries.flatMap(({ card, owner }) => allowed.map(action => {
      const id = `${action}:${card.id}`;
      actions.set(id, { card, owner, action });
      return { id, label: action[0].toUpperCase() + action.slice(1), group: card.id };
    }));
    const apply = ({ card, owner, action }: { card: Card; owner: PlayerId; action: "discard" | "trash" }) => (): RuntimeEvent => {
      const player = this.state.players[owner];
      player.draw = player.draw.filter(item => item.id !== card.id);
      if (action === "discard") player.discard.push(card); else { this.state.trash.push(card); this.recalculate(); }
      return this.event("trash", `${placement.card.name}: ${action} ${card.name}.`, { owner: placement.owner, targetOwner: owner, target: action, amount: 1 });
    };
    const prefer = (wanted: InspectAction, ...fallback: InspectAction[]) =>
      [wanted, ...fallback].find(action => allowed.includes(action)) ?? allowed[0];
    const list = allowed.length === 3 ? "keep, discard, or trash"
      : allowed.length === 2 ? `${allowed[0]} or ${allowed[1]}`
      : allowed[0];
    const subject = both
      ? `both decks (top ${amount})`
      : entries.length === 1 ? entries[0].card.name : `the top ${entries.length} cards`;
    return this.openChoice(placement, {
      prompt: `${placement.card.name}: inspect ${subject}. Choose ${list} for each.`,
      groups: entries.map(({ card, owner }) => ({
        id: card.id,
        label: both ? sideLabel(owner) : card.name,
        card: this.shownCard(card),
      })),
      options,
      aiPick: () => {
        const profile = this.strategyOf(placement.owner);
        return entries.map(({ card, owner }) => {
          const context = this.strategyContext(owner);
          const value = keepValue(card, profile, context, true);
          const mine = owner === placement.owner;
          const thinned = mine ? thinningPicks(entries.filter(entry => entry.owner === owner).map(entry => entry.card), profile, context, entries.filter(entry => entry.owner === owner).length) : [];
          const preferred = mine
            ? thinned.includes(card) ? prefer("trash", "discard", "keep")
              : value < AI_JUNK_VALUE * 2 ? prefer("discard", "trash", "keep")
              : prefer("keep", "discard", "trash")
            : value >= AI_JUNK_VALUE * 3 ? prefer("trash", "discard", "keep")
              : value >= AI_JUNK_VALUE * 2 ? prefer("discard", "trash", "keep")
              : prefer("keep", "discard", "trash");
          return `${preferred}:${card.id}`;
        });
      },
      resolve: ids => {
        const removals = ids.map(id => actions.get(id)!).filter((entry): entry is { card: Card; owner: PlayerId; action: "discard" | "trash" } => entry.action !== "keep");
        return this.runSteps([...removals.map(apply), () => this.event("choice", `${placement.card.name}: deck inspection complete.`, { owner: placement.owner })]);
      },
    });
  }

  private resolvePeek(placement: Deployment, amount: number, decks: readonly PlayerId[]): RuntimeEvent {
    const entries = decks.flatMap(owner => this.state.players[owner].draw.slice(0, amount).map(card => ({ owner, card })));
    if (!entries.length) return this.event("choice", `${placement.card.name}: No target.`, { owner: placement.owner, amount: 0 });
    const peekCtx = this.cardContext(placement);
    for (const deckOwner of decks) this.announceDeckAccess(placement.owner, deckOwner, peekCtx);
    const both = decks.length > 1;
    const sideLabel = (owner: PlayerId) => (owner === placement.owner ? "Yours" : "Enemy's");
    const subject = both
      ? `both decks (top ${amount})`
      : entries.length === 1 ? entries[0].card.name : `the top ${entries.length} cards`;
    return this.openChoice(placement, {
      prompt: `${placement.card.name}: peek at ${subject}.`,
      groups: entries.map(({ card, owner }) => ({
        id: card.id,
        label: both ? sideLabel(owner) : card.name,
        card: this.shownCard(card),
      })),
      options: [{ id: "done", label: "Done looking" }],
      mode: "peek",
      autoResolveMs: 6000,
      aiPick: () => ["done"],
      resolve: () => this.event("choice", `${placement.card.name}: peek complete.`, { owner: placement.owner, amount: entries.length }),
    });
  }

  /* ---------------------------------------------------------------- cards */

  private isCardTargetLegal(step: EffectStep, target: Deployment, source?: Card): boolean {
    if (!target.revealed || this.collapseResolvedNodes.has(target.node)) return false;
    if (!this.state.nodes[target.node]?.cards[target.owner].includes(target)) return false;
    if (step.target?.type === "card" && !matchesFilter(target.card, step.target.filter, source)) return false;
    if (step.action === "moveCard") {
      if (step.moveDir === "left" || step.moveDir === "right") return true;
      return this.moveDestinations(target).length > 0;
    }
    if (step.action === "destroyCard" && this.nodeBlocksDestroy(target.node)) return false;
    if (step.action === "destroyCard" && this.isProtected(target, "protectDestroy")) return false;
    if (step.action === "changePower" && (step.amount ?? 0) < 0) {
      if (this.state.nodes[target.node]?.location?.passives?.immunePowerDown) return false;
      if (this.isProtected(target, "protectPower")) return false;
      if (this.livePower(target.card) <= cardPowerFloor(target.card)) return false;
    }
    if (step.action === "attachModifier") return isCharacterCard(target.card);
    if (step.action === "removeModifier") return this.matchingMods(target.card, step.modifier).length > 0;
    if (step.action === "healCard") return (target.card.powerDelta ?? 0) < 0;
    if (step.action === "restoreCard") return (target.card.powerDelta ?? 0) !== 0;
    return true;
  }

  /** Previously / next revealed card relative to the resolving card (by play order). */
  private relatedPlayedCard(source: Deployment, owners: readonly PlayerId[], relation: "previous" | "next"): Deployment | null {
    const ordered = owners.flatMap(owner => this.state.nodes.flatMap(node => node.cards[owner]))
      .filter(placement => placement.revealed && !this.collapseResolvedNodes.has(placement.node))
      .sort((a, b) => a.order - b.order);
    const index = ordered.findIndex(placement => placement.card.id === source.card.id);
    if (index >= 0) return (relation === "previous" ? ordered[index - 1] : ordered[index + 1]) ?? null;
    // Resolving from bank/location without being in the lane: previous = most recent, next = earliest.
    if (!ordered.length) return null;
    return relation === "previous" ? ordered[ordered.length - 1] : ordered[0];
  }

  private resolveCardStep(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const target = step.target?.type === "card" ? step.target : { type: "card" as const, who: "self" as Who, where: "board" as CardWhere };
    const { card } = ctx.source;
    if (target.relation === "self") {
      if (step.action === "trashCard") return this.trashSelf(ctx);
      if (ctx.departedSource && step.action === "changePower") {
        if (!Number.isInteger(step.amount)) throw new Error("Card Power modifier must be an integer.");
        const before = this.livePower(card);
        const after = Math.max(cardPowerFloor(card), before + step.amount!);
        this.applyPowerDelta(card, after - this.printedPower(card));
        this.recalculate();
        this.refreshScores();
        return this.event("power", `${card.name}: ${card.name} Power ${before} → ${after}.`, {
          ...this.base(ctx), targetCardId: card.id, targetOwner: ctx.source.owner,
          amount: after - before, before, after,
        });
      }
      const self = this.state.nodes[ctx.source.node]?.cards[ctx.source.owner].includes(ctx.source) ? ctx.source : null;
      if (step.action === "moveCard") {
        if (!self) return this.noTarget(ctx, step);
        return this.moveByDir(ctx, step, self);
      }
      return self && this.isCardTargetLegal(step, self, ctx.source.card) ? this.applyCardStep(ctx, step, self, true) : this.noTarget(ctx, step);
    }
    const owners = this.whoPlayers(ctx, target.who, true);
    if (!owners.length) return this.noTarget(ctx, step);
    if (target.relation) {
      if (target.relation === "next") return this.awaitNextReveal(ctx, step, owners);
      if (target.relation === "trigger") {
        const related = [ctx.triggerPlacement, ctx.triggerFallback]
          .find(placement => placement && owners.includes(placement.owner) && this.isCardTargetLegal(step, placement, ctx.source.card));
        if (!related || !owners.includes(related.owner) || !this.isCardTargetLegal(step, related, ctx.source.card)) {
          return this.noTarget(ctx, step, { targetOwner: owners.length === 1 ? owners[0] : undefined });
        }
        return this.applyCardStep(ctx, step, related, true);
      }
      const related = this.relatedPlayedCard(ctx.source, owners, "previous");
      if (!related || !this.isCardTargetLegal(step, related, ctx.source.card)) return this.noTarget(ctx, step, { targetOwner: owners.length === 1 ? owners[0] : undefined });
      return this.applyCardStep(ctx, step, related, true);
    }
    const mode = step.pick?.mode ?? "choose";
    const groups: PlayerId[][] = target.who === "both" && mode !== "all" ? owners.map(owner => [owner]) : [owners];
    if (target.where === "board" || target.where === "thisNode") {
      if (ctx.scope === "circuit") return this.noTarget(ctx, step);
      const node = target.where === "thisNode" ? ctx.node ?? ctx.source.node : null;
      if (node !== null && node < 0) return this.noTarget(ctx, step);
      if (ctx.scope !== "card" && node !== null && mode !== "choose" && mode !== "random" && (step.action === "trashCard" || step.action === "destroyCard")) return this.removeRankedAtNode(ctx, step, node, groups);
      if (ctx.scope !== "card" && node !== null && mode === "all" && step.action === "changePower") return this.boostAtNode(ctx, step, node, owners);
      const candidates = (group: PlayerId[]) => group.flatMap(owner => this.state.nodes.flatMap((state, index) => node === null || index === node ? state.cards[owner] : []))
        .filter(placement => this.isCardTargetLegal(step, placement, ctx.source.card)
          && !(step.action === "merge" && placement.card.id === ctx.source.card.id));
      const actionable = groups.filter(group => candidates(group).length);
      if (!actionable.length) return this.noTarget(ctx, step, { targetOwner: owners.length === 1 ? owners[0] : undefined });
      return this.runSteps(actionable.map(group => () => this.pickBoardCards(ctx, step, candidates(group))));
    }
    if (target.where === "collection") return this.forEachRecipient(ctx, step, false, (acting, recipient) => this.resolveCollectionStep(acting, step, recipient));
    const where = target.where;
    const bankCleanse = where === "bank" && (step.action === "trashCard" || step.action === "destroyCard");
    const candidates = (group: PlayerId[]): ZoneCard[] => group.flatMap(host => {
      if (bankCleanse) {
        return this.bankRemovalCandidates(host, this.bankRemovalMode(host, ctx.source.owner))
          .map(entry => entry.card)
          .filter(card => this.isZoneTargetLegal(step, card))
          .map(card => ({ card, owner: host }));
      }
      return this.zoneCards(host, where).filter(card => this.isZoneTargetLegal(step, card)).map(card => ({ card, owner: host }));
    });
    for (const owner of owners) this.announceZoneAccess(ctx, owner, where);
    if (DECK_ENDS.includes(where)) {
      const count = ACTIONS[step.action].pickCount ? Math.max(1, step.pick?.count ?? 1) : 1;
      const picks = owners.flatMap(owner => candidates([owner]).slice(0, count));
      return picks.length ? this.applyZoneCards(ctx, step, picks) : this.noTarget(ctx, step, { targetOwner: owners.length === 1 ? owners[0] : undefined });
    }
    const actionable = groups.filter(group => candidates(group).length);
    if (!actionable.length) {
      const reason = this.unmetZoneReason(step, where);
      if (step.optional) return this.skipUnmet(ctx, reason, { targetOwner: owners.length === 1 ? owners[0] : undefined });
      return this.noTarget(ctx, step, { targetOwner: owners.length === 1 ? owners[0] : undefined }, reason);
    }
    return this.runSteps(actionable.map(group => () => this.pickZoneCards(ctx, step, where, candidates(group))));
  }

  /** A player's cards in a zone, in order: hand order, Effect Bank order, deck from the top (or the bottom). */
  private zoneCards(owner: PlayerId, where: CardWhere): Card[] {
    const player = this.state.players[owner];
    switch (where) {
      case "hand": return [...player.hand];
      case "wallet": return player.hand.filter(card => card.type === "Crypto");
      case "bank": return player.bank.map(entry => entry.card);
      case "deck": case "deckTop": return [...player.draw];
      case "deckBottom": return [...player.draw].reverse();
      case "discard": return [...player.discard];
      case "handOrDiscard": return [...player.hand, ...player.discard];
      default: return [];
    }
  }

  private isZoneTargetLegal(step: EffectStep, card: Card): boolean {
    if (step.target?.type === "card" && !matchesFilter(card, step.target.filter)) return false;
    switch (step.action) {
      case "changePower": return card.type !== "Crypto" && (card.power !== undefined || !!card.powerSource || !!card.powerDelta);
      case "healCard": return (card.powerDelta ?? 0) < 0;
      case "restoreCard": return (card.powerDelta ?? 0) !== 0;
      case "attachModifier": return isCharacterCard(card);
      case "removeModifier": return this.matchingMods(card, step.modifier).length > 0;
      default: return true;
    }
  }

  /** The AI's picks when it chooses cards for an effect: harm the other side's strongest cards, help its own. */
  private aiCardPicks(step: EffectStep, chooser: PlayerId, entries: readonly { id: string; owner: PlayerId; power: number }[], count: number): string[] | undefined {
    const helpful = step.action === "healCard" || step.action === "restoreCard" || step.action === "attachModifier"
      || (step.action === "changePower" && (step.amount ?? 0) > 0);
    const harmful = step.action === "destroyCard" || step.action === "trashCard" || step.action === "removeModifier"
      || (step.action === "changePower" && (step.amount ?? 0) < 0);
    // Merge / other board picks: prefer own high-Power hosts when mixed, else highest Power overall.
    if (!helpful && !harmful) {
      if (!entries.length) return undefined;
      return [...entries]
        .sort((a, b) => Number(b.owner === chooser) - Number(a.owner === chooser) || b.power - a.power)
        .slice(0, count)
        .map(entry => entry.id);
    }
    const good = (entry: { owner: PlayerId }) => (entry.owner === chooser) === helpful;
    return [...entries].sort((a, b) => Number(good(b)) - Number(good(a)) || (good(a) ? b.power - a.power : a.power - b.power)).slice(0, count).map(entry => entry.id);
  }

  /**
   * The AI destroying or trashing its own off-board cards: junk always, anything else only when the step's follow-up
   * (e.g. +2 Crypto) beats what the card would still earn. Null when the pool holds the other player's cards.
   */
  private aiRemovalPicks(step: EffectStep, followUp: readonly EffectStep[] | undefined, chooser: PlayerId, candidates: readonly ZoneCard[], count: number): ZoneCard[] | null {
    if (step.action !== "destroyCard" && step.action !== "trashCard") return null;
    if (candidates.some(entry => entry.owner !== chooser)) return null;
    const profile = this.strategyOf(chooser), context = this.observedStrategyContext(chooser);
    const reward = optionValue([...(followUp ?? [])], profile, context) / count;
    const rewardCrypto = effectTotal(followUp, "gainCrypto") / count;
    const chosen = rewardedRemovalPicks(candidates.map(entry => entry.card), profile, context, count, reward, rewardCrypto);
    if (!step.optional && chosen.length < count) {
      const value = (card: Card) => keepValue(card, profile, context, true);
      chosen.push(...candidates.map(entry => entry.card).filter(card => !chosen.includes(card)).sort((a, b) => value(a) - value(b)).slice(0, count - chosen.length));
    }
    return chosen.map(card => candidates.find(entry => entry.card === card)!);
  }

  /** Picks among off-board candidates by the step's pick rule, then applies the step to each pick. */
  private pickZoneCards(ctx: EffectContext, step: EffectStep, where: CardWhere, candidates: ZoneCard[]): RuntimeEvent {
    const mode = step.pick?.mode ?? "choose";
    const count = Math.min(Math.max(1, step.pick?.count ?? 1), candidates.length);
    const apply = (picks: ZoneCard[]) => this.applyZoneCards(ctx, step, picks);
    if (mode === "all") return apply(candidates);
    if (mode === "random") {
      const pool = [...candidates];
      return apply(Array.from({ length: count }, () => pool.splice(Math.floor(this.config.random() * pool.length), 1)[0]));
    }
    if (mode === "first") return apply(candidates.slice(0, count));
    if (mode === "weakest" || mode === "strongest") return apply([...candidates].sort((a, b) => mode === "weakest" ? this.livePower(a.card) - this.livePower(b.card) : this.livePower(b.card) - this.livePower(a.card)).slice(0, count));
    const { card } = ctx.source;
    const chooser = this.chooserFor(ctx, step.pick?.chooser);
    const mixed = new Set(candidates.map(entry => entry.owner)).size > 1;
    const whose = mixed ? "either player's" : candidates[0].owner === chooser ? "your" : "the opponent's";
    const id = (entry: ZoneCard) => `card-${entry.card.id}`;
    const placeOf = (entry: ZoneCard) => {
      if (where !== "handOrDiscard") return "";
      const hand = this.state.players[entry.owner].hand.includes(entry.card);
      return hand ? "hand" : "Discard";
    };
    const options = candidates.map(entry => {
      const bits = [
        entry.card.name,
        mixed ? (entry.owner === chooser ? "yours" : "opponent's") : "",
        placeOf(entry),
      ].filter(Boolean);
      return { id: id(entry), label: bits.join(" · "), card: this.shownCard(entry.card) };
    });
    const discardOwner = where === "discard" && !mixed ? candidates[0].owner : undefined;
    const drawerZone: ChoiceZone | undefined = where === "discard" ? "discard" : where === "trash" ? "trash" : undefined;
    return this.openChoice({ ...ctx.source, owner: chooser }, {
      prompt: `${card.name}: choose ${count === 1 ? "a card" : `${count} cards`} in ${whose} ${ZONE_PLACE_TEXT[where] ?? "cards"} to ${CARD_VERBS[step.action] ?? "affect"}.`,
      options, verb: CHOICE_VERBS[step.action],
      ...(count > 1 || step.optional ? { select: { min: step.optional ? 0 : count, max: count } } : {}),
      ...(drawerZone ? { zone: drawerZone, ...(discardOwner !== undefined ? { zoneOwner: discardOwner } : {}) } : {}),
      aiPick: () => {
        const picked = this.aiRemovalPicks(step, ctx.followUp ?? step.then, chooser, candidates, count)?.map(id)
          ?? this.aiCardPicks(step, chooser, candidates.map(entry => ({ id: id(entry), owner: entry.owner, power: this.livePower(entry.card) })), count);
        return picked ? { ids: picked, method: "brain" } : { ids: this.firstLegalSelection({ options, ...(count > 1 || step.optional ? { select: { min: step.optional ? 0 : count, max: count } } : {}) }), method: "fallback-fast" };
      },
      resolve: ids => ids.length ? apply(candidates.filter(entry => ids.includes(id(entry)))) : this.event("choice", `${card.name}: optional ${CARD_VERBS[step.action] ?? "effect"} skipped.`, this.base(ctx)),
    });
  }

  private applyZoneCards(ctx: EffectContext, step: EffectStep, picks: readonly ZoneCard[]): RuntimeEvent {
    return this.runSteps(picks.map(({ card, owner }) => () => this.applyZoneCard(ctx, step, card, owner)));
  }

  /** Takes a card out of whichever of its owner's zones holds it; returns that zone's name. */
  private takeFromZone(owner: PlayerId, card: Card): string | null {
    const player = this.state.players[owner];
    for (const [zone, name] of [[player.hand, card.type === "Crypto" ? "wallet" : "hand"], [player.draw, "deck"], [player.discard, "Discard"]] as const) {
      const index = zone.indexOf(card);
      if (index >= 0) { zone.splice(index, 1); return name; }
    }
    const found = this.findBank(card.id);
    if (found && (found.host === owner || found.entry.owner === owner) && (found.entry.card === card || found.entry.card.id === card.id)) {
      this.state.players[found.host].bank.splice(found.index, 1);
      return "Effect Bank";
    }
    return null;
  }

  private applyZoneCard(ctx: EffectContext, step: EffectStep, card: Card, owner: PlayerId): RuntimeEvent {
    const source = ctx.source;
    const bankOwner = this.findBank(card.id)?.entry.owner;
    const detail = { ...this.base(ctx), targetCardId: card.id, targetOwner: bankOwner ?? owner };
    switch (step.action) {
      case "destroyCard": case "trashCard": {
        const zone = step.action === "destroyCard" ? "destroyed" as const : "trash" as const;
        const retireOwner = bankOwner ?? owner;
        const offBoardDeathrattle = this.state.players[owner].hand.includes(card) || this.state.players[owner].discard.includes(card);
        const from = this.takeFromZone(owner, card);
        if (!from) return this.noTarget(ctx, step, { targetOwner: owner });
        this.stripModifiers(card);
        const kept = this.retire(card, retireOwner, zone);
        this.recalculate();
        this.refreshScores();
        if (zone === "destroyed") {
          this.emitCardTriggers("anyCardDestroyed", { actor: source.owner, victim: retireOwner, card, node: -1, sourcePlacement: this.triggerSource(source).triggerPlacement });
        }
        if (offBoardDeathrattle) this.queueOffBoardDeathrattle(card, retireOwner, zone);
        const whose = owner === source.owner ? "its owner's" : this.whose(owner);
        const verb = zone === "destroyed" ? "destroys" as const : "trashes" as const;
        return this.event("trash", this.retireVerb(verb, source.card.name, card.name, kept, `${whose} ${from}`), {
          ...detail, target: zone, amount: 1,
        });
      }
      case "attachModifier": return this.attachModifier(ctx, step, card);
      case "removeModifier": return this.removeModifiers(ctx, step, card);
      case "healCard": case "restoreCard": {
        const before = this.livePower(card);
        this.healCardPower(card, step.action === "healCard" ? step.amount ?? 1 : undefined);
        const after = this.livePower(card);
        return this.event("power", `${source.card.name}: ${step.action === "healCard" ? "heal" : "restore"} ${card.name} Power ${before} → ${after}.`, { ...detail, amount: after - before, before, after });
      }
      default: {
        if (!Number.isInteger(step.amount)) throw new Error("Card Power modifier must be an integer.");
        const before = this.livePower(card);
        const after = Math.max(cardPowerFloor(card), before + step.amount!);
        this.applyPowerDelta(card, after - this.printedPower(card));
        const steal = ctx.scope === "card" && owner !== source.owner && step.amount! < 0 && this.state.nodes[source.node]?.cards[source.owner].includes(source);
        if (steal) this.applyPowerDelta(source.card, (source.card.powerDelta ?? 0) + (before - after));
        this.recalculate();
        return this.event("power", `${source.card.name}: ${card.name} Power ${before} → ${after}.${steal && before > after ? ` ${source.card.name} steals ${before - after}.` : ""}`, { ...detail, amount: after - before, before, after });
      }
    }
  }

  /** Same-card Merge never pauses for a pick — the earlier copy is absorbed automatically. */
  private mergeAutoPicksSameCard(ctx: EffectContext, step: EffectStep, candidates: readonly Deployment[]): boolean {
    if (step.action !== "merge" || !candidates.length) return false;
    const filter = step.target?.type === "card" ? step.target.filter : undefined;
    if (filter?.this) return true;
    return candidates.every(entry => this.sameCardDefinition(ctx.source.card, entry.card));
  }

  /** Picks among board candidates by the step's pick rule, then applies the step to each pick. */
  private pickBoardCards(ctx: EffectContext, step: EffectStep, candidates: Deployment[]): RuntimeEvent {
    if (!candidates.length) return this.noTarget(ctx, step);
    const mode = step.pick?.mode ?? "choose";
    const count = Math.min(Math.max(1, step.pick?.count ?? 1), candidates.length);
    const apply = (targets: Deployment[], chosen: boolean) => this.runSteps(targets.map(target => () => this.applyCardStep(ctx, step, target, chosen)));
    if (this.mergeAutoPicksSameCard(ctx, step, candidates)) {
      const ordered = this.rankPlacements(candidates, "first");
      return apply(ordered.slice(0, count), false);
    }
    if (mode === "all") return apply(candidates, false);
    if (mode === "random") {
      const pool = [...candidates];
      return apply(Array.from({ length: count }, () => pool.splice(Math.floor(this.config.random() * pool.length), 1)[0]), false);
    }
    if (mode !== "choose") return apply(this.rankPlacements(candidates, mode).slice(0, count), false);
    const { card } = ctx.source;
    const chooser = this.chooserFor(ctx, step.pick?.chooser);
    const verb = CARD_VERBS[step.action];
    const whose = ctx.scope === "location" || ctx.scope === "locationPlay" ? "a" : candidates.every(target => target.owner === ctx.source.owner) ? "your" : candidates.every(target => target.owner !== ctx.source.owner) ? "an opponent" : "a";
    const prompt = step.action === "attachModifier" ? `${card.name}: choose a revealed card to attach a modifier.` : `${card.name}: choose ${whose} revealed card${count === 1 ? "" : `s (${count})`} to ${verb}.`;
    const skip = () => this.event("choice", `${card.name}: optional ${step.action === "changePower" ? "Power change" : verb} skipped.`, this.base(ctx));
    const options = candidates.map(target => ({ id: `card-${target.card.id}`, label: `${target.card.name} · Node ${target.node + 1}`, card: this.choiceCard(target) }));
    const strategic = () => this.aiCardPicks(step, chooser, candidates.map((target, index) => ({ id: options[index].id, owner: target.owner, power: this.cardPower(target) })), count);
    if (count === 1) {
      const choices = [...options, ...(step.optional ? [{ id: "skip", label: "Skip" }] : [])];
      return this.openChoice({ ...ctx.source, owner: chooser }, {
        prompt, options: choices, verb: CHOICE_VERBS[step.action],
        aiPick: () => {
          const picked = strategic();
          return picked ? { ids: picked, method: "brain" } : { ids: this.firstLegalSelection({ options: choices }), method: "fallback-fast" };
        },
        resolve: ([id]) => { const target = candidates.find(entry => `card-${entry.card.id}` === id); return target ? this.applyCardStep(ctx, step, target, true) : skip(); },
      });
    }
    return this.openChoice({ ...ctx.source, owner: chooser }, {
      prompt, options, select: { min: step.optional ? 0 : count, max: count }, verb: CHOICE_VERBS[step.action],
      aiPick: () => {
        const picked = strategic();
        return picked ? { ids: picked, method: "brain" } : { ids: this.firstLegalSelection({ options, select: { min: step.optional ? 0 : count, max: count } }), method: "fallback-fast" };
      },
      resolve: ids => ids.length ? apply(candidates.filter(target => ids.includes(`card-${target.card.id}`)), true) : skip(),
    });
  }

  private rankPlacements(placements: Deployment[], mode: "weakest" | "strongest" | "first"): Deployment[] {
    const firstRevealed = (a: Deployment, b: Deployment) => (a.revealSequence ?? 0) - (b.revealSequence ?? 0) || a.order - b.order;
    return [...placements].sort((a, b) => mode === "first" ? firstRevealed(a, b)
      : (mode === "strongest" ? this.cardPower(b) - this.cardPower(a) : this.cardPower(a) - this.cardPower(b)) || firstRevealed(a, b));
  }

  private applyCardStep(ctx: EffectContext, step: EffectStep, target: Deployment, chosen: boolean): RuntimeEvent {
    const source = ctx.source;
    switch (step.action) {
      case "moveCard":
        return this.moveByDir(ctx, step, target);
      case "merge":
        return this.resolveMergeAbsorb(ctx, step, target);
      case "destroyCard":
        if (this.nodeBlocksDestroy(target.node)) {
          return this.event("trash", `${source.card.name}: ${target.card.name} cannot be destroyed here.`, {
            ...this.base(ctx), targetCardId: target.card.id, targetOwner: target.owner, targetNode: target.node, amount: 0,
          });
        }
        if (this.isProtected(target, "protectDestroy")) {
          return this.event("trash", `${source.card.name}: ${target.card.name} cannot be destroyed (protected).`, {
            ...this.base(ctx), targetCardId: target.card.id, targetOwner: target.owner, targetNode: target.node, amount: 0,
          });
        }
        return this.removePlacement(source, target, "destroyed");
      case "trashCard": return this.removePlacement(source, target, "trash");
      case "attachModifier": return this.attachModifier(ctx, step, target.card);
      case "removeModifier": return this.removeModifiers(ctx, step, target.card);
      case "healCard": case "restoreCard": {
        const before = this.cardPower(target, false);
        this.healCardPower(target.card, step.action === "healCard" ? step.amount ?? 1 : undefined);
        this.recalculate();
        if (target.revealed) this.queueLocationConditionCheck(target.node);
        const after = this.cardPower(target, false);
        return this.event("power", `${source.card.name}: ${step.action === "healCard" ? "heal" : "restore"} ${target.card.name} Power ${before} → ${after}.`, {
          ...this.base(ctx), targetCardId: target.card.id, targetOwner: target.owner, amount: after - before, before, after, targetNode: target.node,
        });
      }
      default: {
        if (!Number.isInteger(step.amount)) throw new Error("Card Power modifier must be an integer.");
        // Taking Power off an enemy card steals onto this one unless transfer is explicitly false (Remove Power).
        const steal = ctx.scope === "card" && target.owner !== source.owner && step.amount! < 0 && step.transfer !== false;
        return this.modifyPlacementPower(source, target, step.amount!, steal);
      }
    }
  }

  /** Mods placed on or stripped from a card found in the deck, then Discard, then hand. */
  private resolveCollectionStep(ctx: EffectContext, step: EffectStep, owner: PlayerId): RuntimeEvent {
    const target = step.target as Extract<Target, { type: "card" }>;
    const player = this.state.players[owner];
    if (step.action === "attachModifier") {
      return this.attachCollectionModifier(ctx, step, owner, target.filter);
    }
    if (step.action !== "removeModifier") return this.noTarget(ctx, step, { targetOwner: owner });
    const carriers = [player.draw, player.discard, player.hand].flat().filter(card => matchesFilter(card, target.filter) && this.matchingMods(card, step.modifier).length);
    if (!carriers.length) return this.noTarget(ctx, step, { targetOwner: owner });
    const mode = step.pick?.mode;
    const hosts = mode === "all" ? carriers : mode === "first" ? [carriers[0]] : [carriers[Math.floor(this.config.random() * carriers.length)]];
    return this.runSteps(hosts.map(host => () => this.removeModifiers(ctx, step, host)));
  }

  /** Location trash/destroy by rank keeps one message for everything it removed. */
  private removeRankedAtNode(ctx: EffectContext, step: EffectStep, node: number, groups: PlayerId[][]): RuntimeEvent {
    const location = this.state.nodes[node].location;
    const name = location?.name ?? ctx.source.card.name;
    const destroy = step.action === "destroyCard";
    const zone = destroy ? "destroyed" as const : "trash" as const;
    const detail = { node, source: "location" as const, sourceName: name, target: zone };
    const mode = (step.pick?.mode ?? "weakest") as "all" | "weakest" | "strongest" | "first";
    const hit: string[] = [], removed: string[] = [];
    for (const group of groups) {
      const revealed = this.revealedOnSides(node, group).filter(placement => this.isCardTargetLegal(step, placement));
      const picked = mode === "all" ? revealed : this.rankPlacements(revealed, mode).slice(0, Math.max(1, step.pick?.count ?? 1));
      for (const target of picked) {
        const lane = this.state.nodes[node].cards[target.owner];
        const index = lane.indexOf(target);
        if (index < 0) continue;
        const owner = target.owner;
        const destroyedCard = target.card;
        const wasRevealed = target.revealed;
        lane.splice(index, 1);
        this.stripModifiers(target.card);
        const kept = this.retire(target.card, target.owner, zone);
        (kept ? hit : removed).push(target.card.name);
        if (destroy) {
          this.queueLocationEvent("cardDestroyed", node, owner, destroyedCard);
          this.emitCardTriggers("anyCardDestroyed", { actor: ctx.source.owner, victim: owner, card: destroyedCard, node, sourcePlacement: this.triggerSource(ctx.source).triggerPlacement });
        }
        this.queueDeathrattle(target, zone, wasRevealed);
      }
    }
    this.recalculate();
    this.refreshScores();
    if (hit.length || removed.length) this.queueLocationConditionCheck(node);
    if (!hit.length && !removed.length) return this.event("trash", `${name}: No target.`, { ...detail, amount: 0 });
    const parts = [
      ...(hit.length ? [`${destroy ? "destroy" : "trash"} ${hit.join(", ")}`] : []),
      ...(removed.length ? [`${destroy ? "destroy" : "trash"} ${removed.join(", ")} (removed from the game)`] : []),
    ];
    return this.event("trash", `${name}: ${parts.join("; ")}.`, { ...detail, amount: hit.length + removed.length });
  }

  /** A Location's Power change to every revealed card on its sides. */
  private boostAtNode(ctx: EffectContext, step: EffectStep, node: number, owners: PlayerId[]): RuntimeEvent {
    const name = this.state.nodes[node].location?.name ?? ctx.source.card.name;
    const base = { node, source: "location" as const, sourceName: name };
    const amount = this.scaledPowerChange(node, step.amount ?? 1);
    const targets = this.revealedOnSides(node, owners).filter(placement => this.isCardTargetLegal(step, placement));
    if (!targets.length) return this.event("power", `${name}: No target.`, { ...base, amount: 0 });
    for (const target of targets) this.applyPowerDelta(target.card, (target.card.powerDelta ?? 0) + amount);
    this.recalculate();
    this.queueLocationConditionCheck(node);
    // One event per seat so Eco telemetry can credit lasting Power increases to the right cards.
    const seats = ([0, 1] as PlayerId[]).filter(seat => targets.some(target => target.owner === seat));
    return this.runSteps(seats.map(seat => () => {
      const count = targets.filter(target => target.owner === seat).length;
      const total = amount * count;
      return this.event("power", `${name}: ${amount < 0 ? "" : "+"}${amount} Power to ${count} revealed card${count === 1 ? "" : "s"} here.`, {
        ...base, amount: total, targetOwner: seat, after: count,
      });
    }));
  }

  /** Double changePower deltas when the target Node has the doublePowerChanges passive; zero out immune Power-down / protectPower. */
  private scaledPowerChange(node: number, amount: number, target?: Deployment): number {
    if (amount < 0 && this.state.nodes[node]?.location?.passives?.immunePowerDown) return 0;
    if (amount < 0 && target && this.isProtected(target, "protectPower")) return 0;
    return this.state.nodes[node]?.location?.passives?.doublePowerChanges ? amount * 2 : amount;
  }

  /** Blockaid: an active `blockPlays` host at `node`, of either seat, stops cards being played there. */
  private playsBlocked(node: number): boolean {
    return this.activeTriggerHosts().some(host => host.node === node && this.activeCardTriggers(host).some(trigger => trigger.kind === "blockPlays"));
  }

  /** Whether an active Ongoing of the target's owner covers it: the host itself, its Location, or every card of that owner. */
  private isProtected(target: Deployment, kind: "protectDestroy" | "protectPower"): boolean {
    return this.activeTriggerHosts().some(host => host.owner === target.owner && this.activeCardTriggers(host).some(trigger => {
      if (trigger.kind !== kind) return false;
      const scope = trigger.scope ?? "all";
      return scope === "all" || (scope === "self" ? host === target || host.card.id === target.card.id : host.node === target.node);
    }));
  }

  private ownerHasProtectCrypto(owner: PlayerId): boolean {
    return this.activeTriggerHosts().some(host => host.owner === owner && this.activeCardTriggers(host).some(trigger => trigger.kind === "protectCrypto"));
  }


  private ownerHasProtectDeckAccess(owner: PlayerId): boolean {
    return this.activeTriggerHosts().some(host => host.owner === owner && this.activeCardTriggers(host).some(trigger => trigger.kind === "protectDeckAccess"));
  }

  /** Live Power of the last successful Merge victim (for absorbPower). */
  private lastAbsorbedPower: number | null = null;

  private ongoingSuppressed(placement: Deployment): boolean {
    return !!this.state.nodes[placement.node]?.location?.passives?.suppressOngoing || this.isOngoingSilenced(placement);
  }

  /** Live triggers on a revealed host. When-played and Power-threshold listeners ignore all Ongoing silence. */
  private activeCardTriggers(placement: Deployment): readonly CardTrigger[] {
    const triggers = placement.card.triggers ?? [];
    return this.ongoingSuppressed(placement) ? triggers.filter(isUnsilenceableWhenTrigger) : triggers;
  }

  private hasSilenceableOngoing(placement: Deployment): boolean {
    return (placement.card.triggers ?? []).some(trigger => !isUnsilenceableWhenTrigger(trigger))
      || (placement.card.modifiers ?? []).some(mod => mod.kind === "multiplyNodePower");
  }

  /** Revealed board cards with at least one live Ongoing trigger or modifier. */
  private activeTriggerHosts(): Deployment[] {
    const hosts: Deployment[] = [];
    for (const node of this.state.nodes) {
      for (const owner of [0, 1] as const) {
        for (const placement of node.cards[owner]) {
          if (!placement.revealed) continue;
          const liveModifier = !this.ongoingSuppressed(placement) && (placement.card.modifiers ?? []).some(mod => mod.kind === "multiplyNodePower");
          if (this.activeCardTriggers(placement).length || liveModifier) {
            hosts.push(placement);
          }
        }
      }
    }
    return hosts;
  }

  private silencedCardIds(): string[] {
    return this.state.nodes.flatMap(node => node.cards.flat().filter(placement => placement.revealed
      && this.hasSilenceableOngoing(placement)
      && this.ongoingSuppressed(placement))
      .map(placement => placement.card.id));
  }

  /** True when a Cycle Silence covers this revealed card's Ongoing. */
  private isOngoingSilenced(placement: Deployment): boolean {
    return this.ongoingSilence.some(entry =>
      entry.owners.includes(placement.owner)
      && (entry.node === null || entry.node === placement.node));
  }

  /** Silence card Ongoing for the rest of this Cycle (enemy and/or everyone; this Location or all). */
  private resolveSilenceOngoing(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const target = step.target?.type === "card" ? step.target : undefined;
    const where = target?.where ?? "thisNode";
    const owners = this.whoPlayers(ctx, target?.who ?? "opponent", true);
    if (!owners.length) return this.noTarget(ctx, step);
    const node = where === "thisNode" ? (ctx.node ?? (ctx.source.node >= 0 ? ctx.source.node : null)) : null;
    if (where === "thisNode" && (node === null || node < 0)) return this.noTarget(ctx, step);
    this.ongoingSilence.push({ node: where === "board" ? null : node, owners: [...owners] });
    this.recalculate();
    this.refreshScores();
    const whose = owners.length === 2 ? "all" : this.whose(owners[0]);
    const place = where === "board" ? "at every Location" : `at Node ${(node as number) + 1}`;
    return this.event("power", `${ctx.source.card.name}: silence ${whose} Ongoing ${place} this Cycle.`, {
      ...this.base(ctx),
      ...(where === "thisNode" && node !== null ? { targetNode: node } : {}),
      ...(owners.length === 1 ? { targetOwner: owners[0] } : {}),
      amount: 1,
    });
  }

  /** Queue a qualifying card's Deathrattle after it leaves its zone. */
  private queueDeathrattle(placement: Deployment, zone: "destroyed" | "trash", wasRevealed: boolean): void {
    if (!wasRevealed) return;
    const hook = placement.card.deathrattle as CardDeathrattle | undefined;
    if (!hook?.effects?.length) return;
    const cause = hook.cause ?? "either";
    if (cause === "destroy" && zone !== "destroyed") return;
    if (cause === "trash" && zone !== "trash") return;
    const ctx: EffectContext = { ...this.cardContext(placement), departedSource: true };
    const steps = this.steps(hook.effects, "card");
    if (!steps.length) return;
    this.queue.unshift(...steps.map(step => () => this.resolveStep(ctx, step)));
  }

  /** Hand/Discard cards have no Deployment, but Deathrattle still resolves for their owner. */
  private queueOffBoardDeathrattle(card: Card, owner: PlayerId, zone: "destroyed" | "trash"): void {
    this.queueDeathrattle({ card, owner, node: -1, order: 0, revealed: false }, zone, true);
  }

  /**
   * Fire card Ongoing triggers for an event. Queues follow-ups so the current step finishes first.
   * `actor` is the seat that caused the event; `victim` is optional (drain/destroy targets).
   */
  private emitCardTriggers(
    event: TriggerEvent,
    detail: {
      actor: PlayerId;
      victim?: PlayerId;
      amount?: number;
      node?: number;
      card?: Card;
      accessWhose?: ListenWhose;
      /** Drain that was already bounced by reflectDrain — must not bounce again. */
      reflected?: boolean;
      /** Card whose effect caused the event, when known. */
      source?: Card;
      /** Board placement whose effect caused the event; reachable by `relation: "trigger"` steps. */
      sourcePlacement?: Deployment;
      /** Second candidate for `relation: "trigger"` when `sourcePlacement` is on the wrong side. */
      fallbackPlacement?: Deployment;
    },
  ): void {
    const callbacks: (() => RuntimeEvent)[] = [];
    for (const host of this.activeTriggerHosts()) {
      if (host.node >= 0 && this.collapseResolvedNodes.has(host.node)) continue;
      const ctx = this.cardContext(host);
      const eventCtx: EffectContext = {
        ...ctx,
        ...(detail.sourcePlacement ? { triggerPlacement: detail.sourcePlacement } : {}),
        ...(detail.fallbackPlacement ? { triggerFallback: detail.fallbackPlacement } : {}),
      };
      for (const [triggerIndex, trigger] of this.activeCardTriggers(host).entries()) {
        const eligible = trigger.kind === "mirrorCrypto" ? event === "enemyGainsCrypto"
          : trigger.kind === "reflectDrain" ? event === "enemyDrainsYou"
          : trigger.kind === "when" ? trigger.event === event
          : trigger.kind === "whenPlayed" ? event === "cardPlayed"
          : trigger.kind === "listenAccess" ? event === "deckAccess"
          : false;
        let fired = false;
        const fire = (then: readonly EffectStep[], triggerCtx: EffectContext = ctx) => {
          fired = true;
          for (const step of then) callbacks.push(() => this.resolveStep(triggerCtx, step));
        };
        switch (trigger.kind) {
          case "mirrorCrypto":
            if (event === "enemyGainsCrypto" && detail.actor !== host.owner && (detail.amount ?? 0) > 0) {
              const amount = detail.amount!;
              callbacks.push(() => {
                const before = this.state.players[host.owner].wallet;
                this.state.players[host.owner].wallet += amount;
                this.refreshScores();
                return this.event("crypto", `${host.card.name}: mirror +${amount} Crypto.`, { ...this.base(ctx), target: "wallet", targetOwner: host.owner, amount, before, after: this.state.players[host.owner].wallet });
              });
              fired = true;
            }
            break;
          case "reflectDrain":
            // Reflected Drain is never reflected again — otherwise two reflect hosts ping-pong forever.
            if (event === "enemyDrainsYou" && !detail.reflected && detail.victim === host.owner && detail.actor !== host.owner && (detail.amount ?? 0) > 0) {
              const pct = trigger.random
                ? REFLECT_PERCENTS[Math.floor(this.config.random() * REFLECT_PERCENTS.length)]
                : trigger.percent;
              const reflected = Math.floor((detail.amount! * pct) / 100);
              if (reflected > 0) {
                callbacks.push(() => this.serverStep(ctx, "drain", reflected, "auto", detail.actor, { reflected: true }));
                fired = true;
              }
            }
            break;
          case "when":
            if (trigger.event === event) {
              if (event === "enemyDraws" && detail.actor === host.owner) break;
              if (event === "enemyDraws" && detail.source && (detail.source.definitionId ?? detail.source.id) === (host.card.definitionId ?? host.card.id)) break;
              if ((event === "enemyDrainsYou" || event === "enemyDrainsBackup") && detail.victim !== host.owner) break;
              if (event === "cardMovedHere" && detail.node !== host.node) break;
              if (event === "cardTrashedHere" && detail.node !== host.node) break;
              if (event === "enemyAttacksCrypto") {
                if (detail.victim !== host.owner || detail.actor === host.owner) break;
                fire(trigger.then, eventCtx);
                break;
              }
              if (trigger.actor && trigger.actor !== "any") {
                const wantSelf = trigger.actor === "self";
                if (event === "serverRepaired") {
                  const actorIsHost = detail.actor === host.owner;
                  if (wantSelf !== actorIsHost) break;
                  if (trigger.serverWhose && trigger.serverWhose !== "any") {
                    const serverIsHost = detail.victim === host.owner;
                    if ((trigger.serverWhose === "self") !== serverIsHost) break;
                  }
                } else if (event === "cardTrashedThisCycle" || event === "cardMoved" || event === "handDiscarded") {
                  const actorIsHost = detail.actor === host.owner;
                  if (wantSelf !== actorIsHost) break;
                }
              }
              fire(trigger.then, eventCtx);
            }
            break;
          case "whenPlayed":
            if (event === "cardPlayed" && detail.card) {
              const identity = detail.card.definitionId ?? detail.card.id;
              const classOk = !trigger.match.cardClass || detail.card.cardClass === trigger.match.cardClass;
              const typeOk = !trigger.match.cardType || detail.card.type === trigger.match.cardType;
              const named = [
                ...(trigger.match.definitionId ? [trigger.match.definitionId] : []),
                ...(trigger.match.definitionIds ?? []),
              ];
              const idOk = !named.length || named.includes(identity);
              if (!classOk || !typeOk || !idOk) break;
              if (trigger.scope === "thisNode" && detail.node !== host.node) break;
              if (trigger.actor && trigger.actor !== "any" && (trigger.actor === "self") !== (detail.actor === host.owner)) break;
              const node = detail.node ?? host.node;
              // Look up the played card in either lane — placeCard may seat it on the opposite side of `actor`.
              const triggerPlacement = (node >= 0
                ? ([0, 1] as PlayerId[]).flatMap(side => this.state.nodes[node]?.cards[side] ?? [])
                : [])
                .find(placement => placement.card.id === detail.card!.id);
              fire(trigger.then, triggerPlacement ? { ...ctx, triggerPlacement } : ctx);
            }
            break;
          case "listenAccess":
            if (event === "deckAccess" && detail.accessWhose === trigger.whose) fire(trigger.then);
            break;
          default:
            break;
        }
        if (eligible) this.telemetry.noteTrigger(`${host.card.definitionId ?? host.card.id}:${trigger.kind}:${triggerIndex}`, fired);
      }
    }
    if (callbacks.length) this.queue.unshift(...callbacks);
  }

  /**
   * Announce a deck or hand access for Listen Ongoing (peek/scry/mill/hand look/forced discard/poison).
   * Card-sourced accesses only: location / circuit / runtimeHack do not fire Canary or count as deck attacks.
   */
  private announceAccess(accessor: PlayerId, zoneOwner: PlayerId, source?: EffectContext): void {
    if (source && source.scope !== "card") return;
    if (accessor !== zoneOwner && this.ownerHasProtectDeckAccess(zoneOwner)) return;
    if (accessor !== zoneOwner) this.telemetry.data.enemyAccesses[accessor]++;
    for (const host of this.activeTriggerHosts()) {
      if (host.node >= 0 && this.collapseResolvedNodes.has(host.node)) continue;
      let relative: ListenWhose | null = null;
      if (zoneOwner === host.owner) relative = accessor === host.owner ? "youAccessYours" : "enemyAccessesYours";
      else if (accessor === host.owner) relative = "youAccessEnemy";
      if (!relative) continue;
      const ctx: EffectContext = { ...this.cardContext(host), ...(source ? this.triggerSource(source.source) : {}) };
      for (const [triggerIndex, trigger] of this.activeCardTriggers(host).entries()) {
        if (trigger.kind !== "listenAccess") continue;
        const fired = trigger.whose === relative;
        this.telemetry.noteTrigger(`${host.card.definitionId ?? host.card.id}:listenAccess:${triggerIndex}`, fired);
        if (!fired) continue;
        this.queue.unshift(...trigger.then.map(step => () => this.resolveStep(ctx, step)));
      }
    }
  }

  /** `{ triggerPlacement }` when the event's source is still a card on the board; Location and Circuit sources have none. */
  private triggerSource(placement: Deployment | undefined): { triggerPlacement?: Deployment } {
    return placement && placement.node >= 0 && this.state.nodes[placement.node]?.cards[placement.owner].includes(placement) ? { triggerPlacement: placement } : {};
  }

  /** Announce a deck access for Listen Ongoing (Inspect, Peek, steal/gain/mill/mod on deck, etc.). */
  private announceDeckAccess(accessor: PlayerId, deckOwner: PlayerId, source?: EffectContext): void {
    this.announceAccess(accessor, deckOwner, source);
  }

  /** Enemy looking at or forcing discard/trash from a hand counts as access for Listen Ongoing. */
  private announceHandAccess(accessor: PlayerId, handOwner: PlayerId, source?: EffectContext): void {
    this.announceAccess(accessor, handOwner, source);
  }

  /** A card effect reaching into a non-empty deck or Discard, or into another player's hand, is an access. */
  private announceZoneAccess(ctx: EffectContext, zoneOwner: PlayerId, where: CardWhere): void {
    if (!this.zoneCards(zoneOwner, where).length) return;
    const accessor = ctx.source.owner;
    if (where === "deck" || where === "discard" || where === "handOrDiscard" || DECK_ENDS.includes(where)) this.announceDeckAccess(accessor, zoneOwner, ctx);
    else if ((where === "hand" || where === "wallet") && accessor !== zoneOwner) this.announceHandAccess(accessor, zoneOwner, ctx);
  }

  private nodeBlocksDestroy(node: number): boolean {
    return !!this.state.nodes[node]?.location?.passives?.immuneDestroy;
  }

  private trashSelf(ctx: EffectContext): RuntimeEvent {
    const { card, owner, node } = ctx.source;
    const base = this.base(ctx);
    const lane = this.state.nodes[node]?.cards[owner];
    const index = lane?.findIndex(item => item.card.id === card.id) ?? -1;
    const found = this.findBank(card.id);
    const fromBoard = index >= 0;
    const placement = fromBoard ? lane![index]! : null;
    const wasRevealed = !!placement?.revealed;
    if (index >= 0) lane!.splice(index, 1);
    else if (found) this.state.players[found.host].bank.splice(found.index, 1);
    else return this.event("trash", `${card.name}: No target.`, { ...base, target: "trash", amount: 0 });
    this.stripModifiers(card);
    const trashed = this.retire(card, found?.entry.owner ?? owner, "trash");
    this.recalculate(); this.refreshScores();
    if (wasRevealed && node >= 0) this.queueLocationConditionCheck(node);
    if (fromBoard && placement) this.queueDeathrattle(placement, "trash", wasRevealed);
    return this.event("trash", trashed ? `${card.name} enters shared Trash.` : `${card.name} is removed from the game.`, { ...base, ...(trashed ? { target: "trash" as const } : {}), amount: 1 });
  }

  private awaitNextReveal(ctx: EffectContext, step: EffectStep, owners: PlayerId[]): RuntimeEvent {
    this.nextRevealTriggers.push({ ctx, step, owners });
    const whose = owners.length !== 1 ? "the" : this.whose(owners[0]);
    return this.event("choice", `${ctx.source.card.name}: waiting for ${whose} next revealed card.`, {
      ...this.base(ctx), ...(owners.length === 1 ? { targetOwner: owners[0] } : {}),
    });
  }

  /** Claims the waiting triggers this reveal satisfies; each resolves after the revealed card's own reveal effects. */
  private claimNextRevealTriggers(revealed: Deployment): (() => RuntimeEvent)[] {
    const claimed = this.nextRevealTriggers.filter(trigger => trigger.owners.includes(revealed.owner) && trigger.ctx.source.card.id !== revealed.card.id);
    if (!claimed.length) return [];
    this.nextRevealTriggers = this.nextRevealTriggers.filter(trigger => !claimed.includes(trigger));
    return claimed.map(trigger => () => {
      const { then, ...step } = trigger.step;
      const apply = () => this.isCardTargetLegal(step, revealed)
        ? this.applyCardStep(trigger.ctx, step, revealed, true)
        : this.noTarget(trigger.ctx, step, { targetOwner: revealed.owner });
      return then?.length ? this.resolveChained(trigger.ctx, then, apply) : apply();
    });
  }

  private attachModifier(ctx: EffectContext, step: EffectStep, host: Card): RuntimeEvent {
    const { card } = ctx.source;
    const pool = step.modifierPool?.length ? step.modifierPool : undefined;
    const ref: ModifierRef = pool
      ? pool[Math.floor(this.config.random() * pool.length)]
      : step.modifier ?? "doublePrintedEffects";
    let modifier: CardModifier;
    if (isBuiltinModifier(ref)) {
      const amount = ref === "powerAuraAtLocation" || ref === "multiplyNodePower" ? step.amount ?? (ref === "multiplyNodePower" ? 1.5 : 1) : undefined;
      modifier = { id: `mod-${++this.serial}`, kind: ref, ...(amount !== undefined ? { amount } : {}), sourceName: card.name };
    } else {
      const mod = this.mods.find(entry => entry.id === ref);
      if (!mod) return this.noTarget(ctx, step, { targetOwner: this.cardOwner(host) ?? ctx.source.owner });
      const { id: modId, name, ...hooks } = structuredClone(mod);
      modifier = { id: `mod-${++this.serial}`, kind: "authored", modId, name, badge: modBadge({ ...hooks, id: modId }), ...hooks, sourceName: card.name };
    }
    host.modifiers = [...(host.modifiers ?? []), modifier];
    this.recalculate();
    const deckOwner = this.cardOwner(host);
    if (deckOwner !== undefined && step.target?.type === "card" && step.target.where === "collection") {
      this.announceDeckAccess(ctx.source.owner, deckOwner, ctx);
    }
    return this.event("power", `${card.name}: attach ${this.modifierName(modifier)} to ${host.name}.`, { ...this.base(ctx), targetOwner: this.cardOwner(host) ?? ctx.source.owner, amount: modifier.amount ?? 1, targetCardId: host.id });
  }

  private modifierName(modifier: CardModifier): string {
    if (modifier.kind === "authored") return `the “${modifier.name}” mod`;
    if (modifier.kind === "powerAuraAtLocation") return builtinMod(modifier.kind, modifier.amount ?? 1).name;
    const name = builtinMod(modifier.kind).name;
    return name.charAt(0).toLowerCase() + name.slice(1);
  }

  /** The card's mods a Remove step strips: every mod, or each copy of the named one. */
  private matchingMods(card: Card, ref: string | undefined): CardModifier[] {
    return (card.modifiers ?? []).filter(modifier => !ref || (modifier.kind === "authored" ? modifier.modId === ref : modifier.kind === ref));
  }

  private removeModifiers(ctx: EffectContext, step: EffectStep, host: Card): RuntimeEvent {
    const removed = this.matchingMods(host, step.modifier);
    const targetOwner = this.cardOwner(host) ?? ctx.source.owner;
    if (!removed.length) return this.noTarget(ctx, step, { targetOwner });
    const kept = host.modifiers!.filter(modifier => !removed.includes(modifier));
    if (kept.length) host.modifiers = kept; else delete host.modifiers;
    this.recalculate();
    if (step.target?.type === "card" && step.target.where === "collection") {
      this.announceDeckAccess(ctx.source.owner, targetOwner, ctx);
    }
    const names = [...new Set(removed.map(modifier => this.modifierName(modifier)))].join(", ");
    return this.event("power", `${ctx.source.card.name}: remove ${names} from ${host.name}.`, { ...this.base(ctx), targetOwner, amount: removed.length, targetCardId: host.id });
  }

  private cardOwner(card: Card): PlayerId | undefined {
    return ([0, 1] as const).find(owner => this.activeCards(owner).includes(card));
  }

  /** Eligible Character hosts in deck → Discard → hand, with optional definition/id filter. */
  private collectionModifierHosts(owner: PlayerId, cardId: string | undefined, filter?: CardFilter): Card[] {
    const player = this.state.players[owner];
    const matches = (card: Card) => isCharacterCard(card) && matchesFilter(card, filter) && (!cardId || (card.definitionId ?? card.id) === cardId || card.id === cardId);
    return [player.draw, player.discard, player.hand].flat().filter(matches);
  }

  /**
   * Circuit / collection mod attach: prefer unmodded Characters, offer exactly two hosts when
   * available (player chooses one). One host attaches automatically; none is a no-target.
   * Explicit `first` still takes the first match in deck→Discard→hand order.
   */
  private attachCollectionModifier(ctx: EffectContext, step: EffectStep, owner: PlayerId, filter?: CardFilter): RuntimeEvent {
    const hosts = this.collectionModifierHosts(owner, step.cardId, filter);
    if (!hosts.length) return this.noTarget(ctx, step, { targetOwner: owner });
    if (step.pick?.mode === "first" || (step.cardId && !step.pick)) {
      return this.attachModifier(ctx, step, hosts[0]);
    }
    const preferred = [...hosts].sort((a, b) => Number(!!(a.modifiers?.length)) - Number(!!(b.modifiers?.length)));
    const options = preferred.slice(0, 2);
    if (options.length === 1) return this.attachModifier(ctx, step, options[0]);
    const modLabel = step.modifier && !isBuiltinModifier(step.modifier)
      ? (this.mods.find(entry => entry.id === step.modifier)?.name ?? "a mod")
      : step.modifier && isBuiltinModifier(step.modifier)
        ? (step.modifier === "powerAuraAtLocation" ? builtinMod("powerAuraAtLocation", step.amount ?? 1).name : builtinMod(step.modifier).name)
        : "a mod";
    const chooser = this.chooserFor(ctx, step.pick?.chooser);
    const choiceOptions = options.map(card => ({ id: `card-${card.id}`, label: card.name, card: this.shownCard(card) }));
    return this.openChoice({ ...ctx.source, owner: chooser }, {
      prompt: `${ctx.source.card.name}: Choose a card to receive ${modLabel}.`,
      options: choiceOptions,
      verb: CHOICE_VERBS.attachModifier ?? "Attach",
      aiPick: () => ({ ids: [choiceOptions[0].id], method: "fallback-first" }),
      resolve: ([id]) => {
        const host = options.find(card => `card-${card.id}` === id) ?? options[0];
        return this.attachModifier(ctx, step, host);
      },
    });
  }

  private pickModifierHost(owner: PlayerId, cardId: string | undefined, mode: "first" | "random", filter?: CardFilter): Card | null {
    const hosts = this.collectionModifierHosts(owner, cardId, filter);
    if (!hosts.length) return null;
    if (mode === "first") return hosts[0];
    return hosts[Math.floor(this.config.random() * hosts.length)];
  }

  private transferPower(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const placement = ctx.source, { card, owner, node } = placement;
    const base = this.base(ctx);
    if (!this.state.nodes[node]?.cards[owner].some(item => item.card.id === card.id)) return this.event("power", `${card.name}: No target.`, { ...base, amount: 0 });
    const amount = step.amount ?? 1;
    const direction = step.direction ?? "choice";
    const flow = transferFlow(step);
    // Out-of-play Nodes (middle-three ends) are not neighbours for push/pull.
    const playable = new Set(this.playableNodeList());
    const left = node > 0 && playable.has(node - 1) ? node - 1 : null;
    const right = node < 4 && playable.has(node + 1) ? node + 1 : null;
    const neighbors = [left, right].filter((value): value is number => value !== null);
    const shares: Record<"left" | "right" | "both", [number, number][]> = {
      left: left === null ? [] : [[left, amount]],
      right: right === null ? [] : [[right, amount]],
      both: neighbors.length === 2 ? [[left!, Math.ceil(amount / 2)], [right!, Math.floor(amount / 2)]] : neighbors.map((neighbor): [number, number] => [neighbor, amount]),
    };
    const sides: ("left" | "right" | "both")[] = direction === "choice" ? ["left", "right"] : direction === "split" ? ["both"] : [direction];
    const modes: ("push" | "pull")[] = flow === "either" ? ["push", "pull"] : [flow];
    // Power moves in full: a Node may go negative for its owner.
    const moves: Record<string, TransferMove[]> = {};
    for (const mode of modes) for (const side of sides) {
      const legs = shares[side].filter(([, share]) => share > 0).map(([neighbor, share]) => mode === "push" ? { from: node, to: neighbor, amount: share } : { from: neighbor, to: node, amount: share });
      if (legs.length) moves[`${mode}-${side}`] = legs;
    }
    const ids = Object.keys(moves);
    if (!ids.length) return this.event("power", `${card.name}: No Power to shift.`, { ...base, amount: 0 });
    const nodeName = (target: number) => this.state.nodes[target].location?.name ?? `Node ${target + 1}`;
    const describe = (id: string) => {
      const legs = moves[id], pushed = id.startsWith("push-");
      const total = legs.reduce((sum, leg) => sum + leg.amount, 0);
      return { legs, pushed, total, others: legs.map(leg => pushed ? leg.to : leg.from) };
    };
    const apply = (id: string) => {
      const { legs, pushed, total, others } = describe(id);
      for (const leg of legs) {
        this.state.nodes[leg.from].powerModifiers[owner] -= leg.amount;
        this.state.nodes[leg.to].powerModifiers[owner] += leg.amount;
      }
      this.recalculate();
      this.queueLocationConditionCheck(...new Set(legs.flatMap(leg => [leg.from, leg.to])));
      const away = others.map(target => `Node ${target + 1}`).join(" and ");
      return this.event("power", `${card.name}: ${pushed ? `push ${formatAmount(total)} power from Node ${node + 1} to ${away}` : `pull ${formatAmount(total)} power from ${away} to Node ${node + 1}`}.`, { ...base, sourceNode: legs[0].from, targetNode: legs[0].to, amount: total });
    };
    if (ids.length === 1) return apply(ids[0]);
    this.recalculate();
    return this.openChoice(placement, {
      prompt: `${transferText(amount, direction, flow)}.`,
      options: ids.map(id => {
        const { pushed, total, others } = describe(id);
        return { id, label: `${pushed ? "Push" : "Pull"} ${formatAmount(total)} power ${pushed ? "to" : "from"} ${others.map(nodeName).join(" and ")}` };
      }),
      transfer: { amount, center: node, nodes: [left, node, right].filter((value): value is number => value !== null).map(target => ({ node: target, name: nodeName(target), power: this.state.nodes[target].powers[owner] })), moves },
      resolve: ([id]) => apply(id),
      aiPick: () => {
        const score = (id: string) => {
          const legs = moves[id];
          // Net Power added to each Node for this seat after the transfer.
          const delta = new Map<number, number>();
          for (const leg of legs) {
            delta.set(leg.from, (delta.get(leg.from) ?? 0) - leg.amount);
            delta.set(leg.to, (delta.get(leg.to) ?? 0) + leg.amount);
          }
          let total = 0;
          for (const [target, change] of delta) total += this.aiNodeContestScore(owner, target, change);
          return total;
        };
        return [[...ids].sort((a, b) => score(b) - score(a))[0]];
      },
    });
  }

  /* ---------------------------------------------------------------- choices */

  /** Whether the controller can pay a Choice option's cost step right now. */
  private canPay(ctx: EffectContext, cost: EffectStep): boolean {
    const players = cost.target && "who" in cost.target ? this.whoPlayers(ctx, cost.target.who, false) : [ctx.source.owner];
    const amount = cost.amount ?? 0;
    return players.every(owner => {
      const player = this.state.players[owner];
      if (cost.action === "payCrypto") return player.wallet >= amount;
      if (cost.action === "discardCards" || cost.action === "trashCards") {
        const filter = cost.target?.type === "card" ? cost.target.filter : undefined;
        const where = cost.target?.type === "card" ? cost.target.where : "hand";
        const zone = where === "discard" ? player.discard
          : where === "handOrDiscard" ? [...player.hand, ...player.discard]
          : player.hand;
        return zone.filter(card => matchesFilter(card, filter)).length >= (cost.amount ?? 1);
      }
      return true;
    });
  }

  private resolveChoiceStep(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const { card } = ctx.source;
    const options = step.options ?? [];
    if (!options.length) return this.noTarget(ctx, step);
    const payable = new Map(options.map(option => [option.id, (option.cost ?? []).every(cost => this.canPay(ctx, cost))]));
    const available = options.filter(option => payable.get(option.id));
    if (!available.length) return this.noTarget(ctx, step);
    const count = Math.min(Math.max(1, step.choose?.count ?? 1), available.length);
    const chooser = this.chooserFor(ctx, step.choose?.chooser);
    // Costs are paid in full first; a cost that comes up short cancels that option's effects.
    const runOption = (option: ChoiceOptionStep): RuntimeEvent => {
      const cost = (option.cost ?? []).map(paid => paid.action === "discardCards" || paid.action === "trashCards" ? { ...paid, optional: false, min: paid.min ?? paid.amount ?? 1 } : paid);
      if (cost.length) return this.resolveChained(ctx, option.effects, () => this.runList(ctx, cost));
      if (!option.effects.length) return this.event("choice", `${card.name}: ${option.label}.`, { owner: ctx.source.owner });
      return this.runList(ctx, option.effects);
    };
    const prompt = `${card.name}: ${step.prompt ?? (count === 1 ? "choose an effect." : `choose ${count} effects.`)}`;
    return this.openChoice({ ...ctx.source, owner: chooser }, {
      prompt,
      options: options.map(option => ({ id: option.id, label: optionText(option, ctx.scope, this.config.content?.cards ?? EVALUATION_ALL_CARDS, this.mods), ...(payable.get(option.id) ? {} : { disabled: true }) })),
      ...(count > 1 ? { select: { min: count, max: count } } : {}),
      resolve: ids => this.runSteps(options.filter(option => ids.includes(option.id)).map(option => () => runOption(option))),
      aiPick: () => {
        const context = this.strategyContext(chooser), favour = chooser === ctx.source.owner ? 1 : -1;
        const score = (option: ChoiceOptionStep) => favour * optionValue([...(option.cost ?? []), ...option.effects], this.strategy, context);
        return [...available].sort((a, b) => score(b) - score(a)).slice(0, count).map(option => option.id);
      },
    });
  }

  /* ---------------------------------------------------------------- Location and Circuit lists */

  private locationSteps(location: LocationDefinition, hook: "effects" | "ongoing" | "onPlay" | "startTurn2" | "startTurn3"): EffectStep[] {
    return this.steps(location[hook], hook === "onPlay" ? "locationPlay" : "location");
  }

  private enqueueLocationOnPlay(placement: Deployment): RuntimeEvent {
    const location = this.state.nodes[placement.node]?.location;
    const effects = location ? this.locationSteps(location, "onPlay") : [];
    if (!effects.length) return this.event("reward", `${placement.card.name}: no Location on-play effects.`, { node: placement.node, owner: placement.owner, cardId: placement.card.id, source: "location", sourceName: location?.name, amount: 0 });
    const ctx = this.locationPlayContext(placement);
    this.queue.unshift(...effects.map(step => () => this.resolveStep(ctx, step)));
    return this.event("reward", `${location!.name}: on-play for ${placement.card.name}.`, { node: placement.node, owner: placement.owner, cardId: placement.card.id, source: "location", sourceName: location!.name });
  }

  /** Start-of-turn Location effects for the turn that just began; only Locations already open last turn qualify. */
  private enqueueLocationStartTurn(): RuntimeEvent {
    const turn = this.state.turn;
    const hook = turn === 2 ? "startTurn2" : turn === 3 ? "startTurn3" : null;
    if (!hook) return this.event("reward", `No Location start-of-turn effects on turn ${turn}.`);
    this.recalculate();
    const callbacks: (() => RuntimeEvent)[] = [];
    for (const node of this.openNodes(turn - 1)) {
      const location = this.state.nodes[node].location;
      if (!location?.[hook]?.length) continue;
      const ctx = this.locationContext(node);
      for (const step of this.locationSteps(location, hook)) callbacks.push(() => this.resolveStep(ctx, step));
    }
    this.queue.unshift(...callbacks);
    return this.event("reward", callbacks.length ? `Location start-of-turn ${turn} effects resolve.` : `No Location start-of-turn ${turn} effects.`, { amount: callbacks.length });
  }

  private enqueueLocationOngoing(): RuntimeEvent {
    this.recalculate();
    const openTurn = Math.max(1, this.state.turn - 1);
    const callbacks: (() => RuntimeEvent)[] = [];
    for (const node of this.openNodes(openTurn)) {
      const location = this.state.nodes[node].location;
      if (!location) continue;
      if (location.passives?.suppressOngoing) continue;
      const ctx = this.locationContext(node);
      const steps = this.locationSteps(location, "ongoing").map(step =>
        location.passives?.doubleOngoing ? this.scaleStepAmounts(step, 2) : step);
      for (const step of steps) callbacks.push(() => this.resolveStep(ctx, step));
      const revealed = revealedAtNode(this.state.nodes[node].cards.flat());
      for (const entry of location.whiles ?? []) {
        if (!entry.effects?.length) continue;
        for (const seat of [0, 1] as const) {
          if (!meetsLocationWhile(entry, revealed, seat)) continue;
          const host = entry.kind === 'soloCard' ? revealedForOwner(revealed, seat)[0] : undefined;
          if (!host) continue;
          const whileCtx: EffectContext = {
            scope: "locationEvent",
            node,
            winner: this.state.nodes[node].winner,
            source: host,
            label: { source: "location", sourceName: location.name, node },
          };
          const whileSteps = this.steps(entry.effects, "locationEvent").map(step =>
            location.passives?.doubleOngoing ? this.scaleStepAmounts(step, 2) : step);
          for (const step of whileSteps) callbacks.push(() => this.resolveStep(whileCtx, step));
        }
      }
    }
    this.queue.unshift(...callbacks);
    return this.event("reward", callbacks.length ? "Location ongoing effects resolve." : "No Location ongoing effects.", { amount: callbacks.length });
  }

  /** Double (or scale) integer `amount` fields on a step tree for Ongoing multiply. */
  private scaleStepAmounts(step: EffectStep, factor: number): EffectStep {
    const amount = typeof step.amount === "number" && Number.isFinite(step.amount) ? step.amount * factor : step.amount;
    return {
      ...step,
      ...(amount !== undefined ? { amount } : {}),
      ...(step.then?.length ? { then: step.then.map(entry => this.scaleStepAmounts(entry, factor)) } : {}),
      ...(step.options?.length ? {
        options: step.options.map(option => ({
          ...option,
          effects: option.effects.map(entry => this.scaleStepAmounts(entry, factor)),
          ...(option.cost?.length ? { cost: option.cost.map(entry => this.scaleStepAmounts(entry, factor)) } : {}),
        })),
      } : {}),
    };
  }

  /**
   * Awards unmet Location conditions for open Nodes (or `focus` Nodes). Each seat is checked on its own
   * revealed cards / Power here; a seat receives the reward once per Cycle the first time it qualifies.
   */
  private enqueueLocationConditions(...focus: number[]): RuntimeEvent {
    if (this.state.phase === "draft" || this.state.phase === "gameover") {
      return this.event("reward", "No Location conditions outside Runtime.", { amount: 0 });
    }
    this.recalculate();
    const open = new Set(
      this.state.phase === "collapse"
        ? [...this.playableNodeList()]
        : this.openNodes(),
    );
    const nodes = focus.length ? focus.filter(node => open.has(node)) : [...open];
    const callbacks: (() => RuntimeEvent)[] = [];
    let awards = 0;
    for (const node of nodes) {
      const location = this.state.nodes[node].location;
      if (!location?.conditions?.length) continue;
      const placements = this.state.nodes[node].cards.flat();
      for (const condition of location.conditions) {
        for (const owner of [0, 1] as PlayerId[]) {
          const key = `${node}:${condition.id}:${owner}`;
          if (this.awardedLocationConditions.has(key)) continue;
          const revealed = revealedHere(placements, owner);
          const power = this.state.nodes[node].powers[owner];
          const extras = {
            drainFromNode: this.nodeDrainThisCycle[node]?.[owner] ?? 0,
            cardPlayedHere: this.nodePlaysThisCycle.some(play =>
              play.node === node && play.owner === owner
              && matchesPlayIdentity(play, { definitionId: condition.definitionId, cardClass: condition.cardClass })),
          };
          if (!meetsLocationCondition(condition, revealed, power, extras)) continue;
          this.awardedLocationConditions.add(key);
          awards++;
          const predicate = describeConditionPredicate(condition);
          const ctx = this.locationConditionContext(node, owner);
          const effects = this.steps(condition.effects, "locationCondition");
          callbacks.push(() => this.event("reward", `Node ${node + 1} — ${location.name}: ${predicate} — ${this.say(owner, "You qualify", "qualifies")}.`, {
            node, owner, source: "location", sourceName: location.name, amount: 1,
          }));
          for (const step of effects) callbacks.push(() => this.resolveStep(ctx, step));
        }
      }
    }
    this.queue.unshift(...callbacks);
    return this.event("reward", awards ? `Location conditions: ${awards} awarded.` : "No Location conditions met.", { amount: awards });
  }

  private queueLocationConditionCheck(...nodes: number[]) {
    if (!nodes.length) this.queue.push(() => this.enqueueLocationConditions());
    else this.queue.push(() => this.enqueueLocationConditions(...nodes));
  }

  /** Live board placement for a card id, if it is still deployed. */
  private findLivePlacement(cardId: string): Deployment | undefined {
    for (const node of this.state.nodes) {
      for (const side of node.cards) {
        const found = side.find(placement => placement.card.id === cardId);
        if (found) return found;
      }
    }
    return undefined;
  }

  /**
   * Event rewards resolve as the seat that caused them. When a triggering card is still on the
   * board, it is the effect source so Target → This card (`relation: self`) means that card.
   */
  private locationEventContext(node: number, owner: PlayerId, card?: Card): EffectContext {
    const location = this.state.nodes[node].location!;
    const live = card ? this.findLivePlacement(card.id) : undefined;
    const source = live
      ?? (card ? { card, owner, node, order: 0, revealed: true } : this.locationSyntheticPlacement(node, owner));
    return {
      scope: "locationEvent",
      node,
      winner: this.state.nodes[node].winner,
      source,
      label: { source: "location", sourceName: location.name, node },
    };
  }

  private queueLocationEvent(kind: LocationEventKind, node: number, owner: PlayerId, card?: Card) {
    this.queue.push(() => this.enqueueLocationEvents(kind, node, owner, card));
  }

  private enqueueLocationEvents(kind: LocationEventKind, node: number, owner: PlayerId, card?: Card): RuntimeEvent {
    if (this.state.phase === "draft" || this.state.phase === "gameover") {
      return this.event("reward", "No Location events outside Runtime.", { amount: 0 });
    }
    const location = this.state.nodes[node]?.location;
    if (!location?.events?.length) {
      return this.event("reward", "No Location events.", { node, owner, amount: 0 });
    }
    const callbacks: (() => RuntimeEvent)[] = [];
    let awards = 0;
    for (const event of location.events) {
      if (event.kind !== kind) continue;
      if (kind === "cardPlayed" && card && !matchesCardPlayFilter(card, event)) continue;
      if (kind === "playsThisTurn") {
        const need = Math.max(1, event.count ?? 2);
        // Event callbacks may resolve after the Runtime turn advances; count against the
        // triggering play's recorded turn, not the (possibly newer) session turn.
        const playTurn = this.nodePlaysThisCycle.filter(play => play.node === node && play.owner === owner).at(-1)?.turn
          ?? this.state.turn;
        const plays = this.nodePlaysThisCycle.filter(play => play.node === node && play.owner === owner && play.turn === playTurn).length;
        if (plays < need) continue;
      }
      if (eventOncePerSeat(event)) {
        const key = `${node}:${event.id}:${owner}:${eventAwardScope(event.kind)}`;
        if (this.awardedLocationEvents.has(key)) continue;
        this.awardedLocationEvents.add(key);
      }
      awards++;
      const predicate = describeEventPredicate(event);
      const ctx = this.locationEventContext(node, owner, card);
      const effects = this.steps(event.effects, "locationEvent");
      callbacks.push(() => this.event("reward", `Node ${node + 1} — ${location.name}: When ${predicate} — ${this.say(owner, "You trigger", "triggers")}.`, {
        node, owner, source: "location", sourceName: location.name, amount: 1,
      }));
      for (const step of effects) callbacks.push(() => this.resolveStep(ctx, step));
    }
    this.queue.unshift(...callbacks);
    return this.event("reward", awards ? `Location events: ${awards} fired.` : "No Location events fired.", { node, owner, amount: awards });
  }

  /** Optional multi-choose destroy of your revealed cards here; Crypto per destroyed card. */
  private resolveSacrificeCards(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const node = ctx.node ?? (ctx.source.node >= 0 ? ctx.source.node : null);
    if (node === null) return this.noTarget(ctx, step);
    const owner = ctx.source.owner;
    const candidates = this.state.nodes[node].cards[owner].filter(placement => placement.revealed);
    const cryptoEach = step.amount ?? 2;
    const name = ctx.source.card.name;
    const skip = () => this.event("choice", `${name}: sacrifice skipped.`, this.base(ctx));
    if (!candidates.length) return skip();
    const required = step.pick?.count;
    if (required !== undefined && !step.optional && candidates.length < required) {
      return this.event("choice", `${name}: Not enough cards to sacrifice.`, this.base(ctx));
    }
    const maxPick = required !== undefined ? Math.min(required, candidates.length) : candidates.length;
    const minPick = required !== undefined ? (step.optional ? 0 : required) : 0;
    const apply = (targets: Deployment[]) => {
      if (!targets.length) return skip();
      const destroyed: string[] = [];
      for (const target of targets) {
        const lane = this.state.nodes[node].cards[target.owner];
        const index = lane.indexOf(target);
        if (index < 0) continue;
        const victim = target.owner;
        const victimCard = target.card;
        const wasRevealed = target.revealed;
        lane.splice(index, 1);
        this.stripModifiers(target.card);
        this.retire(target.card, target.owner, "destroyed");
        destroyed.push(target.card.name);
        this.queueLocationEvent("cardDestroyed", node, victim, victimCard);
        this.emitCardTriggers("anyCardDestroyed", { actor: owner, victim, card: victimCard, node, sourcePlacement: this.triggerSource(ctx.source).triggerPlacement });
        this.queueDeathrattle(target, "destroyed", wasRevealed);
      }
      this.recalculate();
      this.refreshScores();
      this.queueLocationConditionCheck(node);
      const gained = destroyed.length * cryptoEach;
      if (gained > 0) this.state.players[owner].wallet += gained;
      return this.event("trash", destroyed.length
        ? `${name}: sacrifice ${destroyed.join(", ")}.${gained ? ` +${gained} Crypto.` : ""}`
        : `${name}: sacrifice skipped.`, {
        ...this.base(ctx), amount: destroyed.length, targetOwner: owner,
      });
    };
    const options = candidates.map(target => ({ id: `card-${target.card.id}`, label: `${target.card.name} · Node ${node + 1}`, card: this.choiceCard(target) }));
    const cryptoHint = cryptoEach > 0 ? ` (+${cryptoEach} Crypto each)` : "";
    return this.openChoice({ ...ctx.source, owner }, {
      prompt: required !== undefined
        ? `${name}: destroy ${required} of your cards here${cryptoHint}.`
        : `${name}: destroy your cards here?${cryptoHint}`,
      options,
      select: { min: Math.min(minPick, maxPick), max: maxPick },
      verb: "Sacrifice",
      aiPick: () => {
        const profile = this.strategyOf(owner), context = this.strategyContext(owner);
        const cryptoWorth = optionValue([{ action: "gainCrypto", amount: cryptoEach, target: { type: "player", who: "self" } }], profile, context);
        // Sacrifice low-Power / low keep-value cards when the Crypto is worth more than holding the Node.
        const ranked = [...candidates].sort((a, b) => this.livePower(a.card) - this.livePower(b.card) || keepValue(a.card, profile, context, true) - keepValue(b.card, profile, context, true));
        if (required !== undefined && !step.optional) {
          return ranked.slice(0, maxPick).map(target => `card-${target.card.id}`);
        }
        const picks: string[] = [];
        for (const target of ranked) {
          if (picks.length >= maxPick) break;
          const power = this.livePower(target.card);
          const keep = keepValue(target.card, profile, context, true);
          if (cryptoWorth > power * 0.35 + Math.max(0, keep) * 0.05) picks.push(`card-${target.card.id}`);
        }
        return picks;
      },
      resolve: ids => apply(candidates.filter(target => ids.includes(`card-${target.card.id}`))),
    });
  }

  /** My Business Card: reclaim a stolen card revealed at this Node. */
  private resolveReclaimStolen(ctx: EffectContext, _step: EffectStep): RuntimeEvent {
    const business = ctx.source;
    const original = business.owner;
    const node = business.node;
    if (node < 0 || !this.state.nodes[node]?.cards[original].includes(business)) {
      return this.event("move", `${business.card.name}: nothing to reclaim.`, { ...this.base(ctx), amount: 0 });
    }
    const candidates = ([0, 1] as PlayerId[]).flatMap(seat => this.state.nodes[node].cards[seat])
      .filter(placement => placement.revealed
        && placement.card.id !== business.card.id
        && placement.card.stolenFrom === original);
    if (!candidates.length) {
      return this.event("move", `${business.card.name}: no stolen card here.`, { ...this.base(ctx), amount: 0 });
    }
    const apply = (stolen: Deployment): RuntimeEvent => {
      const thiefLane = this.state.nodes[node].cards[stolen.owner];
      const ownerLane = this.state.nodes[node].cards[original];
      const stolenIndex = thiefLane.indexOf(stolen);
      const businessIndex = ownerLane.indexOf(business);
      if (stolenIndex < 0 || businessIndex < 0) {
        return this.event("move", `${business.card.name}: reclaim failed.`, { ...this.base(ctx), amount: 0 });
      }
      thiefLane.splice(stolenIndex, 1);
      ownerLane.splice(businessIndex, 1);
      const thiefOwner = stolen.owner;
      stolen.owner = original;
      business.owner = thiefOwner;
      ownerLane.splice(businessIndex, 0, stolen);
      thiefLane.splice(stolenIndex, 0, business);
      delete stolen.card.stolenFrom;
      this.recalculate();
      this.refreshScores();
      const revealEffects = this.hookEffects(stolen.card, "onReveal");
      const stolenCtx = this.cardContext(stolen);
      this.queue.unshift(...revealEffects.map(effect => () => this.resolveStep(stolenCtx, effect)));
      return this.event("move", `${business.card.name} reclaims ${stolen.card.name}.`, {
        ...this.base(ctx), targetCardId: stolen.card.id, targetOwner: original, targetNode: node, amount: 1,
      });
    };
    if (candidates.length === 1) return apply(candidates[0]);
    return this.openChoice({ ...business, owner: original }, {
      prompt: `${business.card.name}: reclaim which stolen card?`,
      options: candidates.map(entry => ({ id: `card-${entry.card.id}`, label: entry.card.name, card: this.choiceCard(entry) })),
      verb: "Select",
      aiPick: () => ({ ids: [`card-${candidates[0].card.id}`], method: "fallback-first" }),
      resolve: ids => {
        const pick = candidates.find(entry => ids.includes(`card-${entry.card.id}`)) ?? candidates[0];
        return apply(pick);
      },
    });
  }

  /** Same definition (or same name when neither has a definitionId): two instances of one card. */
  private sameCardDefinition(a: Card, b: Card): boolean {
    if (a.definitionId || b.definitionId) return !!a.definitionId && a.definitionId === b.definitionId;
    return a.name === b.name;
  }

  /**
   * When Merge absorbs another instance of the same card, stack that copy’s effect packages onto
   * the survivor so a later play runs both (e.g. two Batz → +2 Crypto and +2 cards).
   */
  private stackMergedSameCardEffects(survivor: Card, absorbed: Card): boolean {
    if (!this.sameCardDefinition(survivor, absorbed)) return false;
    const add = <T>(into: readonly T[] | undefined, from: readonly T[] | undefined): T[] | undefined => {
      if (!from?.length) return into ? [...into] : undefined;
      return [...(into ?? []), ...structuredClone(from as T[])];
    };
    survivor.onReveal = add(survivor.onReveal, absorbed.onReveal);
    survivor.onCollapse = add(survivor.onCollapse, absorbed.onCollapse);
    survivor.recurring = add(survivor.recurring, absorbed.recurring);
    survivor.schedule = add(survivor.schedule, absorbed.schedule);
    survivor.triggers = add(survivor.triggers, absorbed.triggers);
    survivor.ifs = add(survivor.ifs, absorbed.ifs);
    const text = describeCard(survivor as Parameters<typeof describeCard>[0], this.config.content?.cards ?? EVALUATION_ALL_CARDS, this.mods);
    if (text) survivor.effect = text;
    return true;
  }

  /** Absorb a revealed card at this Location; victim leaves like Runtime (no destroy bus). */
  private resolveMergeAbsorb(ctx: EffectContext, step: EffectStep, target: Deployment): RuntimeEvent {
    const source = ctx.source;
    if (!target.revealed || target.card.id === source.card.id) return this.noTarget(ctx, step);
    const intoTarget = !!step.intoTarget;
    const survivor = intoTarget ? target : source;
    const victim = intoTarget ? source : target;
    if (!victim.revealed) return this.noTarget(ctx, step);
    const power = this.cardPower(victim, false);
    this.lastAbsorbedPower = power;
    const lane = this.state.nodes[victim.node]?.cards[victim.owner];
    const index = lane ? lane.indexOf(victim) : -1;
    if (index < 0) return this.noTarget(ctx, step);
    const stacked = this.stackMergedSameCardEffects(survivor.card, victim.card);
    lane!.splice(index, 1);
    this.runtimeTimers.delete(victim.card.id);
    this.expiredOnBoard.delete(victim.card.id);
    this.stripModifiers(victim.card);
    this.recalculate();
    this.refreshScores();
    if (step.absorbPower) {
      this.applyPowerDelta(survivor.card, (survivor.card.powerDelta ?? 0) + power);
      this.recalculate();
    }
    const drain = step.absorbDrain && !stacked ? this.absorbDrain(survivor.card, victim.card) : 0;
    this.queue.unshift(...(step.then ?? []).map(next => () => this.resolveStep(ctx, next)));
    const bits = [
      intoTarget
        ? `${survivor.card.name} absorbs ${victim.card.name} (removed from the game)`
        : `${survivor.card.name} merges with ${victim.card.name} (removed from the game)`,
      stacked ? "stacking its effects" : null,
      step.absorbPower ? `absorbing ${power} Power` : null,
      drain ? `absorbing Drain ${drain}` : null,
    ].filter(Boolean);
    return this.event("trash", `${bits.join(", ")}.`, {
      ...this.base(ctx), targetCardId: victim.card.id, targetOwner: victim.owner, targetNode: victim.node, amount: 1,
    });
  }

  /** Adds the victim's On Reveal Drain on the enemy to the survivor's first such step (or a new one); returns the amount. */
  private absorbDrain(survivor: Card, absorbed: Card): number {
    const drains = (card: Card) => (card.onReveal ?? []).filter((step): step is EffectStep => isStep(step) && step.action === "damageServer" && typeof step.target === "object" && step.target.type === "server" && step.target.who === "opponent");
    const amount = drains(absorbed).reduce((sum, step) => sum + Math.max(0, step.amount ?? 0), 0);
    if (!amount) return 0;
    const [own] = drains(survivor);
    if (own) own.amount = (own.amount ?? 0) + amount;
    else survivor.onReveal = [...(survivor.onReveal ?? []), { action: "damageServer", target: { type: "server", who: "opponent", server: "auto" }, amount }];
    const text = describeCard(survivor as Parameters<typeof describeCard>[0], this.config.content?.cards ?? EVALUATION_ALL_CARDS, this.mods);
    if (text) survivor.effect = text;
    return amount;
  }

  private resolveAbsorbPower(ctx: EffectContext): RuntimeEvent {
    const power = this.lastAbsorbedPower;
    if (power === null || power === undefined) {
      return this.event("power", `${ctx.source.card.name}: nothing to absorb.`, { ...this.base(ctx), amount: 0 });
    }
    this.applyPowerDelta(ctx.source.card, (ctx.source.card.powerDelta ?? 0) + power);
    this.lastAbsorbedPower = null;
    this.recalculate();
    return this.event("power", `${ctx.source.card.name}: absorb +${power} Power.`, {
      ...this.base(ctx), amount: power, after: this.livePower(ctx.source.card),
    });
  }

  /** Take cards from the top of `victim`'s deck into the acting seat's hand. */
  private stealDeckCard(ctx: EffectContext, step: EffectStep, victim: PlayerId): RuntimeEvent {
    const amount = Math.max(1, step.amount ?? 1);
    const thief = ctx.source.owner;
    const deck = this.state.players[victim].draw;
    if (!deck.length) return this.noTarget(ctx, step, { targetOwner: victim }, "Deck is empty.");
    if (this.ownerHasProtectDeckAccess(victim) && thief !== victim) {
      return this.event("draw", `${ctx.source.card.name}: steal blocked (deck access protected).`, {
        ...this.base(ctx), amount: 0, targetOwner: victim, target: "hand",
      });
    }
    const taken = deck.splice(0, Math.min(amount, deck.length));
    for (const card of taken) card.stolenFrom = victim;
    this.state.players[thief].hand.push(...taken);
    this.refreshScores();
    this.announceDeckAccess(thief, victim, ctx);
    return this.event("draw", `${ctx.source.card.name}: steal ${taken.map(card => card.name).join(", ")} from ${this.whose(victim)} deck.`, {
      ...this.base(ctx), amount: taken.length, targetOwner: victim, target: "hand",
    });
  }

  /** Swap the top N cards of both decks. */
  private deckSwap(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const amount = Math.max(1, step.amount ?? 1);
    const a = this.state.players[0].draw;
    const b = this.state.players[1].draw;
    const takeA = a.splice(0, Math.min(amount, a.length));
    const takeB = b.splice(0, Math.min(amount, b.length));
    a.unshift(...takeB);
    b.unshift(...takeA);
    this.announceDeckAccess(ctx.source.owner, 0, ctx);
    this.announceDeckAccess(ctx.source.owner, 1, ctx);
    return this.event("draw", `${ctx.source.card.name}: swap top ${amount} of both decks (${takeA.length}↔${takeB.length}).`, {
      ...this.base(ctx), amount: Math.max(takeA.length, takeB.length),
    });
  }

  /**
   * After placeCard seats a face-up card, run the same reveal follow-ups as a normal reveal:
   * If bus (so hosts like Widow Maker see it), On Reveal, then Location play recording.
   */
  private enqueuePlacedCardReveal(placement: Deployment): void {
    this.revealCountCycle++;
    this.revealCountTurn++;
    if (placement.node >= 0 && placement.node < this.revealCountNodeCycle.length) this.revealCountNodeCycle[placement.node]++;
    if (this.turnTimed(placement.card)) {
      const duration = placement.card.duration ?? 0, cycleBound = placement.card.durationPeriod !== "runtime";
      const timer: RuntimeTimer = {
        placement, age: 1, formStartAge: 1,
        formExpiresAt: duration === 99 || cycleBound ? Infinity : duration,
        morphTriggers: [], ...(cycleBound ? { cycleBound } : {}),
      };
      this.rememberMorphTriggers(timer, placement.card);
      this.runtimeTimers.set(placement.card.id, timer);
      this.expiredOnBoard.delete(placement.card.id);
    }
    const revealEffects = this.hookEffects(placement.card, "onReveal");
    const placedCtx = this.cardContext(placement);
    const followers: (() => RuntimeEvent)[] = [
      () => this.fireRevealIfs(placement, false),
      ...revealEffects.map(effect => () => this.resolveStep(placedCtx, effect)),
      () => this.recordNodePlay(placement),
    ];
    if ((this.state.nodes[placement.node]?.location?.onPlay?.length ?? 0) > 0) {
      followers.splice(1 + revealEffects.length, 0, () => this.enqueueLocationOnPlay(placement));
    }
    this.queue.unshift(...followers);
  }

  /** Place a card from hand / Trash / destroyed onto this Node face-up, or create a named card on a chosen Node/side. */
  private resolvePlaceCard(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const sourceNode = ctx.node ?? (ctx.source.node >= 0 ? ctx.source.node : null);
    const controller = ctx.source.owner;
    const seatAt = (card: Card, node: number, owner: PlayerId): RuntimeEvent => {
      if (this.occupancy(node, owner) >= 4) return this.noTarget(ctx, step, {}, "This Node is full.");
      const placement: Deployment = {
        card, owner, node, order: ++this.order, revealed: true, revealSequence: ++this.revealCounter,
      };
      this.state.nodes[node].cards[owner].push(placement);
      this.playedThisCycle.add(card.id);
      this.recalculate();
      this.enqueuePlacedCardReveal(placement);
      const side = owner === controller ? "" : " (enemy side)";
      return this.event("move", `${ctx.source.card.name}: place ${card.name} at Node ${node + 1}${side}.`, {
        ...this.base(ctx), targetCardId: card.id, targetOwner: owner, targetNode: node, amount: 1,
      });
    };
    const poolIds = step.cardIds?.length ? [...step.cardIds] : step.cardId ? [step.cardId] : [];
    if (poolIds.length) {
      if (sourceNode === null) return this.noTarget(ctx, step);
      const owner: PlayerId = step.placeSide === "opponent" ? (controller === 0 ? 1 : 0) : controller;
      let node: number | null = sourceNode;
      if (step.placeNode === "mirrored") {
        node = this.mirroredNode(sourceNode);
        if (node === null) {
          return this.event("move", `${ctx.source.card.name}: no mirrored Node (center).`, {
            ...this.base(ctx), amount: 0,
          });
        }
        if (!this.playableNodeList().includes(node)) {
          return this.noTarget(ctx, step, {}, "Mirrored Node is out of play.");
        }
      } else if (step.placeNode === "random") {
        const open = this.playableNodeList().filter(index => this.occupancy(index, owner) < 4);
        if (!open.length) return this.noTarget(ctx, step, {}, "No Node has room.");
        node = open[Math.floor(this.config.random() * open.length)]!;
      }
      if (node === null) return this.noTarget(ctx, step);
      const catalog = this.config.content?.cards ?? EVALUATION_ALL_CARDS;
      const byId = (id: string) => catalog.find(card => (card.definitionId ?? card.id) === id || card.id === id);
      const pool = poolIds.map(id => {
        const definition = byId(id);
        if (!definition) throw new Error(`Place definition unavailable: ${id}`);
        return definition;
      });
      const definition = pool.length === 1 || step.selection === "sequential"
        ? pool[0]!
        : pool[Math.floor(this.config.random() * pool.length)]!;
      const card = {
        ...structuredClone(definition),
        id: `${owner}:generated-${++this.acquired}`,
        ...(step.ephemeral || definition.ephemeral ? { ephemeral: true as const } : {}),
      };
      return seatAt(card, node, owner);
    }
    const node = sourceNode;
    if (node === null) return this.noTarget(ctx, step);
    const owner = controller;
    if (this.occupancy(node, owner) >= 4) return this.noTarget(ctx, step, {}, "This Node is full.");
    const seat = (card: Card): RuntimeEvent => seatAt(card, node, owner);
    const where = step.target?.type === "card" ? step.target.where : "hand";
    const filter = step.filter ?? (step.target?.type === "card" ? step.target.filter : undefined);
    const fromDeck = where === "deck";
    const pileOf = (): Card[] => where === "trash" ? this.state.trash
      : where === "destroyed" ? this.state.players[owner].destroyed
        : where === "discard" ? this.state.players[owner].discard
          : fromDeck ? this.state.players[owner].draw
            : this.state.players[owner].hand;
    if (fromDeck || (where === "discard" && pileOf().length)) this.announceDeckAccess(owner, owner, ctx);
    const candidates = pileOf().filter(card => matchesFilter(card, filter));
    if (!candidates.length) {
      const empty = where === "trash" ? "Shared Trash is empty." : where === "destroyed" ? "Destroyed pile is empty."
        : where === "discard" ? "Discard is empty." : fromDeck ? "No matching card in your deck." : "Not enough cards in hand for benefit.";
      return step.optional ? this.skipUnmet(ctx, empty) : this.noTarget(ctx, step);
    }
    const chosen = (step.pick?.mode ?? "choose") !== "random";
    const place = (card: Card): RuntimeEvent => {
      const from = pileOf();
      const index = from.indexOf(card);
      if (index < 0) return this.noTarget(ctx, step);
      from.splice(index, 1);
      // A deck choice showed its contents, so the order is reset.
      if (fromDeck && chosen) this.state.players[owner].draw = shuffleCards(this.state.players[owner].draw, this.config.random);
      return seat(card);
    };
    if ((step.pick?.mode ?? "choose") === "random") {
      return place(candidates[Math.floor(this.config.random() * candidates.length)]);
    }
    if (candidates.length === 1 && !step.optional) return place(candidates[0]);
    const options = candidates.map(card => ({ id: `card-${card.id}`, label: card.name, card: this.shownCard(card) }));
    return this.openChoice({ ...ctx.source, owner }, {
      prompt: `${ctx.source.card.name}: place a card onto Node ${node + 1}.`,
      options: [...options, ...(step.optional ? [{ id: "skip", label: "Skip" }] : [])],
      verb: "Place",
      aiPick: () => {
        const profile = this.strategyOf(owner), context = this.strategyContext(owner);
        const best = [...candidates].sort((a, b) => deployPriority(b, profile, context) - deployPriority(a, profile, context) || handValue(b, profile, context) - handValue(a, profile, context))[0];
        if (!best) return step.optional ? ["skip"] : [options[0].id];
        if (step.optional && deployPriority(best, profile, context) < 0.5 && this.aiNodeContestScore(owner, node, this.printedPower(best)) < 8) return ["skip"];
        return [`card-${best.id}`];
      },
      resolve: ([id]) => {
        const card = candidates.find(entry => `card-${entry.id}` === id);
        if (card) return place(card);
        if (fromDeck) this.state.players[owner].draw = shuffleCards(this.state.players[owner].draw, this.config.random);
        return this.event("choice", `${ctx.source.card.name}: place skipped.`, this.base(ctx));
      },
    });
  }

  /** Copy printed On Reveal from previous enemy reveal or a random deck card (yours or enemy). */
  private resolveCopyText(ctx: EffectContext, step: EffectStep): RuntimeEvent {
    const { card, owner } = ctx.source;
    const target = step.target?.type === "card" ? step.target : undefined;
    const filter = step.filter ?? target?.filter;
    const runCopy = (source: Card): RuntimeEvent => {
      const printed = this.steps(source.onReveal, "card").filter(entry => entry.action !== "copyPreviousOnReveal" && entry.action !== "copyText");
      if (!printed.length) {
        return this.event("choice", `${card.name}: nothing to copy from ${source.name}.`, this.base(ctx));
      }
      const summary = describeSteps(printed, "card", this.config.content?.cards ?? EVALUATION_ALL_CARDS, this.mods).replace(/\.$/, "");
      return this.resolveChained(ctx, printed, () =>
        this.event("choice", `${card.name} copied '${source.name}': ${summary}`, this.base(ctx)));
    };
    if (target?.relation === "previous") {
      const sides = this.whoPlayers(ctx, target.who ?? "opponent", true);
      const previous = this.relatedPlayedCard(ctx.source, sides.length ? sides : [1 - owner as PlayerId], "previous");
      if (!previous || !isCharacterCard(previous.card) || !matchesFilter(previous.card, filter)) {
        return step.optional
          ? this.skipUnmet(ctx, "No previous revealed card to copy.")
          : this.event("choice", `${card.name}: no previous revealed card to copy.`, this.base(ctx));
      }
      return runCopy(previous.card);
    }
    const who = target?.who ?? "self";
    const seats = this.whoPlayers(ctx, who, false);
    const deckOwner = (seats[0] ?? owner) as PlayerId;
    this.announceZoneAccess(ctx, deckOwner, "deck");
    const pool = this.state.players[deckOwner].draw.filter(entry =>
      matchesFilter(entry, filter)
      && isCharacterCard(entry)
      && this.steps(entry.onReveal, "card").some(effect => effect.action !== "copyPreviousOnReveal" && effect.action !== "copyText"));
    if (!pool.length) {
      return step.optional ? this.skipUnmet(ctx, "No matching card to copy.") : this.noTarget(ctx, step);
    }
    const pick = pool[Math.floor(this.config.random() * pool.length)];
    return runCopy(pick);
  }

  private resolveScheduledEffect(placement: Deployment, step: EffectStep, timing: "start" | "end"): RuntimeEvent {
    const active = !!this.findBank(placement.card.id) || this.state.nodes.some(node => node.cards[placement.owner].some(item => item.card.id === placement.card.id));
    if (!active) return this.event("bank", `${placement.card.name}: scheduled effect source is no longer active.`, { owner: placement.owner, cardId: placement.card.id, source: "card", sourceName: placement.card.name });
    if (step.action === "morph") return this.resolveMorph(placement, step, true);
    return this.resolveStep(this.cardContext(placement), step);
  }

  private resolveCircuitEffect(owner: PlayerId, name: string, step: EffectStep): RuntimeEvent {
    return this.resolveStep(this.circuitContext(owner, name), step);
  }

  private moveDestinations(target: Deployment): number[] {
    if(!this.state.nodes[target.node]?.cards[target.owner].includes(target))return [];
    if (this.collapseResolvedNodes.has(target.node)) return [];
    // Any playable Node with room (not only currently open Nodes).
    return this.playableNodeList().filter(node =>
      node !== target.node
      && !this.collapseStartedNodes.has(node)
      && this.occupancy(node, target.owner) < 4
      && !this.state.nodes[node]?.location?.passives?.blockMovesOnto);
  }

  private createHologram(ctx: EffectContext): RuntimeEvent {
    const { card, owner, node } = ctx.source;
    const base = this.base(ctx);
    const mirror = this.mirroredNode(node);
    if (mirror === null) {
      return this.event("power", `${card.name}: no hologram (center Node).`, { ...base, amount: 0 });
    }
    if (!this.playableNodeList().includes(mirror)) {
      return this.event("power", `${card.name}: mirrored Node is out of play.`, { ...base, amount: 0, targetNode: mirror });
    }
    if (this.occupancy(mirror, owner) >= 4) {
      return this.event("power", `${card.name}: mirrored Node is full.`, { ...base, amount: 0, targetNode: mirror });
    }
    const power = this.state.nodes[node]?.cards[owner].some(item => item.card.id === card.id)
      ? this.cardPower(ctx.source)
      : this.livePower(card);
    const snapshot = structuredClone(card);
    snapshot.power = power;
    if (snapshot.modifiers) delete snapshot.modifiers;
    const hologram: NodeHologram = { id: `holo-${++this.serial}`, owner, power, sourceCardId: card.id, card: snapshot };
    this.state.nodes[mirror].holograms.push(hologram);
    this.recalculate();
    return this.event("power", `${card.name}: hologram (${power} Power) appears at Node ${mirror + 1}.`, {
      ...base, amount: power, targetNode: mirror, targetOwner: owner,
    });
  }

  private copyPreviousOnReveal(ctx: EffectContext): RuntimeEvent {
    const { card, owner } = ctx.source;
    const previous = this.relatedPlayedCard(ctx.source, [owner], "previous");
    if (!previous || !isCharacterCard(previous.card)) {
      return this.event("choice", `${card.name}: no previous revealed card to copy.`, this.base(ctx));
    }
    const printed = this.steps(previous.card.onReveal, "card").filter(entry => entry.action !== "copyPreviousOnReveal" && entry.action !== "copyText");
    if (!printed.length) {
      return this.event("choice", `${card.name}: nothing to copy from ${previous.card.name}.`, this.base(ctx));
    }
    const summary = describeSteps(printed, "card", this.config.content?.cards ?? EVALUATION_ALL_CARDS, this.mods).replace(/\.$/, "");
    return this.resolveChained(ctx, printed, () =>
      this.event("choice", `${card.name} copied '${previous.card.name}': ${summary}`, this.base(ctx)));
  }

  /** Move a card by the step's direction: random Node (default), forced left/right, or the source's owner picks left or right. */
  private moveByDir(ctx: EffectContext, step: EffectStep, target: Deployment): RuntimeEvent {
    const source = ctx.source;
    if (step.moveDir === "left" || step.moveDir === "right") return this.movePlacementDirected(source, target, step.moveDir);
    if (step.moveDir === "either") return this.chooseLeftOrRight(source, target);
    return this.movePlacementRandom(source, target, ctx.scope === "card" || ctx.scope === "circuit" ? "card" : "location");
  }

  private chooseLeftOrRight(source: Deployment, target: Deployment): RuntimeEvent {
    const destinations = this.moveDestinations(target);
    const sides = (["left", "right"] as const).filter(dir => destinations.includes(dir === "left" ? target.node - 1 : target.node + 1));
    if (sides.length < 2) return this.movePlacementDirected(source, target, sides[0] ?? "left");
    const mover = target.owner;
    const power = this.livePower(target.card);
    return this.requestChoice(source, `${source.card.name}: move ${target.card.name} left or right?`, sides.map(dir => {
      const node = dir === "left" ? target.node - 1 : target.node + 1;
      return { id: dir, label: `${dir === "left" ? "Left" : "Right"} (Node ${node + 1})`, node, resolve: () => this.movePlacement(source, node, target) };
    }), undefined, undefined, undefined, undefined, () => {
      const [left, right] = [target.node - 1, target.node + 1].map(node => this.aiNodeContestScore(mover, node, power));
      return [right > left ? "right" : "left"];
    });
  }

  /** Forced adjacent move; blocked destinations nudge in place with a Can’t move cue. */
  private movePlacementDirected(source: Deployment, target: Deployment, dir: "left" | "right"): RuntimeEvent {
    const from = target.node;
    const destination = dir === "left" ? from - 1 : from + 1;
    if (!this.moveDestinations(target).includes(destination)) {
      return this.event("move", `${source === target ? target.card.name : `${source.card.name}: ${target.card.name}`} Can’t move ${dir}.`, {
        node: from, owner: source.owner, cardId: source.card.id,
        targetCardId: target.card.id, targetOwner: target.owner, sourceNode: from, targetNode: destination,
        source: "card", sourceName: source.card.name, amount: 0,
      });
    }
    return this.movePlacement(source, destination, target);
  }

  private movePlacement(source: Deployment, destination: number, target: Deployment, planning = false): RuntimeEvent {
    const from = target.node;
    if (!this.moveDestinations(target).includes(destination)) throw new Error("Destination Node is unavailable.");
    const cards = this.state.nodes[from].cards[target.owner];
    if (!cards.includes(target)) throw new Error("Selected card is no longer deployed.");
    cards.splice(cards.indexOf(target), 1);
    target.node = destination;
    this.state.nodes[destination].cards[target.owner].push(target);
    this.state.movedTotal++;
    if (!source.card.id.startsWith("location:")) this.state.players[source.owner].moved++;
    this.recalculate();
    const react = () => {
      if (target.revealed) {
        this.queueLocationConditionCheck(from, destination);
        this.queueLocationEvent("cardLeft", from, target.owner, target.card);
        this.queueLocationEvent("cardMovedHere", destination, target.owner, target.card);
      }
      const mover = source.node >= 0 && this.state.nodes[source.node]?.cards[source.owner].includes(source) ? source : undefined;
      const placements = { sourcePlacement: target, ...(mover && mover !== target ? { fallbackPlacement: mover } : {}) };
      this.emitCardTriggers("cardMoved", { actor: source.owner, node: destination, card: target.card, ...placements });
      this.emitCardTriggers("cardMovedHere", { actor: source.owner, node: destination, card: target.card, ...placements });
    };
    if (planning && this.state.phase === "runtime") {
      this.deferredMoves[source.owner].push(() => {
        if (target.node === destination && this.state.nodes[destination]?.cards[target.owner].includes(target)) react();
      });
    } else react();
    return this.event("move", `${source === target ? target.card.name : `${source.card.name}: ${target.card.name}`} moves from Node ${from + 1} to Node ${destination + 1}.`, {
      node: source.node >= 0 ? source.node : undefined, owner: source.owner, cardId: source.card.id,
      targetCardId: target.card.id, targetOwner: target.owner, sourceNode: from, targetNode: destination,
      source: "card", sourceName: source.card.name,
    });
  }

  private removePlacement(source: Deployment, target: Deployment, zone: "destroyed" | "trash"): RuntimeEvent {
    const detail = {
      node: source.node >= 0 ? source.node : undefined, owner: source.owner, cardId: source.card.id,
      targetCardId: target.card.id, targetOwner: target.owner, source: "card" as const, sourceName: source.card.name,
      sourceNode: source.node >= 0 ? source.node : undefined, targetNode: target.node,
    };
    const lane = this.state.nodes[target.node]?.cards[target.owner];
    const index = lane ? lane.indexOf(target) : -1;
    if (index < 0) return this.event("trash", `${source.card.name}: No target.`, { ...detail, amount: 0 });
    const wasRevealed = target.revealed;
    const atNode = target.node;
    const victim = target.owner;
    const victimCard = target.card;
    lane!.splice(index, 1);
    this.stripModifiers(target.card);
    const kept = this.retire(target.card, target.owner, zone);
    this.recalculate();
    this.refreshScores();
    if (wasRevealed) this.queueLocationConditionCheck(atNode);
    if (zone === "destroyed") {
      if (wasRevealed) this.queueLocationEvent("cardDestroyed", atNode, victim, victimCard);
      this.emitCardTriggers("anyCardDestroyed", { actor: source.owner, victim, card: victimCard, node: atNode, sourcePlacement: this.triggerSource(source).triggerPlacement });
    } else {
      this.emitCardTriggers("cardTrashedThisCycle", { actor: source.owner, victim, card: victimCard, node: atNode, sourcePlacement: this.triggerSource(source).triggerPlacement });
      if (wasRevealed) this.emitCardTriggers("cardTrashedHere", { actor: source.owner, victim, card: victimCard, node: atNode, sourcePlacement: this.triggerSource(source).triggerPlacement });
    }
    this.queueDeathrattle(target, zone, wasRevealed);
    const verb = zone === "destroyed" ? "destroys" as const : "trashes" as const;
    return this.event("trash", this.retireVerb(verb, source.card.name, target.card.name, kept), {
      ...detail, target: zone, amount: 1,
    });
  }

  /** Heal raises a weakened card toward printed Power and never above it; with no amount
      (Restore) every lasting change, boosts included, is cleared. Returns the Power shift. */
  private healCardPower(card: Card, amount?: number): number {
    const before = card.powerDelta ?? 0;
    const after = amount === undefined ? 0 : before < 0 ? Math.min(0, before + Math.max(0, amount)) : before;
    this.applyPowerDelta(card, after);
    return after - before;
  }

  private modifyPlacementPower(source: Deployment, target: Deployment, amount: number, steal = false): RuntimeEvent {
    if (!this.state.nodes[target.node].cards[target.owner].includes(target) || !target.revealed || this.collapseResolvedNodes.has(target.node)) throw new Error("Selected card is no longer a legal Power target.");
    const delta = this.scaledPowerChange(target.node, amount, target);
    const before = this.cardPower(target, false);
    const after = Math.max(cardPowerFloor(target.card), before + delta);
    this.applyPowerDelta(target.card, after - this.printedPower(target.card));
    /* A steal moves Power rather than destroying it, so the source card gains whatever the
       target actually lost — which is less than asked for when the target was nearly empty. */
    if (steal && before > after && this.state.nodes[source.node]?.cards[source.owner].includes(source)) {
      this.applyPowerDelta(source.card, (source.card.powerDelta ?? 0) + (before - after));
    }
    this.recalculate();
    if (target.revealed) this.queueLocationConditionCheck(target.node);
    return this.event("power", `${source.card.name}: ${target.card.name} Power ${before} → ${after}.${steal && before > after ? ` ${source.card.name} steals ${before - after}.` : ""}`, {
      node: source.node >= 0 ? source.node : undefined, owner: source.owner, cardId: source.card.id,
      targetCardId: target.card.id, targetOwner: target.owner, source: "card", sourceName: source.card.name,
      amount: after - before, before, after, sourceNode: source.node >= 0 ? source.node : undefined, targetNode: target.node,
    });
  }

  /** Runs the steps in order through the queue, returning the first step's event. */
  private runSteps(steps: (() => RuntimeEvent)[]): RuntimeEvent {
    const [first, ...rest] = steps;
    this.queue.unshift(...rest);
    return first();
  }

  private enqueueCollapse() {
    for (const node of this.playableNodeList()) {
      this.queue.push(() => {
        const location = this.state.nodes[node].location;
        return this.event("location", location ? `${location.name}: ${location.rule}` : "Location resolution: approved content required.", { node, source: "location", sourceName: location?.name, stage: "node-start" });
      });
      this.queue.push(() => {
        const callbacks: (() => RuntimeEvent)[] = [];
        this.collapseStartedNodes.add(node);
        const cards = this.state.nodes[node].cards.flat().filter(placement => placement.revealed && !this.collapseEffectCards.has(placement.card.id)).sort((a, b) => a.order - b.order);
        cards.forEach(placement => this.collapseEffectCards.add(placement.card.id));
        for (const placement of cards) {
          const ctx = this.cardContext(placement);
          for (const effect of this.hookEffects(placement.card, 'onCollapse')) callbacks.push(() => this.resolveStep(ctx, effect));
        }
        this.queue.unshift(...callbacks);
        return this.event("collapse", callbacks.length ? "Card onCollapse effects resolve." : "No card onCollapse effects at this Node.", { node });
      });
      this.queue.push(() => {
        this.recalculate();
        const winner = this.state.nodes[node].winner;
        return this.event("power", winner === null ? "Node tied." : `${this.say(winner, "You control", "controls")} this Node.`, { node, ...(winner !== null ? { owner: winner } : {}) });
      });
      this.queue.push(() => this.fireNodeOutcomeIfs(node));
      this.queue.push(() => {
        const location = this.state.nodes[node].location;
        const winner = this.state.nodes[node].winner;
        const events: (() => RuntimeEvent)[] = [];
        const nodeVP = this.config.nodeWinVP ?? 0;
        const powers = this.state.nodes[node].powers;
        // Control bonus: only a clear Power lead scores; tied Nodes award nothing.
        if (winner !== null) {
          const winPower = powers[winner];
          const control = nodeVP > 0 ? nodeVP : 0;
          const parts: string[] = [];
          if (control > 0) parts.push(`+${control} for control`);
          // Highest matching tier only — thresholds do not stack (e.g. >10→1VP or >15→2VP).
          let bestTier: { exceedsPower: number; vp: number } | null = null;
          for (const tier of this.config.nodePowerVPTiers ?? []) {
            if (winPower > tier.exceedsPower && tier.vp > 0
              && (!bestTier || tier.exceedsPower > bestTier.exceedsPower)) {
              bestTier = tier;
            }
          }
          const powerBonus = bestTier?.vp ?? 0;
          if (bestTier) parts.push(`+${bestTier.vp} for Power over ${bestTier.exceedsPower}`);
          const awarded = control + powerBonus;
          if (awarded > 0) {
            const detail = parts.join(", ");
            const powerExceeds = bestTier?.exceedsPower ?? null;
            events.push(() => {
              const credited = this.state.players[winner];
              this.refreshScores();
              const before = credited.totalVP;
              credited.rewardVP += awarded;
              // Control stays under Locations; power tiers under Achievements (circuitVP).
              this.rewardSources[winner].location += control;
              this.rewardSources[winner].circuit += powerBonus;
              if (powerBonus > 0 && powerExceeds !== null) {
                this.thresholdVP[winner].power[powerExceeds] = (this.thresholdVP[winner].power[powerExceeds] ?? 0) + powerBonus;
              }
              this.refreshScores();
              return this.event("vp", `${this.say(winner, "You earn", "earns")} +${awarded} VP for Node ${node + 1}${detail ? ` (${detail})` : ""}.`, {
                node, owner: winner, targetOwner: winner, target: "vp", amount: awarded, before, after: credited.totalVP,
                source: "location", sourceName: location?.name ?? `Node ${node + 1}`,
              });
            });
          }
        }
        if (location) {
          const ctx = this.locationContext(node);
          for (const step of this.locationSteps(location, "effects")) events.push(() => this.resolveStep(ctx, step));
        }
        events.push(() => {
          this.collapseResolvedNodes.add(node);
          const cleared = this.state.nodes[node].holograms.length;
          this.state.nodes[node].holograms = [];
          if (cleared) this.recalculate();
          if (this.state.players.some(player => player.servers.primary === 0 && player.servers.backup === 0)) return {...this.gameOver(`Both Servers destroyed during Node ${node + 1}.`),node,stage:"node-close"};
          return this.event("reward", location?.effects ? `${location.name} resolved.` : "Location Reward unresolved: approved content required.", { node, source: "location", sourceName: location?.name, stage: "node-close" });
        });
        this.queue.unshift(...events);
        return this.event("reward", location?.effects ? `${location.name}: ${winner === null ? "tied Node" : `${this.whose(winner, 0, "opponent")} reward`}.` : "Location Reward requires approved content.", { node, source: "location", sourceName: location?.name, stage: "node-award" });
      });
    }
    this.queue.push(() => {
      const callbacks: (() => RuntimeEvent)[] = [];
      const entries = this.state.players.flatMap(player => player.bank).sort((a, b) => a.order - b.order);
      this.bankResolvedCycle = this.state.cycle;
      for (const entry of entries) {
        const ctx = this.cardContext({ card: entry.card, owner: entry.owner, node: -1, order: entry.order, revealed: true });
        for (const effect of this.hookEffects(entry.card, 'onCollapse')) callbacks.push(() => this.resolveStep(ctx, effect));
      }
      if (!entries.length) return this.event("collapse", "No Duration cards in the Effect Bank after Node 5.");
      callbacks.push(() => this.state.players.some(player => player.servers.primary === 0 && player.servers.backup === 0) ? this.gameOver("Both Servers destroyed during Effect Bank resolution.") : this.event("bank", "Effect Bank resolution complete."));
      this.queue.unshift(...callbacks);
      return this.event("collapse", "Effect Bank resolves after Node 5, oldest first.");
    });
    this.queue.push(() => {
      // Weight lottery still picks a "particle" Node for ControlledWeight visualization.
      // Locations tied → both seats share a normal Circuit Reward (trailing catch-up is excluded
      // from the draw). Location counts differ → leader eligibility, or awardTrailing → VP trailer
      // (projected VP includes unfinished Server damage and strict end-game award leads).
      const liveWeights = this.state.weights.map((weight, node) => this.playableNodeList().includes(node) ? weight : 0);
      this.state.selectedNode = liveWeights.some(weight => weight > 0)
        ? selectCircuitNode(liveWeights, this.config.random)
        : null;
      const particle = this.state.selectedNode !== null ? ` Particle on N${this.state.selectedNode + 1}.` : "";
      const particleDetail = this.state.selectedNode !== null ? { node: this.state.selectedNode } : {};
      if (this.config.noCircuitRewards === true) {
        this.state.circuitEligible = [];
        this.state.circuitReward = { definition: null, claimed: [] };
        if (this.telemetry) { this.telemetry.circuitId = null; this.telemetry.circuitName = null; }
        return this.event("circuit", `Circuit Rewards are off this session.${particle}`, {
          source: "circuit", ...particleDetail,
        });
      }
      const wins = this.locationWins();
      const locationsTied = wins[0] === wins[1];
      const pool = this.config.content?.circuitRewards ?? EVALUATION_CIRCUIT_REWARDS;
      // Catch-up rewards stay out of the pool until Cycle 8 (and whenever Trailing rewards is off).
      const trailingInPool = this.config.noTrailingRewards !== true && this.state.cycle >= TRAILING_REWARDS_FROM_CYCLE;
      const nonTrailing = pool.filter(reward => !reward.awardTrailing);
      const withTrailing = trailingInPool ? pool : nonTrailing;
      // On a Locations tie, only share normal rewards. Fall back to trailing only if every remaining
      // reward is trailing and catch-up is allowed (still share both seats — never apply catch-up on a tie).
      const rewards = locationsTied
        ? (nonTrailing.length ? nonTrailing : withTrailing)
        : (withTrailing.length ? withTrailing : nonTrailing);
      const definition = rewards.length && this.config.evaluationContent
        ? structuredClone(rewards[Math.floor(this.config.random() * rewards.length)])
        : null;
      this.refreshScores();
      const [me, them] = this.state.players;
      const endGameBonus = projectedEndGameAwardVP(this.endGameStandings({ includeCurrentCycle: true }));
      const winner = locationsTied
        ? null
        : definition?.awardTrailing
          ? trailingPlayer(
            [
              { vp: me.totalVP + endGameBonus[0], servers: me.servers },
              { vp: them.totalVP + endGameBonus[1], servers: them.servers },
            ],
            this.config.serverVP ?? defaultServerVP,
            this.config.serverPower ?? serverMaximums,
          )
          : nodeWinner(wins);
      this.state.circuitEligible = winner === null ? [0, 1] : [winner];
      this.state.circuitReward = { definition, claimed: [] };
      for (const node of this.state.nodes) if (node.winner !== null) {
        for (const placement of node.cards[node.winner]) if (placement.revealed) this.telemetry.noteNodeWin(placement.card.id, node.winner);
      }
      if (this.telemetry) { this.telemetry.circuitId = definition?.id ?? null; this.telemetry.circuitName = definition?.name ?? null; }
      const visibleName = this.circuitNamePublic() ? definition?.name : undefined;
      const basis = locationsTied
        ? `Locations won ${wins[0]}–${wins[1]} (tied). Both players are eligible`
        : definition?.awardTrailing
          ? `Locations won ${wins[0]}–${wins[1]}, but this reward goes to the trailing player (VP, Server damage dealt, and end-game award leads). ${winner === null ? "Neither trails, so both players are eligible" : `${this.say(winner, "You trail and are", "trails and is")} eligible`}`
          : `Locations won ${wins[0]}–${wins[1]}. ${winner === null ? "Both players are eligible" : winner === 0 ? "You are eligible" : "Opponent is eligible"}`;
      return this.event("circuit", `${basis}${definition ? visibleName ? ` for ${visibleName}.` : " for a private Circuit Reward." : "; reward content unresolved."}${particle}`, { source: "circuit", sourceName: visibleName, ...particleDetail });
    });
    this.queue.push(() => {
      this.nextRevealTriggers = [];
      // Evolve after play while cards are still on the board / in Bank, then optional reset-after-cycle.
      const evolved=this.applyPendingEvolutions();
      const resetIds=this.restoreMorphOrigins();
      this.state.players.forEach((player, owner) => {
        player.discard.push(...player.hand.filter(card => card.type !== "Crypto"));
        player.hand = player.hand.filter(card => card.type === "Crypto");
        const placements = this.state.nodes.flatMap(node => node.cards[owner]).sort((a, b) => a.order - b.order);
        for (const placement of placements) {
          if (this.isRuntimeCard(placement.card)) this.retire(placement.card, owner as PlayerId, "discard");
          else if (!placement.revealed) player.destroyed.push(placement.card);
          else if (this.expiredOnBoard.has(placement.card.id)) player.discard.push(placement.card);
          else if (placement.card.duration || this.runtimeTimers.has(placement.card.id)) {
            const host = this.bankHostFor(owner as PlayerId, placement.card);
            const hostBank = this.state.players[host].bank;
            if (hostBank.length < 4) hostBank.push(this.makeBankEntry(placement));
            else player.discard.push(placement.card);
          }
          else player.discard.push(placement.card);
        }
        this.state.nodes.forEach(node => { node.cards[owner] = []; });
        const expired = player.bank.filter(entry => entry.expiresCycle !== undefined && entry.expiresCycle <= this.state.cycle);
        for (const entry of expired) {
          if (this.isRuntimeCard(entry.card)) this.retire(entry.card, entry.owner, "discard");
          else this.state.players[entry.owner].discard.push(entry.card);
        }
        player.bank = player.bank.filter(entry => !expired.includes(entry));
      });
      this.expiredOnBoard.clear();
      // Build this queue now, after all Location draws and cleanup. Capturing the
      // hand while initially constructing Collapse would omit Signal tower draws.
      this.enqueueDraftTransition();
      const evolveNote=evolved.length?` ${evolved.length} card${evolved.length===1?'':'s'} evolved.`:'';
      const resetNote=resetIds.length?` Morphs reset to original form (${resetIds.length}).`:'';
      return this.event("collapse", `End of Cycle. Deployed cards and remaining non-Crypto hand enter Discard.${evolveNote}${resetNote}`);
    });
  }

  private enqueueDraftTransition() {
    this.state.players.forEach((player, owner) => {
      for (const card of player.hand) {
        if (card.type !== "Crypto") continue;
        const payouts = card.cryptoValue !== undefined ? [card.cryptoValue] : (starterEffects[card.name] ?? []).filter(effect => effect.action === "gainCrypto").map(effect => effect.amount ?? 0);
        for (const amount of payouts) {
          this.queue.push(() => {
            const before = player.wallet;
            player.wallet += amount;
            return this.event("crypto", `${card.name} auto-resolves: +${amount} Crypto for Draft.`, { owner: owner as PlayerId, targetOwner: owner as PlayerId, cardId: card.id, source: "card", sourceName: card.name, target: "wallet", amount, before, after: player.wallet });
          });
        }
      }
    });
    this.queue.push(() => this.enterDraft());
  }

  private enterDraft(): RuntimeEvent {
    this.state.players.forEach(player => {
      player.discard.push(...player.hand);
      player.hand = [];
    });
    // Retain resolved Node Power during Draft as a result record; nextCycle resets it.
    this.state.circuitLocations = this.locationWins();
    this.state.phase = "draft";
    this.refreshScores();
    const [local, opponent] = this.state.players;
    const particleNode = this.state.selectedNode;
    this.raceLog.push({ cycle: this.state.cycle, servers: [{ ...local.servers }, { ...opponent.servers }], vp: [local.totalVP, opponent.totalVP] });
    this.cycleRecords.push({
      cycle: this.state.cycle,
      vp: [local.totalVP, opponent.totalVP],
      servers: [local.servers.primary + local.servers.backup, opponent.servers.primary + opponent.servers.backup],
      wallet: [local.wallet, opponent.wallet],
      locationsWon: [...this.state.circuitLocations],
      locations: this.state.nodes.filter(node => node.location).map(node => ({ id: node.location!.id, name: node.location!.name, winner: node.winner })),
      circuit: this.state.circuitReward.definition ? { rewardId: this.state.circuitReward.definition.id, name: this.state.circuitReward.definition.name, eligible: [...this.state.circuitEligible], claimed: [] } : null,
      particleNode,
      particleWinner: particleNode !== null ? this.state.nodes[particleNode].winner : null,
      deckSize: [local, opponent].map(player => player.draw.length + player.hand.length + player.discard.length + player.bank.length) as [number, number],
    });
    const draftSeconds = this.config.draftSeconds === undefined ? 90 : this.config.draftSeconds;
    this.state.draftEndsAt = draftSeconds && draftSeconds > 0 ? this.now() + draftSeconds * 1000 : null;
    this.state.draftEnded = false;
    this.state.draftReady = [0, 1].map(seat => !this.config.strategicMarket && this.aiSeats.includes(seat as PlayerId)) as [boolean, boolean];
    this.botDraftAt = [0, 0];
    if (this.config.strategicMarket) {
      const identity = (pile: MarketPile) => pile.card.definitionId ?? pile.card.id;
      const persistent = this.state.market.filter(pile => !pile.rotating);
      const avoid = new Set(this.recentDraftOffers.flat());
      const rotating = draftOffer(
        this.config.draftRandom ?? this.config.random,
        this.config.content,
        new Set(persistent.map(identity)),
        avoid,
        this.state.cycle,
        this.config.tenCardDraft ? draftSlots(true) : undefined,
      );
      this.recentDraftOffers = [...this.recentDraftOffers, rotating.map(identity)].slice(-DRAFT_AVOID_ROUNDS);
      this.state.market = [...rotating, ...persistent];
    }
    const record = this.cycleRecords[this.cycleRecords.length - 1];
    if (record) record.market = this.state.market.map(pile => ({ id: pile.card.definitionId ?? pile.card.id, name: pile.card.name, category: pile.category, cost: Math.max(0, pile.card.cost), stock: pile.remaining ? [pile.remaining[0], pile.remaining[1]] : [pile.supply, pile.supply] }));
    if (this.config.noCircuitRewards !== true) {
      for (const seat of this.aiSeats) if (this.state.circuitReward.definition && this.state.circuitEligible.includes(seat)) this.queue.push(() => this.applyCircuitClaim(seat));
    }
    return this.event("draft", "Draft begins. Held Crypto resolves into Wallet; hand and deployed cards enter Discard.");
  }

  step(): { event: RuntimeEvent; view: SessionView } | null {
    if (this.state.choice) return null;
    const next = this.queue.shift();
    if (!next) return null;
    const event = next();
    return { event, view: this.view() };
  }

  /** `step()` without building a view, for headless callers (self-play, engine forks) that never read it. */
  advance(): RuntimeEvent | null {
    if (this.state.choice) return null;
    const next = this.queue.shift();
    return next ? next() : null;
  }

  claimCircuitReward(owner: PlayerId = 0, now = this.now()): RuntimeEvent {
    if (this.config.noCircuitRewards === true) throw new Error("Circuit Rewards are off this session.");
    if(this.state.phase==="draft"&&this.state.circuitReward.claimed.includes(owner))throw new Error("This player already claimed the Circuit Reward.");
    if (this.state.phase !== "draft" || this.queue.length || this.state.draftEnded || this.state.draftReady[owner]) throw new Error("Circuit claims require an active Draft.");
    if (this.state.draftEndsAt !== null && now > this.state.draftEndsAt) throw new Error("Draft deadline has passed.");
    return this.applyCircuitClaim(owner);
  }

  private applyCircuitClaim(owner: PlayerId): RuntimeEvent {
    if (this.config.noCircuitRewards === true) throw new Error("Circuit Rewards are off this session.");
    const slot = this.state.circuitReward;
    if (!slot.definition) throw new Error("No Circuit Reward is available.");
    if (!this.state.circuitEligible.includes(owner)) throw new Error("This player is not eligible for the Circuit Reward.");
    if (slot.claimed.includes(owner)) throw new Error("This player already claimed the Circuit Reward.");
    const effects=this.steps(slot.definition.effects??[slot.definition.effect],"circuit");
    if(!effects.length)throw new Error("Circuit Reward has no effect recipes.");
    slot.claimed.push(owner);
    const record = this.cycleRecords[this.cycleRecords.length - 1];
    if (record?.cycle === this.state.cycle && record.circuit) record.circuit.claimed.push(owner);
    if (this.aiSeats.includes(owner)) this.recordDecision({ kind: "circuit", cycle: this.state.cycle, owner, rewardId: slot.definition.id, name: slot.definition.name });
    const name = this.circuitNamePublic() ? slot.definition.name : "a private Circuit Reward";
    this.queue.unshift(...effects.slice(1).map(effect=>()=>this.resolveCircuitEffect(owner,name,effect)));
    return this.resolveCircuitEffect(owner,name,effects[0]);
  }

  buy(pileId: string, now = this.now(), owner: PlayerId = 0): RuntimeEvent {
    if (this.state.phase !== "draft" || this.queue.length || this.state.draftEnded || this.state.draftReady[owner]) throw new Error("Purchases require an active Draft.");
    if (this.state.draftEndsAt !== null && now > this.state.draftEndsAt) throw new Error("Draft deadline has passed.");
    const pile = this.state.market.find(item => item.id === pileId);
    if (!pile || (pile.remaining ? pile.remaining[owner] : pile.supply) <= 0) throw new Error("Pile is unavailable.");
    const player = this.state.players[owner];
    const cost = Math.max(0, pile.card.cost);
    if (player.wallet < cost) throw new Error("Insufficient Wallet.");
    if (!this.aiSeats.includes(owner)) this.recordDecision({
      kind: "human-draft", cycle: this.state.cycle, owner, wallet: player.wallet, bought: pile.card.name,
      definitionId: pile.card.definitionId ?? pile.card.id, cost, offers: this.draftOffersFor(owner),
      affordable: this.state.market.filter(item => (item.remaining ? item.remaining[owner] : item.supply) > 0 && Math.max(0, item.card.cost) <= player.wallet)
        .map(item => ({ id: item.card.definitionId ?? item.card.id, name: item.card.name, cost: Math.max(0, item.card.cost) })),
    });
    player.wallet -= cost;
    pile.supply--;
    if (pile.remaining) pile.remaining[owner]--;
    const card = { ...pile.card, id: `${owner}:acquired-${++this.acquired}` };
    const toDrawTop = !!this.config.draftToDrawTop;
    if (toDrawTop) player.draw.unshift(card);
    else player.discard.push(card);
    this.telemetry.noteCard(card.id, { definitionId: card.definitionId ?? card.id, name: card.name, cost, type: card.type, ...(card.cardClass ? { cardClass: card.cardClass } : {}) });
    this.telemetry.notePurchase({
      instanceId: card.id, definitionId: card.definitionId ?? card.id, name: card.name, cost, type: card.type,
      ...(card.cardClass ? { cardClass: card.cardClass } : {}), owner, destination: toDrawTop ? "drawTop" : "discard",
    });
    this.purchases.push({
      cycle: this.state.cycle, owner, instanceId: card.id, definitionId: pile.card.definitionId ?? pile.card.id, name: pile.card.name, category: pile.category, cost,
      vp: cardVP(pile.card),
    });
    this.refreshScores();
    const where = toDrawTop ? "on top of the deck" : "to Discard";
    return this.event("purchase", `${this.say(owner, "You acquire", "acquires")} ${pile.card.name} ${where} for ${cost} Crypto.`, { owner, targetOwner: owner, cardId: card.id, definitionId: card.definitionId, target: "wallet", amount: cost, before: player.wallet + cost, after: player.wallet });
  }

  endDraft(owner: PlayerId = 0): RuntimeEvent {
    if (this.state.phase !== "draft" || this.queue.length) throw new Error("Draft is not active.");
    if (!this.aiSeats.includes(owner)) this.recordDecision({
      kind: "human-draft-end", cycle: this.state.cycle, owner, walletLeft: this.state.players[owner].wallet,
      reason: "pass", offers: this.draftOffersFor(owner),
    });
    this.state.draftReady[owner] = true;
    // Without a strategic market the AI seats have nothing to draft and are ready at once.
    if (!this.config.strategicMarket) for (const seat of this.aiSeats) this.state.draftReady[seat] = true;
    this.state.draftEnded = this.state.draftReady.every(Boolean);
    return this.event("draft", this.state.draftEnded ? "Both players ended Draft." : `${this.say(owner, "You ended", "ended")} Draft.`, { owner });
  }

  undoEndDraft(owner: PlayerId = 0, now = this.now()): RuntimeEvent {
    if (this.state.phase !== "draft" || !this.state.draftReady[owner] || this.state.draftReady[1 - owner] || this.state.draftEndsAt === null || now >= this.state.draftEndsAt) throw new Error("Draft readiness can no longer be undone.");
    this.state.draftReady[owner] = false; this.state.draftEnded = false;
    this.recordDecision({ kind: "human-undo", cycle: this.state.cycle, turn: this.state.turn, owner, scope: "draft" });
    return this.event("draft", `${this.say(owner, "You resume", "resumes")} Draft.`, { owner });
  }

  /** Pushes the Draft deadline back by `ms`, for a table that paused while a seat reconnected. */
  extendDraft(ms: number): void {
    if (this.state.phase !== "draft" || this.state.draftEndsAt === null || ms <= 0) return;
    this.state.draftEndsAt += ms;
  }

  expireDraft(now = this.now()): RuntimeEvent | null {
    if (this.state.phase !== "draft" || this.state.draftEnded || this.queue.length || this.state.draftEndsAt === null || now < this.state.draftEndsAt || this.state.choice) return null;
    for (const owner of [0, 1] as PlayerId[]) if (!this.aiSeats.includes(owner) && !this.state.draftReady[owner]) this.recordDecision({
      kind: "human-draft-end", cycle: this.state.cycle, owner, walletLeft: this.state.players[owner].wallet,
      reason: "timeout", offers: this.draftOffersFor(owner),
    });
    this.state.draftReady = [true, true]; this.state.draftEnded = true;
    return this.event("draft", "Draft time expired. Both players are ready for the next Cycle.");
  }

  opponentDraftStep(now = this.now(), owner: PlayerId = 1): RuntimeEvent | null {
    if (!this.config.strategicMarket || this.state.phase !== "draft" || this.queue.length || this.state.choice || this.state.draftReady[owner] || now < this.botDraftAt[owner]) return null;
    const expired = this.expireDraft(now); if (expired) return expired;
    this.botDraftAt[owner] = now + 1400;
    this.updatePivot(owner);
    const player = this.state.players[owner];
    const stock = (pile: MarketPile) => pile.remaining ? pile.remaining[owner] : pile.supply;
    const affordable = this.state.market.filter(pile => stock(pile) > 0 && pile.card.cost <= player.wallet);
    const opponentBoughtIds = this.purchases
      .filter(purchase => purchase.cycle === this.state.cycle && purchase.owner === ((1 - owner) as PlayerId))
      .map(purchase => purchase.definitionId);
    const strategy = this.strategyOf(owner), context = this.observedStrategyContext(owner, { opponentBoughtIds }), phase = strategyPhase(strategy, this.state.cycle);
    // Re-plan every purchase: the best affordable set changes as the wallet and deck change.
    const plan = (blind(this.knobsOf(owner), "spendWallet") ? planDraft : greedyDraft)(affordable.map(pile => ({ id: pile.id, card: pile.card, available: stock(pile) })), player.wallet, strategy, context);
    if (!plan.length) {
      this.recordDecision({ kind: "draft-end", cycle: this.state.cycle, owner, walletLeft: player.wallet, phase });
      return this.endDraft(owner);
    }
    const plannedPiles = plan.map(id => this.state.market.find(pile => pile.id === id)).filter((pile): pile is MarketPile => !!pile);
    const draftChoice = this.pickFor(owner)(plannedPiles.map(pile => draftScore(pile.card, strategy, context)));
    const ready = plan[draftChoice] ?? plan[0];
    const pileName = (id: string) => this.state.market.find(pile => pile.id === id)?.card.name ?? id;
    const bought = this.state.market.find(pile => pile.id === ready)!;
    const scored = affordable.map(pile => ({ pile, score: draftScore(pile.card, strategy, context) }));
    const alternatives = scored.map(({ pile, score }) => ({ name: pile.card.name, cost: pile.card.cost, score }))
      .filter(entry => Number.isFinite(entry.score)).sort((a, b) => b.score - a.score).slice(0, 5)
      .map(entry => ({ ...entry, score: Math.round(entry.score * 100) / 100 }));
    const offered = scored.map(({ pile, score }) => ({ id: pile.card.definitionId ?? pile.card.id, score: Number.isFinite(score) ? Math.round(score * 100) / 100 : null }));
    this.recordDecision({ kind: "draft", cycle: this.state.cycle, owner, wallet: player.wallet, phase, bought: bought.card.name, cost: bought.card.cost, plan: plan.map(pileName), alternatives, offered });
    return this.buy(ready, now, owner);
  }

  /** End-of-Collapse records, one per finished Cycle. */
  cycleHistory(): CycleRecord[] { return structuredClone(this.cycleRecords); }

  matchReport(): MatchReport {
    this.refreshScores();
    const counts = (owner: PlayerId) => this.activeCards(owner).reduce<Record<string, number>>((tally, card) => {
      const id = card.definitionId ?? card.id.replace(/^[01]:/, "");
      tally[id] = (tally[id] ?? 0) + 1;
      return tally;
    }, {});
    const [local, opponent] = this.state.players;
    const marketVp = (owner: PlayerId) => this.purchases.filter(item => item.owner === owner).reduce((total, item) => total + (item.vp ?? 0), 0);
    return {
      strategyVersion: this.strategy.version, strategyExperiment: this.config.strategyExperiment ?? null, cycle: this.state.cycle, phase: this.state.phase,
      winner: this.state.winner, endedReason: this.state.endedReason,
      serverPower: { ...(this.config.serverPower ?? serverMaximums) }, lastCycle: this.config.lastCycle ?? DEFAULT_LAST_CYCLE,
      finalVP: [local.totalVP, opponent.totalVP],
      servers: [local.servers.primary + local.servers.backup, opponent.servers.primary + opponent.servers.backup],
      finalScore: [this.scoreBreakdown(0), this.scoreBreakdown(1)],
      marketVp: [marketVp(0), marketVp(1)],
      purchases: structuredClone(this.purchases), cycles: structuredClone(this.cycleRecords),
      decks: [counts(0), counts(1)],
      aiSeats: [...this.aiSeats],
      telemetry: structuredClone(this.telemetry.data),
      decisions: structuredClone(this.decisions),
    };
  }

  nextCycle(): RuntimeEvent {
    if (this.state.phase !== "draft" || !this.state.draftEnded || this.queue.length || this.state.choice) throw new Error("End Draft and finish resolution before advancing.");
    const lastCycle = this.config.lastCycle ?? DEFAULT_LAST_CYCLE;
    if (this.state.cycle >= lastCycle) return this.gameOver(`Cycle ${lastCycle} final Draft complete.`);
    this.expireRuntimeTimers();
    this.state.cycle++;
    this.state.turn = 1;
    // Cycle-window matching scopes to the new cycle; keep the full reveal log for game / location hacks.
    this.relocatedThisTurn.forEach(set => set.clear());
    this.relocatedThisCycle.forEach(set => set.clear());
    this.deferredMoves = [[], []];
    this.armedActivates = [];
    this.collectingActivateChoices = false;
    this.ongoingSilence = [];
    this.state.selectedNode = null;
    this.state.circuitEligible = [];
    this.state.circuitReward = { definition: null, claimed: [] };
    this.state.circuitLocations = null;
    this.randomizeBoard();
    this.setupEvaluationLocations();
    this.state.draftEndsAt = null;
    this.state.draftEnded = false;
    this.state.draftReady = [false, false];
    this.state.turnReady = [false, false];
    this.planningSnapshot = [null, null]; this.planningSteps = [[], []];
    this.state.players.forEach((player, owner) => {
      player.wallet = 0;
      this.drawFor(owner as PlayerId, 5);
    });
    this.state.nodes.forEach(node => { node.cards = [[], []]; node.holograms = []; node.powerModifiers = [0, 0]; node.powers = [0, 0]; node.winner = null; });
    this.collapseStartedNodes.clear(); this.collapseResolvedNodes.clear(); this.collapseEffectCards.clear();
    this.state.phase = this.runtimeTimers.size ? "reveal" : "runtime";
    if(this.runtimeTimers.size){
      this.queue.push(()=>this.enqueueRuntimeSchedule("start",true));
      this.queue.push(()=>{this.state.phase="runtime";return this.event("turn", "Runtime turn 1 planning begins.");});
    }
    return this.event("cycle", `Cycle ${this.state.cycle}. Wallet resets; draw five cards.`);
  }

  concedeForInactivity(owner:PlayerId=0):RuntimeEvent {
    if(this.state.phase!=="runtime"||this.queue.length)throw new Error("Concession is only available at a Runtime decision boundary.");
    return this.resign(owner, "Automatic concession after two consecutive no-input Runtime turns.");
  }

  /** `owner` gives up the game in any phase: the other seat wins whatever the score. Concessions and forfeits use this. */
  resign(owner: PlayerId, reason = `${this.subject(owner)} ${this.config.seatNames || owner !== 0 ? "concedes" : "concede"}.`): RuntimeEvent {
    if (this.state.phase === "gameover") throw new Error("The session has already ended.");
    const bonusNote = this.awardMostCircuitsBonus();
    this.refreshScores();
    this.state.phase = "gameover"; this.state.winner = (1 - owner) as PlayerId;
    this.state.endedReason = bonusNote ? `${reason} ${bonusNote}` : reason;
    this.queue = []; this.state.choice = null; this.choiceResolver = null;
    this.armedActivates = [];
    this.collectingActivateChoices = false;
    return this.event("gameover", this.state.endedReason, { owner });
  }

  /** Evaluation shortcut: scores the session as it stands and ends it, whatever the phase. */
  endSessionNow(): RuntimeEvent {
    if (this.state.phase === "gameover") throw new Error("The session has already ended.");
    return this.gameOver("Session ended early for evaluation.");
  }

  /** Circuit wins from completed Cycles (strict Location lead); ties do not count for either seat. */
  private circuitWinTally(): { wins: [number, number]; ties: number } {
    const wins: [number, number] = [0, 0];
    let ties = 0;
    for (const record of this.cycleRecords) {
      const [a, b] = record.locationsWon;
      if (a > b) wins[0]++;
      else if (b > a) wins[1]++;
      else ties++;
    }
    return { wins, ties };
  }

  /** End-game Most Circuits VP is retired; counters remain for standings / season stats. */
  private awardMostCircuitsBonus(): string | null {
    return null;
  }

  private resolvedEndGameAwards(): EndGameAwards {
    return mergeEndGameAwards(this.config.endGameAwards);
  }

  /**
   * Absolute-seat standings for the live HUD; `view()` reindexes them for the reader.
   * When `includeCurrentCycle` is set (trailing projection), the in-progress Cycle's Location
   * lead counts as a Circuit win that is not yet in `cycleRecords`.
   */
  private endGameStandings(options?: { includeCurrentCycle?: boolean }): EndGameStanding[] {
    const rows: EndGameStanding[] = [];
    const lead = (scores: [number, number]): PlayerId | null =>
      scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1;
    // Stats HUD only — End-game VP is retired (vp always 0).
    {
      const { wins } = this.circuitWinTally();
      const scores: [number, number] = [wins[0], wins[1]];
      if (options?.includeCurrentCycle) {
        const current = this.locationWins();
        if (current[0] > current[1]) scores[0]++;
        else if (current[1] > current[0]) scores[1]++;
      }
      rows.push({
        id: "mostCircuits",
        label: END_GAME_STANDING_LABELS.mostCircuits,
        vp: 0,
        scores,
        leader: lead(scores),
      });
    }
    const data = this.telemetry.data;
    const stats: Record<EndGameAwardId, [number, number]> = {
      mostDestroyed: data.cardsDestroyed,
      mostTrashed: data.cardsTrashed,
      mostPowerRemoved: data.cardPowerDrained,
      mostPowerBoosted: data.powerIncreased,
      mostCryptoBanked: data.cryptoGained,
      mostCryptoStolen: data.cryptoStolenBumped,
      mostServerRepair: data.restoreDone,
      mostDeckAttacks: data.enemyAccesses,
    };
    for (const id of Object.keys(stats) as EndGameAwardId[]) {
      const scores = stats[id];
      rows.push({
        id,
        label: END_GAME_STANDING_LABELS[id],
        vp: 0,
        scores: [scores[0], scores[1]],
        leader: lead(scores),
      });
    }
    return rows;
  }

  /** End-game achievement VP is retired; telemetry still feeds standings and season stats. */
  private awardEndGameAchievements(): string[] {
    return [];
  }

  private gameOver(reason: string): RuntimeEvent {
    this.awardMostCircuitsBonus();
    this.awardEndGameAchievements();
    this.refreshScores();
    this.state.phase = "gameover";
    const [local, opponent] = this.state.players.map(player => player.totalVP);
    this.state.winner = nodeWinner([local, opponent]);
    this.state.endedReason = `${reason} ${local === opponent ? "Tie" : this.say(local > opponent ? 0 : 1, "You win", "wins")}, ${local} to ${opponent} VP.`;
    this.queue = []; this.state.choice = null; this.choiceResolver = null;
    this.armedActivates = [];
    this.collectingActivateChoices = false;
    return this.event("gameover", this.state.endedReason);
  }
}
