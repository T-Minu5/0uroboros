/**
 * Accounts and sign-in. Web: signup (username + e-mail) → confirm link → verified session; later visits use a magic
 * link. Steam / Apple map onto the same accounts. Tokens are stored hashed; the plain token only travels to the player.
 *
 *   signup        -> pending row + confirm e-mail (`/auth/verify-signup?token=…`)
 *   verifySignup  -> account created verified, session returned
 *   request link  -> magic link only for verified e-mails (unknown addresses get the same bland success)
 *   verify        -> session for an existing verified account (never creates)
 *   authenticate  -> session token resolves to an account
 */
import { createHash, randomBytes } from "node:crypto";
import type { Account, AccountAvatar, IdentityProvider, Store } from "./store";

export const MAGIC_LINK_TTL_MS = 15 * 60_000;
export const SESSION_TTL_MS = 30 * 24 * 3_600_000;
/** Live links per address; a fourth request within the TTL is refused. */
export const MAGIC_LINKS_PER_EMAIL = 3;
export const USERNAME_MAX = 10;
/** Display names: letters, digits, underscore, hyphen; 1–10 chars. */
const USERNAME = /^[A-Za-z0-9_-]{1,10}$/;

export interface Mailer {
  sendMagicLink(to: string, link: string): Promise<void>;
  sendSignupConfirm?(to: string, link: string): Promise<void>;
}

/** Development mailer: the link goes to the log (and to `lastLink`, which tests read). */
export class ConsoleMailer implements Mailer {
  lastLink: string | null = null;
  lastKind: "magic-link" | "signup-confirm" | null = null;
  constructor(private readonly log: (entry: Record<string, unknown>) => void = () => undefined) {}
  async sendMagicLink(to: string, link: string) {
    this.lastLink = link;
    this.lastKind = "magic-link";
    this.log({ event: "magic-link", to, link });
  }
  async sendSignupConfirm(to: string, link: string) {
    this.lastLink = link;
    this.lastKind = "signup-confirm";
    this.log({ event: "signup-confirm", to, link });
  }
}

/** Sends through Resend's HTTP API (https://resend.com); any provider with a JSON endpoint fits the same shape. */
export class ResendMailer implements Mailer {
  constructor(private readonly apiKey: string, private readonly from: string, private readonly fetchImpl: typeof fetch = fetch) {}
  async sendMagicLink(to: string, link: string) {
    await this.send(to, "Your 0uroboros sign-in link",
      `Open this link to sign in to 0uroboros. It works once and expires in 15 minutes.\n\n${link}\n\nIf you did not ask for it, ignore this e-mail.`);
  }
  async sendSignupConfirm(to: string, link: string) {
    await this.send(to, "Confirm your 0uroboros account",
      `Open this link to confirm your e-mail and finish signing up for 0uroboros. It works once and expires in 15 minutes.\n\n${link}\n\nIf you did not ask for it, ignore this e-mail.`);
  }
  private async send(to: string, subject: string, text: string) {
    const response = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [to], subject, text }),
    });
    if (!response.ok) throw new Error(`mail provider answered ${response.status}`);
  }
}

/** Checks a native credential with its provider and returns the stable subject (Steam id, Apple `sub`). */
export interface IdentityVerifier {
  verify(credential: string): Promise<{ subject: string; name?: string; email?: string | null }>;
}

/**
 * Steam session tickets (`steamworks.js` `auth.getSessionTicketWithSteamId`) are checked with the Steam Web API.
 * Needs a publisher Web API key and the app id from the Steamworks partner site.
 */
