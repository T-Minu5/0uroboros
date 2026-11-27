import type { AccountSummary, RatingSummary } from '@0uroboros/protocol/messages';
import type { SeasonStatsSummary } from './platform/Platform';

const METRIC_LABELS: Record<string, string> = {
  mostDestroyed: 'Cards destroyed',
  mostTrashed: 'Cards trashed',
  mostPowerRemoved: 'Power removed',
  mostPowerBoosted: 'Power boosted',
  mostCryptoBanked: 'Crypto banked',
  mostCryptoStolen: 'Crypto stolen',
  mostServerRepair: 'Server repair',
  mostDeckAttacks: 'Deck attacks',
  circuitsWon: 'Circuits won',
};

type Props = {
  account: AccountSummary;
  rating: RatingSummary | null;
  seasonStats: SeasonStatsSummary | null;
  onClose: () => void;
};

function AvatarPreview({ account }: { account: AccountSummary }) {
  const avatar = account.avatar;
  if (!avatar) return <div className='profile-avatar-empty' aria-hidden='true'/>;
  return <span className='profile-avatar-frame' title={avatar.label}>
    <img src={avatar.src} alt='' style={{
      objectPosition: avatar.focus,
      transform: `scale(${avatar.zoom ?? 1.35}) translate(${avatar.x ?? 0}px, ${avatar.y ?? 0}px)`,
    }}/>
  </span>;
}

/** Modal with Elo, record, avatar, and season metric totals/averages. */
export function PlayerStatsModal({ account, rating, seasonStats, onClose }: Props) {
  const metrics = Object.keys(METRIC_LABELS);
  return <div className='profile-backdrop' onClick={onClose} role='presentation'>
    <section className='profile-modal stats-modal' role='dialog' aria-modal='true' aria-label='Player stats'
      onClick={event => event.stopPropagation()}>
      <header>
        <div>
          <small>OPERATIVE RECORD</small>
          <h2>Player stats</h2>
        </div>
        <button type='button' className='close' aria-label='Close player stats' onClick={onClose}>×</button>
      </header>
      <div className='stats-hero'>
        <AvatarPreview account={account}/>
        <div>
          <strong>{account.name}</strong>
          <code title='Player ID'>{account.id}</code>
        </div>
      </div>
      <dl className='stats-rating'>
        <div><dt>Elo</dt><dd>{rating ? Math.round(rating.elo) : '—'}</dd></div>
        <div><dt>Games</dt><dd>{rating?.games ?? 0}</dd></div>
        <div><dt>W–L–T</dt><dd>{rating ? `${rating.wins}–${rating.losses}–${rating.ties}` : '0–0–0'}</dd></div>
        <div><dt>Season games</dt><dd>{seasonStats?.gamesPlayed ?? 0}</dd></div>
      </dl>
      <div className='stats-metrics'>
        <h3>Season totals</h3>
        <ul>
          {metrics.map(key => (
            <li key={key}>
              <span>{METRIC_LABELS[key]}</span>
              <b>{Math.round(seasonStats?.totals[key] ?? 0)}</b>
              <small>avg {(seasonStats?.averages[key] ?? 0).toFixed(1)}</small>
            </li>
          ))}
        </ul>
      </div>
    </section>
  </div>;
}
