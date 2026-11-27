/**
 * Persistence for finished games and player accounts. `MemoryStore` serves tests and in-process play; `SqliteStore`
 * uses node:sqlite so the hosted server needs no native module.
 *
 * Accounts are keyed by e-mail (web magic link) and later by Steam id / Apple id, all mapping to one internal id.
 * Only hashes of magic-link and session tokens are stored.
 */
import type { PlayerId } from "@0uroboros/engine/game";
import type { MatchReport } from "@0uroboros/engine/runtime";
import type { Command, GameResult, RoomMode, RoomSettings } from "@0uroboros/protocol/messages";
import type { AccountSeasonStats, SeasonMetricTotals } from "./seasonStats";
import { DEFAULT_SEASON_ID, SEASON_METRIC_KEYS } from "./seasonStats";

/** Something the server did to the table on its own: a timer firing, the AI drafting, a forfeit. */
export type SystemCommand = { type: "system"; action: "expireDraft" | "nextCycle" | "choiceTimeout" | "autoEndTurn" | "inactivityConcede" | "aiDraftStep" | "forfeit" | "abandon"; seat?: PlayerId; reason?: string };
export type CommandRecord = { seq: number; seat: PlayerId | null; at: number; command: Command | SystemCommand };

/** Everything needed to rebuild a game move by move: the seed, the table rules and the ordered commands. */
export type ReplayRecord = {
  code: string; mode: RoomMode; settings: RoomSettings; seed: number; aiSeats: PlayerId[]; seatNames: [string, string];
  contentRevision: number | null; startedAt: number; endedAt: number; commands: CommandRecord[];
};

export type ResultRecord = {
  code: string; mode: RoomMode; seatNames: [string, string]; aiSeats: PlayerId[]; startedAt: number; endedAt: number; cycles: number; result: GameResult;
  /** Account ids in each seat; null for guests and the AI. */
  accountIds?: [string | null, string | null];
  /** The engine's match report, the evidence Eco-Strat reads. Null when the game never reached a report. */
  report?: MatchReport | null;
  /** The pack opponent an `ai` table played, by id; absent for pvp. */
  opponent?: string;
};

/** Card-gallery crop stored on the account (same shape the client uses for seat portraits). */
export type AccountAvatar = {
  src: string;
  label: string;
  focus: string;
  zoom?: number;
  x?: number;
  y?: number;
};
export type Account = {
  id: string;
  email: string | null;
  name: string;
  createdAt: number;
  /** Set when e-mail confirmation (or native identity) finished; null means not playable via magic link. */
  emailVerifiedAt: number | null;
  avatar: AccountAvatar | null;
};
export type PendingSignup = {
  email: string;
  username: string;
  tokenHash: string;
  expiresAt: number;
  createdAt: number;
};
export type IdentityProvider = "steam" | "apple";
/** An account's Elo standing from rated (pvp, both signed in) games. */
export type Rating = { accountId: string; elo: number; games: number; wins: number; losses: number; ties: number; updatedAt: number };
/** A published content pack the server has played, kept so clients and replays can fetch it by hash. */
export type PackRecord = { hash: string; revision: number | null; document: unknown; publishedAt: number };

export interface Store {
  saveResult(record: ResultRecord): void;
  saveReplay(replay: ReplayRecord): void;
  loadReplay(code: string): ReplayRecord | null;
  listResults(limit?: number): ResultRecord[];
  /** Results that ended after `since` (ms), oldest first, for evidence export. */
  resultsSince(since: number, limit?: number): ResultRecord[];

  accountByEmail(email: string): Account | null;
  accountById(id: string): Account | null;
  /** Case-insensitive username lookup among accounts. */
  accountByName(name: string): Account | null;
  createAccount(account: Account): void;
  renameAccount(id: string, name: string): void;
  markAccountVerified(id: string, at: number): void;
  setAccountAvatar(id: string, avatar: AccountAvatar | null): void;
  /** External identities (Steam id, Apple subject) that map onto an account. */
  accountByIdentity(provider: IdentityProvider, subject: string): Account | null;
  linkIdentity(provider: IdentityProvider, subject: string, accountId: string): void;

