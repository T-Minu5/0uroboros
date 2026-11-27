/**
 * The browser platform: e-mail magic-link sign-in against the game server's /auth routes, sessions in localStorage,
 * reload-to-update, no store.
 */
import type { AccountAvatar, AccountSummary } from '@0uroboros/protocol/messages';
import type { AuthProvider, HostBridge, MePayload, Platform, Session, StoreProvider, UpdateProvider } from './Platform';
import { savePlayerAvatar } from '../seatAvatars';

const SESSION_KEY = 'ouroboros.session';

const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};

/** Where the game server lives: the build's `VITE_GAME_SERVER_URL`, else the page host on the server's default port. */
export function webServerUrl(): string {
  if (env.VITE_GAME_SERVER_URL) return env.VITE_GAME_SERVER_URL;
  const secure = location.protocol === 'https:';
  return `${secure ? 'wss' : 'ws'}://${location.hostname}:8787`;
}
export const httpTwin = (wsUrl: string) => wsUrl.replace(/^ws(s?):/, 'http$1:').replace(/\/$/, '');

const storage = {
  get: (key: string) => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
  remove: (key: string) => { try { localStorage.removeItem(key); } catch { /* private mode */ } },
};

/**
 * Sign-in against the game server's /auth routes. E-mail magic links work on every platform; a host bridge adds its
 * native identity (Steam, Apple), which the server exchanges for the same kind of session.
 */
