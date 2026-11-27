import { useEffect, useId, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { cardArtworkPath } from '@0uroboros/engine/cardArtwork';
import type { Card } from '@0uroboros/engine/game';
import type { AccountAvatar, AccountSummary } from '@0uroboros/protocol/messages';
import { loadGameContent } from './contentPack/loadGameContent';
import { platform, type MePayload } from './platform';
import { PlayerStatsModal } from './PlayerStatsModal';
import { galleryAvatarCards, loadPlayerAvatar, savePlayerAvatar, type SeatAvatar } from './seatAvatars';

const USERNAME_MAX = 10;

type GalleryCard = Card & { enabled?: boolean; generated?: boolean };

type Panel = 'menu' | 'edit' | 'stats' | null;

function toSeat(avatar: AccountAvatar | SeatAvatar | null | undefined): SeatAvatar | null {
  if (!avatar?.src || !avatar.label) return null;
  return {
    src: avatar.src,
    label: avatar.label,
    focus: avatar.focus || '50% 20%',
    ...(typeof avatar.zoom === 'number' ? { zoom: avatar.zoom } : { zoom: 1.35 }),
    ...(typeof avatar.x === 'number' ? { x: avatar.x } : { x: 0 }),
    ...(typeof avatar.y === 'number' ? { y: avatar.y } : { y: 0 }),
  };
}

function defaultAvatar(): SeatAvatar {
  return {
    src: cardArtworkPath({ name: 'Atomic Unit' }),
    label: 'Atomic Unit',
    focus: '50% 20%',
    zoom: 1.35,
    x: 0,
    y: 0,
  };
}

/** Chamfered green frame matching the landing / online avatar (66×66). */
function AvatarFrame({ avatar, interactive, onPointerDown, onPointerMove, onPointerUp }: {
  avatar: SeatAvatar | null;
  interactive?: boolean;
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const face = avatar ?? defaultAvatar();
  return <div
    className={`profile-avatar-shell${interactive ? ' is-interactive' : ''}`}
    onPointerDown={onPointerDown}
    onPointerMove={onPointerMove}
    onPointerUp={onPointerUp}
    onPointerCancel={onPointerUp}
    role={interactive ? 'presentation' : undefined}
  >
    <span className='player-avatar-frame'>
      <img src={face.src} alt='' draggable={false} style={{
        objectPosition: face.focus,
        transform: `scale(${face.zoom ?? 1.35}) translate(${face.x ?? 0}px, ${face.y ?? 0}px)`,
        transformOrigin: 'center top',
      }}/>
    </span>
  </div>;
}

function AvatarThumb({ avatar }: { avatar: SeatAvatar | null }) {
  if (!avatar) return <span className='profile-avatar-empty' aria-hidden='true'/>;
  return <span className='profile-avatar-frame' aria-hidden='true'>
    <img src={avatar.src} alt='' style={{
      objectPosition: avatar.focus,
      transform: `scale(${avatar.zoom ?? 1.35}) translate(${avatar.x ?? 0}px, ${avatar.y ?? 0}px)`,
    }}/>
  </span>;
}

/** Signed-in header control: profile menu, edit (username + gallery avatar crop), stats modal. */
export function ProfileMenu() {
  const host = platform();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState(() => host.auth.session());
  const [panel, setPanel] = useState<Panel>(null);
  const [me, setMe] = useState<MePayload | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => host.auth.onChange(setSession), [host]);

  useEffect(() => {
    if (!panel) return;
    const onPointer = (event: MouseEvent) => {
      if (panel === 'menu' && root.current && !root.current.contains(event.target as Node)) setPanel(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPanel(null); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [panel]);

  if (!session) return null;
  const account = session.account;
  const avatar = toSeat(account.avatar) ?? loadPlayerAvatar();

  const openStats = async () => {
    setBusy(true); setNote(null);
    try {
      const payload = await host.auth.fetchMe();
      setMe(payload);
      setPanel('stats');
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not load stats.');
      setPanel('menu');
    } finally { setBusy(false); }
  };

  return <div className='landing-auth profile-menu' ref={root}>
    <button type='button' className='profile-menu-trigger' aria-haspopup='menu' aria-expanded={panel === 'menu'}
      aria-controls={menuId} onClick={() => setPanel(panel === 'menu' ? null : 'menu')}>
      <AvatarThumb avatar={avatar}/>
      <span className='landing-auth-name' title={account.email ?? undefined}>{account.name}</span>
    </button>
    {panel === 'menu' && <div className='profile-menu-dropdown' id={menuId} role='menu'>
      <button type='button' role='menuitem' onClick={() => setPanel('edit')}>Edit profile</button>
      <button type='button' role='menuitem' disabled={busy} onClick={() => void openStats()}>Player stats</button>
      <button type='button' role='menuitem' onClick={() => void host.auth.signOut()}>Sign out</button>
    </div>}
    {note && panel === 'menu' && <p className='online-status' role='status'>{note}</p>}
    {panel === 'edit' && <ProfileEditor account={account} onClose={() => setPanel(null)}
      onSaved={next => { setSession({ token: session.token, account: next }); setPanel(null); }}/>}
    {panel === 'stats' && me && <PlayerStatsModal account={me.account} rating={me.rating} seasonStats={me.seasonStats}
      onClose={() => setPanel(null)}/>}
  </div>;
}

function ProfileEditor({ account, onClose, onSaved }: {
  account: AccountSummary;
  onClose: () => void;
  onSaved: (account: AccountSummary) => void;
}) {
  const host = platform();
  const [username, setUsername] = useState(account.name);
  const [avatar, setAvatar] = useState<SeatAvatar>(() => toSeat(account.avatar) ?? loadPlayerAvatar() ?? defaultAvatar());
  const [editingAvatar, setEditingAvatar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setNote(null);
    try {
      let next = account;
      if (username.trim() !== account.name) {
        const renamed = await host.auth.rename(username.trim());
        next = renamed.account;
      }
      const payload: AccountAvatar = {
        src: avatar.src,
        label: avatar.label,
        focus: avatar.focus || '50% 20%',
        zoom: avatar.zoom ?? 1.35,
        x: avatar.x ?? 0,
        y: avatar.y ?? 0,
      };
      const updated = await host.auth.setAvatar(payload);
      savePlayerAvatar(payload);
      onSaved(updated.account);
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not save profile.');
    } finally { setBusy(false); }
  };

  return <div className='profile-backdrop' onClick={onClose} role='presentation'>
    <section className='profile-modal' role='dialog' aria-modal='true' aria-label='Edit profile'
      onClick={event => event.stopPropagation()}>
      <header>
        <div>
          <small>OPERATIVE</small>
          <h2>Edit profile</h2>
        </div>
        <button type='button' className='close' aria-label='Close edit profile' onClick={onClose}>×</button>
      </header>
      <form className='profile-edit-form' onSubmit={event => void save(event)}>
        <label className='login-field'>
          <span>Username</span>
          <input type='text' maxLength={USERNAME_MAX} value={username} disabled={busy} required
            onChange={event => setUsername(event.target.value.slice(0, USERNAME_MAX))}/>
        </label>
        <p className='profile-playerid'>Player ID <code>{account.id}</code></p>
        <div className='profile-avatar-row'>
          <AvatarFrame avatar={avatar}/>
          <button type='button' className='secondary-button' disabled={busy} onClick={() => setEditingAvatar(true)}>
            Edit avatar
          </button>
        </div>
        {note && <p className='login-note' role='status'>{note}</p>}
        <div className='profile-edit-actions'>
          <button type='button' className='secondary-button' disabled={busy} onClick={onClose}>Cancel</button>
          <button type='submit' className='primary-button' disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
        </div>
      </form>
    </section>
    {editingAvatar && <AvatarEditorModal avatar={avatar} onClose={() => setEditingAvatar(false)}
      onApply={next => { setAvatar(next); setEditingAvatar(false); }}/>}
  </div>;
}

function AvatarEditorModal({ avatar, onClose, onApply }: {
  avatar: SeatAvatar;
  onClose: () => void;
  onApply: (avatar: SeatAvatar) => void;
}) {
  const [draft, setDraft] = useState<SeatAvatar>(avatar);
  const [cards, setCards] = useState<GalleryCard[] | null>(null);
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const dragging = useRef<{ pointerId: number; startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadGameContent().then(content => {
      if (!cancelled) setCards(galleryAvatarCards(content.cards as GalleryCard[]));
    }).catch(() => {
      if (!cancelled) setNote('Could not load the card gallery.');
    });
    return () => { cancelled = true; };
  }, []);

  const filtered = (cards ?? []).filter(card => {
    const q = query.trim().toLowerCase();
    return !q || card.name.toLowerCase().includes(q);
  });

  const pickCard = (card: GalleryCard) => {
    setDraft({
      src: cardArtworkPath(card),
      label: card.name,
      focus: '50% 20%',
      zoom: 1.35,
      x: 0,
      y: 0,
    });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: draft.x ?? 0,
      origY: draft.y ?? 0,
    };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragging.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setDraft(current => ({
      ...current,
      x: Math.max(-120, Math.min(120, drag.origX + (event.clientX - drag.startX))),
      y: Math.max(-120, Math.min(120, drag.origY + (event.clientY - drag.startY))),
    }));
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging.current?.pointerId === event.pointerId) dragging.current = null;
  };

  return <div className='profile-backdrop avatar-editor-backdrop' onClick={onClose} role='presentation'>
    <section className='profile-modal avatar-editor-modal' role='dialog' aria-modal='true' aria-label='Edit avatar'
      onClick={event => event.stopPropagation()}>
      <header>
        <div>
          <small>PORTRAIT</small>
          <h2>Edit avatar</h2>
        </div>
        <button type='button' className='close' aria-label='Close edit avatar' onClick={onClose}>×</button>
      </header>
      <div className='avatar-editor-body'>
        <div className='avatar-editor-preview'>
          <AvatarFrame avatar={draft} interactive onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}/>
          <p className='avatar-editor-hint'>Drag to position</p>
          <label className='avatar-crop-zoom'>
            <span>Scale</span>
            <input type='range' min={1} max={3} step={0.05} value={draft.zoom ?? 1.35}
              onChange={event => setDraft(current => ({ ...current, zoom: Number(event.target.value) }))}/>
          </label>
        </div>
        <label className='login-field'>
          <span>Find a card</span>
          <input type='search' placeholder='Name…' value={query} disabled={!cards}
            onChange={event => setQuery(event.target.value)} autoFocus/>
        </label>
        <div className='profile-card-grid' role='listbox' aria-label='Card gallery avatars'>
          {!cards && <p className='login-note'>Loading gallery…</p>}
          {cards && filtered.slice(0, 80).map(card => {
            const src = cardArtworkPath(card);
            const selected = draft.src === src || draft.label === card.name;
            return <button key={card.definitionId ?? card.id} type='button' role='option' aria-selected={selected}
              className={selected ? 'selected' : undefined} onClick={() => pickCard(card)}>
              <span className='profile-card-thumb'><img src={src} alt=''/></span>
              <span>{card.name}</span>
            </button>;
          })}
        </div>
        {note && <p className='login-note' role='status'>{note}</p>}
        <div className='profile-edit-actions'>
          <button type='button' className='secondary-button' onClick={onClose}>Cancel</button>
          <button type='button' className='primary-button' onClick={() => onApply(draft)}>Apply</button>
        </div>
      </div>
    </section>
  </div>;
}