  saveMagicToken(tokenHash: string, email: string, expiresAt: number): void;
  /** Returns the e-mail the token was issued to and deletes it; null when unknown or expired. */
  consumeMagicToken(tokenHash: string, now: number): string | null;
  /** Magic links issued to this e-mail that are still live, for rate limiting. */
  liveMagicTokens(email: string, now: number): number;

  savePendingSignup(pending: PendingSignup): void;
  /** Live pending signup for this e-mail, if any. */
  pendingSignupByEmail(email: string, now: number): PendingSignup | null;
  /** Live pending signup holding this username (case-insensitive). */
  pendingSignupByName(name: string, now: number): PendingSignup | null;
  /** Consumes a signup token; null when unknown or expired. */
  consumePendingSignup(tokenHash: string, now: number): PendingSignup | null;
  livePendingSignups(email: string, now: number): number;

  /** Waitlist / interest leads captured while signup is closed. */
  saveLead(lead: { firstName: string; lastName: string; email: string; createdAt: number }): void;

  saveSession(tokenHash: string, accountId: string, expiresAt: number): void;
  sessionAccount(tokenHash: string, now: number): Account | null;
  deleteSession(tokenHash: string): void;

  rating(accountId: string): Rating | null;
  saveRating(rating: Rating): void;

  /** Active season id for player stats (defaults to season-1). */
  seasonId?(): string;
  seasonStats(seasonId: string, accountId: string): AccountSeasonStats | null;
  saveSeasonStats(stats: AccountSeasonStats): void;
  hasSeasonMatch?(seasonId: string, accountId: string, matchCode: string): boolean;
  markSeasonMatch?(seasonId: string, accountId: string, matchCode: string): void;

  savePack(pack: PackRecord): void;
  pack(hash: string): PackRecord | null;
  /** Newest first. */
  listPacks(): PackRecord[];
  /** Drops every pack but the newest `keep` (the current and its predecessor by default). */
  prunePacks(keep: number): void;

  close(): void;
}

export class MemoryStore implements Store {
  readonly results: ResultRecord[] = [];
  readonly replays = new Map<string, ReplayRecord>();
  readonly accounts = new Map<string, Account>();
  private readonly identities = new Map<string, string>();
  private readonly magic = new Map<string, { email: string; expiresAt: number }>();
  private readonly pending = new Map<string, PendingSignup>();
  readonly leads: { firstName: string; lastName: string; email: string; createdAt: number }[] = [];
  private readonly sessions = new Map<string, { accountId: string; expiresAt: number }>();
  private readonly ratings = new Map<string, Rating>();
  private readonly packs = new Map<string, PackRecord>();
  private readonly seasonStatsMap = new Map<string, AccountSeasonStats>();
  private readonly seasonMatches = new Set<string>();
  private readonly activeSeason: string;

  constructor(seasonId = DEFAULT_SEASON_ID) { this.activeSeason = seasonId; }

  saveResult(record: ResultRecord) { this.results.push(record); }
  saveReplay(replay: ReplayRecord) { this.replays.set(replay.code, replay); }
  loadReplay(code: string) { return this.replays.get(code) ?? null; }
  listResults(limit = 50) { return this.results.slice(-limit).reverse(); }
  resultsSince(since: number, limit = 200) { return this.results.filter(record => record.endedAt > since).slice(0, limit); }

