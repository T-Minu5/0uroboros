import { useEffect, useState } from 'react';
import { platform, type Session } from './platform';
import { ProfileMenu } from './ProfileMenu';

/**
 * Landing header control: profile menu when signed in; native Steam / Apple when e-mail login is gated by LoginScreen.
 */
export function LandingSignIn() {
  const host = platform();
  const [session, setSession] = useState<Session | null>(() => host.auth.session());
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasEmail = host.auth.methods.includes('email');
  const hasNative = !!host.auth.signInNative;

  useEffect(() => host.auth.onChange(setSession), [host]);

  const native = async () => {
    if (!host.auth.signInNative || busy) return;
    setBusy(true); setNote(null);
    try { await host.auth.signInNative(); }
    catch (error) { setNote(error instanceof Error ? error.message : 'Sign-in failed.'); }
    finally { setBusy(false); }
  };

  if (session) return <ProfileMenu/>;

  // Web e-mail sign-in is on LoginScreen; only native hosts still offer a header button here.
  if (hasEmail || !hasNative) return null;

  return <div className='landing-auth'>
    <button type='button' className='settings-toggle' disabled={busy} onClick={() => void native()}>
      {busy ? 'Signing in…' : host.auth.methods[0] === 'steam' ? 'Sign in with Steam' : host.auth.methods[0] === 'apple' ? 'Sign in with Apple' : 'Sign in'}
    </button>
    {note && <p className='online-status' role='status'>{note}</p>}
  </div>;
}
