import { describe, expect, it } from "vitest";
import { TelemetryCollector } from "@0uroboros/engine/ai/telemetry";

describe("Astra formula telemetry", () => {
  it("joins a purchased physical card to first draw and first play", () => {
    let cycle = 4;
    const telemetry = new TelemetryCollector(() => ({ cycle, turn: 1 }), () => undefined);
    telemetry.notePurchase({
      instanceId: "0:acquired-1", definitionId: "closer", name: "Closer", owner: 0,
      destination: "discard", cost: 8, type: "Character",
    });
    telemetry.noteReshuffle(0);
    cycle = 6;
    telemetry.noteDraw("0:acquired-1");
    cycle = 7;
    telemetry.notePlay("0:acquired-1");
    expect(telemetry.data.cardLifecycle[0]).toMatchObject({
      firstDrawCycle: 6, firstPlayCycle: 7, reshuffles: 1,
      purchaseToDrawCycles: 2, purchaseToPlayCycles: 3, drawToPlayCycles: 1,
      neverDrawn: false, neverPlayed: false,
    });
  });

  it("records opportunity denominators and requested versus applied effects", () => {
    const telemetry = new TelemetryCollector(() => ({ cycle: 8, turn: 3 }), () => undefined);
    telemetry.noteTrigger("host:when:0", false);
    telemetry.noteTrigger("host:when:0", true);
    telemetry.noteServerEffect("drain", 0, 100, 35);
    expect(telemetry.data.triggers["host:when:0"]).toEqual({ opportunities: 2, fired: 1, missed: 1 });
    expect(telemetry.data.serverEffects.drain).toEqual({ requested: [100, 0], applied: [35, 0], lost: [65, 0] });
  });
});