  accountByEmail(email: string) { for (const account of this.accounts.values()) if (account.email === email) return account; return null; }
  accountById(id: string) { return this.accounts.get(id) ?? null; }
  accountByName(name: string) {
    const key = name.trim().toLowerCase();
    for (const account of this.accounts.values()) if (account.name.toLowerCase() === key) return account;
    return null;
  }
  createAccount(account: Account) { this.accounts.set(account.id, { ...account, avatar: account.avatar ? { ...account.avatar } : null }); }
  renameAccount(id: string, name: string) { const account = this.accounts.get(id); if (account) this.accounts.set(id, { ...account, name }); }
  markAccountVerified(id: string, at: number) {
    const account = this.accounts.get(id);
    if (account) this.accounts.set(id, { ...account, emailVerifiedAt: at });
  }
  setAccountAvatar(id: string, avatar: AccountAvatar | null) {
    const account = this.accounts.get(id);
    if (account) this.accounts.set(id, { ...account, avatar: avatar ? { ...avatar } : null });
  }
  accountByIdentity(provider: IdentityProvider, subject: string) { const id = this.identities.get(`${provider}:${subject}`); return id ? this.accounts.get(id) ?? null : null; }
  linkIdentity(provider: IdentityProvider, subject: string, accountId: string) { this.identities.set(`${provider}:${subject}`, accountId); }

  saveMagicToken(tokenHash: string, email: string, expiresAt: number) { this.magic.set(tokenHash, { email, expiresAt }); }
  consumeMagicToken(tokenHash: string, now: number) {
    const entry = this.magic.get(tokenHash);
    this.magic.delete(tokenHash);
    return entry && entry.expiresAt > now ? entry.email : null;
  }
  liveMagicTokens(email: string, now: number) { let count = 0; for (const entry of this.magic.values()) if (entry.email === email && entry.expiresAt > now) count++; return count; }

  savePendingSignup(pending: PendingSignup) {
    for (const [hash, row] of this.pending) if (row.email === pending.email) this.pending.delete(hash);
    this.pending.set(pending.tokenHash, { ...pending });
  }
  pendingSignupByEmail(email: string, now: number) {
    for (const row of this.pending.values()) if (row.email === email && row.expiresAt > now) return { ...row };
    return null;
  }
  pendingSignupByName(name: string, now: number) {
    const key = name.trim().toLowerCase();
    for (const row of this.pending.values()) if (row.username.toLowerCase() === key && row.expiresAt > now) return { ...row };
    return null;
  }
  consumePendingSignup(tokenHash: string, now: number) {
    const entry = this.pending.get(tokenHash);
    this.pending.delete(tokenHash);
    return entry && entry.expiresAt > now ? { ...entry } : null;
  }
  livePendingSignups(email: string, now: number) {
    let count = 0;
    for (const row of this.pending.values()) if (row.email === email && row.expiresAt > now) count++;
    return count;
  }

  saveLead(lead: { firstName: string; lastName: string; email: string; createdAt: number }) {
    this.leads.push({ ...lead });
  }

  saveSession(tokenHash: string, accountId: string, expiresAt: number) { this.sessions.set(tokenHash, { accountId, expiresAt }); }
  sessionAccount(tokenHash: string, now: number) {
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt <= now) { this.sessions.delete(tokenHash); return null; }
    return this.accounts.get(session.accountId) ?? null;
  }
  deleteSession(tokenHash: string) { this.sessions.delete(tokenHash); }

  rating(accountId: string) { return this.ratings.get(accountId) ?? null; }
  saveRating(rating: Rating) { this.ratings.set(rating.accountId, rating); }

  seasonId() { return this.activeSeason; }
  seasonStats(seasonId: string, accountId: string) { return this.seasonStatsMap.get(`${seasonId}:${accountId}`) ?? null; }
  saveSeasonStats(stats: AccountSeasonStats) { this.seasonStatsMap.set(`${stats.seasonId}:${stats.accountId}`, structuredClone(stats)); }
  hasSeasonMatch(seasonId: string, accountId: string, matchCode: string) { return this.seasonMatches.has(`${seasonId}:${accountId}:${matchCode}`); }
  markSeasonMatch(seasonId: string, accountId: string, matchCode: string) { this.seasonMatches.add(`${seasonId}:${accountId}:${matchCode}`); }

  savePack(pack: PackRecord) { this.packs.set(pack.hash, pack); }
  pack(hash: string) { return this.packs.get(hash) ?? null; }
  listPacks() { return [...this.packs.values()].sort((a, b) => b.publishedAt - a.publishedAt); }
  prunePacks(keep: number) { for (const stale of this.listPacks().slice(keep)) this.packs.delete(stale.hash); }
  close() { /* nothing to release */ }
}

