import { describe, expect, it } from 'vitest';
import { createSession, seededRandom } from '@0uroboros/engine/runtime';
import { serverMaximums } from '@0uroboros/engine/game';
import { healthRatio, sideHealthOf } from '../src/boardLighting';

const EPOCH_POWER = { primary: 1600, backup: 1200 };

describe('Epoch Server Power drives health visuals', () => {
  it('reports the configured Server Power in the session view and starts both Servers full', () => {
    const session = createSession({ carryover: true, priorityPreference: 'higher', random: seededRandom(5), serverPower: EPOCH_POWER });
    const view = session.view();
    expect(view.serverPower).toEqual(EPOCH_POWER);
    for (const player of view.players) {
      expect(player.servers).toEqual(EPOCH_POWER);
      expect(healthRatio(player.servers.primary, view.serverPower!.primary)).toBe(1);
      expect(healthRatio(player.servers.backup, view.serverPower!.backup)).toBe(1);
      expect(sideHealthOf(player.servers, view.serverPower!)).toBe(1);
    }
  });

  it('reads a full Epoch Server as full, not as overflow of the engine default', () => {
    expect(EPOCH_POWER.primary).toBeGreaterThan(serverMaximums.primary);
    expect(healthRatio(EPOCH_POWER.primary, EPOCH_POWER.primary)).toBe(1);
    expect(healthRatio(EPOCH_POWER.primary / 2, EPOCH_POWER.primary)).toBe(0.5);
  });

  it('clamps out-of-range values instead of overflowing the bar', () => {
    expect(healthRatio(2500, 1600)).toBe(1);
    expect(healthRatio(-50, 1600)).toBe(0);
    expect(healthRatio(100, 0)).toBe(0);
    expect(healthRatio(Number.NaN, 1600)).toBe(0);
  });
});
