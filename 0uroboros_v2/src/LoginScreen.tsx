import { lazy, Suspense, useState, type ComponentType, type FormEvent } from 'react';
import { platform } from './platform';

const LOGIN_HERO = '/assets/library/login_screen.png';

type Mode = 'signin' | 'signup';

/** Production builds replace `import.meta.env.DEV` with false and drop the dynamic import chunk entirely. */
const DevSkipLogin: ComponentType<{ busy: boolean; onBusy: (busy: boolean) => void; onNote: (note: string | null) => void }> | null =
  import.meta.env.DEV
    ? lazy(() => import('./dev/DevSkipLogin').then(module => ({ default: module.DevSkipLogin })))
    : null;

/**
 * Published-web gate: Sign in (magic link) or Sign up tab used as waitlist lead capture
 * while public account creation is suppressed.
 */
export function LoginScreen() {
  const host = platform();
  const [mode, setMode] = useState<Mode>('signin');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasNative = !!host.auth.signInNative;

  const switchMode = (next: Mode) => {
    setMode(next);
    setNote(null);
  };

  const sendLink = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !email.trim()) return;
    setBusy(true); setNote(null);
    try { setNote(await host.auth.requestMagicLink(email.trim())); }
    catch (error) { setNote(error instanceof Error ? error.message : 'Could not send the sign-in link.'); }
    finally { setBusy(false); }
  };

  const submitInterest = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !email.trim() || !firstName.trim() || !lastName.trim()) return;
    setBusy(true); setNote(null);
    try {
      setNote(await host.auth.submitInterest(firstName.trim(), lastName.trim(), email.trim()));
      setFirstName('');
      setLastName('');
      setEmail('');
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not submit your details.');
    } finally { setBusy(false); }
  };

  const native = async () => {
    if (!host.auth.signInNative || busy) return;
    setBusy(true); setNote(null);
    try { await host.auth.signInNative(); }
    catch (error) { setNote(error instanceof Error ? error.message : 'Sign-in failed.'); }
    finally { setBusy(false); }
  };

  return <div className='login-screen' role='main' aria-label={mode === 'signin' ? 'Sign in' : 'Sign up'}>
    <div className='login-hero' aria-hidden='true' style={{ backgroundImage: `url('${LOGIN_HERO}')` }}/>
    <section className='login-card setup-card'>
      <div className='login-card-center'>
        <h1 className='login-gestating'>Gestating...</h1>
        <div className='login-tabs' role='tablist' aria-label='Account'>
          <button type='button' role='tab' aria-selected={mode === 'signin'} className={mode === 'signin' ? 'selected' : undefined}
            onClick={() => switchMode('signin')}>Sign in</button>
          <button type='button' role='tab' aria-selected={mode === 'signup'} className={mode === 'signup' ? 'selected' : undefined}
            onClick={() => switchMode('signup')}>Sign up</button>
        </div>
        {mode === 'signin' ? <>
          <p>Enter your e-mail for a one-time link. No password.</p>
          <form className='login-form' onSubmit={event => void sendLink(event)}>
            <label className='login-field'>
              <span>E-mail</span>
              <input type='email' name='email' autoComplete='email' inputMode='email' required
                placeholder='you@email.com' value={email} disabled={busy}
                onChange={event => setEmail(event.target.value)}/>
            </label>
            <button type='submit' className='primary-button' disabled={busy || !email.trim()}>
              {busy ? 'Sending…' : 'Send sign-in link'}
            </button>
          </form>
        </> : <>
          <p className='login-lead-copy'>
            0uroboros is still being developed. If you&apos;re interested in learning more, leave your contact and we&apos;ll let you know when its ready to play
          </p>
          <form className='login-form' onSubmit={event => void submitInterest(event)}>
            <label className='login-field'>
              <span>First name</span>
              <input type='text' name='firstName' autoComplete='given-name' required
                placeholder='First name' value={firstName} disabled={busy}
                onChange={event => setFirstName(event.target.value)}/>
            </label>
            <label className='login-field'>
              <span>Last name</span>
              <input type='text' name='lastName' autoComplete='family-name' required
                placeholder='Last name' value={lastName} disabled={busy}
                onChange={event => setLastName(event.target.value)}/>
            </label>
            <label className='login-field'>
              <span>E-mail</span>
              <input type='email' name='email' autoComplete='email' inputMode='email' required
                placeholder='you@email.com' value={email} disabled={busy}
                onChange={event => setEmail(event.target.value)}/>
            </label>
            <button type='submit' className='primary-button'
              disabled={busy || !email.trim() || !firstName.trim() || !lastName.trim()}>
              {busy ? 'Sending…' : 'Submit'}
            </button>
          </form>
        </>}
        {hasNative && <button type='button' className='secondary-button login-native' disabled={busy} onClick={() => void native()}>
          {host.auth.methods[0] === 'steam' ? 'Sign in with Steam' : host.auth.methods[0] === 'apple' ? 'Sign in with Apple' : 'Sign in'}
        </button>}
        {DevSkipLogin && <Suspense fallback={null}>
          <DevSkipLogin busy={busy} onBusy={setBusy} onNote={setNote}/>
        </Suspense>}
        {note && <p className='login-note' role='status'>{note}</p>}
      </div>
    </section>
    <aside className='setup-note'>
      <b>The Game</b>
      <ul>
        <li>Control more Locations to earn the Circuit Reward and upgrade your deck.</li>
        <li>Trash weak cards and buy stronger ones to attack the enemy&apos;s Servers.</li>
        <li>The game ends when both Servers are destroyed or after the configured Last Cycle (16 by default).</li>
        <li>Win by scoring the most Victory Points (VP) from select cards and destroying your enemy&apos;s servers.</li>
      </ul>
    </aside>
  </div>;
}
