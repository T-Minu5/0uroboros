import { describe, expect, it } from "vitest";
import { createSession, seededRandom, type RuntimeEvent, type SessionView } from "@0uroboros/engine/runtime";
import { publishedContent } from "@0uroboros/content/document";
import type { ServerMessage, Timers } from "@0uroboros/protocol/messages";
import { OnlineClient } from "../src/net/OnlineClient";

const receive = (client: OnlineClient, message: ServerMessage) =>
  (client as unknown as { receive(message: ServerMessage): void }).receive(message);

const baseView = () => createSession({
  content: publishedContent(),
  noLocations: true,
  carryover: true,
  priorityPreference: "higher",
  random: seededRandom(1),
}).view(0);
const timers = (serverTime: number, choiceEndsAt: number | null): Timers => ({
  serverTime,
  turnEndsAt: null,
  choiceEndsAt,
  draftEndsAt: null,
  pausedUntil: null,
});

describe("online choice timing", () => {
  it("converts authoritative server deadlines to the local clock", () => {
    const client = new OnlineClient("ws://example.invalid");
    client.clockOffset = 30_000;
    const view = choiceView(baseView(), 41, 1);
    receive(client, {
      type: "snapshot",
      view,
      log: [],
      cycles: [],
      timers: timers(130_000, 180_000),
    });
    expect(client.view()!.choice!.endsAt).toBe(150_000);
    expect(client.timers()!.choiceEndsAt).toBe(150_000);
    expect(client.timers()!.serverTime).toBe(100_000);
  });

  it("fast-forwards queued cosmetic events when a mandatory local choice is armed", () => {
    const client = new OnlineClient("ws://example.invalid");
    client.clockOffset = 5_000;
    receive(client, {
      type: "snapshot",
      view: baseView(),
      log: [],
      cycles: [],
      timers: timers(100_000, null),
    });
    receive(client, {
      type: "event",
      event: { id: 1, kind: "reveal", text: "Cosmetic reveal" } as RuntimeEvent,
      view: baseView(),
      timers: timers(100_000, null),
    });
    receive(client, {
      type: "event",
      event: { id: 2, kind: "choice", text: "Choose now" } as RuntimeEvent,
      view: choiceView(baseView(), 42, 0),
      timers: timers(100_000, null),
    });
    receive(client, { type: "timers", timers: timers(101_000, 151_000) });

    const urgent = client.takeUrgentChoice(() => 40_000, 96_000);
    expect(urgent?.choice?.id).toBe(42);
    expect(urgent?.choice?.endsAt).toBe(146_000);
    expect(client.pendingCount).toBe(0);
  });

  it("keeps queued presentations that fit in the choice clock", () => {
    const client = new OnlineClient("ws://example.invalid");
    receive(client, { type: "snapshot", view: baseView(), log: [], cycles: [], timers: timers(100_000, null) });
    for (const id of [1, 2, 3]) {
      receive(client, { type: "event", event: { id, kind: "reveal", text: `Reveal ${id}` } as RuntimeEvent, view: baseView(), timers: timers(100_000, null) });
    }
    receive(client, { type: "event", event: { id: 4, kind: "choice", text: "Choose now" } as RuntimeEvent, view: choiceView(baseView(), 43, 0), timers: timers(100_000, null) });
    receive(client, { type: "timers", timers: timers(100_000, 150_000) });

    expect(client.takeUrgentChoice(() => 5_000, 100_000)).toBeNull();
    expect(client.pendingCount).toBe(4);
    // 30s of clock left for presentation: one 12s reveal goes, two still play before the choice.
    expect(client.takeUrgentChoice(() => 12_000, 100_000)).toBeNull();
    expect(client.pendingCount).toBe(3);
  });
});

function choiceView(view: SessionView, id: number, owner: 0 | 1): SessionView {
  return {
    ...view,
    choice: {
      id,
      owner,
      prompt: "Choose one.",
      sourceName: "Timing fixture",
      node: 0,
      options: [{ id: "legal", label: "Legal choice" }],
    },
  };
}
