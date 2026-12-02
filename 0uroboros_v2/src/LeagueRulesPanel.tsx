import { useState, type ReactNode } from 'react';
import { DEFAULT_SELF_PLAY_RULES, LAST_CYCLE_MAX, SERVER_POWER_MAX, diffSelfPlayRules, sanitizeSelfPlayRules, type SelfPlayRules } from '@0uroboros/engine/ai/selfPlay';
import { DRAFT_POLICIES, DRAFT_POLICY_IDS, type DraftPolicyId } from '@0uroboros/engine/evaluationMarket';
import { CIRCUIT_MODES, circuitModeFlags, circuitModeOf, NODE_WIN_VP_MAX, SERVER_VP_MAX } from './gameSetup';
import { Switch } from './leagueControls';

const clamp = (value: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(value) || 0)));
const emptyTier = () => ({ exceedsPower: 0, vp: 0 });
const emptyMargin = () => ({ minMargin: 0, vp: 0 });

function NumberRow({ label, hint, value, min = 0, max, base, disabled, onChange }: { label: string; hint?: string; value: number; min?: number; max: number; base: number; disabled: boolean; onChange: (value: number) => void }) {
  const changed = value !== base;
  return <label className={`lr-row lr-number${changed ? ' is-changed' : ''}`}>
    <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
    {changed && <s title={`Current epoch: ${base}`}>{base}</s>}
    <input type='number' inputMode='numeric' min={min} max={max} value={value} disabled={disabled} onChange={event => onChange(clamp(event.target.value, min, max))}/>
  </label>;
}

const appliedLabel = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <fieldset className='lr-group'><legend>{title}</legend>{children}</fieldset>;
}

/**
 * The league ruleset: the Configure options that change the game itself (no timers or opponent). Edits stay a
 * draft until applied, which starts a new epoch so Eco-Strat can compare before and after.
 */
