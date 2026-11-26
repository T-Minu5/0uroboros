import type { CardClass, CardType } from '../game';
import type { EffectStep } from './types';

/** Window for first/last reveal If checks. */
export type IfRevealScope = 'turn' | 'cycle' | 'thisNode';
export type NodeOutcome = 'win' | 'lose' | 'tie';

/**
 * Card-level If bus (parallel to Ongoing triggers). Host is the card that carries the rule.
 * Evaluated at natural moments: own reveal, second matching reveal, or Node Collapse.
 * `else` is optional: when present, those steps run if the If does not match at that moment.
 */
export type CardIf =
  | {
      kind: 'firstRevealed';
      scope: IfRevealScope;
      then: EffectStep[];
      else?: EffectStep[];
    }
  | {
      kind: 'lastRevealed';
      /** Only `cycle` is authored today (fires at end of the Cycle’s last reveal). */
      scope: 'cycle';
      then: EffectStep[];
      else?: EffectStep[];
    }
  | {
      kind: 'enemyPlayedHere';
      match: { definitionId?: string; cardClass?: CardClass; cardType?: CardType };
      then: EffectStep[];
      else?: EffectStep[];
    }
  | {
      /** Any other card reveals at this Location (either side). */
      kind: 'cardPlayedHere';
      match: { definitionId?: string; cardClass?: CardClass; cardType?: CardType };
      then: EffectStep[];
      else?: EffectStep[];
    }
  | {
      /** Another card owned by this host’s controller reveals at this Location (same side). */
      kind: 'selfPlayedHere';
      match: { definitionId?: string; cardClass?: CardClass; cardType?: CardType };
      then: EffectStep[];
      else?: EffectStep[];
    }
  | {
      /**
       * After this Runtime turn’s reveals: did an enemy card play at this Location this turn?
       * Use Then when they did, Else when they did not (e.g. The Pitt Boss).
       */
      kind: 'enemyPlayedHereThisTurn';
      match: { definitionId?: string; cardClass?: CardClass; cardType?: CardType };
      then: EffectStep[];
      else?: EffectStep[];
    }
  | {
      kind: 'twoAtLocation';
      /** Omit / `{ this: true }` = same definition as the host. */
      match?: { this?: boolean; definitionId?: string; cardClass?: CardClass; cardType?: CardType };
      then: EffectStep[];
      else?: EffectStep[];
    }
  | {
      kind: 'nodeOutcome';
      outcome: NodeOutcome;
      then: EffectStep[];
      else?: EffectStep[];
    };

export const CARD_IF_KINDS = [
  'firstRevealed', 'lastRevealed', 'enemyPlayedHere', 'cardPlayedHere', 'selfPlayedHere', 'enemyPlayedHereThisTurn', 'twoAtLocation', 'nodeOutcome',
] as const;
export type CardIfKind = typeof CARD_IF_KINDS[number];

export function describeCardIf(rule: CardIf): string {
  switch (rule.kind) {
    case 'firstRevealed': {
      const where = rule.scope === 'thisNode' ? 'at this Location' : `this ${rule.scope}`;
      return `If: First card revealed ${where}`;
    }
    case 'lastRevealed':
      return 'If: Last card revealed this Cycle';
    case 'enemyPlayedHere': {
      if (rule.match.definitionId) return `If: Enemy plays card ${rule.match.definitionId} here`;
      if (rule.match.cardType) return `If: Enemy plays a ${rule.match.cardType} card here`;
      if (rule.match.cardClass) return `If: Enemy plays a ${rule.match.cardClass} card here`;
      return 'If: Enemy plays any card here';
    }
    case 'cardPlayedHere': {
      if (rule.match.definitionId) return `If: Any card ${rule.match.definitionId} is played here`;
      if (rule.match.cardType) return `If: Any ${rule.match.cardType} card is played here`;
      if (rule.match.cardClass) return `If: Any ${rule.match.cardClass} card is played here`;
      return 'If: Any card is played here';
    }
    case 'selfPlayedHere': {
      if (rule.match.definitionId) return `If: You play card ${rule.match.definitionId} here`;
      if (rule.match.cardType) return `If: You play a ${rule.match.cardType} card here`;
      if (rule.match.cardClass) return `If: You play a ${rule.match.cardClass} card here`;
      return 'If: You play a card here';
    }
    case 'enemyPlayedHereThisTurn': {
      if (rule.match.definitionId) return `If: Enemy played card ${rule.match.definitionId} here this turn`;
      if (rule.match.cardType) return `If: Enemy played a ${rule.match.cardType} card here this turn`;
      if (rule.match.cardClass) return `If: Enemy played a ${rule.match.cardClass} card here this turn`;
      return 'If: Enemy played a card here this turn';
    }
    case 'twoAtLocation': {
      const m = rule.match;
      const match = !m || m.this || (!m.definitionId && !m.cardClass && !m.cardType) ? 'this card'
        : m.definitionId ? `card ${m.definitionId}`
        : m.cardType ? `${m.cardType} card`
        : m.cardClass ? `${m.cardClass} card` : 'matching card';
      return `If: When you reveal a second ${match} at this Location`;
    }
    case 'nodeOutcome':
      return `If: You ${rule.outcome === 'tie' ? 'tie' : rule.outcome} this Node`;
  }
}

export function isCardIf(value: unknown): value is CardIf {
  if (!value || typeof value !== 'object') return false;
  return CARD_IF_KINDS.includes((value as CardIf).kind as CardIfKind);
}
