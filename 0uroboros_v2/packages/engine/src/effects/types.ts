import type { Card, CardType, LegacyEffect } from '../game';

/** Where an effect list lives; it decides who "you" is and which targets make sense. */
export type Scope = 'card' | 'location' | 'locationPlay' | 'locationCondition' | 'locationEvent' | 'circuit' | 'runtimeHack';

/**
 * Whose cards, zones or Servers a step touches, relative to the effect's controller.
 * `both` acts on each player separately; `any` pools both players into one set of candidates.
 * `winner`/`loser` are the Node's controller and the other player (Location effects);
 * `played`/`other` are the owner of the card that triggered an on-play effect and their opponent.
 * `leastVP` is whichever player has fewer total VP when the effect resolves (Location effects); a tie counts
 * like a tied Location's winner.
 */
export type Who = 'self' | 'opponent' | 'both' | 'any' | 'winner' | 'loser' | 'played' | 'other' | 'leastVP';
export type ServerSlot = 'auto' | 'primary' | 'backup' | 'both';
/** `wallet` is the Crypto cards held in hand; `bankOrWallet` offers both. */
export type ZoneId = 'hand' | 'deck' | 'discard' | 'trash' | 'bank' | 'wallet' | 'bankOrWallet' | 'destroyed';
/**
 * `collection` searches the deck, then Discard, then hand. `handOrDiscard` offers hand and Discard together.
 * `wallet` is the Crypto cards in hand.
 * `deckTop` and `deckBottom` take matching cards in deck order from that end, so pick modes don't apply.
 */
export type CardWhere = 'board' | 'thisNode' | 'hand' | 'wallet' | 'deck' | 'deckTop' | 'deckBottom' | 'discard' | 'handOrDiscard' | 'trash' | 'bank' | 'destroyed' | 'collection';
export const DECK_ENDS: readonly CardWhere[] = ['deckTop', 'deckBottom'];
export type CardClass = NonNullable<Card['cardClass']>;
/** `cardClass` matches any one of the listed classes; older content stores a single class. */
export type CardFilter = {
  cardType?: CardType;
  cardClass?: CardClass | readonly CardClass[];
  definitionId?: string;
  /** Match any of these definition ids (OR). Used by Merge named-card checkboxes. */
  definitionIds?: readonly string[];
  /**
   * Match another copy of the resolving card (same definitionId).
   * OR’d with `definitionId` / `definitionIds` when those are also set.
   */
  this?: boolean;
  /** Leave out the resolving card itself (“other ally cards here”). */
  others?: boolean;
  /** Inclusive printed-cost bounds for changePower / gain recipes. */
  minCost?: number;
  maxCost?: number;
};
export const filterClasses = (filter?: CardFilter): readonly CardClass[] =>
  filter?.cardClass === undefined ? [] : typeof filter.cardClass === 'string' ? [filter.cardClass] : filter.cardClass;
export type Relation = 'self' | 'previous' | 'next' | 'trigger';

export type Target =
  | { type: 'player'; who: Who }
  | { type: 'server'; who: Who; server: ServerSlot }
  | { type: 'zone'; who: Who; zone: ZoneId }
  | { type: 'card'; who: Who; where: CardWhere; relation?: Relation; filter?: CardFilter }
  | { type: 'node'; which: 'this' | 'neighbours' | 'any' };
export type TargetType = Target['type'];

export type PickMode = 'choose' | 'random' | 'all' | 'weakest' | 'strongest' | 'first';
/** How cards are picked from the target's candidates; `chooser` is relative to the controller. */
export type Pick = { mode: PickMode; count?: number; chooser?: 'self' | 'opponent' };

/** Attach a mod: single `modifier`, or pick at random from `modifierPool`. */


export type ActionId =
  | 'draw' | 'gainCrypto' | 'payCrypto' | 'gainVP' | 'gainCard'
  | 'damageServer' | 'repairServer' | 'destroyServer'
  | 'discardCards' | 'trashCards' | 'mill' | 'scry' | 'peek' | 'recover' | 'stealCrypto' | 'bump'
  | 'moveCard' | 'changePower' | 'healCard' | 'restoreCard' | 'destroyCard' | 'trashCard' | 'attachModifier' | 'removeModifier' | 'transferPower' | 'morph'
  | 'createHologram' | 'copyPreviousOnReveal' | 'sacrificeCards'
  | 'stealDeckCard' | 'deckSwap' | 'placeCard' | 'copyText' | 'silenceOngoing'
  | 'reclaimStolen' | 'merge' | 'absorbPower'
  | 'choice' | 'random';

/** Spatial move for `moveCard`: adjacent left/right, or `either` (the source's owner picks). Omitted = a random Node. Distinct from `transferPower.direction`. */
export type MoveDir = 'left' | 'right' | 'either';
/** `placeCard` create-and-place: which Node receives the new card. */
export type PlaceNode = 'this' | 'random' | 'mirrored';
/** `placeCard` create-and-place: which side of the Node receives the new card. */
export type PlaceSide = 'self' | 'opponent';

/** Per-card dispositions Inspect (`scry`) may offer. Absent / empty on a step means all three. */
export type InspectAction = 'keep' | 'discard' | 'trash';
export const INSPECT_ACTIONS: readonly InspectAction[] = ['keep', 'discard', 'trash'];

export type ModifierKind = 'doublePrintedEffects' | 'powerAuraAtLocation' | 'movableEachTurn' | 'multiplyNodePower';
export const BUILTIN_MODIFIERS: readonly ModifierKind[] = ['doublePrintedEffects', 'powerAuraAtLocation', 'movableEachTurn', 'multiplyNodePower'];
export const isBuiltinModifier = (value: unknown): value is ModifierKind => BUILTIN_MODIFIERS.includes(value as ModifierKind);
/** A built-in modifier kind, or the ID of an authored mod. */
export type ModifierRef = ModifierKind | (string & {});

