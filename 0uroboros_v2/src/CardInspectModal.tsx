import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Card, CardModifier } from '@0uroboros/engine/game';
import { CardFace } from './CardFace';
import { associatedCardFamily } from './associatedCards';
import { cardInspectVideo } from './cardVideos';

type Props = {
  card: Card;
  catalog: readonly Card[];
  context: 'draft' | 'runtime';
  videoSound: boolean;
  onVideoSound: (next: boolean | ((on: boolean) => boolean)) => void;
  onClose: () => void;
  modifierText: (modifier: CardModifier, cards: readonly Card[]) => string;
  deploySlot?: ReactNode;
};

export function CardInspectModal({
  card,
  catalog,
  context,
  videoSound,
  onVideoSound,
  onClose,
  modifierText,
  deploySlot,
}: Props) {
  const family = useMemo(() => associatedCardFamily(card, catalog), [card, catalog]);
  const [index, setIndex] = useState(family.selectedIndex);
  useEffect(() => { setIndex(family.selectedIndex); }, [family.selectedIndex, card.definitionId ?? card.id]);

  const shown = family.cards[index] ?? card;
  const clip = cardInspectVideo(shown);
  const stacked = family.cards.length > 1;
  const stackOrder = stacked
    ? [...family.cards.keys()].sort((a, b) => {
        const da = Math.abs(a - index);
        const db = Math.abs(b - index);
        return db - da || a - b;
      })
    : [index];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="inspect"
        role="dialog"
        aria-modal="true"
        aria-label={`Inspect ${shown.name}`}
        onClick={event => event.stopPropagation()}
      >
        <button className="close" aria-label="Close card inspect" onClick={onClose}>×</button>
        <div className={`inspect-art${stacked ? ' inspect-art--stack' : ''}`}>
          {stacked ? (
            <div className="inspect-stack" aria-hidden="true">
              {stackOrder.map(memberIndex => {
                const member = family.cards[memberIndex]!;
                const offset = memberIndex - index;
                const depth = Math.abs(offset);
                return (
                  <div
                    key={member.definitionId ?? member.id}
                    className={`inspect-stack-face${memberIndex === index ? ' is-front' : ''}`}
                    style={{
                      zIndex: family.cards.length - depth,
                      transform: `translateX(${offset * 14}px) translateY(${depth * 6}px) rotate(${offset * 4}deg) scale(${1 - depth * 0.04})`,
                    }}
                  >
                    <CardFace
                      card={member}
                      context={context}
                      video={memberIndex === index && clip ? { src: clip, loop: true, loopDelayMs: 2000, sound: videoSound } : undefined}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <CardFace card={shown} context={context} video={clip ? { src: clip, loop: true, loopDelayMs: 2000, sound: videoSound } : undefined} />
          )}
          {clip && (
            <button className="inspect-sound" aria-pressed={videoSound} onClick={() => onVideoSound(on => !on)}>
              {videoSound ? 'Sound on' : 'Sound off'}
            </button>
          )}
          {stacked && (
            <div className="inspect-stack-controls">
              <input
                className="inspect-stack-slider"
                type="range"
                min={0}
                max={family.cards.length - 1}
                step={1}
                value={index}
                aria-label="Browse associated cards"
                onChange={event => setIndex(Number(event.target.value))}
              />
              <div className="inspect-stack-ticks" role="tablist" aria-label="Associated cards">
                {family.cards.map((member, memberIndex) => (
                  <button
                    key={member.definitionId ?? member.id}
                    type="button"
                    role="tab"
                    aria-selected={memberIndex === index}
                    className={`inspect-stack-tick${memberIndex === index ? ' is-active' : ''}`}
                    title={member.name}
                    onClick={() => setIndex(memberIndex)}
                  >
                    <span>{member.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="inspect-copy">
          <small>{shown.type}</small>
          <h2>{shown.name}</h2>
          <div className="inspect-stats">
            <span>
              POWER{' '}
              <b
                className={
                  shown.power === undefined || shown.basePower === undefined || shown.power === shown.basePower
                    ? undefined
                    : shown.power > shown.basePower
                      ? 'power-boosted'
                      : 'power-reduced'
                }
              >
                {shown.power ?? '—'}
              </b>
            </span>
            {shown.cost !== undefined && (
              <span>
                COST <b>{shown.cost}</b>
              </span>
            )}
          </div>
          <p>{shown.effect}</p>
          {shown.storyText && (
            <div className="source-card-text">
              <small>STORY</small>
              <p>{shown.storyText}</p>
            </div>
          )}
          {shown.modifiers?.length ? (
            <div className="source-card-text">
              <small>MODS</small>
              <ul>
                {shown.modifiers.map(modifier => (
                  <li key={modifier.id}>
                    {modifierText(modifier, catalog)}
                    {modifier.sourceName && <em> · from {modifier.sourceName}</em>}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <small>
            {shown.type === 'Crypto'
              ? 'Held Crypto resolves automatically for Draft.'
              : 'Runtime deployment: free.'}
          </small>
          {shown.type === 'VP' && (
            <p className="content-note">{shown.vp ?? 2} scoring VP while owned in an active zone.</p>
          )}
          {shown.duration && (
            <p className="content-note">
              Duration {shown.duration === 99 ? '∞' : shown.duration}.{' '}
              {shown.durationPeriod === 'runtime'
                ? 'Measured in Runtime turns; scheduled effects follow the card text.'
                : 'The deployment Cycle counts as the first Cycle.'}
            </p>
          )}
          {deploySlot}
        </div>
      </section>
    </div>
  );
}
