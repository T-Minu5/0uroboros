/**
 * Phase 4: e-mail magic-link sign-in, account-named seats over the wire, and the evidence route that feeds
 * Eco-Strat `online-pvp` games.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { publishedContent, PACK_REVISION } from "@0uroboros/content/document";
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from "@0uroboros/protocol/messages";
import { AppleVerifier, Auth, AuthError, ConsoleMailer, MAGIC_LINKS_PER_EMAIL, MAGIC_LINK_TTL_MS, ResendMailer, SESSION_TTL_MS, SteamVerifier } from "@0uroboros/server/auth";
import { GameServer } from "@0uroboros/server/gameServer";
import { MemoryStore, SqliteStore, type ResultRecord, type Store } from "@0uroboros/server/store";
import { createOnlineEvidence, evidenceFromOnline, type OnlineResult } from "../server/agents/onlineEvidence";
import type { GameEvidence } from "../server/agents/evidence";
import type { MatchReport } from "@0uroboros/engine/runtime";

const content = publishedContent();
const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;

async function sqlite(): Promise<Store> {
  const { DatabaseSync } = await import("node:sqlite");
  return new SqliteStore(new DatabaseSync(":memory:") as unknown as ConstructorParameters<typeof SqliteStore>[0]);
}

describe("magic-link auth", () => {
  for (const [label, open] of [["memory", async () => new MemoryStore() as Store], ["sqlite", sqlite]] as const) {
    it(`${label}: signup confirm creates a verified account; magic link signs the same account back in`, async () => {
      const store = await open();
      let now = 1_000_000;
      const mailer = new ConsoleMailer();
      const auth = new Auth({ store, mailer, publicUrl: "https://api.test/", now: () => now });

      await expect(auth.signup("Ada", "not an email")).rejects.toBeInstanceOf(AuthError);
      await auth.signup("Ada", "  Ada@Example.COM ");
      expect(mailer.lastKind).toBe("signup-confirm");
      expect(mailer.lastLink).toMatch(/^https:\/\/api\.test\/auth\/verify-signup\?token=[A-Za-z0-9_-]{40,}$/);
      const confirm = tokenOf(mailer.lastLink!);

      const first = auth.verifySignup(confirm);
      expect(first.account).toMatchObject({ email: "ada@example.com", name: "Ada" });
      expect(first.account.emailVerifiedAt).toBe(now);
      expect(() => auth.verifySignup(confirm)).toThrow(/expired or was already used/);
      expect(auth.authenticate(first.session)?.id).toBe(first.account.id);
      expect(auth.authenticate("nonsense")).toBeNull();

      // Login magic link only for verified accounts; renames stick.
      await auth.requestLink("ada@example.com");
      expect(mailer.lastKind).toBe("magic-link");
      const second = auth.verify(tokenOf(mailer.lastLink!));
      expect(second.account.id).toBe(first.account.id);
      auth.rename(second.account, "AdaLove");
      expect(auth.authenticate(first.session)?.name).toBe("AdaLove");

      // Unknown e-mails do not get a login mail; expired tokens fail.
      mailer.lastLink = null;
      await auth.requestLink("bo@example.com");
      expect(mailer.lastLink).toBeNull();
      await auth.requestLink("ada@example.com");
      const stale = tokenOf(mailer.lastLink!);
      now += MAGIC_LINK_TTL_MS + 1;
      expect(() => auth.verify(stale)).toThrow(AuthError);
      expect(auth.authenticate(first.session)).not.toBeNull();
      now += SESSION_TTL_MS;
      expect(auth.authenticate(first.session)).toBeNull();

      auth.signOut(second.session);
      expect(auth.authenticate(second.session)).toBeNull();
      store.close();
    });
  }

  it("refuses a fourth live link to the same verified address and never reveals whether the address exists", async () => {
    const store = new MemoryStore();
    const mailer = new ConsoleMailer();
    const auth = new Auth({ store, mailer, publicUrl: "http://localhost:8787" });
    auth.createVerified("cy@example.com", "Cy");
    for (let i = 0; i < MAGIC_LINKS_PER_EMAIL; i++) await auth.requestLink("cy@example.com");
    await expect(auth.requestLink("cy@example.com")).rejects.toMatchObject({ status: 429 });
    // Unknown addresses succeed without mailing.
    mailer.lastLink = null;
    await expect(auth.requestLink("nobody@example.com")).resolves.toBeUndefined();
    expect(mailer.lastLink).toBeNull();
  });

  it("dev login opens a session only when allowDevLogin is set", async () => {
    const store = new MemoryStore();
    const mailer = new ConsoleMailer();
    const locked = new Auth({ store, mailer, publicUrl: "http://api.test" });
    expect(() => locked.devLogin()).toThrow(/not enabled/);
    const open = new Auth({ store, mailer, publicUrl: "http://api.test", allowDevLogin: true });
    const session = open.devLogin();
    expect(session.account.name).toBe("Dev");
    expect(open.authenticate(session.session)?.id).toBe(session.account.id);
    open.createVerified("ada@example.com", "Ada");
    expect(open.devLogin("ada@example.com").account.name).toBe("Ada");
  });

  it("enforces unique usernames, avatar saves, and login never auto-creates", async () => {
    const store = new MemoryStore();
    const mailer = new ConsoleMailer();
    const auth = new Auth({ store, mailer, publicUrl: "http://api.test" });
    const ada = auth.createVerified("ada@example.com", "Ada");
    await expect(auth.signup("Ada", "other@example.com")).rejects.toMatchObject({ status: 400 });
    await auth.signup("Bo", "bo@example.com");
    const bo = auth.verifySignup(tokenOf(mailer.lastLink!));
    expect(bo.account.name).toBe("Bo");
    expect(() => auth.rename(bo.account, "Ada")).toThrow(/taken/);
    expect(() => auth.rename(bo.account, "TooLongName1")).toThrow(/1–10/);
    const withAvatar = auth.setAvatar(ada, { src: "/assets/card_art/x.png", label: "X", focus: "50% 20%", zoom: 1.5, x: 4, y: -2 });
    expect(withAvatar.avatar).toMatchObject({ label: "X", zoom: 1.5, x: 4, y: -2 });
    expect(store.accountById(ada.id)?.avatar?.label).toBe("X");
    mailer.lastLink = null;
    await auth.requestLink("ghost@example.com");
    expect(mailer.lastLink).toBeNull();
    expect(store.accountByEmail("ghost@example.com")).toBeNull();
  });

  it("ResendMailer posts the link to the provider and surfaces provider failures", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = new ResendMailer("key", "0uroboros <play@test>", async (url, init) => { calls.push({ url: String(url), init: init! }); return new Response("{}", { status: 200 }); });
    await ok.sendMagicLink("ada@example.com", "https://api.test/auth/verify?token=abc");
    expect(calls[0]!.url).toBe("https://api.resend.com/emails");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer key");
    const body = JSON.parse(calls[0]!.init.body as string) as { to: string[]; text: string };
    expect(body.to).toEqual(["ada@example.com"]);
    expect(body.text).toContain("token=abc");
    const down = new ResendMailer("key", "x", async () => new Response("nope", { status: 503 }));
    await expect(down.sendMagicLink("a@b.co", "l")).rejects.toThrow(/503/);
  });
});

describe("native identities", () => {
  const scheduler = { now: () => Date.now(), after: (ms: number, fn: () => void) => { const h = setTimeout(fn, ms); return () => clearTimeout(h); } };

  it("Steam: verifies the ticket with the Web API, creates or finds the account, and links to a signed-in account", async () => {
    const store = new MemoryStore();
    const calls: string[] = [];
    const steam = new SteamVerifier("KEY", "480", (async (url: string | URL | Request) => {
      calls.push(String(url));
      const ticket = new URL(String(url)).searchParams.get("ticket");
      if (ticket === "ab".repeat(20)) return new Response(JSON.stringify({ response: { params: { result: "OK", steamid: "7656119", ownersteamid: "7656119", vacbanned: false, publisherbanned: false } } }));
      if (ticket === "cd".repeat(20)) return new Response(JSON.stringify({ response: { params: { result: "OK", steamid: "7656120", publisherbanned: true } } }));
      return new Response(JSON.stringify({ response: { error: { errorcode: 101, errordesc: "Invalid ticket" } } }));
    }) as typeof fetch);
    const auth = new Auth({ store, mailer: new ConsoleMailer(), publicUrl: "http://api", identities: { steam } });

    const first = await auth.signInWith("steam", "ab".repeat(20), "GamerAda");
    expect(first.account).toMatchObject({ name: "GamerAda", email: null });
    expect(calls[0]).toMatch(/^https:\/\/partner\.steam-api\.com\/ISteamUserAuth\/AuthenticateUserTicket\/v1\/\?key=KEY&appid=480&ticket=abab/);
    const again = await auth.signInWith("steam", "ab".repeat(20), "Renamed");
    expect(again.account.id).toBe(first.account.id);
    expect(again.account.name).toBe("GamerAda");
    await expect(auth.signInWith("steam", "ef".repeat(20))).rejects.toMatchObject({ status: 401 });
    await expect(auth.signInWith("steam", "cd".repeat(20))).rejects.toMatchObject({ status: 403 });
    await expect(auth.signInWith("steam", "not hex")).rejects.toMatchObject({ status: 400 });
    await expect(auth.signInWith("apple", "x")).rejects.toMatchObject({ status: 404 });

    // An e-mail account that signs in on Steam while already signed in gets the Steam id linked, not a second account.
    const mailer = new ConsoleMailer();
    const emailAuth = new Auth({ store, mailer, publicUrl: "http://api", identities: { steam: { verify: async () => ({ subject: "steam-2" }) } } });
    const boAccount = emailAuth.createVerified("bo@example.com", "Bo");
    const linked = await emailAuth.signInWith("steam", "whatever", "BoSteam", boAccount);
    expect(linked.account.id).toBe(boAccount.id);
    expect(store.accountByIdentity("steam", "steam-2")?.id).toBe(boAccount.id);
  });

  it("Apple: accepts only an RS256 token signed by Apple's published key for one of our audiences, and joins by e-mail", async () => {
    const { generateKeyPairSync, createSign } = await import("node:crypto");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
    const now = 1_700_000_000_000;
    const token = (payload: Record<string, unknown>, kid = "k1") => {
      const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const body = `${enc({ alg: "RS256", kid })}.${enc(payload)}`;
      return `${body}.${createSign("RSA-SHA256").update(body).sign(privateKey).toString("base64url")}`;
    };
    const apple = new AppleVerifier(["com.example.ouroboros"], (async () => new Response(JSON.stringify({ keys: [jwk] }))) as typeof fetch, () => now);
    const store = new MemoryStore();
    const mailer = new ConsoleMailer();
    const auth = new Auth({ store, mailer, publicUrl: "http://api", identities: { apple }, now: () => now });

    const ada = { account: auth.createVerified("ada@example.com", "Ada"), session: "" };
    const good = { iss: "https://appleid.apple.com", aud: "com.example.ouroboros", exp: now / 1000 + 300, sub: "001234.abc", email: "ada@example.com" };
    const signedIn = await auth.signInWith("apple", token(good));
    expect(signedIn.account.id).toBe(ada.account.id);
    expect(store.accountByIdentity("apple", "001234.abc")?.id).toBe(ada.account.id);

    await expect(auth.signInWith("apple", token({ ...good, aud: "com.other" }))).rejects.toMatchObject({ status: 401 });
    await expect(auth.signInWith("apple", token({ ...good, exp: now / 1000 - 1 }))).rejects.toMatchObject({ status: 401 });
    await expect(auth.signInWith("apple", token({ ...good, iss: "https://evil" }))).rejects.toMatchObject({ status: 401 });
    await expect(auth.signInWith("apple", token(good, "unknown-kid"))).rejects.toMatchObject({ status: 401 });
    const [h, p] = token(good).split(".");
    await expect(auth.signInWith("apple", `${h}.${p}.AAAA`)).rejects.toMatchObject({ status: 401 });
    const fresh = await auth.signInWith("apple", token({ ...good, sub: "009.new", email: undefined }), "NewPlayer");
    expect(fresh.account).toMatchObject({ name: "NewPlayer", email: null });
  });

  it("exposes /auth/steam over HTTP", async () => {
    const store = new MemoryStore();
    const server = new GameServer({ content, contentRevision: PACK_REVISION, scheduler, store, auth: new Auth({ store, mailer: new ConsoleMailer(), publicUrl: "http://api", identities: { steam: { verify: async ticket => { if (ticket !== "good") throw new AuthError(401, "no"); return { subject: "s1", name: "SteamAda" }; } } } }) });
    const port = await server.listen(0, "127.0.0.1");
    try {
      const base = `http://127.0.0.1:${port}`;
      const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const ok = await (await post("/auth/steam", { ticket: "good" })).json() as { session: string; account: { name: string } };
      expect(ok.account.name).toBe("SteamAda");
      expect((await fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${ok.session}` } })).status).toBe(200);
      expect((await post("/auth/steam", { ticket: "bad" })).status).toBe(401);
      expect((await post("/auth/apple", { identityToken: "x" })).status).toBe(404);
    } finally { await server.close(); }
  });
});

describe("auth over HTTP and the wire", () => {
  const servers: GameServer[] = [];
  afterEach(async () => { await Promise.all(servers.splice(0).map(server => server.close())); });

  async function serve(options: { adminToken?: string; webOrigin?: string } = {}) {
    const store = new MemoryStore();
    const mailer = new ConsoleMailer();
    const server = new GameServer({
      content, contentRevision: PACK_REVISION, scheduler: { now: () => Date.now(), after: (ms, fn) => { const h = setTimeout(fn, ms); return () => clearTimeout(h); } }, store,
      auth: new Auth({ store, mailer, publicUrl: "http://api.test" }), allowedOrigins: ["https://play.test"], ...options,
    });
    servers.push(server);
    const port = await server.listen(0, "127.0.0.1");
    return { server, port, store, mailer, base: `http://127.0.0.1:${port}` };
  }
  const json = (body: unknown, token?: string): RequestInit => ({ method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

  async function connect(port: number, session?: string) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const inbox: ServerMessage[] = [];
    const waiters: ((m: ServerMessage) => void)[] = [];
    socket.on("message", data => { const m = JSON.parse(data.toString()) as ServerMessage; inbox.push(m); for (const w of waiters.splice(0)) w(m); });
    await new Promise<void>((resolve, reject) => { socket.once("open", () => resolve()); socket.once("error", reject); });
    const send = (m: ClientMessage) => socket.send(JSON.stringify(m));
    const until = <T extends ServerMessage>(test: (m: ServerMessage) => boolean) => new Promise<T>((resolve, reject) => {
      const found = inbox.find(test); if (found) return resolve(found as T);
      const timer = setTimeout(() => reject(new Error(`timeout; inbox ${inbox.map(m => m.type)}`)), 5000);
      const check = (m: ServerMessage) => { if (test(m)) { clearTimeout(timer); resolve(m as T); } else waiters.push(check); };
      waiters.push(check);
    });
    send({ type: "hello", protocol: PROTOCOL_VERSION, session });
    const welcome = await until<Extract<ServerMessage, { type: "welcome" }>>(m => m.type === "welcome");
    return { socket, send, until, welcome, close: () => socket.close() };
  }

  it("signs up through HTTP, redirects with a session, and seats the player under the account name", async () => {
    const { port, base, mailer } = await serve({ webOrigin: "https://play.test" });

    // CORS for the web client only.
    const preflight = await fetch(`${base}/auth/signup`, { method: "OPTIONS", headers: { origin: "https://play.test" } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://play.test");
    const other = await fetch(`${base}/healthz`, { headers: { origin: "https://evil.test" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();

    expect((await fetch(`${base}/auth/signup`, json({ username: "Ada", email: "bad" }))).status).toBe(400);
    const requested = await fetch(`${base}/auth/signup`, json({ username: "Ada", email: "ada@example.com" }));
    expect(requested.status).toBe(200);
    const token = tokenOf(mailer.lastLink!);

    // Confirm link signs the player in and redirects to the web client.
    const redirect = await fetch(`${base}/auth/verify-signup?token=${token}`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    const location = redirect.headers.get("location")!;
    expect(location).toMatch(/^https:\/\/play\.test\/#session=[A-Za-z0-9_-]+$/);
    const session = location.split("#session=")[1]!;
    expect((await fetch(`${base}/auth/verify-signup?token=${token}`, { redirect: "manual" })).status).toBe(400);

    const me = await (await fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${session}` } })).json() as { account: { name: string; email: string; avatar: null } };
    expect(me.account).toMatchObject({ name: "Ada", email: "ada@example.com", avatar: null });
    expect((await fetch(`${base}/auth/me`)).status).toBe(401);
    const renamed = await (await fetch(`${base}/auth/name`, json({ name: "Countess" }, session))).json() as { account: { name: string } };
    expect(renamed.account.name).toBe("Countess");
    const avatared = await (await fetch(`${base}/auth/avatar`, json({ avatar: { src: "/a.png", label: "A", focus: "50% 20%", zoom: 1.2 } }, session))).json() as { account: { avatar: { label: string } } };
    expect(avatared.account.avatar.label).toBe("A");

    // The ws hello carries the session; the seat takes the account's name, not the one the client typed.
    const ada = await connect(port, session);
    expect(ada.welcome.account).toMatchObject({ name: "Countess", email: "ada@example.com" });
    const guest = await connect(port);
    expect(guest.welcome.account).toBeNull();
    ada.send({ type: "createRoom", mode: "pvp", name: "Impostor", settings: { seed: 3 } });
    const joined = await ada.until<Extract<ServerMessage, { type: "roomJoined" }>>(m => m.type === "roomJoined");
    guest.send({ type: "joinRoom", code: joined.code, name: "Bo" });
    const lobby = await guest.until<Extract<ServerMessage, { type: "lobby" }>>(m => m.type === "lobby" && m.seats.every(Boolean));
    expect(lobby.seats.map(seat => seat!.name)).toEqual(["Countess", "Bo"]);

    // Signing out ends the session for HTTP and for the next socket.
    expect((await fetch(`${base}/auth/sign-out`, json({}, session))).status).toBe(200);
    expect((await fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${session}` } })).status).toBe(401);
    const again = await connect(port, session);
    expect(again.welcome.account).toBeNull();
    ada.close(); guest.close(); again.close();
  });

  it("requires hello before anything else and answers 404 for /auth when sign-in is off", async () => {
    const store = new MemoryStore();
    const server = new GameServer({ content, contentRevision: PACK_REVISION, scheduler: { now: () => Date.now(), after: (ms, fn) => { const h = setTimeout(fn, ms); return () => clearTimeout(h); } }, store });
    servers.push(server);
    const port = await server.listen(0, "127.0.0.1");
    expect((await fetch(`http://127.0.0.1:${port}/auth/me`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${port}/evidence`)).status).toBe(404);
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const first = new Promise<ServerMessage>(resolve => socket.once("message", data => resolve(JSON.parse(data.toString()))));
    await new Promise<void>(resolve => socket.once("open", () => resolve()));
    socket.send(JSON.stringify({ type: "createRoom", mode: "pvp", name: "Ada" } satisfies ClientMessage));
    expect(await first).toMatchObject({ type: "error", code: "protocol" });
    socket.close();
  });

  it("serves finished games with match reports to the admin token only, and never the account e-mails", async () => {
    const { base, store } = await serve({ adminToken: "s3cret" });
    const report = { phase: "gameover", winner: 0, finalVP: [12, 8] } as unknown as MatchReport;
    const record: ResultRecord = { code: "ABCDEF", mode: "pvp", seatNames: ["Ada", "Bo"], aiSeats: [], startedAt: 100, endedAt: 900, cycles: 4, result: { winner: 0, endedReason: "Both Servers destroyed", outcome: "complete", finalVP: [12, 8] }, accountIds: ["acct_1", null], report };
    store.saveResult(record);
    store.saveResult({ ...record, code: "GHJKLM", endedAt: 1500, mode: "ai", aiSeats: [1], report: null });

    expect((await fetch(`${base}/evidence`)).status).toBe(401);
    expect((await fetch(`${base}/evidence`, { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    const all = await (await fetch(`${base}/evidence?since=0`, { headers: { authorization: "Bearer s3cret" } })).json() as { results: OnlineResult[] };
    expect(all.results.map(r => r.code)).toEqual(["ABCDEF", "GHJKLM"]);
    expect(all.results[0]).toMatchObject({ signedIn: [true, false], report: { winner: 0 } });
    expect(JSON.stringify(all)).not.toContain("acct_1");
    const later = await (await fetch(`${base}/evidence?since=900`, { headers: { authorization: "Bearer s3cret" } })).json() as { results: OnlineResult[] };
    expect(later.results.map(r => r.code)).toEqual(["GHJKLM"]);
  });
});

describe("online evidence for Eco-Strat", () => {
  const report = { phase: "gameover", winner: 1, finalVP: [5, 9] } as unknown as MatchReport;
  const result = (code: string, endedAt: number, extra: Partial<OnlineResult> = {}): OnlineResult => ({
    code, mode: "pvp", seatNames: ["Ada", "Bo"], aiSeats: [], startedAt: endedAt - 60_000, endedAt, cycles: 16,
    result: { winner: 1, endedReason: "Cycle 16 final Draft complete.", outcome: "complete", finalVP: [5, 9] }, signedIn: [true, true], report, ...extra,
  });

  it("shapes hosted results as online-pvp evidence and skips AI tables and report-less games", () => {
    expect(evidenceFromOnline(result("AAAAAA", 1000))).toMatchObject({ id: "online-AAAAAA-1000", source: "online-pvp", valid: true, seats: ["human", "human"], durationMs: 60_000 });
    expect(evidenceFromOnline(result("BBBBBB", 2000, { result: { winner: 0, endedReason: "Bo concedes.", outcome: "concession", finalVP: [5, 9] } }))).toMatchObject({ valid: false, invalidReason: "ended by concession: Bo concedes." });
    expect(evidenceFromOnline(result("CCCCCC", 3000, { mode: "ai", aiSeats: [1] }))).toBeNull();
    expect(evidenceFromOnline(result("DDDDDD", 4000, { report: null }))).toBeNull();
  });

  it("pulls from the server with the admin token, publishes each game once and keeps its cursor on disk", async () => {
    const root = await mkdtemp(join(tmpdir(), "online-evidence-"));
    const published: GameEvidence[] = [];
    const served: OnlineResult[][] = [[result("AAAAAA", 1000), result("BBBBBB", 2000)], [result("BBBBBB", 2000), result("CCCCCC", 3000)], []];
    const seen: string[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push(`${String(url)} ${(init?.headers as Record<string, string>).authorization}`);
      return new Response(JSON.stringify({ results: served.shift() ?? [] }), { status: 200 });
    }) as typeof fetch;
    const bridge = createOnlineEvidence({ url: "https://api.test/", adminToken: "tok", cursorFile: join(root, "cursor.json"), publish: e => published.push(e), fetchImpl });
    expect(await bridge.pull()).toBe(2);
    expect(await bridge.pull()).toBe(1);
    expect(await bridge.pull()).toBe(0);
    expect(published.map(e => e.id)).toEqual(["online-AAAAAA-1000", "online-BBBBBB-2000", "online-CCCCCC-3000"]);
    expect(seen[0]).toBe("https://api.test/evidence?since=0&limit=200 Bearer tok");
    expect(seen[1]).toContain("since=2000");
    expect(JSON.parse(await readFile(join(root, "cursor.json"), "utf8"))).toMatchObject({ since: 3000 });
  });
});
