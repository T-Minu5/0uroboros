/**
 * Deterministic game telemetry. The runtime feeds every event it emits through `record`;
 * nothing here reads hidden state or changes the game. Evaluators interpret these facts,
 * they never recompute them.
 */
import type { PlayerId } from "../game";

export type Pair = [number, number];
export type EffectSource = "card" | "location" | "circuit" | "runtimeHack";
export type TelemetryEvent = {
  kind: string; text: string; owner?: PlayerId; targetOwner?: PlayerId; cardId?: string; definitionId?: string;
  source?: EffectSource; sourceName?: string; amount?: number; before?: number; after?: number; target?: string;
};
export type CardIdentity = { definitionId: string; name: string; cost: number; type: string; cardClass?: string };
export type CardTelemetry = CardIdentity & {
  plays: Pair; drain: Pair; restore: Pair; draw: Pair; actions: Pair; crypto: Pair; vp: Pair;
  power: Pair; powerDrain: Pair; powerRestore: Pair; moved: Pair; trashed: Pair; destroyed: Pair; generated: Pair; nodeWins: Pair;
};
export type SourceTelemetry = { name: string; drain: Pair; restore: Pair; draw: Pair; actions: Pair; crypto: Pair; vp: Pair };
export type CardLifecycle = {
  instanceId: string; definitionId: string; name: string; owner: PlayerId; purchasedCycle: number;
  destination: "drawTop" | "discard";
  firstDrawCycle: number | null; firstPlayCycle: number | null; reshuffles: number;
  purchaseToDrawCycles: number | null; purchaseToPlayCycles: number | null; drawToPlayCycles: number | null;
  neverDrawn: boolean; neverPlayed: boolean;
};
export type TriggerTelemetry = { opportunities: number; fired: number; missed: number };
export type RequestedApplied = { requested: Pair; applied: Pair; lost: Pair };
/** `vp` is what the destroyer scored (0 for destroying its own Server); absent in games recorded before it was tracked. */
export type Destruction = { cycle: number; turn: number; victim: PlayerId; server: "primary" | "backup"; by: PlayerId; source: EffectSource; sourceId: string; vp?: number };
export type CycleTelemetry = { cycle: number; drain: Pair; restore: Pair; events: number };
export type GameTelemetry = {
  schemaVersion: 2;
  events: number;
  /** Server damage dealt by each seat, and how much of it came from cards, Locations and Circuit Rewards. */
  drainDealt: Pair; restoreDone: Pair;
  drainBySource: Record<EffectSource, Pair>; restoreBySource: Record<EffectSource, Pair>;
  /** Restores that found no damaged Server, or healed nothing. */
  wastedRestores: Pair; restoreEvents: Pair; drainEvents: Pair;
  drawn: Pair; actionsGained: Pair; cryptoGained: Pair; vpGained: Pair;
  /**
   * Positive lasting Power added to a seat's cards (changePower / location boosts / steals).
   * Heal/restore toward printed, Node push/pull, holograms, and mod attach/remove are excluded.
   */
  powerIncreased: Pair;
  /**
   * Power this seat removed from the opponent's cards (negative lasting changePower / location
   * Power-downs targeting the enemy). Self-hits and heal/restore are excluded.
   */
  cardPowerDrained: Pair;
  /** Card Power restored toward printed (healCard / restoreCard). */
  cardPowerRestored: Pair;
  /** Cards this seat trashed into the shared Trash (effect actor). */
  cardsTrashed: Pair;
  /** Cards this seat destroyed into a destroyed pile (effect actor; not Server kills). */
  cardsDestroyed: Pair;
  /** Wallet Crypto this seat stole or bumped, plus Effect Bank cards bumped (1 each). */
  cryptoStolenBumped: Pair;
  /**
   * Card-sourced accesses of the enemy deck or hand (peek/scry/mill/steal/poison/forced discard).
   * One count per announce; location/circuit/runtimeHack sources are excluded.
   */
  enemyAccesses: Pair;
  destructions: Destruction[];
  cards: Record<string, CardTelemetry>;
  locations: Record<string, SourceTelemetry>;
  circuit: Record<string, SourceTelemetry>;
  perCycle: CycleTelemetry[];
  /** Player-experience signals: outcomes that fizzled, random results, choices made. */
  failedOutcomes: Pair; randomResults: number; choices: Pair;
  /** Per-instance latency for cards acquired from Draft. */
  cardLifecycle: CardLifecycle[];
  /** Trigger opportunities and firings, keyed by host definition and trigger slot. */
  triggers: Record<string, TriggerTelemetry>;
  /** Printed/requested magnitude versus magnitude that reached a Server. */
  serverEffects: { drain: RequestedApplied; restore: RequestedApplied };
};

