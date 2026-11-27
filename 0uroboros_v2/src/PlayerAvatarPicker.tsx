import { useEffect, useId, useRef, useState } from 'react';
import { cardArtworkPath } from '@0uroboros/engine/cardArtwork';
import type { Card } from '@0uroboros/engine/game';
import { loadGameContent } from './contentPack/loadGameContent';
import { platform } from './platform';
import { galleryAvatarCards, loadPlayerAvatar, savePlayerAvatar, type SeatAvatar } from './seatAvatars';

type GalleryCard = Card & { enabled?: boolean; generated?: boolean };

const FALLBACK: SeatAvatar = {
  src: cardArtworkPath({ name: 'Atomic Unit' }),
  focus: '50% 20%',
  label: 'Atomic Unit',
  zoom: 1.35,
};

type Props = { disabled?: boolean };

/** Portrait control beside the online lobby; picks from the same draft-eligible gallery as profile. */
export function PlayerAvatarPicker({ disabled }: Props) {
  const host = platform();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cards, setCards] = useState<GalleryCard[]>([]);
  const [avatar, setAvatar] = useState<SeatAvatar>(() => {
    const session = host.auth.session();
    return (session?.account.avatar as SeatAvatar | null | undefined)
      ?? loadPlayerAvatar()
      ?? FALLBACK;
  });

  useEffect(() => {
    let cancelled = false;
    void loadGameContent().then(content => {
      if (!cancelled) setCards(galleryAvatarCards(content.cards as GalleryCard[]));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => host.auth.onChange(session => {
    if (session?.account.avatar) {
      const next = session.account.avatar as SeatAvatar;
      setAvatar({
        src: next.src,
        label: next.label,
        focus: next.focus || '50% 20%',
        zoom: next.zoom ?? 1.35,
        x: next.x ?? 0,
        y: next.y ?? 0,
      });
    }
  }), [host]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = async (card: GalleryCard) => {
    const next: SeatAvatar = {
      src: cardArtworkPath(card),
      focus: '50% 20%',
      label: card.name,
      zoom: 1.35,
      x: 0,
      y: 0,
    };
    setAvatar(next);
    savePlayerAvatar(next);
    setOpen(false);
    if (host.auth.session()) {
      try { await host.auth.setAvatar(next); } catch { /* keep local pick */ }
    }
  };

  return (
    <div className='player-avatar-picker' ref={root}>
      <button
        type='button'
        className='player-avatar-trigger'
        aria-haspopup='listbox'
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Avatar: ${avatar.label}. Change avatar`}
        disabled={disabled}
        onClick={() => setOpen(value => !value)}
      >
        <span className='player-avatar-frame'>
          <img src={avatar.src} alt='' style={{
            objectPosition: avatar.focus,
            transform: `scale(${avatar.zoom ?? 1.35}) translate(${avatar.x ?? 0}px, ${avatar.y ?? 0}px)`,
          }} />
        </span>
      </button>
      {open && (
        <div className='player-avatar-menu' id={panelId} role='listbox' aria-label='Choose avatar'>
          {(cards.length ? cards : [{ id: 'atomic-unit', name: 'Atomic Unit' } as GalleryCard]).slice(0, 48).map(card => {
            const src = cardArtworkPath(card);
            const selected = card.name === avatar.label || src === avatar.src;
            return (
              <button
                key={card.definitionId ?? card.id ?? card.name}
                type='button'
                role='option'
                aria-selected={selected}
                className={selected ? 'selected' : undefined}
                onClick={() => void choose(card)}
              >
                <span className='player-avatar-frame'>
                  <img src={src} alt='' style={{ objectPosition: '50% 20%' }} />
                </span>
                <span>{card.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