export class WebAuth implements AuthProvider {
  readonly methods: AuthProvider['methods'];
  readonly signInNative?: () => Promise<Session>;
  private current: Session | null;
  private listeners = new Set<(session: Session | null) => void>();
  constructor(private readonly httpUrl: string, private readonly native?: Pick<HostBridge, 'nativeAuth' | 'nativeCredential'>) {
    this.current = readSession();
    this.methods = native?.nativeAuth ? [native.nativeAuth, 'email'] : ['email'];
    if (native?.nativeAuth) this.signInNative = async () => {
      const credential = await native.nativeCredential();
      const path = credential.provider === 'steam' ? '/auth/steam' : '/auth/apple';
      // A player already signed in by e-mail links the native identity to that account.
      const body = await this.call('POST', path, credential, this.current?.token) as { session: string; account: AccountSummary };
      const session = { token: body.session, account: body.account };
      this.set(session);
      return session;
    };
    // Assigned only in Vite DEV so production never ships the property or /auth/dev-login call.
    if (import.meta.env.DEV) {
      Object.defineProperty(this, 'devSkipLogin', {
        value: async () => {
          const body = await this.call('POST', '/auth/dev-login', {}) as { session: string; account: AccountSummary };
          this.applyAccount(body.session, body.account);
          return this.current!;
        },
        enumerable: false,
        configurable: true,
      });
    }
  }
  session() { return this.current; }
  onChange(listener: (session: Session | null) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private set(session: Session | null) {
    this.current = session;
    if (session) storage.set(SESSION_KEY, JSON.stringify(session)); else storage.remove(SESSION_KEY);
    for (const listener of this.listeners) listener(session);
  }

  async requestMagicLink(email: string) {
    const body = await this.call('POST', '/auth/magic-link', { email }) as { message?: string };
    return body.message ?? 'Check your e-mail for the sign-in link.';
  }

  async signup(username: string, email: string) {
    const body = await this.call('POST', '/auth/signup', { username, email }) as { message?: string };
    return body.message ?? 'Check your e-mail to confirm your account.';
  }

  async submitInterest(firstName: string, lastName: string, email: string) {
    const body = await this.call('POST', '/auth/interest', { firstName, lastName, email }) as { message?: string };
    return body.message ?? "Thanks — we'll be in touch when 0uroboros is ready to play.";
  }

  /** The magic / confirm link redirects back with `#session=<token>`; exchange it for the account and store it. */
  async completeSignIn() {
    const match = /[#&]session=([A-Za-z0-9_-]+)/.exec(location.hash);
    if (match) {
      history.replaceState(null, '', location.pathname + location.search);
      const me = await this.mePayload(match[1]!);
      if (me) {
        this.applyAccount(match[1]!, me.account);
        return true;
      }
      return false;
    }
    // Validate a stored session once per page load; a revoked or expired one signs the player out.
    if (this.current) {
      const me = await this.mePayload(this.current.token).catch(() => null);
      if (!me) this.set(null);
      else this.applyAccount(this.current.token, me.account);
    }
    return false;
  }

  async rename(name: string) {
    if (!this.current) throw new Error('Sign in first.');
    const body = await this.call('POST', '/auth/name', { name }, this.current.token) as { account: AccountSummary };
    this.applyAccount(this.current.token, body.account);
    return this.current!;
  }

  async setAvatar(avatar: AccountAvatar) {
    if (!this.current) throw new Error('Sign in first.');
    const body = await this.call('POST', '/auth/avatar', { avatar }, this.current.token) as { account: AccountSummary };
    this.applyAccount(this.current.token, body.account);
    return this.current!;
  }

  async fetchMe() {
    if (!this.current) throw new Error('Sign in first.');
    const me = await this.mePayload(this.current.token);
    if (!me) throw new Error('Signed out.');
    this.applyAccount(this.current.token, me.account);
    return me;
  }

  async signOut() {
    const token = this.current?.token;
    this.set(null);
    if (token) await this.call('POST', '/auth/sign-out', {}, token).catch(() => undefined);
  }

  private applyAccount(token: string, account: AccountSummary) {
    const normalised: AccountSummary = {
      id: account.id,
      name: account.name,
      email: account.email ?? null,
      avatar: account.avatar ?? null,
    };
    if (normalised.avatar) savePlayerAvatar(normalised.avatar);
    this.set({ token, account: normalised });
  }

  private async mePayload(token: string): Promise<MePayload | null> {
    const response = await fetch(`${this.httpUrl}/auth/me`, { headers: { authorization: `Bearer ${token}` } });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error(`Sign-in check failed (${response.status}).`);
    const body = await response.json() as MePayload;
    return {
      account: {
        id: body.account.id,
        name: body.account.name,
        email: body.account.email ?? null,
        avatar: body.account.avatar ?? null,
      },
      rating: body.rating ?? null,
      seasonStats: body.seasonStats ?? null,
    };
  }

  private async call(method: string, path: string, body: unknown, token?: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.httpUrl}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    } catch { throw new Error('The game server is not reachable.'); }
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status}).`);
    return data;
  }
}

function readSession(): Session | null {
  try {
    const parsed = JSON.parse(storage.get(SESSION_KEY) ?? 'null') as Session | null;
    if (!parsed || typeof parsed.token !== 'string' || !parsed.account) return null;
    return {
      token: parsed.token,
      account: {
        id: parsed.account.id,
        name: parsed.account.name,
        email: parsed.account.email ?? null,
        avatar: parsed.account.avatar ?? null,
      },
    };
  } catch { return null; }
}

const webUpdates: UpdateProvider = {
  version: env.VITE_APP_VERSION ?? 'dev',
  async check() { return { available: false }; },
};
const noStore: StoreProvider = { name: 'none', async unlockAchievement() { /* no store */ }, async setPresence() { /* no store */ } };

export function createWebPlatform(serverUrl = webServerUrl()): Platform {
  const serverHttpUrl = httpTwin(serverUrl);
  return {
    kind: 'web',
    input: matchMedia('(pointer: coarse)').matches ? 'touch' : 'pointer',
    serverUrl, serverHttpUrl,
    auth: new WebAuth(serverHttpUrl),
    updates: webUpdates,
    store: noStore,
    storage,
    openExternal: url => { window.open(url, '_blank', 'noopener'); },
  };
}