const pair = (): Pair => [0, 0];
const FAILED = /: No target\.$|: No Power to shift\.$| skipped\.$|payment declined\.$|chained effects cancelled\.$/;
const DESTRUCTION_VP = /\+(\d+) destruction VP\./;
const sourceStats = (name: string): SourceTelemetry => ({ name, drain: pair(), restore: pair(), draw: pair(), actions: pair(), crypto: pair(), vp: pair() });

export function emptyTelemetry(): GameTelemetry {
  return {
    schemaVersion: 2, events: 0, drainDealt: pair(), restoreDone: pair(),
    drainBySource: { card: pair(), location: pair(), circuit: pair(), runtimeHack: pair() }, restoreBySource: { card: pair(), location: pair(), circuit: pair(), runtimeHack: pair() },
    wastedRestores: pair(), restoreEvents: pair(), drainEvents: pair(),
    drawn: pair(), actionsGained: pair(), cryptoGained: pair(), vpGained: pair(),
    powerIncreased: pair(), cardPowerDrained: pair(), cardPowerRestored: pair(),
    cardsTrashed: pair(), cardsDestroyed: pair(), cryptoStolenBumped: pair(), enemyAccesses: pair(),
    destructions: [], cards: {}, locations: {}, circuit: {}, perCycle: [],
    failedOutcomes: pair(), randomResults: 0, choices: pair(),
    cardLifecycle: [], triggers: {},
    serverEffects: {
      drain: { requested: pair(), applied: pair(), lost: pair() },
      restore: { requested: pair(), applied: pair(), lost: pair() },
    },
  };
}

type Clock = () => { cycle: number; turn: number };
type Resolver = (cardId: string) => CardIdentity | undefined;
type Effect = "drain" | "restore" | "draw" | "actions" | "crypto" | "vp";

export class TelemetryCollector {
  readonly data = emptyTelemetry();
  /** Circuit Reward effects carry the reward's display name; the runtime tells us the definition id. */
  circuitId: string | null = null;
  circuitName: string | null = null;
  private identities = new Map<string, CardIdentity>();

  constructor(private clock: Clock, private resolve: Resolver) {}

  notePurchase(card: CardIdentity & { instanceId: string; owner: PlayerId; destination: "drawTop" | "discard" }) {
    this.data.cardLifecycle.push({
      instanceId: card.instanceId, definitionId: card.definitionId, name: card.name, owner: card.owner,
      purchasedCycle: this.clock().cycle, destination: card.destination,
      firstDrawCycle: null, firstPlayCycle: null, reshuffles: 0,
      purchaseToDrawCycles: null, purchaseToPlayCycles: null, drawToPlayCycles: null,
      neverDrawn: true, neverPlayed: true,
    });
  }

  noteDraw(cardId: string) {
    const row = this.data.cardLifecycle.find(item => item.instanceId === cardId);
    if (!row || row.firstDrawCycle !== null) return;
    row.firstDrawCycle = this.clock().cycle;
    row.purchaseToDrawCycles = Math.max(0, row.firstDrawCycle - row.purchasedCycle);
    row.neverDrawn = false;
  }

  notePlay(cardId: string) {
    const row = this.data.cardLifecycle.find(item => item.instanceId === cardId);
    if (!row || row.firstPlayCycle !== null) return;
    row.firstPlayCycle = this.clock().cycle;
    row.purchaseToPlayCycles = Math.max(0, row.firstPlayCycle - row.purchasedCycle);
    row.drawToPlayCycles = row.firstDrawCycle === null ? null : Math.max(0, row.firstPlayCycle - row.firstDrawCycle);
    row.neverPlayed = false;
  }

