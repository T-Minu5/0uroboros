import type { CardClass, CardType } from '../game';
import type { EffectStep, Who } from './types';

/** Events the card Ongoing bus listens for. */
export type TriggerEvent =
  | 'anyCardDestroyed'
  | 'enemyDraws'
  | 'enemyDrainsYou'
  | 'enemyDrainsBackup'
  | 'enemyGainsCrypto'
  | 'cardPlayed'
  | 'deckAccess'
  | 'serverRepaired'
  | 'cardTrashedHere'
  | 'cardTrashedThisCycle'
  | 'cardMoved'
  | 'cardMovedHere'
  | 'handDiscarded'
  /** An enemy card steals or bumps your Crypto (fires on the attempt, even when nothing is taken). */
  | 'enemyAttacksCrypto';

export type ListenWhose = 'enemyAccessesYours' | 'youAccessYours' | 'youAccessEnemy';

/** Whose act / whose Servers for repair When. Relative to the Ongoing host. */
export type TriggerActor = 'self' | 'opponent' | 'any';

/** Which cards a protection covers: the host only, the owner's cards at the host's Location, or all the owner's cards. */
export type ProtectScope = 'self' | 'thisNode' | 'all';
export const PROTECT_SCOPES: readonly ProtectScope[] = ['self', 'thisNode', 'all'];

/**
 * Card-level Ongoing rules. Active while the host is revealed on the board and its Location
 * does not suppress Ongoing effects.
 */
export type CardTrigger =
  | { kind: 'mirrorCrypto' }
  | { kind: 'reflectDrain'; percent: number; random?: boolean }
  | { kind: 'protectPower'; /** Omitted = all. */ scope?: ProtectScope }
  | { kind: 'protectCrypto' }
  | { kind: 'protectDestroy'; /** Omitted = all. */ scope?: ProtectScope }
  | { kind: 'protectDeckAccess' }
  /** Blockaid: neither player can play cards at the host's Location; moves and placing effects still arrive. */
  | { kind: 'blockPlays' }
  | { kind: 'multiplyNode'; min: number; max: number; random: boolean; /** Rolled once when first revealed; omitted until then. */ rolled?: number }
  | {
      kind: 'listenAccess';
      whose: ListenWhose;
      then: EffectStep[];
    }
  | {
      kind: 'whenPlayed';
      /**
       * Prefer `definitionIds` (checkbox list), a single `definitionId`, cardClass, or cardType.
       * Multiple ids are OR’d — any listed card fires the Ongoing.
       */
      match: {
        definitionId?: string;
        definitionIds?: readonly string[];
        cardClass?: CardClass;
        cardType?: CardType;
      };
      scope: 'thisNode' | 'cycle';
      /** Whose play fires it, relative to the host. Omitted = any player. */
      actor?: TriggerActor;
      then: EffectStep[];
    }
  | {
      kind: 'when';
      event: Exclude<TriggerEvent, 'cardPlayed' | 'deckAccess' | 'enemyGainsCrypto'>;
      /** Optional actor filter for repair / trash / move / discard Whens. */
      actor?: TriggerActor;
      /** Repair: whose Servers were repaired (relative to host). */
      serverWhose?: TriggerActor;
      then: EffectStep[];
    }
  /** Edge: live Power crosses printed × 2 from below. */
  | { kind: 'powerDoubled'; then: EffectStep[] }
  /** Edge: live Power crosses printed × 3 from below. */
  | { kind: 'powerTripled'; then: EffectStep[] }
  /** Edge: live Power crosses at-or-below printed − amount from above. */
  | { kind: 'powerLost'; amount: number; then: EffectStep[] }
  /** Edge: live Power crosses the target from below. */
  | { kind: 'powerReached'; power: number; then: EffectStep[] };

export const TRIGGER_KINDS = [
  'mirrorCrypto', 'reflectDrain', 'protectPower', 'protectCrypto', 'protectDestroy', 'protectDeckAccess', 'blockPlays',
  'multiplyNode', 'listenAccess', 'whenPlayed', 'when',
  'powerDoubled', 'powerTripled', 'powerLost', 'powerReached',
] as const;
export type TriggerKind = typeof TRIGGER_KINDS[number];

/** Event-listener Ongoings keep listening through Silence and suppressOngoing. */
export const UNSILENCEABLE_WHEN_KINDS = [
  'whenPlayed', 'powerDoubled', 'powerTripled', 'powerLost', 'powerReached',
] as const satisfies readonly TriggerKind[];

export function isUnsilenceableWhenTrigger(trigger: CardTrigger): boolean {
  return (UNSILENCEABLE_WHEN_KINDS as readonly TriggerKind[]).includes(trigger.kind);
}

export const WHEN_EVENTS = [
  'anyCardDestroyed', 'enemyDraws', 'enemyDrainsYou', 'enemyDrainsBackup',
  'serverRepaired', 'cardTrashedHere', 'cardTrashedThisCycle',
  'cardMoved', 'cardMovedHere', 'handDiscarded', 'enemyAttacksCrypto',
] as const satisfies readonly TriggerEvent[];

export const REFLECT_PERCENTS: readonly number[] = Array.from({ length: 9 }, (_, i) => 10 + i * 5);
export const MULTIPLY_MIN = 1.1;
export const MULTIPLY_MAX = 2.0;

