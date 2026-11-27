import { useEffect, useState, type CSSProperties } from 'react';
import { Icon } from './BoardScene';
import { CardFace } from './CardFace';
import type { Card, PlayerId } from '@0uroboros/engine/game';
import type { ScoreBreakdown, SessionView } from '@0uroboros/engine/runtime';
import type { PlayerColor, ResolvedColorTheme } from './playerTheme';
import './game-summary.css';

type Props = {
 view: SessionView;
 colors: ResolvedColorTheme;
 inspect: (card: Card) => void;
 restart: () => void;
 /** Called once both totals have finished counting up. */
 onTallied?: () => void;
};

/** Delay before the totals start counting, so the rows land first. */
const ROW_STAGGER_MS = 110;
const TALLY_MS = 900;

function useCountUp(target: number, delay: number){
 const [value, setValue] = useState(0);
 useEffect(() => {
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){ setValue(target); return; }
  let frame = 0;
  const start = performance.now() + delay;
  const tick = (now: number) => {
   const t = Math.min(Math.max((now - start) / TALLY_MS, 0), 1);
   setValue(Math.round(target * (1 - Math.pow(1 - t, 3))));
   if(t < 1) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
 }, [target, delay]);
 return value;
}

const cardVP = (card: Card) => card.vp ?? (card.name === 'Vault Encryption' ? 2 : 0);

function PlayerTally({ owner, score, color, leading, showEffects, showDestruction, inspect }:{
 owner: PlayerId; score: ScoreBreakdown; color: PlayerColor; leading: boolean;
 showEffects: boolean; showDestruction: boolean; inspect: (card: Card) => void;
}){
 const deck = score.ownedDeck;
 const [vpOpen, setVpOpen] = useState(false);
 const [deckOpen, setDeckOpen] = useState(false);
 const [achievementsOpen, setAchievementsOpen] = useState(false);
 const detail = score.achievements;
 const achievementLines = detail ? [
  { key: 'margin', label: 'VP from Margin Wins', value: detail.margin },
  ...detail.powerTiers.map(tier => ({
   key: `power-${tier.exceedsPower}`,
   label: `VP from Node Power ≥ ${tier.exceedsPower}`,
   value: tier.vp,
  })),
 ] : [];
 const canExpandAchievements = achievementLines.length > 0;
 const trailing: { key: string; label: string; value: number }[] = [
  ...(showEffects ? [{ key: 'effects', label: 'Card effects', value: score.effectVP }] : []),
  ...(showDestruction ? [{ key: 'destruction', label: 'VP from server destruction', value: score.destructionVP }] : []),
 ];
 const totalDelay = (4 + trailing.length) * ROW_STAGGER_MS;
 const total = useCountUp(score.total, totalDelay);
 return <article className={`summary-player ${leading ? 'leading' : ''}`} data-owner={owner} style={{ '--tally-accent': color.accent } as CSSProperties}>
  <header>
   <small>{owner === 0 ? 'YOUR CIRCUIT' : 'OPPONENT'}</small>
   <b className='summary-total' aria-label={`${score.total} VP`}>{total}<span>VP</span></b>
  </header>
  <ul className='summary-rows'>
   <li style={{ '--row-index': 0 } as CSSProperties}>
    <button className='summary-cards-toggle' aria-expanded={deckOpen} disabled={!deck.length} onClick={() => setDeckOpen(value => !value)}>
     <span className='summary-row-label'><i aria-hidden='true'>{deckOpen ? '−' : '+'}</i>Deck<em>{deck.length} {deck.length === 1 ? 'card' : 'cards'}</em></span>
    </button>
    {deckOpen && <div className='summary-cards summary-cards-grid' role='list'>
     {deck.map((card, index) => <button key={`${card.id}-${index}`} role='listitem' className='summary-card' style={{ '--card-index': index } as CSSProperties} aria-label={`Inspect ${card.name}`} onClick={() => inspect(card)}>
      <CardFace card={card}/>
     </button>)}
    </div>}
   </li>
   <li style={{ '--row-index': 1 } as CSSProperties}>
    <button className='summary-cards-toggle' aria-expanded={vpOpen} disabled={!score.vpCards.length} onClick={() => setVpOpen(value => !value)}>
     <span className='summary-row-label'><i aria-hidden='true'>{vpOpen ? '−' : '+'}</i>VP cards<em>{score.vpCards.length} {score.vpCards.length === 1 ? 'card' : 'cards'}</em></span>
     <b>{score.cardVP}</b>
    </button>
    {vpOpen && <div className='summary-cards summary-cards-grid' role='list'>
     {score.vpCards.map((card, index) => <button key={card.id} role='listitem' className='summary-card' style={{ '--card-index': index } as CSSProperties} aria-label={`Inspect ${card.name}, ${cardVP(card)} VP`} onClick={() => inspect(card)}>
      <CardFace card={card}/>
      <span className={`summary-card-vp ${cardVP(card) < 0 ? 'negative' : ''}`}>{cardVP(card) < 0 ? `−${-cardVP(card)}` : `+${cardVP(card)}`}</span>
     </button>)}
    </div>}
   </li>
   <li style={{ '--row-index': 2 } as CSSProperties}>
    <span className='summary-row-label'>VP from locations</span><b>{score.locationVP}</b>
   </li>
   <li style={{ '--row-index': 3 } as CSSProperties}>
    {canExpandAchievements ? <>
     <button className='summary-cards-toggle' aria-expanded={achievementsOpen} onClick={() => setAchievementsOpen(value => !value)}>
      <span className='summary-row-label'><i aria-hidden='true'>{achievementsOpen ? '−' : '+'}</i>VP from achievements</span>
      <b>{score.circuitVP}</b>
     </button>
     {achievementsOpen && <ul className='summary-achievement-detail' role='list'>
      {achievementLines.map(line => <li key={line.key}>
       <span>{line.label}</span><b>{line.value}</b>
      </li>)}
     </ul>}
    </> : <>
     <span className='summary-row-label'>VP from achievements</span><b>{score.circuitVP}</b>
    </>}
   </li>
   {trailing.map((row, index) => <li key={row.key} style={{ '--row-index': index + 4 } as CSSProperties}>
    <span className='summary-row-label'>{row.label}</span><b>{row.value}</b>
   </li>)}
  </ul>
 </article>;
}