  noteReshuffle(owner: PlayerId) {
    for (const row of this.data.cardLifecycle) if (row.owner === owner && row.firstDrawCycle === null) row.reshuffles++;
  }

  noteTrigger(key: string, fired: boolean) {
    const row = this.data.triggers[key] ??= { opportunities: 0, fired: 0, missed: 0 };
    row.opportunities++;
    if (fired) row.fired++; else row.missed++;
  }

  noteServerEffect(kind: "drain" | "restore", owner: PlayerId, requested: number, applied: number) {
    const row = this.data.serverEffects[kind];
    row.requested[owner] += Math.max(0, requested);
    row.applied[owner] += Math.max(0, applied);
    row.lost[owner] += Math.max(0, requested - applied);
  }

  noteNodeWin(cardId: string, owner: PlayerId) {
    const card = this.card(cardId);
    if (card) card.nodeWins[owner]++;
  }

  /** Remembers a card's identity while it is still findable, so later events still attribute after it leaves play. */
  noteCard(cardId: string, identity: CardIdentity) { this.identities.set(cardId, identity); }

  record(event: TelemetryEvent) {
    const data = this.data, { cycle, turn } = this.clock();
    data.events++;
    let row = data.perCycle[data.perCycle.length - 1];
    if (!row || row.cycle !== cycle) { row = { cycle, drain: pair(), restore: pair(), events: 0 }; data.perCycle.push(row); }
    row.events++;
    const owner = event.owner, amount = Math.max(0, event.amount ?? 0);
    if (owner !== undefined && FAILED.test(event.text)) data.failedOutcomes[owner]++;
    if (event.kind === "choice") {
      if (/random result/.test(event.text)) data.randomResults++;
      else if (owner !== undefined && !FAILED.test(event.text)) data.choices[owner]++;
    }
    if (event.kind === "reveal" && owner !== undefined && event.cardId) { const card = this.card(event.cardId); if (card) card.plays[owner]++; }
    if (owner === undefined) return;
    const source = this.sourceOf(event);
    const beneficiary = (event.kind === "drain" ? owner : event.targetOwner ?? owner) as PlayerId;
    switch (event.kind) {
      case "drain": {
        const victim = (event.targetOwner ?? (1 - owner)) as PlayerId;
        data.drainEvents[owner]++;
        data.drainDealt[owner] += amount; data.drainBySource[source][owner] += amount; row.drain[owner] += amount;
        if ((event.target === "primary" || event.target === "backup") && (event.before ?? 0) > 0 && event.after === 0) {
          data.destructions.push({ cycle, turn, victim, server: event.target, by: owner, source, sourceId: this.sourceId(event), vp: Number(DESTRUCTION_VP.exec(event.text)?.[1] ?? 0) });
        }
        this.attribute(event, "drain", owner, amount);
        return;
      }
      case "restore":
        data.restoreEvents[beneficiary]++;
        if (amount === 0) data.wastedRestores[beneficiary]++;
        data.restoreDone[beneficiary] += amount; data.restoreBySource[source][beneficiary] += amount; row.restore[beneficiary] += amount;
        this.attribute(event, "restore", beneficiary, amount);
        return;
      case "draw": {
        data.drawn[beneficiary] += amount;
        this.attribute(event, "draw", beneficiary, amount);
        if (/: gain /.test(event.text) && event.cardId) {
          const sourceCard = this.card(event.cardId);
          if (sourceCard) sourceCard.generated[owner] += amount;
        }
        return;
      }
      case "actions": data.actionsGained[beneficiary] += amount; this.attribute(event, "actions", beneficiary, amount); return;
      case "crypto": {
        data.cryptoGained[beneficiary] += amount;
        if (/\bsteals?\b|\bbumps?\b/.test(event.text) && amount > 0) data.cryptoStolenBumped[owner] += amount;
        this.attribute(event, "crypto", beneficiary, amount);
        return;
      }
      case "vp": data.vpGained[beneficiary] += amount; this.attribute(event, "vp", beneficiary, amount); return;
      case "power": {
        // Event amounts are signed (after − before); `amount` above is clamped nonnegative.
        const signed = event.amount ?? 0;
        const magnitude = Math.abs(signed);
        // Card heal / restore toward printed — separate from lasting buffs.
        if (/: heal |: restore /.test(event.text)) {
          if (magnitude > 0) data.cardPowerRestored[(event.targetOwner ?? owner) as PlayerId] += magnitude;
          const sourceCard = event.cardId ? this.card(event.cardId) : undefined;
          if (sourceCard && magnitude > 0) sourceCard.powerRestore[owner] += magnitude;
          return;
        }
        if (/push |pull |hologram|attach |remove /.test(event.text)) return;
        if (signed > 0 && event.targetOwner !== undefined) {
          data.powerIncreased[event.targetOwner as PlayerId] += signed;
          const sourceCard = event.cardId ? this.card(event.cardId) : undefined;
          if (sourceCard) sourceCard.power[owner] += signed;
        }
        // Power removed from the opponent's cards credits the effect actor.
        if (signed < 0 && event.targetOwner !== undefined && event.targetOwner !== owner) {
          data.cardPowerDrained[owner] += magnitude;
          const sourceCard = event.cardId ? this.card(event.cardId) : undefined;
          if (sourceCard) sourceCard.powerDrain[owner] += magnitude;
        }
        const stolen = /steals (\d+)/.exec(event.text);
        if (stolen) data.powerIncreased[owner] += Number(stolen[1]);
        return;
      }
      case "trash": {
        if (!amount) return;
        const sourceCard = event.cardId ? this.card(event.cardId) : undefined;
        if (event.target === "destroyed" || /\bdestroys?\b/.test(event.text)) {
          data.cardsDestroyed[owner] += amount;
          if (sourceCard) sourceCard.destroyed[owner] += amount;
        } else if (event.target === "trash" || /\btrashes?\b|shared Trash|mill /.test(event.text)) {
          data.cardsTrashed[owner] += amount;
          if (sourceCard) sourceCard.trashed[owner] += amount;
        }
        if (/\bbumps?\b/.test(event.text) && /Effect Bank/.test(event.text)) data.cryptoStolenBumped[owner] += amount;
        return;
      }
      case "move": {
        const sourceCard = event.cardId ? this.card(event.cardId) : undefined;
        if (sourceCard) sourceCard.moved[owner] += Math.max(1, amount);
        return;
      }
    }
  }

