/**
 * Vite-dev only. This module must only be imported behind `import.meta.env.DEV` so production
 * client builds never ship the button (Rollup drops the dead import/branch).
 */
import { platform } from '../platform';

type Props = {
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onNote: (note: string | null) => void;
};

export function DevSkipLogin({ busy, onBusy, onNote }: Props) {
  const skip = async () => {
    const skipLogin = platform().auth.devSkipLogin;
    if (!skipLogin || busy) return;
    onBusy(true); onNote(null);
    try { await skipLogin(); }
    catch (error) { onNote(error instanceof Error ? error.message : 'Dev skip login failed.'); }
    finally { onBusy(false); }
  };

  return (
    <button
      type='button'
      className='secondary-button'
      disabled={busy}
      onClick={() => void skip()}
      style={{ alignSelf: 'flex-start', marginTop: 8, opacity: 0.85, fontSize: 11 }}
    >
      Dev: skip login
    </button>
  );
}