export class SteamVerifier implements IdentityVerifier {
  constructor(private readonly webApiKey: string, private readonly appId: string, private readonly fetchImpl: typeof fetch = fetch) {}
  async verify(ticket: string) {
    if (!/^[0-9a-fA-F]{40,4096}$/.test(ticket)) throw new AuthError(400, "That is not a Steam session ticket.");
    const url = `https://partner.steam-api.com/ISteamUserAuth/AuthenticateUserTicket/v1/?key=${encodeURIComponent(this.webApiKey)}&appid=${encodeURIComponent(this.appId)}&ticket=${ticket}`;
    const response = await this.fetchImpl(url);
    if (!response.ok) throw new AuthError(502, `Steam answered ${response.status}.`);
    const body = await response.json() as { response?: { params?: { result?: string; steamid?: string; vacbanned?: boolean; publisherbanned?: boolean }; error?: { errorcode: number; errordesc: string } } };
    const params = body.response?.params;
    if (!params || params.result !== "OK" || !params.steamid) throw new AuthError(401, body.response?.error?.errordesc ?? "Steam did not accept the ticket.");
    if (params.publisherbanned) throw new AuthError(403, "This Steam account is banned from 0uroboros.");
    return { subject: params.steamid };
  }
}

/**
 * Sign in with Apple identity tokens are RS256 JWTs; the key comes from Apple's JWKS, the audience is the app's bundle id
 * (or Services id on the web). Only the `sub` is stored.
 */
export class AppleVerifier implements IdentityVerifier {
  private keys: { kid: string; key: import("node:crypto").KeyObject }[] = [];
  private fetchedAt = 0;
  constructor(private readonly audiences: string[], private readonly fetchImpl: typeof fetch = fetch, private readonly now: () => number = Date.now) {}
  async verify(identityToken: string) {
    const [h, p, s] = identityToken.split(".");
    if (!h || !p || !s) throw new AuthError(400, "That is not an Apple identity token.");
    const header = JSON.parse(Buffer.from(h, "base64url").toString()) as { alg?: string; kid?: string };
    const payload = JSON.parse(Buffer.from(p, "base64url").toString()) as { iss?: string; aud?: string | string[]; exp?: number; sub?: string; email?: string };
    if (header.alg !== "RS256" || !header.kid) throw new AuthError(400, "Unsupported Apple token.");
    const key = await this.keyFor(header.kid);
    const { createVerify } = await import("node:crypto");
    const valid = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(key, Buffer.from(s, "base64url"));
    const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud ?? ""];
    if (!valid || payload.iss !== "https://appleid.apple.com" || !audience.some(a => this.audiences.includes(a)) || !payload.exp || payload.exp * 1000 < this.now() || !payload.sub) {
      throw new AuthError(401, "Apple did not accept the sign-in.");
    }
    return { subject: payload.sub, email: payload.email ?? null };
  }
  private async keyFor(kid: string) {
    if (!this.keys.some(k => k.kid === kid) || this.now() - this.fetchedAt > 3_600_000) {
      const response = await this.fetchImpl("https://appleid.apple.com/auth/keys");
      if (!response.ok) throw new AuthError(502, `Apple answered ${response.status}.`);
      const { keys } = await response.json() as { keys: ({ kid: string } & Record<string, unknown>)[] };
      const { createPublicKey } = await import("node:crypto");
      this.keys = keys.map(jwk => ({ kid: jwk.kid, key: createPublicKey({ key: jwk as unknown as JsonWebKey, format: "jwk" }) }));
      this.fetchedAt = this.now();
    }
    const found = this.keys.find(k => k.kid === kid);
    if (!found) throw new AuthError(401, "Apple did not accept the sign-in.");
    return found.key;
  }
}

export type AuthConfig = {
  store: Store;
  mailer: Mailer;
  /** Where the server is reachable from the player's browser, e.g. https://play-api.example.com. */
  publicUrl: string;
  /** Native identity providers available on this server; absent providers answer 404. */
  identities?: Partial<Record<IdentityProvider, IdentityVerifier>>;
  /** Local-only: allows POST /auth/dev-login. Must stay off in hosted production. */
  allowDevLogin?: boolean;
  now?: () => number;
};

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
export const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");
export const newToken = () => randomBytes(32).toString("base64url");
/** Fallback when a native identity has no suggested name. */
const nameFromEmail = (email: string) =>
  email.split("@")[0]!.replace(/[._+-]+/g, "-").replace(/[^A-Za-z0-9_-]/g, "").slice(0, USERNAME_MAX) || "Player";