export function LeagueRulesPanel({ current, epochId, draft, onDraft, onApply, busy, blocked, clientApplied, onApplyClient }: {
  current: SelfPlayRules; epochId: number | null; draft: SelfPlayRules; onDraft: (rules: SelfPlayRules) => void;
  onApply: (options: { wipeElo: boolean; note: string }) => Promise<boolean>; busy: boolean; blocked?: string;
  /** Last Apply Epoch, which sets the game client's rewards and VP. */
  clientApplied: { appliedAt: string | null; epochId: number | null }; onApplyClient: () => Promise<void>;
}) {
  const [wipeElo, setWipeElo] = useState(true);
  const [note, setNote] = useState('');
  const [applying, setApplying] = useState(false);
  const [clientBusy, setClientBusy] = useState(false);
  // Diff against sanitized draft so half-filled threshold rows don't count as pending epoch changes.
  const changes = diffSelfPlayRules(current, sanitizeSelfPlayRules(draft));
  /** Draft changes are applied as a new epoch first (with the footer's Wipe Elo and note), then pushed to the game client. */
  const applyClient = async () => {
    setClientBusy(true);
    try {
      if (changes.length) {
        if (!await onApply({ wipeElo, note: note.trim() })) return;
        setNote('');
      }
      await onApplyClient();
    } finally { setClientBusy(false); }
  };
  const changedKeys = new Set(changes.map(change => change.key));
  const locked = busy || applying;
  const set = (patch: Partial<SelfPlayRules>) => onDraft({ ...draft, ...patch });
  const flag = (key: string) => changedKeys.has(key) ? ' is-changed' : '';
  const apply = async () => {
    setApplying(true);
    try { if (await onApply({ wipeElo, note: note.trim() })) setNote(''); } finally { setApplying(false); }
  };
  const isDefault = !diffSelfPlayRules(DEFAULT_SELF_PLAY_RULES, sanitizeSelfPlayRules(draft)).length;
  const tiers = draft.nodePowerVPTiers ?? [];
  const currentTiers = current.nodePowerVPTiers ?? [];
  const tier0 = tiers[0] ?? emptyTier();
  const tier1 = tiers[1] ?? emptyTier();
  const currentTier0 = currentTiers[0] ?? emptyTier();
  const currentTier1 = currentTiers[1] ?? emptyTier();
  const margin = draft.nodeWinMarginVP ?? emptyMargin();
  const currentMargin = current.nodeWinMarginVP ?? emptyMargin();
  // Keep incomplete threshold edits in the draft; sanitize on apply drops rows that still lack both fields.
  const setTier = (index: 0 | 1, patch: Partial<{ exceedsPower: number; vp: number }>) => {
    const next = [tiers[0] ?? emptyTier(), tiers[1] ?? emptyTier()];
    next[index] = { ...next[index]!, ...patch };
    set({ nodePowerVPTiers: next });
  };
  const setMargin = (patch: Partial<{ minMargin: number; vp: number }>) => {
    set({ nodeWinMarginVP: { minMargin: margin.minMargin || 0, vp: margin.vp || 0, ...patch } });
  };

  return <section className='lc-panel lr-panel' aria-labelledby='league-rules-title'>
    <header className='lc-panel-head lr-head'>
      <span>
        <h2 id='league-rules-title'>Ruleset</h2>
        <p>{epochId === null ? 'Loading epoch' : `Epoch ${epochId}`}. Every league game, Eco-Strat study and Strat-G trial plays under these rules.</p>
      </span>
      <span className='lr-client'>
        <button type='button' className='lc-button lc-primary' disabled={locked || clientBusy || epochId === null || (changes.length > 0 && !!blocked)}
          title={changes.length ? (blocked ?? `Apply the ${changes.length} draft change${changes.length === 1 ? '' : 's'} as a new epoch${wipeElo ? ' (wiping Elo)' : ''}, then use it in the game client`) : 'Use this epoch’s rewards and VP in the game client'}
          onClick={() => void applyClient()}>{clientBusy ? 'Applying' : 'Apply Epoch'}</button>
        <small aria-live='polite'>{clientApplied.appliedAt ? `Applied epoch ${clientApplied.epochId ?? '?'} · ${appliedLabel(clientApplied.appliedAt)}` : 'Not applied yet'}</small>
      </span>
    </header>

    <Group title='Board'>
      <div className={`lr-row lr-segment${changedKeys.has('middleNodesOnly') || changedKeys.has('locations') ? ' is-changed' : ''}`} role='radiogroup' aria-label='Circuit mode'>
        <span><b>Circuit mode</b><small>{CIRCUIT_MODES.find(mode => mode.id === circuitModeOf(draft))!.hint}</small></span>
        <span className='lc-segments'>
          {CIRCUIT_MODES.map(mode => <button key={mode.id} type='button' role='radio' aria-checked={circuitModeOf(draft) === mode.id} disabled={locked} onClick={() => set(circuitModeFlags(mode.id))}>{mode.label}</button>)}
        </span>
      </div>
    </Group>

    <Group title='Circuits'>
      <div className={`lr-row${flag('circuitRewards')}`}><Switch label='Circuit rewards' hint='Random Draft privilege after Collapse' on={!draft.noCircuitRewards} disabled={locked} onChange={on => set({ noCircuitRewards: !on, ...(on ? {} : { noTrailingRewards: true }) })}/></div>
      <div className={`lr-row${flag('trailingRewards')}`}><Switch label='Trailing rewards' hint={draft.noCircuitRewards ? 'Needs Circuit rewards' : 'Catch-up rewards from Cycle 8'} on={!draft.noTrailingRewards} disabled={locked || draft.noCircuitRewards} onChange={on => set({ noTrailingRewards: !on })}/></div>
    </Group>

    <Group title='Draft'>
      <div className={`lr-row${flag('draftToDrawTop')}`}><Switch label='Draft to top of deck' hint='Bought cards go on top of the draw pile instead of Discard (seen sooner)' on={draft.draftToDrawTop} disabled={locked} onChange={draftToDrawTop => set({ draftToDrawTop })}/></div>
      <label className={`lr-row${flag('draftPolicy')}`}>
        <span><b>Offer arc</b><small>{DRAFT_POLICIES[draft.draftPolicy].phases.map(phase => `C${phase.from}–${Number.isFinite(phase.to) ? phase.to : '+'}: ${phase.summary}`).join(' ')}</small></span>
        <select value={draft.draftPolicy} disabled={locked} onChange={event => set({ draftPolicy: event.target.value as DraftPolicyId })}>
          {DRAFT_POLICY_IDS.map(id => <option key={id} value={id}>{DRAFT_POLICIES[id].label}</option>)}
        </select>
      </label>
    </Group>

    <Group title='Servers'>
      <NumberRow label='Primary Power' hint='Starting and maximum integrity' value={draft.serverPower.primary} base={current.serverPower.primary} min={1} max={SERVER_POWER_MAX} disabled={locked} onChange={primary => set({ serverPower: { ...draft.serverPower, primary } })}/>
      <NumberRow label='Backup Power' hint='Starting and maximum integrity' value={draft.serverPower.backup} base={current.serverPower.backup} min={1} max={SERVER_POWER_MAX} disabled={locked} onChange={backup => set({ serverPower: { ...draft.serverPower, backup } })}/>
    </Group>

    <Group title='Game length'>
      <NumberRow label='Last Cycle' hint='Game ends after this Cycle’s final Draft' value={draft.lastCycle} base={current.lastCycle} min={1} max={LAST_CYCLE_MAX} disabled={locked} onChange={lastCycle => set({ lastCycle })}/>
    </Group>

    <Group title='Victory points'>
      <NumberRow label='Primary Server' hint='For destroying it' value={draft.serverVP.primary} base={current.serverVP.primary} max={SERVER_VP_MAX} disabled={locked} onChange={primary => set({ serverVP: { ...draft.serverVP, primary } })}/>
      <NumberRow label='Backup Server' hint='For destroying it' value={draft.serverVP.backup} base={current.serverVP.backup} max={SERVER_VP_MAX} disabled={locked} onChange={backup => set({ serverVP: { ...draft.serverVP, backup } })}/>
      <NumberRow label='Node win' hint='Each Collapse; ties give 0' value={draft.nodeWinVP} base={current.nodeWinVP} max={NODE_WIN_VP_MAX} disabled={locked} onChange={nodeWinVP => set({ nodeWinVP })}/>
    </Group>

    <Group title='Node thresholds'>
      <NumberRow label='Power over X' hint='Winning Power must exceed' value={tier0.exceedsPower} base={currentTier0.exceedsPower} max={NODE_WIN_VP_MAX} disabled={locked} onChange={exceedsPower => setTier(0, { exceedsPower })}/>
      <NumberRow label='Power over X VP' hint='VP when over X (or Y if that also matches)' value={tier0.vp} base={currentTier0.vp} max={NODE_WIN_VP_MAX} disabled={locked} onChange={vp => setTier(0, { vp })}/>
      <NumberRow label='Power over Y' hint='Winning Power must exceed (replaces X if both match)' value={tier1.exceedsPower} base={currentTier1.exceedsPower} max={NODE_WIN_VP_MAX} disabled={locked} onChange={exceedsPower => setTier(1, { exceedsPower })}/>
      <NumberRow label='Power over Y VP' hint='VP when over Y; does not stack with X' value={tier1.vp} base={currentTier1.vp} max={NODE_WIN_VP_MAX} disabled={locked} onChange={vp => setTier(1, { vp })}/>
      <NumberRow label='Win by margin' hint='Winner Power − loser ≥ this' value={margin.minMargin} base={currentMargin.minMargin} max={NODE_WIN_VP_MAX} disabled={locked} onChange={minMargin => setMargin({ minMargin })}/>
      <NumberRow label='Win-by VP' hint='Extra VP for that margin' value={margin.vp} base={currentMargin.vp} max={NODE_WIN_VP_MAX} disabled={locked} onChange={vp => setMargin({ vp })}/>
    </Group>

    <footer className='lr-apply'>
      <p className={changes.length ? 'lr-pending' : 'lc-meta'} aria-live='polite'>
        {changes.length ? `${changes.length} change${changes.length === 1 ? '' : 's'} from epoch ${epochId ?? ''}: ${changes.map(change => change.label).join(', ')}` : 'No changes from the current epoch.'}
      </p>
      {changes.length > 0 && <label className='lr-note'>
        <span>What are you testing?</span>
        <input type='text' maxLength={280} placeholder='e.g. Does removing Circuit rewards stop the snowball?' value={note} disabled={locked} onChange={event => setNote(event.target.value)}/>
      </label>}
      <Switch label='Wipe Elo' hint='Start every agent at 1200 under the new rules' on={wipeElo} disabled={locked} onChange={setWipeElo}/>
      <div className='lc-actions'>
        <button type='button' className='lc-button lc-primary' disabled={locked || !!blocked || (!changes.length && !wipeElo)} title={blocked} onClick={() => void apply()}>
          {applying ? 'Applying' : changes.length ? (wipeElo ? 'Apply rules and wipe Elo' : 'Apply rules') : 'Wipe Elo and start a new epoch'}
        </button>
        <button type='button' className='lc-button' disabled={locked || !changes.length} onClick={() => onDraft(structuredClone(current))}>Discard changes</button>
        <button type='button' className='lc-button lc-quiet' disabled={locked || isDefault} onClick={() => onDraft(structuredClone(DEFAULT_SELF_PLAY_RULES))}>Load defaults</button>
      </div>
    </footer>
  </section>;
}