  private sourceOf(event: TelemetryEvent): EffectSource {
    if (event.cardId?.startsWith("location:")) return "location";
    if (event.cardId?.startsWith("circuit:")) return "circuit";
    if (event.source === "location" || event.source === "circuit" || event.source === "runtimeHack") return event.source;
    return "card";
  }

  private sourceId(event: TelemetryEvent): string {
    const id = event.cardId ?? "";
    if (id.startsWith("location:")) return id.slice("location:".length);
    if (id.startsWith("circuit:")) return this.circuitId ?? id.slice("circuit:".length);
    return this.card(id)?.definitionId ?? (event.definitionId ?? "unknown");
  }

  private card(cardId: string): CardTelemetry | undefined {
    if (cardId.startsWith("location:") || cardId.startsWith("circuit:")) return undefined;
    let identity = this.identities.get(cardId);
    if (!identity) { identity = this.resolve(cardId); if (identity) this.identities.set(cardId, identity); }
    if (!identity) return undefined;
    return this.data.cards[identity.definitionId] ??= {
      ...identity, plays: pair(), drain: pair(), restore: pair(), draw: pair(), actions: pair(), crypto: pair(), vp: pair(),
      power: pair(), powerDrain: pair(), powerRestore: pair(), moved: pair(), trashed: pair(), destroyed: pair(), generated: pair(), nodeWins: pair(),
    };
  }

  private attribute(event: TelemetryEvent, effect: Effect, side: PlayerId, amount: number) {
    const id = event.cardId;
    if (!id || !amount) return;
    if (id.startsWith("location:")) { const key = id.slice("location:".length); (this.data.locations[key] ??= sourceStats(event.sourceName ?? key))[effect][side] += amount; return; }
    if (id.startsWith("circuit:")) { const key = this.circuitId ?? id.slice("circuit:".length); (this.data.circuit[key] ??= sourceStats(this.circuitName ?? key))[effect][side] += amount; return; }
    const card = this.card(id);
    // Card effects credit the card's owner, whoever they benefit.
    if (card) card[effect][event.owner ?? side] += amount;
  }
}