export class AuthError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function normaliseUsername(raw: string): string | null {
  const name = raw.trim();
  return USERNAME.test(name) ? name : null;
}

export function parseAccountAvatar(raw: unknown): AccountAvatar | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.src !== "string" || !value.src.trim()) return null;
  if (typeof value.label !== "string" || !value.label.trim()) return null;
  const focus = typeof value.focus === "string" && value.focus.trim() ? value.focus.trim() : "50% 20%";
  const avatar: AccountAvatar = { src: value.src.trim(), label: value.label.trim().slice(0, 64), focus };
  if (typeof value.zoom === "number" && Number.isFinite(value.zoom)) avatar.zoom = Math.min(4, Math.max(1, value.zoom));
  if (typeof value.x === "number" && Number.isFinite(value.x)) avatar.x = Math.min(200, Math.max(-200, value.x));
  if (typeof value.y === "number" && Number.isFinite(value.y)) avatar.y = Math.min(200, Math.max(-200, value.y));
  return avatar;
}

export class Auth {
  private readonly now: () => number;
  constructor(private readonly config: AuthConfig) { this.now = config.now ?? Date.now; }

  /**
   * Starts signup: stores a pending username+email and mails a confirm link.
   * Returns the same bland message whether or not the address is already registered.
   */
  async signup(rawUsername: string, rawEmail: string): Promise<void> {
    const username = normaliseUsername(rawUsername);
    if (!username) throw new AuthError(400, `Pick a username of 1–${USERNAME_MAX} letters, numbers, _ or -.`);
    const email = normaliseEmail(rawEmail);
    if (!email) throw new AuthError(400, "That does not look like an e-mail address.");
    const now = this.now();
    const existing = this.config.store.accountByEmail(email);
    if (existing?.emailVerifiedAt) {
      // Do not reveal that the address is taken; still succeed without mailing a confirm.
      return;
    }
    const taken = this.config.store.accountByName(username);
    if (taken && taken.email !== email) throw new AuthError(400, "That username is taken.");
    const pendingName = this.config.store.pendingSignupByName(username, now);
    if (pendingName && pendingName.email !== email) throw new AuthError(400, "That username is taken.");
    if (this.config.store.livePendingSignups(email, now) >= MAGIC_LINKS_PER_EMAIL) {
      throw new AuthError(429, "A confirmation was sent recently. Check your inbox or try again in a few minutes.");
    }
    const token = newToken();
    this.config.store.savePendingSignup({
      email, username, tokenHash: hashToken(token), expiresAt: now + MAGIC_LINK_TTL_MS, createdAt: now,
    });
    const link = `${this.config.publicUrl.replace(/\/$/, "")}/auth/verify-signup?token=${token}`;
    if (this.config.mailer.sendSignupConfirm) await this.config.mailer.sendSignupConfirm(email, link);
    else await this.config.mailer.sendMagicLink(email, link);
  }

  /** Consumes a signup confirm token, creates the verified account, and opens a session. */
  verifySignup(token: string): { session: string; account: Account } {
    const now = this.now();
    const pending = token ? this.config.store.consumePendingSignup(hashToken(token), now) : null;
    if (!pending) throw new AuthError(400, "That confirmation link has expired or was already used. Request a new one.");
    let account = this.config.store.accountByEmail(pending.email);
    if (account?.emailVerifiedAt) return { session: this.openSession(account), account };
    if (account) {
      const other = this.config.store.accountByName(pending.username);
      if (other && other.id !== account.id) throw new AuthError(400, "That username is taken.");
      this.config.store.renameAccount(account.id, pending.username);
      this.config.store.markAccountVerified(account.id, now);
      account = { ...account, name: pending.username, emailVerifiedAt: now };
      return { session: this.openSession(account), account };
    }
    const taken = this.config.store.accountByName(pending.username);
    if (taken) throw new AuthError(400, "That username is taken.");
    account = this.createAccount(pending.email, pending.username, now);
    return { session: this.openSession(account), account };
  }

