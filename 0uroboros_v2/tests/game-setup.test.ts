import { describe, expect, it } from 'vitest';
import { serverMaximums } from '@0uroboros/engine/game';
import { CIRCUIT_MODES, circuitModeFlags, circuitModeOf, DEFAULT_END_GAME_AWARDS, DRAFT_TIMER_CHOICES, disabledEndGameAwards, playEndGameRules, sanitizeGameSetup, withClientRules } from '../src/gameSetup';

const retiredAwards = disabledEndGameAwards(DEFAULT_END_GAME_AWARDS);

describe('Circuit mode', () => {
  it('maps Open, Closed and Short to the board flags and back', () => {
    expect(CIRCUIT_MODES.map(mode => [mode.label, mode.hint])).toEqual([
      ['Open', 'Location text on'], ['Closed', 'Location text off'], ['Short', '3 Locations, text on'],
    ]);
    expect(circuitModeFlags('open')).toEqual({ noLocations: false, middleNodesOnly: false });
    expect(circuitModeFlags('closed')).toEqual({ noLocations: true, middleNodesOnly: false });
    expect(circuitModeFlags('short')).toEqual({ noLocations: false, middleNodesOnly: true });
    for (const mode of CIRCUIT_MODES) expect(circuitModeOf(circuitModeFlags(mode.id))).toBe(mode.id);
  });
});

describe('withClientRules', () => {
  it('takes VP and Circuit reward rules from the applied epoch and keeps the player’s mode and timers', () => {
    const own = sanitizeGameSetup({ turnSeconds: 45, draftSeconds: null, noLocations: true });
    expect(withClientRules(own, null)).toEqual(own);
    expect(withClientRules(own, { appliedAt: null, epochId: null, rules: null })).toEqual(own);
    const applied = withClientRules(own, {
      appliedAt: '2026-11-19T12:00:00.000Z', epochId: 7,
      rules: {
        serverVP: { primary: 12, backup: 20 }, serverPower: { primary: 2400, backup: 900 }, lastCycle: 12,
        nodeWinVP: 2, mostCircuitsBonusVP: 4, endGameAwards: DEFAULT_END_GAME_AWARDS,
        noCircuitRewards: false, noTrailingRewards: false,
        nodePowerVPTiers: [{ exceedsPower: 8, vp: 2 }],
        nodeWinMarginVP: { minMargin: 3, vp: 1 },
      },
    });
    expect(applied).toMatchObject({
      turnSeconds: 45, draftSeconds: null, noLocations: true, middleNodesOnly: false,
      serverVP: { primary: 12, backup: 20 }, serverPower: { primary: 2400, backup: 900 }, lastCycle: 12,
      nodeWinVP: 2, mostCircuitsBonusVP: 0,
      circuitRewards: true, trailingRewards: true,
      nodePowerVPTiers: [{ exceedsPower: 8, vp: 2 }],
      nodeWinMarginVP: { minMargin: 3, vp: 1 },
      endGameAwardsOn: false, endGameAwardsPlayerChoice: false,
    });
    expect(withClientRules(own, { appliedAt: 'x', epochId: 7, rules: { serverVP: { primary: 12, backup: 20 }, nodeWinVP: 2, mostCircuitsBonusVP: 4, endGameAwards: DEFAULT_END_GAME_AWARDS, noCircuitRewards: true, noTrailingRewards: false } }))
      .toMatchObject({ circuitRewards: false, trailingRewards: false });
  });

  it('forces End-game VP off even when legacy epoch JSON still has it', () => {
    const rules = { serverVP: { primary: 16, backup: 24 }, nodeWinVP: 1, mostCircuitsBonusVP: 6, endGameAwards: DEFAULT_END_GAME_AWARDS, noCircuitRewards: true, noTrailingRewards: true };
    const playerOff = sanitizeGameSetup({ endGameAwardsOn: false });
    const file = (extra: object) => ({ appliedAt: 'x', epochId: 8, rules: { ...rules, ...extra } });
    expect(withClientRules(playerOff, file({}))).toMatchObject({ endGameAwardsOn: false, endGameAwardsPlayerChoice: false, mostCircuitsBonusVP: 0 });
    expect(withClientRules(playerOff, file({ endGameAwardsOn: true, endGameAwardsPlayerChoice: true }))).toMatchObject({ endGameAwardsOn: false, endGameAwardsPlayerChoice: false });
  });

  it('takes Draft-to-top-of-deck from the applied epoch', () => {
    const own = sanitizeGameSetup({});
    expect(own.draftToDrawTop).toBe(false);
    const rules = { serverVP: { primary: 12, backup: 22 }, nodeWinVP: 1, mostCircuitsBonusVP: 4, endGameAwards: DEFAULT_END_GAME_AWARDS, noCircuitRewards: true, noTrailingRewards: true };
    expect(withClientRules(own, { appliedAt: 'x', epochId: 20, rules: { ...rules, draftToDrawTop: true } })).toMatchObject({ draftToDrawTop: true });
    expect(withClientRules(own, { appliedAt: 'x', epochId: 19, rules })).toMatchObject({ draftToDrawTop: false });
    expect(withClientRules(own, { appliedAt: 'x', epochId: 40, rules: { ...rules, draftPolicy: 'astra-three-act-v1' } })).toMatchObject({ draftPolicy: 'astra-three-act-v1' });
  });
});

