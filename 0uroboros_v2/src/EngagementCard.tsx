import { useState, type ReactNode } from 'react';
import { platform } from './platform';
export type EngagementTab = 'online' | 'ai';

const TAB_KEY = 'ouroboros.engagementTab';
const TABS: { id: EngagementTab; label: string }[] = [{ id: 'online', label: 'Play online' }, { id: 'ai', label: 'Play AI' }];

/**
 * The landing's one engagement card: Play online and Fight the AI tabs inside a chamfered card.
 * Both panels stay mounted in one grid cell, so the card keeps the size of the larger one and typed lobby input survives a tab switch.
 */
export function EngagementCard({ online, ai, lockOnline }: { online: ReactNode; ai: ReactNode; lockOnline?: boolean }) {
  const host = platform();
  const [picked, setPicked] = useState<EngagementTab>(() => host.storage.get(TAB_KEY) === 'ai' ? 'ai' : 'online');
  const tab = lockOnline ? 'online' : picked;
  const pick = (next: EngagementTab) => { setPicked(next); host.storage.set(TAB_KEY, next); };
  const panels: Record<EngagementTab, ReactNode> = { online, ai };
  return <section className='engagement-card' data-tab={tab}>
    <div className='engagement-tabs' role='tablist' aria-label='Game engagement'>
      {TABS.map(({ id, label }) => <button key={id} type='button' role='tab' id={`engagement-tab-${id}`} aria-controls={`engagement-panel-${id}`} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className={tab === id ? 'selected' : undefined} disabled={lockOnline && id !== 'online'} onClick={() => pick(id)} onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' || lockOnline) return;
        const next = TABS[(TABS.findIndex(t => t.id === id) + 1) % TABS.length].id;
        pick(next);
        document.getElementById(`engagement-tab-${next}`)?.focus();
      }}>{label}</button>)}
    </div>
    <div className='engagement-panels'>
      {TABS.map(({ id }) => <div key={id} className='engagement-panel' role='tabpanel' id={`engagement-panel-${id}`} aria-labelledby={`engagement-tab-${id}`} data-active={tab === id} inert={tab !== id}>
        {panels[id]}
      </div>)}
    </div>
  </section>;
}