function actorLabel(actor: TriggerActor | undefined, noun: string): string {
  if (!actor || actor === 'any') return noun;
  return actor === 'self' ? `you ${noun}` : `the enemy ${noun}`;
}

export function describeTrigger(trigger: CardTrigger): string {
  switch (trigger.kind) {
    case 'mirrorCrypto':
      return 'Ongoing: Mirror any Crypto the enemy gains';
    case 'reflectDrain': {
      const pct = trigger.random ? `a random ${REFLECT_PERCENTS[0]}–${REFLECT_PERCENTS[REFLECT_PERCENTS.length - 1]}%` : `${trigger.percent}%`;
      return `Ongoing: Reflect ${pct} of enemy Drain back`;
    }
    case 'protectPower':
      return trigger.scope === 'self' ? 'Ongoing: This card cannot have its Power reduced'
        : trigger.scope === 'thisNode' ? 'Ongoing: Your cards here cannot have their Power reduced'
          : 'Ongoing: Your cards cannot lose Power';
    case 'protectCrypto':
      return 'Ongoing: Your Crypto cannot be bumped or stolen';
    case 'protectDestroy':
      return trigger.scope === 'self' ? 'Ongoing: This card cannot be destroyed'
        : trigger.scope === 'thisNode' ? 'Ongoing: Your cards here cannot be destroyed'
          : 'Ongoing: Your cards cannot be destroyed';
    case 'protectDeckAccess':
      return 'Ongoing: Your enemy cannot access your deck';
    case 'blockPlays':
      return 'Ongoing: Blockaid. No more cards can be played here. Cards can still move here.';
    case 'multiplyNode': {
      const pct = (n: number) => `${Math.round((n - 1) * 100)}%`;
      if (trigger.random) return `Ongoing: Increase the Power here randomly between ${pct(trigger.min)}–${pct(trigger.max)}`;
      return `Ongoing: ×${trigger.min.toFixed(2)} Power here`;
    }
    case 'listenAccess': {
      const whose = trigger.whose === 'enemyAccessesYours' ? 'the enemy accesses your deck'
        : trigger.whose === 'youAccessYours' ? 'you access your deck'
        : 'you access the enemy deck';
      return `Ongoing: When ${whose}`;
    }
    case 'whenPlayed': {
      const ids = [
        ...(trigger.match.definitionId ? [trigger.match.definitionId] : []),
        ...(trigger.match.definitionIds ?? []),
      ];
      const match = ids.length > 1 ? `${ids.length} named cards`
        : ids.length === 1 ? `card ${ids[0]}`
        : trigger.match.cardType ? `${trigger.match.cardType} card`
        : trigger.match.cardClass ? `${trigger.match.cardClass} card` : 'any card';
      const where = trigger.scope === 'thisNode' ? 'at this Location' : 'this Cycle';
      if (trigger.actor === 'self') return `Ongoing: When you play a ${match} ${where}`;
      if (trigger.actor === 'opponent') return `Ongoing: When the enemy plays a ${match} ${where}`;
      return `Ongoing: When a ${match} is played ${where}`;
    }
    case 'when': {
      switch (trigger.event) {
        case 'anyCardDestroyed':
          return 'Ongoing: When any card is destroyed';
        case 'enemyDraws':
          return 'Ongoing: When the enemy draws a card';
        case 'enemyDrainsYou':
          return 'Ongoing: When the enemy Drains your Server';
        case 'enemyDrainsBackup':
          return 'Ongoing: When the enemy Drains your Backup Server';
        case 'serverRepaired': {
          const who = actorLabel(trigger.actor, 'repairs');
          const servers = !trigger.serverWhose || trigger.serverWhose === 'any' ? 'a Server'
            : trigger.serverWhose === 'self' ? 'your Server' : "the enemy's Server";
          return `Ongoing: When ${who} ${servers}`;
        }
        case 'cardTrashedHere':
          return 'Ongoing: When a card is trashed here';
        case 'cardTrashedThisCycle':
          return `Ongoing: When ${actorLabel(trigger.actor, 'trashes a card')} this Cycle`;
        case 'cardMoved':
          return `Ongoing: When ${actorLabel(trigger.actor, 'moves a card')}`;
        case 'cardMovedHere':
          return 'Ongoing: When a card moves here';
        case 'handDiscarded':
          return `Ongoing: When ${actorLabel(trigger.actor, 'discards from hand')}`;
        case 'enemyAttacksCrypto':
          return 'Ongoing: When an enemy card steals or bumps your Crypto';
        default:
          return 'Ongoing: When …';
      }
    }
    case 'powerDoubled':
      return 'Ongoing: When this card doubles its printed Power';
    case 'powerTripled':
      return 'Ongoing: When this card triples its printed Power';
    case 'powerLost':
      return `Ongoing: When this card loses ${trigger.amount} Power from printed`;
    case 'powerReached':
      return `Ongoing: When this card reaches ${trigger.power} Power`;
  }
}

export function isTrigger(value: unknown): value is CardTrigger {
  if (!value || typeof value !== 'object') return false;
  const kind = (value as CardTrigger).kind;
  return TRIGGER_KINDS.includes(kind as TriggerKind);
}

/** @deprecated Prefer TriggerActor; kept for call sites that used Who. */
export type _WhoCompat = Who;