  /**
   * Mails a one-time sign-in link for verified accounts only.
   * Unknown / unverified addresses still succeed without mailing, so they cannot be probed.
   */
  async requestLink(rawEmail: string): Promise<void> {
    const email = normaliseEmail(rawEmail);
    if (!email) throw new AuthError(400, "That does not look like an e-mail address.");
    const now = this.now();
    const account = this.config.store.accountByEmail(email);
    if (!account?.emailVerifiedAt) return;
    if (this.config.store.liveMagicTokens(email, now) >= MAGIC_LINKS_PER_EMAIL) {
      throw new AuthError(429, "A link was sent recently. Check your inbox or try again in a few minutes.");
    }
    const token = newToken();
    this.config.store.saveMagicToken(hashToken(token), email, now + MAGIC_LINK_TTL_MS);
    await this.config.mailer.sendMagicLink(email, `${this.config.publicUrl.replace(/\/$/, "")}/auth/verify?token=${token}`);
  }

  /** Exchanges a mailed sign-in token for a session; never creates accounts. */
  verify(token: string): { session: string; account: Account } {
    const now = this.now();
    const email = token ? this.config.store.consumeMagicToken(hashToken(token), now) : null;
    if (!email) throw new AuthError(400, "That sign-in link has expired or was already used. Request a new one.");
    const account = this.config.store.accountByEmail(email);
    if (!account?.emailVerifiedAt) throw new AuthError(400, "That sign-in link has expired or was already used. Request a new one.");
    return { session: this.openSession(account), account };
  }