export type ModHook = 'onReveal' | 'onCollapse' | 'recurring';
export const MOD_HOOKS: readonly ModHook[] = ['onReveal', 'onCollapse', 'recurring'];
/** An authored card mod. Once attached, its effects run as the host's own for the rest of the game. */
export type ModDefinition = { id: string; name: string } & { [hook in ModHook]?: EffectStep[] };
export type Destination = 'hand' | 'top' | 'discard' | 'trash';

export type EffectStep = {
  action: ActionId;
  amount?: number;
  target?: Target;
  pick?: Pick;
  /** The controller may decline; with `then`, declining also skips the follow-ups. */
  optional?: boolean;
  /** Fewest cards that must be paid for `then` to run (discard and trash costs). */
  min?: number;
  /** Follow-ups that run only once this step resolved without failing or being skipped. */
  then?: readonly EffectStep[];
  destination?: Destination;
  /**
   * Inspect (`scry`) only: which Keep / Discard / Trash choices are offered for each card.
   * Omit or leave empty for the full three-way Inspect.
   */
  inspectActions?: readonly InspectAction[];
  /**
   * Gain a card / placeCard create: a single definition id.
   * On `placeCard`, when set (or `cardIds`), creates that card onto the board instead of taking from a pile.
   */
  cardId?: string;
  /**
   * `placeCard` create only: Node for the new card. Default `this` (the resolving card’s Node).
   * `random` picks among playable Nodes with room on the chosen side; `mirrored` is N1↔N5 / N2↔N4 (N3 fails).
   */
  placeNode?: PlaceNode;
  /** `placeCard` create only: your side or the enemy side. Default `self`. */
  placeSide?: PlaceSide;
  /**
   * `placeCard` create only: stamp the new copy as ephemeral so cleanup removes it from the game
   * instead of Discard / Bank. The card definition’s own `ephemeral` flag also applies.
   */
  ephemeral?: boolean;
  /**
   * Gain a card: optional pool of definition IDs. When set (and longer than one), each copy is
   * picked from this list (`selection`, default `random`). A single `cardId` still means exactly that card.
   * Explicit `cardId` / `cardIds` always grant those definitions, including Generated tokens
   * (Glitch Witch, Merchant of Chaos, Heisenberg Hag, Crypto-Shyte gifts).
   * When neither is set, `filter` (+ optional `maxCost`) picks from the open catalog and
   * excludes Generated — that is the “gain a random / any matching card” path.
   * Also used by `placeCard` create-and-place (one copy onto this Node).
   */
  cardIds?: readonly string[];
  /** Gain-by-filter / copyText: match cards by type, class, and/or definitionId. */
  filter?: CardFilter;
  /** Gain-by-filter: highest printed cost allowed (inclusive). Open catalog; Generated excluded. */
  maxCost?: number;
  /** Attach: the mod to attach. Remove: the mod to strip; absent strips every mod. */
  modifier?: ModifierRef;
  /** Attach: when set, pick one mod at random from this list (overrides a single `modifier` for the roll). */
  modifierPool?: readonly ModifierRef[];
  formIds?: readonly string[];
  selection?: 'sequential' | 'random';
  /**
   * Sequential morph (evolve) only: after the last form, wrap back to the first instead of staying there.
   * Evolution advances when the card is cleaned up after being played, not on Reveal.
   */
  cycleForms?: boolean;
  /** Morph only: restore this card to the form it had before morphing, during end-of-Cycle cleanup. */
  resetAfterCycle?: boolean;
  direction?: 'choice' | 'left' | 'right' | 'split';
  flow?: 'either' | 'push' | 'pull';
  /** `moveCard` only: force the card one Node left/right (board index). */
  moveDir?: MoveDir;
  /**
   * `merge` only: after absorbing the victim, add its live Power onto the merger as lasting powerDelta.
   * Prefer pairing with `absorbPower` in `then` when composing resource packages; this flag is shorthand.
   */
  absorbPower?: boolean;
  /** `merge` only: add the victim's On Reveal Drain to the merger's own On Reveal Drain, so its next reveal drains more. */
  absorbDrain?: boolean;
  /**
   * `merge` only: this card (the effect source) is the victim; the chosen target is the survivor.
   * With `absorbPower`, the target gains this card’s live Power.
   */
  intoTarget?: boolean;
  /**
   * `changePower` only. Negative amount vs an enemy card normally steals (moves Power onto the source).
   * Set `transfer: false` to remove Power without giving it to the source.
   */
  transfer?: boolean;
  prompt?: string;
  options?: readonly ChoiceOption[];
  /** Choice only: how many options are picked and by whom. Defaults to one, picked by the controller. */
  choose?: { count: number; chooser: 'self' | 'opponent' };
};

/** A Choice or Random branch. A `cost` must be payable for the option to be picked, and is paid first. */
export type ChoiceOption = { id: string; label: string; cost?: readonly EffectStep[]; effects: readonly EffectStep[] };

/** Saved content may still hold pre-catalog effects; they are migrated wherever they are read. */
export type AnyEffect = EffectStep | LegacyEffect;

export const isStep = (effect: AnyEffect): effect is EffectStep => typeof (effect as EffectStep).action === 'string';

/** "You" and "the opponent" of a Location or Circuit effect, written in that scope's terms. */
export function scopedWho(who: 'self' | 'opponent', scope: Scope): Who {
  if (scope === 'location') return who === 'self' ? 'winner' : 'loser';
  if (scope === 'locationPlay') return who === 'self' ? 'played' : 'other';
  // locationCondition, circuit and runtimeHack: you = the seat that met / claimed / unlocked it.
  return who;
}