/** End-of-session sheet: rises over the singularity without dimming it. */
export function GameSummary({ view, colors, inspect, restart, onTallied }: Props){
 const scores = view.finalScore;
 const showEffects = !!scores?.some(score => score.effectVP !== 0);
 const showDestruction = !!scores?.some(score => score.destructionVP !== 0);
 // Deck, VP cards, Locations, Achievements, plus optional effect/destruction rows.
 const rowCount = 4 + Number(showEffects) + Number(showDestruction);
 useEffect(() => {
  if(!scores || !onTallied) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const timer = window.setTimeout(onTallied, reduced ? 0 : (rowCount + 2) * ROW_STAGGER_MS + TALLY_MS);
  return () => window.clearTimeout(timer);
 }, [!!scores, rowCount, onTallied]);
 const [collapsed, setCollapsed] = useState(false);
 if(!scores) return null;
 const headline = view.winner === 0 ? 'You win' : view.winner === 1 ? 'Opponent wins' : 'Tie';
 return <>
 <section id='session-summary' className={`game-summary ${collapsed ? 'collapsed' : ''}`} role='region' aria-label='Session summary' inert={collapsed}>
  <button type='button' className='summary-collapse' aria-label='Collapse session summary' aria-controls='session-summary' aria-expanded={!collapsed} onClick={() => setCollapsed(true)}><i aria-hidden='true'/></button>
  <header className='summary-head'>
   <div>
    <small><Icon name='volume'/>CIRCUIT COMPLETE · CYCLE {String(view.cycle).padStart(2, '0')}</small>
    <h2>{headline}</h2>
    {view.endedReason && <p>{view.endedReason}</p>}
   </div>
   <button className='primary-button' onClick={restart}><span>New evaluation session</span><span>↗</span></button>
  </header>
  <div className='summary-players'>
   {([0, 1] as const).map(owner => <PlayerTally key={owner} owner={owner} score={scores[owner]} color={colors[owner]} leading={view.winner === owner} showEffects={showEffects} showDestruction={showDestruction} inspect={inspect}/>)}
  </div>
 </section>
 <button type='button' className={`summary-expand ${collapsed ? 'shown' : ''}`} aria-label='Expand session summary' aria-controls='session-summary' aria-expanded={!collapsed} inert={!collapsed} onClick={() => setCollapsed(false)}>
  <i aria-hidden='true'/><b>{headline}</b><span>{scores[0].total} – {scores[1].total} VP</span>
 </button>
 </>;
}