  /**
   * Native sign-in (Steam on desktop, Apple on iPad): the host's credential is checked with the provider and mapped to
   * an account. A signed-in player (`linkTo`) gets the identity attached to their existing account instead; otherwise the
   * identity's e-mail (Apple) joins an existing e-mail account, and failing that a new verified account is created.
   */
  async signInWith(provider: IdentityProvider, credential: string, suggestedName?: string, linkTo?: Account | null): Promise<{ session: string; account: Account }> {
    const verifier = this.config.identities?.[provider];
    if (!verifier) throw new AuthError(404, `${provider} sign-in is not enabled on this server.`);
    const identity = await verifier.verify(credential);
    let account = this.config.store.accountByIdentity(provider, identity.subject);
    if (!account) {
      const email = identity.email ? normaliseEmail(identity.email) : null;
      account = linkTo ?? (email ? this.config.store.accountByEmail(email) : null) ?? null;
      if (!account) {
        const raw = (suggestedName ?? identity.name ?? "").trim() || (email ? nameFromEmail(email) : "Player");
        const username = normaliseUsername(raw.slice(0, USERNAME_MAX))
          ?? normaliseUsername(raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, USERNAME_MAX))
          ?? `P${randomBytes(4).toString("hex")}`.slice(0, USERNAME_MAX);
        let unique = username;
        let n = 0;
        while (this.config.store.accountByName(unique)) {
          n += 1;
          const suffix = String(n);
          unique = `${username.slice(0, USERNAME_MAX - suffix.length)}${suffix}`;
        }
        account = this.createAccount(email, unique, this.now());
      }
      this.config.store.linkIdentity(provider, identity.subject, account.id);
    }
    return { session: this.openSession(account), account };
  }

  /**
   * Local-dev skip: open a session for a verified account without mailing a link.
   * Disabled unless `allowDevLogin` is set (ConsoleMailer / non-Fly servers only).
   */
  devLogin(rawEmail?: string): { session: string; account: Account } {
    if (!this.config.allowDevLogin) throw new AuthError(404, "Dev login is not enabled on this server.");
    const email = rawEmail?.trim() ? normaliseEmail(rawEmail) : null;
    if (rawEmail?.trim() && !email) throw new AuthError(400, "That does not look like an e-mail address.");
    let account = email ? this.config.store.accountByEmail(email) : null;
    if (email && account && !account.emailVerifiedAt) throw new AuthError(400, "That account is not verified.");
    if (email && !account) throw new AuthError(400, "No verified account for that e-mail.");
    if (!account?.emailVerifiedAt) {
      const preferred = this.config.store.accountByName("T-Minu5") ?? this.config.store.accountByName("Dev")
        ?? this.config.store.accountByEmail("dev@localhost");
      account = preferred?.emailVerifiedAt ? preferred : null;
    }
    if (!account) {
      const existing = this.config.store.accountByEmail("dev@local.test");
      if (existing) {
        if (!existing.emailVerifiedAt) this.config.store.markAccountVerified(existing.id, this.now());
        account = { ...existing, emailVerifiedAt: existing.emailVerifiedAt ?? this.now() };
      } else {
        account = this.createVerified("dev@local.test", "Dev");
      }
    }
    return { session: this.openSession(account), account };
  }

  /** Creates a verified account immediately (seed scripts / admin). */
  createVerified(email: string | null, username: string): Account {
    const name = normaliseUsername(username);
    if (!name) throw new AuthError(400, `Pick a username of 1–${USERNAME_MAX} letters, numbers, _ or -.`);
    if (this.config.store.accountByName(name)) throw new AuthError(400, "That username is taken.");
    const normalised = email ? normaliseEmail(email) : null;
    if (email && !normalised) throw new AuthError(400, "That does not look like an e-mail address.");
    if (normalised && this.config.store.accountByEmail(normalised)) throw new AuthError(400, "That e-mail is already registered.");
    return this.createAccount(normalised, name, this.now());
  }

  private createAccount(email: string | null, name: string, verifiedAt: number | null): Account {
    const account: Account = {
      id: `acct_${randomBytes(12).toString("base64url")}`,
      email,
      name,
      createdAt: this.now(),
      emailVerifiedAt: verifiedAt,
      avatar: null,
    };
    this.config.store.createAccount(account);
    return account;
  }
  private openSession(account: Account): string {
    const session = newToken();
    this.config.store.saveSession(hashToken(session), account.id, this.now() + SESSION_TTL_MS);
    return session;
  }

  authenticate(session: string | null | undefined): Account | null {
    return session ? this.config.store.sessionAccount(hashToken(session), this.now()) : null;
  }

  signOut(session: string) { this.config.store.deleteSession(hashToken(session)); }

  rename(account: Account, rawName: string): Account {
    const name = normaliseUsername(rawName);
    if (!name) throw new AuthError(400, `Pick a username of 1–${USERNAME_MAX} letters, numbers, _ or -.`);
    const other = this.config.store.accountByName(name);
    if (other && other.id !== account.id) throw new AuthError(400, "That username is taken.");
    this.config.store.renameAccount(account.id, name);
    return { ...account, name };
  }

  setAvatar(account: Account, raw: unknown): Account {
    const avatar = parseAccountAvatar(raw);
    if (!avatar) throw new AuthError(400, "Pick a card portrait for your avatar.");
    this.config.store.setAccountAvatar(account.id, avatar);
    return { ...account, avatar };
  }
}

export function normaliseEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return EMAIL.test(email) ? email : null;
}

/** Waitlist interest while public signup is closed. */
export function captureLead(store: Store, raw: { firstName: string; lastName: string; email: string }, now = Date.now()): void {
  const firstName = raw.firstName.trim().replace(/\s+/g, " ").slice(0, 40);
  const lastName = raw.lastName.trim().replace(/\s+/g, " ").slice(0, 40);
  const email = normaliseEmail(raw.email);
  if (!firstName || !lastName) throw new AuthError(400, "Enter your first and last name.");
  if (!email) throw new AuthError(400, "That does not look like an e-mail address.");
  store.saveLead({ firstName, lastName, email, createdAt: now });
}
