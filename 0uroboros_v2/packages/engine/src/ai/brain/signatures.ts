import type { Card } from '../../game';
import type { RuntimeHackDefinition } from '../../runtimeHacks';

export type SynergyLinkType = 'creates' | 'feeds' | 'hosts' | 'completes' | 'answers';

export type SynergyLink = {
  type: SynergyLinkType;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  why: string;
};

type CardMap = Map<string, Card>;
type TriggerMatch = NonNullable<NonNullable<Card['triggers']>[number] extends infer T ? T extends { kind: 'whenPlayed'; match: infer M } ? M : never : never>;

const cardKey = (card: Card) => card.definitionId ?? card.id;

function walkEffects(value: unknown, visit: (step: Record<string, unknown>) => void): void {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) walkEffects(item, visit);
    return;
  }
  if (typeof value !== 'object') return;
  const step = value as Record<string, unknown>;
  if (typeof step.action === 'string') visit(step);
  for (const key of ['then', 'effects', 'cost', 'onReveal', 'onCollapse', 'activate', 'recurring'] as const) {
    if (key in step) walkEffects(step[key], visit);
  }
  if (Array.isArray(step.options)) {
    for (const option of step.options as Record<string, unknown>[]) {
      walkEffects(option.effects, visit);
      walkEffects(option.cost, visit);
    }
  }
}

function allEffectSteps(card: Card): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  walkEffects(card.onReveal, step => out.push(step));
  walkEffects(card.onCollapse, step => out.push(step));
  walkEffects(card.activate, step => out.push(step));
  walkEffects(card.recurring, step => out.push(step));
  for (const entry of card.schedule ?? []) walkEffects(entry.effects, step => out.push(step));
  for (const trigger of card.triggers ?? []) walkEffects((trigger as { then?: unknown }).then, step => out.push(step));
  for (const condition of card.ifs ?? []) walkEffects((condition as { then?: unknown }).then, step => out.push(step));
  return out;
}

function linksFromMatch(match: TriggerMatch | undefined, cards: readonly Card[]): Card[] {
  if (!match) return [];
  const ids = [
    ...(match.definitionId ? [match.definitionId] : []),
    ...(match.definitionIds ?? []),
  ];
  if (ids.length) {
    const wanted = new Set(ids);
    return cards.filter(card => wanted.has(cardKey(card)));
  }
  if (match.cardClass) return cards.filter(card => card.cardClass === match.cardClass);
  if (match.cardType) return cards.filter(card => card.type === match.cardType);
  return [];
}

function generatedBy(card: Card, cardById: CardMap): Card[] {
  const ids = new Set<string>();
  for (const step of allEffectSteps(card)) {
    if (step.action !== 'gainCard') continue;
    const cardId = typeof step.cardId === 'string' ? step.cardId : null;
    if (cardId) ids.add(cardId);
    if (Array.isArray(step.cardIds)) for (const id of step.cardIds) if (typeof id === 'string') ids.add(id);
  }
  return [...ids].map(id => cardById.get(id)).filter((target): target is Card => !!target);
}

function destroysCards(card: Card): boolean {
  return allEffectSteps(card).some(step => (step.action === 'destroyCard' || step.action === 'trashCard'));
}

function silencesEnemyOngoing(card: Card): boolean {
  return allEffectSteps(card).some(step => step.action === 'silenceOngoing'
    && typeof step.target === 'object'
    && !!step.target
    && (step.target as { who?: unknown }).who === 'opponent');
}

function hasLiveOngoing(card: Card): boolean {
  return Boolean(card.triggers?.length || card.recurring?.length);
}

function whyForMatch(match: TriggerMatch): string {
  const ids = [
    ...(match.definitionId ? [match.definitionId] : []),
    ...(match.definitionIds ?? []),
  ];
  if (ids.length) return `its Ongoing watches for ${ids.length > 1 ? 'those cards' : 'that card'} being played`;
  if (match.cardClass) return `its Ongoing pays off when a ${match.cardClass} card is played`;
  if (match.cardType) return `its Ongoing pays off when a ${match.cardType} card is played`;
  return 'its Ongoing pays off when the matching card is played';
}

function pairwiseHackLinks(hack: RuntimeHackDefinition, cardById: CardMap): SynergyLink[] {
  const cards = hack.cards.map(id => cardById.get(id)).filter((card): card is Card => !!card);
  const out: SynergyLink[] = [];
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const left = cards[i]!, right = cards[j]!;
      out.push({
        type: 'completes',
        fromId: cardKey(left),
        fromName: left.name,
        toId: cardKey(right),
        toName: right.name,
        why: `${hack.name} unlocks when both are revealed in the same ${hack.window === 'locationCycle' ? 'Node and Cycle' : hack.window}`,
      });
    }
  }
  return out;
}

export function inferSynergyLinks(cards: readonly Card[], runtimeHacks: readonly RuntimeHackDefinition[]): SynergyLink[] {
  const cardById = new Map(cards.map(card => [cardKey(card), card] as const));
  const links: SynergyLink[] = [];

  for (const card of cards) {
    for (const created of generatedBy(card, cardById)) {
      links.push({
        type: 'creates',
        fromId: cardKey(card),
        fromName: card.name,
        toId: cardKey(created),
        toName: created.name,
        why: `it can gain ${created.name}`,
      });
    }

    for (const trigger of card.triggers ?? []) {
      if (trigger.kind !== 'whenPlayed') continue;
      for (const target of linksFromMatch(trigger.match, cards)) {
        links.push({
          type: 'hosts',
          fromId: cardKey(card),
          fromName: card.name,
          toId: cardKey(target),
          toName: target.name,
          why: whyForMatch(trigger.match),
        });
      }
    }

    if (destroysCards(card)) {
      for (const host of cards.filter(candidate => (candidate.triggers ?? []).some(trigger => trigger.kind === 'when' && trigger.event === 'anyCardDestroyed'))) {
        links.push({
          type: 'feeds',
          fromId: cardKey(card),
          fromName: card.name,
          toId: cardKey(host),
          toName: host.name,
          why: 'it destroys cards, which can fire that Ongoing payoff',
        });
      }
    }

    if (silencesEnemyOngoing(card)) {
      for (const target of cards.filter(hasLiveOngoing)) {
        links.push({
          type: 'answers',
          fromId: cardKey(card),
          fromName: card.name,
          toId: cardKey(target),
          toName: target.name,
          why: 'it can silence enemy Ongoings',
        });
      }
    }
  }

  for (const hack of runtimeHacks) links.push(...pairwiseHackLinks(hack, cardById));

  const seen = new Set<string>();
  return links.filter(link => {
    const key = `${link.type}:${link.fromId}:${link.toId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.type.localeCompare(b.type) || a.fromName.localeCompare(b.fromName) || a.toName.localeCompare(b.toName));
}