describe('sanitizeGameSetup', () => {
  it('keeps Runtime Hacks on unless the player turned them off, and Epoch rules do not override the choice', () => {
    expect(sanitizeGameSetup({}).runtimeHacks).toBe(true);
    const off = sanitizeGameSetup({ runtimeHacks: false });
    expect(off.runtimeHacks).toBe(false);
    expect(withClientRules(off, { appliedAt: null, epochId: 1, rules: { serverVP: { primary: 12, backup: 20 }, nodeWinVP: 1, mostCircuitsBonusVP: 0, endGameAwards: DEFAULT_END_GAME_AWARDS, noCircuitRewards: true, noTrailingRewards: true } }).runtimeHacks).toBe(false);
  });

  it('defaults Open Circuit mode, 300s Draft, Circuit and trailing rewards off, and Server VP 16/24', () => {
    expect(sanitizeGameSetup(null)).toEqual({
      serverVP: { primary: 16, backup: 24 }, serverPower: { ...serverMaximums }, lastCycle: 16,
      turnSeconds: null, draftSeconds: 300,
      noLocations: false, middleNodesOnly: false, circuitRewards: false, trailingRewards: false, runtimeHacks: true,
      mostCircuitsBonusVP: 0, nodeWinVP: 1, nodePowerVPTiers: [], nodeWinMarginVP: null,
      endGameAwards: retiredAwards, endGameAwardsOn: false, endGameAwardsPlayerChoice: false, draftToDrawTop: false, draftPolicy: 'classic-v1',
    });
    expect([...DRAFT_TIMER_CHOICES]).toEqual([60, 90, 120, 180, 240, 300, 600]);
  });

  it('clamps Server VP, accepts both timers, and retires End-game VP', () => {
    expect(sanitizeGameSetup({ serverVP: { primary: 6.4, backup: -3 }, turnSeconds: 2, cryptoSwap: { enabled: true, cycle: 40 }, midCycleDraw: false })).toEqual({
      serverVP: { primary: 6, backup: 0 }, serverPower: { ...serverMaximums }, lastCycle: 16,
      turnSeconds: null, draftSeconds: 300,
      noLocations: false, middleNodesOnly: false, circuitRewards: false, trailingRewards: false, runtimeHacks: true,
      mostCircuitsBonusVP: 0, nodeWinVP: 1, nodePowerVPTiers: [], nodeWinMarginVP: null,
      endGameAwards: retiredAwards, endGameAwardsOn: false, endGameAwardsPlayerChoice: false, draftToDrawTop: false, draftPolicy: 'classic-v1',
    });
    expect(sanitizeGameSetup({
      serverVP: { primary: 10 }, turnSeconds: 45, draftSeconds: 90, noTrailingRewards: true,
      draftCrypto: true, middleNodesOnly: true, tenCardDraft: true, noActions: true,
      mostCircuitsBonusVP: 99, nodeWinVP: 99, circuitRewards: true, endGameAwardsOn: false, draftToDrawTop: true,
      nodePowerVPTiers: [{ exceedsPower: 12, vp: 3 }, { exceedsPower: 20, vp: 5 }],
      nodeWinMarginVP: { minMargin: 4, vp: 2 },
    })).toEqual({
      serverVP: { primary: 10, backup: 24 }, serverPower: { ...serverMaximums }, lastCycle: 16,
      turnSeconds: 45, draftSeconds: 90,
      noLocations: false, middleNodesOnly: true, circuitRewards: true, trailingRewards: false, runtimeHacks: true,
      mostCircuitsBonusVP: 0, nodeWinVP: 50, nodePowerVPTiers: [{ exceedsPower: 12, vp: 3 }, { exceedsPower: 20, vp: 5 }],
      nodeWinMarginVP: { minMargin: 4, vp: 2 },
      endGameAwards: retiredAwards, endGameAwardsOn: false, endGameAwardsPlayerChoice: false, draftToDrawTop: true, draftPolicy: 'classic-v1',
    });
    expect(sanitizeGameSetup({ draftSeconds: null }).draftSeconds).toBeNull();
    expect(sanitizeGameSetup({ noCircuitRewards: false })).toMatchObject({ circuitRewards: true });
    expect(sanitizeGameSetup(null)).not.toHaveProperty('draftCrypto');
    expect(sanitizeGameSetup(null)).not.toHaveProperty('tenCardDraft');
  });
});

describe('playEndGameRules', () => {
  it('always zeroes End-game VP awards', () => {
    const on = sanitizeGameSetup({ mostCircuitsBonusVP: 4, endGameAwards: DEFAULT_END_GAME_AWARDS, endGameAwardsOn: true });
    const gated = playEndGameRules(on);
    expect(gated.mostCircuitsBonusVP).toBe(0);
    expect(Object.values(gated.endGameAwards).every(award => award.enabled === false)).toBe(true);
    expect(gated.endGameAwards.mostDestroyed.vp).toBe(DEFAULT_END_GAME_AWARDS.mostDestroyed.vp);
  });
});
