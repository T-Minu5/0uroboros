/**
 * The game client's end of the wire protocol. One WebSocket, one seat. Views arrive already mirrored for seat 1, so
 * the UI never learns which physical seat it holds beyond `seat`.
 *
 * Events the server pushes queue up for the UI's presentation pump in arrival order. A command's acknowledgement
 * resolves at once with the newest view; anything still queued ahead of it is rebased onto that view.
 */
import type { Card } from '@0uroboros/engine/game';
import type { CycleRecord, RuntimeEvent, SessionView } from '@0uroboros/engine/runtime';
import { PROTOCOL_VERSION, type AccountSummary, type ClientMessage, type Command, type GameResult, type PackInfo, type RatingSummary, type RoomMode, type RoomSettings, type SeatSummary, type ServerMessage, type Timers } from '@0uroboros/protocol/messages';
import type { ClientChange, ConnectionState, GameClient, Presented } from './GameClient';
import { platform } from '../platform';

export type LobbyState = {
  status: 'idle' | 'connecting' | 'queued' | 'waiting' | 'playing' | 'finished';
  connection: ConnectionState;
  code: string | null;
  seat: 0 | 1 | null;
  seats: [SeatSummary, SeatSummary];
  mode: RoomMode | null;
  settings: RoomSettings | null;
  result: GameResult | null;
  error: string | null;
  /** The account the server recognised from the session sent in `hello`; null for guests. */
  account: AccountSummary | null;
  /** The signed-in player's rating from rated online games; null for guests and unrated accounts. */
  rating: RatingSummary | null;
  /** The content pack the server plays; the client fetches it by hash when its bundled pack differs. */
  pack: PackInfo | null;
  /** Quick-match progress while `status` is 'queued'. */
  queue: { since: number; rating: number; window: number; waiting: number } | null;
};

type QueueItem = Presented;
type Pending = { resolve: (event: RuntimeEvent | null) => void; reject: (error: Error) => void };

/** The share of a mandatory choice's clock kept for deciding; queued presentations may spend the rest. */
const CHOICE_DECISION_MS = 20_000;
const SEAT_KEY = 'ouroboros.onlineSeat';
export type SavedSeat = { url: string; code: string; seatToken: string; seat: 0 | 1; name: string };
export const savedSeat = (): SavedSeat | null => { try { return JSON.parse(sessionStorage.getItem(SEAT_KEY) ?? 'null'); } catch { return null; } };
const saveSeat = (seat: SavedSeat | null) => { if (seat) sessionStorage.setItem(SEAT_KEY, JSON.stringify(seat)); else sessionStorage.removeItem(SEAT_KEY); };

/** Where the game server lives, as the platform knows it (`VITE_GAME_SERVER_URL` on the web). */
export const defaultServerUrl = () => platform().serverUrl;

export class OnlineClient implements GameClient {
  readonly mode = 'online' as const;
  readonly url: string;
  seatNames: [string, string] | null = null;
  lobby: LobbyState = { status: 'idle', connection: 'offline', code: null, seat: null, seats: [null, null], mode: null, settings: null, result: null, error: null, account: null, rating: null, pack: null, queue: null };
  private socket: WebSocket | null = null;
  private current: SessionView | null = null;
  private queue: QueueItem[] = [];
  private log: RuntimeEvent[] = [];
  private cycles: CycleRecord[] = [];
  private serverTimers: Timers | null = null;
  private pending = new Map<string, Pending>();
  private listeners = new Set<(change: ClientChange) => void>();
  private lobbyListeners = new Set<(lobby: LobbyState) => void>();
  private requestSerial = 0;
  private seatToken: string | null = null;
  private name = '';
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private closed = false;
  /** Server clock minus ours, so deadlines can be shown against local time. */
  clockOffset = 0;

  constructor(url = defaultServerUrl()) { this.url = url; }

  // --- Lobby ---------------------------------------------------------------------------------------------------------

  onLobby(listener: (lobby: LobbyState) => void) { this.lobbyListeners.add(listener); listener(this.lobby); return () => { this.lobbyListeners.delete(listener); }; }
  private setLobby(patch: Partial<LobbyState>) { this.lobby = { ...this.lobby, ...patch }; for (const listener of this.lobbyListeners) listener(this.lobby); }

