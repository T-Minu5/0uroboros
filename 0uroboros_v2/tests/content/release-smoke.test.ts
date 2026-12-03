import { describe, expect, it } from 'vitest';
import { serverMaximums } from '@0uroboros/engine/game';
import { runReleaseSmoke } from '@0uroboros/server/releaseSmoke';
import { liveContent } from '../fixtures/liveContent';

describe('release smoke on the live pack', () => {
  it('passes, so a content save cannot surprise the release gate', () => {
    const result = runReleaseSmoke(liveContent);
    expect(result.entropicAfterFirstCycle).toMatch(/^card-/);
    expect(result.serverPower.primary).toBeGreaterThan(serverMaximums.primary);
    expect(result.serverPower.backup).toBeGreaterThan(serverMaximums.backup);
  });
});
