/**
 * Create verified web accounts (no passwords). Idempotent: skips e-mails that already exist.
 * Usage: npx vite-node scripts/seed-magic-accounts.mts [.data/0uroboros.sqlite]
 */
import { Auth, ConsoleMailer } from '../packages/server/src/auth.ts';
import { openSqliteStore } from '../packages/server/src/store.ts';

const ACCOUNTS = [
  { email: 'tomcolumbus@gmail.com', name: 'T-Minu5' },
  { email: 'tc02net@gmail.com', name: 'Dotkrawler' },
  { email: 'bsf5578@gmail.com', name: '3R1AN' },
  { email: 'charliebink@gmail.com', name: 'Barltonio' },
  { email: 'brett.kitani@gmail.com', name: 'Katanasword13' },
] as const;

const dbFile = process.argv[2] ?? '.data/0uroboros.sqlite';

const store = await openSqliteStore(dbFile);
const mailer = new ConsoleMailer(entry => console.log(JSON.stringify(entry)));
const auth = new Auth({ store, mailer, publicUrl: 'http://127.0.0.1:8787' });

for (const { email, name } of ACCOUNTS) {
  const existing = store.accountByEmail(email.toLowerCase());
  if (existing) {
    if (!existing.emailVerifiedAt) store.markAccountVerified(existing.id, Date.now());
    if (existing.name !== name) {
      try { auth.rename(existing, name); } catch { /* keep existing unique name */ }
    }
    console.log(JSON.stringify({ ok: true, skipped: true, email, name: store.accountByEmail(email.toLowerCase())?.name, id: existing.id }));
    continue;
  }
  const account = auth.createVerified(email, name);
  console.log(JSON.stringify({ ok: true, created: true, email, name: account.name, id: account.id }));
}

store.close();