  /** Opens the socket (or reuses it) and resolves once the server has said hello. */
  connect(): Promise<void> {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) return Promise.resolve();
    this.setLobby({ status: this.lobby.status === 'idle' ? 'connecting' : this.lobby.status, error: null });
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url);
      this.socket = socket;
      let settled = false;
      socket.addEventListener('open', () => { this.send({ type: 'hello', protocol: PROTOCOL_VERSION, session: platform().auth.session()?.token }); });
      socket.addEventListener('message', raw => {
        const message = JSON.parse(String(raw.data)) as ServerMessage;
        if (message.type === 'welcome' && !settled) {
          settled = true; this.reconnectAttempt = 0;
          this.clockOffset = message.serverTime - Date.now();
          this.setLobby({ connection: 'online', status: this.lobby.status === 'connecting' ? 'idle' : this.lobby.status, account: message.account, rating: message.rating, pack: message.pack });
          this.emit({ kind: 'connection', state: 'online' });
          resolve();
        }
        this.receive(message);
      });
      socket.addEventListener('close', () => {
        if (this.socket !== socket) return;
        this.socket = null;
        for (const request of this.pending.values()) request.reject(new Error('Connection lost.'));
        this.pending.clear();
        if (!settled) { settled = true; this.setLobby({ connection: 'offline', status: 'idle', error: 'The game server is not reachable.' }); reject(new Error('The game server is not reachable.')); return; }
        if (this.closed || !this.seatToken || this.lobby.status === 'finished') { this.setLobby({ connection: 'offline' }); this.emit({ kind: 'connection', state: 'offline' }); return; }
        this.setLobby({ connection: 'reconnecting' });
        this.emit({ kind: 'connection', state: 'reconnecting' });
        this.scheduleReconnect();
      });
      socket.addEventListener('error', () => { /* close follows */ });
    });
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null) return;
    const delay = Math.min(20_000, 1_000 * 2 ** this.reconnectAttempt++);
    this.reconnectTimer = window.setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        await this.connect();
        if (this.lobby.code && this.seatToken) this.send({ type: 'resumeSeat', code: this.lobby.code, seatToken: this.seatToken });
      } catch { this.scheduleReconnect(); }
    }, delay);
  }

  async createRoom(mode: RoomMode, name: string, settings: Partial<RoomSettings> = {}) {
    await this.connect();
    this.name = name;
    this.send({ type: 'createRoom', mode, name, settings });
  }
  async joinRoom(code: string, name: string) {
    await this.connect();
    this.name = name;
    this.send({ type: 'joinRoom', code: code.trim().toUpperCase(), name });
  }
  /** Waits for an opponent of similar rating; the server seats both at a fresh table. */
  async quickMatch(name: string, settings: Partial<RoomSettings> = {}) {
    await this.connect();
    this.name = name;
    this.send({ type: 'quickMatch', name, settings });
  }
  cancelQuickMatch() {
    if (this.socket?.readyState === WebSocket.OPEN) this.send({ type: 'cancelQuickMatch' });
    this.setLobby({ status: 'idle', queue: null });
  }
  /** Reclaims a seat saved from an earlier page, e.g. after a reload. */
  async resume(saved: SavedSeat) {
    await this.connect();
    this.name = saved.name; this.seatToken = saved.seatToken;
    this.setLobby({ code: saved.code, seat: saved.seat });
    this.send({ type: 'resumeSeat', code: saved.code, seatToken: saved.seatToken });
  }
  leave() {
    if (this.socket?.readyState === WebSocket.OPEN) this.send({ type: 'leaveRoom' });
    this.seatToken = null; saveSeat(null);
    this.current = null; this.queue = []; this.log = []; this.cycles = []; this.seatNames = null;
    this.setLobby({ status: this.socket ? 'idle' : this.lobby.status, code: null, seat: null, seats: [null, null], result: null, error: null, queue: null });
  }

  // --- Receiving -----------------------------------------------------------------------------------------------------

  private receive(message: ServerMessage) {
    switch (message.type) {
      case 'welcome': case 'pong': return;
      case 'queued':
        this.setLobby({ status: 'queued', queue: { since: message.since, rating: message.rating, window: message.window, waiting: message.waiting }, error: null });
        return;
      case 'roomJoined': {
        this.seatToken = message.seatToken;
        this.setLobby({ code: message.code, seat: message.seat, mode: message.mode, settings: message.settings, error: null, queue: null, status: this.lobby.status === 'idle' || this.lobby.status === 'connecting' || this.lobby.status === 'queued' ? 'waiting' : this.lobby.status });
        saveSeat({ url: this.url, code: message.code, seatToken: message.seatToken, seat: message.seat, name: this.name });
        return;
      }
      case 'lobby': {
        const names = message.seats.map(seat => seat?.name ?? '') as [string, string];
        const seat = this.lobby.seat ?? 0;
        this.seatNames = message.seats.every(Boolean) ? (seat === 0 ? names : [names[1], names[0]]) : null;
        this.setLobby({ status: message.status, seats: seat === 0 ? message.seats : [message.seats[1], message.seats[0]], mode: message.mode, settings: message.settings });
        return;
      }
      case 'snapshot':
        this.current = this.localView(message.view, message.timers); this.queue = []; this.log = [...message.log]; this.cycles = message.cycles; this.serverTimers = this.localTimers(message.timers);
        // The listener gets its own copy: this.log keeps growing as events arrive.
        this.emit({ kind: 'snapshot', log: [...message.log] });
        return;
      case 'event':
        this.queue.push({ event: message.event, view: this.localView(message.view, message.timers) });
        this.log.push(message.event);
        if (message.cycles) this.cycles = message.cycles;
        this.serverTimers = this.localTimers(message.timers);
        this.emit({ kind: 'pending' });
        return;
      case 'ack': {
        const request = this.pending.get(message.requestId);
        this.pending.delete(message.requestId);
        if (!message.ok) { request?.reject(new Error(message.message)); return; }
        this.serverTimers = this.localTimers(message.timers);
        if (message.event) this.log.push(message.event);
        // The ack's view is the newest; events still queued ahead of it are older and now show against it, so the
        // table never steps backwards once the command's continuation has run.
        const localView = this.localView(message.view, message.timers);
        for (const item of this.queue) item.view = localView;
        this.current = localView;
        request?.resolve(message.event);
        if (this.queue.length) this.emit({ kind: 'pending' });
        return;
      }
      case 'timers':
        this.serverTimers = this.localTimers(message.timers);
        if (this.current) this.current = this.localView(this.current, message.timers);
        this.queue = this.queue.map(item => ({ ...item, view: this.localView(item.view, message.timers) }));
        this.emit({ kind: 'timers', timers: this.serverTimers });
        return;
      case 'presence': {
        const seat = this.lobby.seat ?? 0;
        const relative = (message.seat === seat ? 0 : 1) as 0 | 1;
        const seats = [...this.lobby.seats] as [SeatSummary, SeatSummary];
        if (seats[relative]) seats[relative] = { ...seats[relative]!, connected: message.connected };
        this.setLobby({ seats });
        this.emit({ kind: 'presence', seat: relative, connected: message.connected });
        return;
      }
      case 'gameOver':
        this.cycles = message.cycles;
        this.setLobby({ status: 'finished', result: message.result });
        saveSeat(null);
        this.emit({ kind: 'gameOver' });
        return;
      case 'left': this.setLobby({ status: 'idle', code: null, seat: null, seats: [null, null], queue: null }); return;
      case 'error':
        if (message.code === 'auth') { this.seatToken = null; saveSeat(null); this.setLobby({ status: 'idle', code: null, seat: null }); }
        this.setLobby({ error: message.message });
        this.emit({ kind: 'error', message: message.message });
        return;
    }
  }

  private emit(change: ClientChange) { for (const listener of this.listeners) listener(change); }

  private send(message: ClientMessage) { this.socket?.send(JSON.stringify(message)); }

  private command(command: Command): Promise<RuntimeEvent | null> {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) { reject(new Error('Not connected to the game server.')); return; }
      const requestId = `c${++this.requestSerial}`;
      this.pending.set(requestId, { resolve, reject });
      this.send({ type: 'command', requestId, command });
    });
  }
  private must(command: Command): Promise<RuntimeEvent> {
    return this.command(command).then(event => { if (!event) throw new Error('The server returned no event.'); return event; });
  }

  // --- GameClient ----------------------------------------------------------------------------------------------------

  view() { return this.current; }
  get pendingCount() { return this.queue.length; }
  step(): Presented | null {
    const item = this.queue.shift();
    if (!item) return null;
    this.current = item.view;
    return item;
  }
  subscribe(listener: (change: ClientChange) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  deploy(cardId: string, node: number) { return this.must({ type: 'deploy', cardId, node }); }
  relocateCard(cardId: string, node: number) { return this.must({ type: 'relocate', cardId, node }); }
  activate(cardId: string) { return this.must({ type: 'activate', cardId }); }
  undoAllPlanning() { return this.must({ type: 'undoPlanning' }); }
  undoLastPlanning() { return this.must({ type: 'undoLastPlanning' }); }
  endTurn() { return this.command({ type: 'endTurn' }); }
  undoEndTurn() { return this.must({ type: 'undoEndTurn' }); }
  choose(selection: string | readonly string[]) { return this.must({ type: 'choose', selection: typeof selection === 'string' ? [selection] : [...selection] }); }
  claimCircuitReward() { return this.must({ type: 'claimCircuit' }); }
  buy(pileId: string) { return this.must({ type: 'buy', pileId }); }
  endDraft() { return this.must({ type: 'endDraft' }); }
  undoEndDraft() { return this.must({ type: 'undoEndDraft' }); }
  concede() { return this.must({ type: 'concede' }); }
  tickDraft() { return null; }
  deckList(): Card[] { return []; }
  cycleHistory() { return this.cycles; }
  matchReport() { return null; }
  timers() { return this.serverTimers; }
  /**
   * Once the server arms a mandatory choice owned by this client, skips only as many of the queued presentations
   * ahead of it (oldest first) as needed to leave `CHOICE_DECISION_MS` of the choice clock for deciding. Returns the
   * choice's view when everything ahead of it was skipped; null while presentations remain to play.
   */
  takeUrgentChoice(presentMs: (event: RuntimeEvent) => number, now = Date.now()): SessionView | null {
    let target = -1;
    for (let index = this.queue.length - 1; index >= 0; index--) {
      if (this.queue[index].view.choice?.owner === 0) { target = index; break; }
    }
    if (target < 0) return this.current?.choice?.owner === 0 ? this.current : null;
    const endsAt = this.serverTimers?.choiceEndsAt ?? null;
    const budget = endsAt === null ? 0 : endsAt - now - CHOICE_DECISION_MS;
    let ahead = 0;
    for (let index = 0; index < target; index++) ahead += presentMs(this.queue[index].event);
    let drop = 0;
    while (drop < target && ahead > budget) ahead -= presentMs(this.queue[drop++].event);
    if (drop < target) {
      if (drop) { this.current = this.queue[drop - 1].view; this.queue.splice(0, drop); }
      return null;
    }
    const entry = this.queue[target];
    this.queue.splice(0, target + 1);
    this.current = entry.view;
    return this.current;
  }

  private localTimers(timers: Timers): Timers {
    const deadline = (value: number | null) => value === null ? null : value - this.clockOffset;
    return {
      ...timers,
      serverTime: timers.serverTime - this.clockOffset,
      turnEndsAt: deadline(timers.turnEndsAt),
      choiceEndsAt: deadline(timers.choiceEndsAt),
      draftEndsAt: deadline(timers.draftEndsAt),
      pausedUntil: deadline(timers.pausedUntil),
    };
  }

  private localView(view: SessionView, timers: Timers): SessionView {
    const choice = view.choice ? { ...view.choice } : null;
    if (choice) {
      if (timers.choiceEndsAt === null) delete choice.endsAt;
      else choice.endsAt = timers.choiceEndsAt - this.clockOffset;
    }
    return {
      ...view,
      choice,
      draftEndsAt: timers.draftEndsAt === null ? null : timers.draftEndsAt - this.clockOffset,
    };
  }
  logSoFar() { return this.log; }
  close() {
    this.closed = true;
    if (this.reconnectTimer !== null) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.socket?.close();
    this.socket = null;
    this.listeners.clear(); this.lobbyListeners.clear();
  }
}