type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): { run(...params: unknown[]): unknown; get(...params: unknown[]): unknown; all(...params: unknown[]): unknown[] };
  close(): void;
};

/** `node:sqlite` is loaded lazily so the module imports cleanly where it is unavailable (the browser, older Node). */
export async function openSqliteStore(file: string, seasonId = DEFAULT_SEASON_ID): Promise<Store> {
  const { DatabaseSync } = await import("node:sqlite") as unknown as { DatabaseSync: new (file: string) => SqliteDatabase };
  // SQLite creates the file but not its folder (`.data/` locally, the volume mount on Fly).
  if (file !== ":memory:") {
    const { mkdirSync } = await import("node:fs");
    const { dirname } = await import("node:path");
    mkdirSync(dirname(file), { recursive: true });
  }
  return new SqliteStore(new DatabaseSync(file), seasonId);
}

export class SqliteStore implements Store {
  private readonly db: SqliteDatabase;
  private readonly activeSeason: string;
  constructor(db: SqliteDatabase, seasonId = DEFAULT_SEASON_ID) {
    this.db = db;
    this.activeSeason = seasonId;
    db.exec(`
      CREATE TABLE IF NOT EXISTS results (
        code TEXT PRIMARY KEY, mode TEXT NOT NULL, seat_names TEXT NOT NULL, ai_seats TEXT NOT NULL,
        started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL, cycles INTEGER NOT NULL,
        winner INTEGER, outcome TEXT NOT NULL, ended_reason TEXT, final_vp TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS replays (code TEXT PRIMARY KEY, started_at INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS results_ended_at ON results (ended_at);
      CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS magic_tokens (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS magic_tokens_email ON magic_tokens (email);
      CREATE TABLE IF NOT EXISTS pending_signups (
        token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, username TEXT NOT NULL,
        expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pending_signups_email ON pending_signups (email);
      CREATE TABLE IF NOT EXISTS leads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        first_name TEXT NOT NULL, last_name TEXT NOT NULL, email TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS leads_email ON leads (email);
      CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS identities (provider TEXT NOT NULL, subject TEXT NOT NULL, account_id TEXT NOT NULL, PRIMARY KEY (provider, subject));
      CREATE TABLE IF NOT EXISTS ratings (account_id TEXT PRIMARY KEY, elo REAL NOT NULL, games INTEGER NOT NULL, wins INTEGER NOT NULL, losses INTEGER NOT NULL, ties INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS packs (hash TEXT PRIMARY KEY, revision INTEGER, document TEXT NOT NULL, published_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS account_season_stats (
        season_id TEXT NOT NULL, account_id TEXT NOT NULL, games_played INTEGER NOT NULL, totals TEXT NOT NULL,
        PRIMARY KEY (season_id, account_id)
      );
      CREATE TABLE IF NOT EXISTS account_season_matches (
        season_id TEXT NOT NULL, account_id TEXT NOT NULL, match_code TEXT NOT NULL,
        PRIMARY KEY (season_id, account_id, match_code)
      );
    `);
    // Columns added after the first release; SQLite has no ADD COLUMN IF NOT EXISTS.
    for (const column of ["account_ids TEXT", "report TEXT", "opponent TEXT"]) {
      try { db.exec(`ALTER TABLE results ADD COLUMN ${column}`); } catch { /* already present */ }
    }
    for (const column of ["email_verified_at INTEGER", "avatar_json TEXT"]) {
      try { db.exec(`ALTER TABLE accounts ADD COLUMN ${column}`); } catch { /* already present */ }
    }
    // Existing accounts predate verification; treat them as already confirmed.
    try { db.exec(`UPDATE accounts SET email_verified_at = created_at WHERE email_verified_at IS NULL AND email IS NOT NULL`); } catch { /* ok */ }
    try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS accounts_name_ci ON accounts (lower(name))`); } catch { /* ok */ }
  }
  saveResult(record: ResultRecord) {
    this.db.prepare(`INSERT OR REPLACE INTO results (code, mode, seat_names, ai_seats, started_at, ended_at, cycles, winner, outcome, ended_reason, final_vp, account_ids, report, opponent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(record.code, record.mode, JSON.stringify(record.seatNames), JSON.stringify(record.aiSeats), record.startedAt, record.endedAt, record.cycles, record.result.winner, record.result.outcome, record.result.endedReason, JSON.stringify(record.result.finalVP),
        JSON.stringify(record.accountIds ?? [null, null]), record.report ? JSON.stringify(record.report) : null, record.opponent ?? null);
  }
  saveReplay(replay: ReplayRecord) {
    this.db.prepare(`INSERT OR REPLACE INTO replays (code, started_at, body) VALUES (?, ?, ?)`).run(replay.code, replay.startedAt, JSON.stringify(replay));
  }
  loadReplay(code: string) {
    const row = this.db.prepare(`SELECT body FROM replays WHERE code = ?`).get(code) as { body: string } | undefined;
    return row ? JSON.parse(row.body) as ReplayRecord : null;
  }
  listResults(limit = 50) {
    return (this.db.prepare(`SELECT * FROM results ORDER BY ended_at DESC LIMIT ?`).all(limit) as Record<string, unknown>[]).map(rowToResult);
  }
  resultsSince(since: number, limit = 200) {
    return (this.db.prepare(`SELECT * FROM results WHERE ended_at > ? ORDER BY ended_at ASC LIMIT ?`).all(since, limit) as Record<string, unknown>[]).map(rowToResult);
  }

  accountByEmail(email: string) { return rowToAccount(this.db.prepare(`SELECT * FROM accounts WHERE email = ?`).get(email)); }
  accountById(id: string) { return rowToAccount(this.db.prepare(`SELECT * FROM accounts WHERE id = ?`).get(id)); }
  accountByName(name: string) { return rowToAccount(this.db.prepare(`SELECT * FROM accounts WHERE lower(name) = lower(?)`).get(name.trim())); }
  createAccount(account: Account) {
    this.db.prepare(`INSERT INTO accounts (id, email, name, created_at, email_verified_at, avatar_json) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(account.id, account.email, account.name, account.createdAt, account.emailVerifiedAt, account.avatar ? JSON.stringify(account.avatar) : null);
  }
  renameAccount(id: string, name: string) { this.db.prepare(`UPDATE accounts SET name = ? WHERE id = ?`).run(name, id); }
  markAccountVerified(id: string, at: number) { this.db.prepare(`UPDATE accounts SET email_verified_at = ? WHERE id = ?`).run(at, id); }
  setAccountAvatar(id: string, avatar: AccountAvatar | null) {
    this.db.prepare(`UPDATE accounts SET avatar_json = ? WHERE id = ?`).run(avatar ? JSON.stringify(avatar) : null, id);
  }
  accountByIdentity(provider: IdentityProvider, subject: string) {
    return rowToAccount(this.db.prepare(`SELECT a.* FROM identities i JOIN accounts a ON a.id = i.account_id WHERE i.provider = ? AND i.subject = ?`).get(provider, subject));
  }
  linkIdentity(provider: IdentityProvider, subject: string, accountId: string) { this.db.prepare(`INSERT OR REPLACE INTO identities (provider, subject, account_id) VALUES (?, ?, ?)`).run(provider, subject, accountId); }

  saveMagicToken(tokenHash: string, email: string, expiresAt: number) { this.db.prepare(`INSERT INTO magic_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)`).run(tokenHash, email, expiresAt); }
  consumeMagicToken(tokenHash: string, now: number) {
    const row = this.db.prepare(`SELECT email, expires_at FROM magic_tokens WHERE token_hash = ?`).get(tokenHash) as { email: string; expires_at: number } | undefined;
    this.db.prepare(`DELETE FROM magic_tokens WHERE token_hash = ? OR expires_at <= ?`).run(tokenHash, now);
    return row && row.expires_at > now ? row.email : null;
  }
  liveMagicTokens(email: string, now: number) {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM magic_tokens WHERE email = ? AND expires_at > ?`).get(email, now) as { n: number }).n;
  }

  savePendingSignup(pending: PendingSignup) {
    this.db.prepare(`DELETE FROM pending_signups WHERE email = ?`).run(pending.email);
    this.db.prepare(`INSERT INTO pending_signups (token_hash, email, username, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(pending.tokenHash, pending.email, pending.username, pending.expiresAt, pending.createdAt);
  }
  pendingSignupByEmail(email: string, now: number) {
    return rowToPending(this.db.prepare(`SELECT * FROM pending_signups WHERE email = ? AND expires_at > ?`).get(email, now));
  }
  pendingSignupByName(name: string, now: number) {
    return rowToPending(this.db.prepare(`SELECT * FROM pending_signups WHERE lower(username) = lower(?) AND expires_at > ?`).get(name.trim(), now));
  }
  consumePendingSignup(tokenHash: string, now: number) {
    const row = this.db.prepare(`SELECT * FROM pending_signups WHERE token_hash = ?`).get(tokenHash);
    this.db.prepare(`DELETE FROM pending_signups WHERE token_hash = ? OR expires_at <= ?`).run(tokenHash, now);
    const pending = rowToPending(row);
    return pending && pending.expiresAt > now ? pending : null;
  }
  livePendingSignups(email: string, now: number) {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM pending_signups WHERE email = ? AND expires_at > ?`).get(email, now) as { n: number }).n;
  }

  saveLead(lead: { firstName: string; lastName: string; email: string; createdAt: number }) {
    this.db.prepare(`INSERT INTO leads (first_name, last_name, email, created_at) VALUES (?, ?, ?, ?)`)
      .run(lead.firstName, lead.lastName, lead.email, lead.createdAt);
  }

  saveSession(tokenHash: string, accountId: string, expiresAt: number) { this.db.prepare(`INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)`).run(tokenHash, accountId, expiresAt); }
  sessionAccount(tokenHash: string, now: number) {
    const row = this.db.prepare(`SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?`).get(tokenHash, now);
    return rowToAccount(row);
  }
  deleteSession(tokenHash: string) { this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash); }

  rating(accountId: string) {
    const r = this.db.prepare(`SELECT * FROM ratings WHERE account_id = ?`).get(accountId) as Record<string, unknown> | undefined;
    return r ? { accountId: r.account_id as string, elo: r.elo as number, games: r.games as number, wins: r.wins as number, losses: r.losses as number, ties: r.ties as number, updatedAt: r.updated_at as number } : null;
  }
  saveRating(rating: Rating) {
    this.db.prepare(`INSERT OR REPLACE INTO ratings (account_id, elo, games, wins, losses, ties, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(rating.accountId, rating.elo, rating.games, rating.wins, rating.losses, rating.ties, rating.updatedAt);
  }

  seasonId() { return this.activeSeason; }
  seasonStats(seasonId: string, accountId: string): AccountSeasonStats | null {
    const row = this.db.prepare(`SELECT * FROM account_season_stats WHERE season_id = ? AND account_id = ?`).get(seasonId, accountId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const totals = JSON.parse(row.totals as string) as SeasonMetricTotals;
    for (const key of SEASON_METRIC_KEYS) if (typeof totals[key] !== "number") totals[key] = 0;
    return { seasonId: row.season_id as string, accountId: row.account_id as string, gamesPlayed: row.games_played as number, totals };
  }
  saveSeasonStats(stats: AccountSeasonStats) {
    this.db.prepare(`INSERT OR REPLACE INTO account_season_stats (season_id, account_id, games_played, totals) VALUES (?, ?, ?, ?)`)
      .run(stats.seasonId, stats.accountId, stats.gamesPlayed, JSON.stringify(stats.totals));
  }
  hasSeasonMatch(seasonId: string, accountId: string, matchCode: string) {
    return !!this.db.prepare(`SELECT 1 AS ok FROM account_season_matches WHERE season_id = ? AND account_id = ? AND match_code = ?`).get(seasonId, accountId, matchCode);
  }
  markSeasonMatch(seasonId: string, accountId: string, matchCode: string) {
    this.db.prepare(`INSERT OR IGNORE INTO account_season_matches (season_id, account_id, match_code) VALUES (?, ?, ?)`).run(seasonId, accountId, matchCode);
  }

  savePack(pack: PackRecord) {
    this.db.prepare(`INSERT OR REPLACE INTO packs (hash, revision, document, published_at) VALUES (?, ?, ?, ?)`).run(pack.hash, pack.revision, JSON.stringify(pack.document), pack.publishedAt);
  }
  pack(hash: string) { return rowToPack(this.db.prepare(`SELECT * FROM packs WHERE hash = ?`).get(hash)); }
  listPacks() { return (this.db.prepare(`SELECT * FROM packs ORDER BY published_at DESC`).all() as unknown[]).map(rowToPack).filter((pack): pack is PackRecord => pack !== null); }
  prunePacks(keep: number) {
    this.db.prepare(`DELETE FROM packs WHERE hash NOT IN (SELECT hash FROM packs ORDER BY published_at DESC LIMIT ?)`).run(keep);
  }
  close() { this.db.close(); }
}

function rowToPack(row: unknown): PackRecord | null {
  if (!row) return null;
  const r = row as Record<string, unknown>;
  return { hash: r.hash as string, revision: (r.revision as number | null) ?? null, document: JSON.parse(r.document as string), publishedAt: r.published_at as number };
}

function rowToResult(row: Record<string, unknown>): ResultRecord {
  return {
    code: row.code as string, mode: row.mode as RoomMode, seatNames: JSON.parse(row.seat_names as string), aiSeats: JSON.parse(row.ai_seats as string),
    startedAt: row.started_at as number, endedAt: row.ended_at as number, cycles: row.cycles as number,
    result: { winner: row.winner as PlayerId | null, outcome: row.outcome as GameResult["outcome"], endedReason: row.ended_reason as string | null, finalVP: JSON.parse(row.final_vp as string) },
    accountIds: row.account_ids ? JSON.parse(row.account_ids as string) : [null, null],
    report: row.report ? JSON.parse(row.report as string) as MatchReport : null,
    ...(row.opponent ? { opponent: row.opponent as string } : {}),
  };
}
function parseAvatar(raw: unknown): AccountAvatar | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as AccountAvatar;
    if (!parsed?.src || !parsed.label) return null;
    return {
      src: parsed.src,
      label: parsed.label,
      focus: parsed.focus || "50% 20%",
      ...(typeof parsed.zoom === "number" ? { zoom: parsed.zoom } : {}),
      ...(typeof parsed.x === "number" ? { x: parsed.x } : {}),
      ...(typeof parsed.y === "number" ? { y: parsed.y } : {}),
    };
  } catch { return null; }
}

function rowToAccount(row: unknown): Account | null {
  if (!row) return null;
  const r = row as Record<string, unknown>;
  const verified = r.email_verified_at;
  return {
    id: r.id as string,
    email: (r.email as string | null) ?? null,
    name: r.name as string,
    createdAt: r.created_at as number,
    emailVerifiedAt: typeof verified === "number" ? verified : verified == null ? null : Number(verified) || null,
    avatar: parseAvatar(r.avatar_json),
  };
}

function rowToPending(row: unknown): PendingSignup | null {
  if (!row) return null;
  const r = row as Record<string, unknown>;
  return {
    email: r.email as string,
    username: r.username as string,
    tokenHash: r.token_hash as string,
    expiresAt: r.expires_at as number,
    createdAt: r.created_at as number,
  };
}
