import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createGuardedWriter } from './ecoJournal';
import type { GameEvidence } from './evidence';

export type HumanStudyArm = 'aggressive' | 'balanced';
export type HumanStudySeedLabel = 'A' | 'B';
export const HUMAN_STUDY_PROTOCOL_ID = 'astra-paired-seeds-2x2-v1' as const;
export type HumanStudyProtocol = {
  id: typeof HUMAN_STUDY_PROTOCOL_ID; version: 1; assignmentCount: 4; pairCount: 2;
};
export type HumanStudyTag = {
  studyId: string; protocolId: typeof HUMAN_STUDY_PROTOCOL_ID; assignmentId: string;
  pairId: string; seedLabel: HumanStudySeedLabel; token: string; arm: HumanStudyArm;
};
export type HumanStudyProvenance = {
  epochId: number; rulesHash: string; contentRevision: number | null; contentHash: string;
  opponent: 'strat-g'; stratGVersion: number; stratGProfile: unknown; priority: string | null;
  serverPower: { primary: number; backup: number }; lastCycle: number;
};
export type HumanStudyAssignment = {
  id: string; slot: number; arm: HumanStudyArm; seed: number;
  pairId: string; pairIndex: number; seedLabel: HumanStudySeedLabel;
  token: string | null; attempts: number; gameId: string | null; completedAt: string | null;
};
export type HumanStudyState = {
  schema: 1; id: string; status: 'collecting' | 'analyzing' | 'applying' | 'complete' | 'cancelled' | 'failed';
  createdAt: string; updatedAt: string; designNote?: string | null;
  /** Optional only so studies persisted before this protocol remain readable. New studies always set it. */
  protocol?: HumanStudyProtocol; provenance: HumanStudyProvenance;
  assignments: HumanStudyAssignment[]; games: Readonly<GameEvidence>[];
  invalid: { at: string; gameId: string; reason: string }[];
  analysisStartedAt: string | null; reportId: string | null; error: string | null;
  rollout?: { startedAt: string; completedAt: string | null; epochId: number | null };
};

const token = () => randomBytes(18).toString('base64url');
const seed = () => randomBytes(4).readUInt32BE(0) || 1;
const clone = <T>(value: T): T => structuredClone(value);
const protocol = (): HumanStudyProtocol => ({
  id: HUMAN_STUDY_PROTOCOL_ID, version: 1, assignmentCount: 4, pairCount: 2,
});

export function createAstraStudyStore(root: string, now: () => string = () => new Date().toISOString()) {
  const writer = createGuardedWriter(root);
  const file = 'studies/current.json';
  let cached: HumanStudyState | null | undefined;
  let reservationQueue: Promise<void> = Promise.resolve();

  async function read(): Promise<HumanStudyState | null> {
    if (cached !== undefined) return cached && clone(cached);
    try {
      const value = JSON.parse(await readFile(writer.path(file), 'utf8')) as HumanStudyState;
      cached = value?.schema === 1 ? value : null;
    } catch { cached = null; }
    return cached && clone(cached);
  }
  async function write(state: HumanStudyState) {
    state.updatedAt = now();
    await writer.write(file, `${JSON.stringify(state, null, 2)}\n`);
    cached = clone(state);
    return clone(state);
  }
  async function start(provenance: HumanStudyProvenance) {
    const current = await read();
    if (current && (current.status === 'collecting' || current.status === 'analyzing' || current.status === 'applying')) throw Object.assign(new Error('A human play study is already active.'), { status: 409 });
    const seeds = [seed(), seed()];
    const id = `human-${now().replace(/[:.]/g, '-')}`;
    // Present one clear strategy block at a time, then replay the same two
    // hidden seeds under the balanced instruction for paired comparison.
    const pairs = seeds.map((value, index) => ({
      seed: value,
      pairId: `${id}-pair-${String.fromCharCode(97 + index)}`,
      pairIndex: index + 1,
      seedLabel: (index === 0 ? 'A' : 'B') as HumanStudySeedLabel,
    }));
    const design: (typeof pairs[number] & { arm: HumanStudyArm })[] = [
      ...pairs.map(value => ({ ...value, arm: 'aggressive' as const })),
      ...pairs.map(value => ({ ...value, arm: 'balanced' as const })),
    ];
    return write({
      schema: 1, id, status: 'collecting', createdAt: now(), updatedAt: now(), designNote: null,
      protocol: protocol(), provenance: clone(provenance),
      assignments: design.map((assignment, index) => ({
        id: `${id}-${index + 1}`, slot: index + 1, ...assignment,
        token: null, attempts: 0, gameId: null, completedAt: null,
      })),
      games: [], invalid: [], analysisStartedAt: null, reportId: null, error: null,
      rollout: { startedAt: '', completedAt: null, epochId: null },
    });
  }
  async function reserveUnlocked(gameId: string, priority?: string) {
    const state = await read();
    if (!state || state.status !== 'collecting') return null;
    const existing = state.assignments.find(item => !item.completedAt && item.gameId === gameId && item.token);
    const assignment = existing ?? state.assignments.find(item => !item.completedAt);
    if (!assignment) return null;
    if (!existing && assignment.gameId) {
      throw Object.assign(new Error('The next study assignment is already reserved by another game.'), { status: 409 });
    }
    if (state.provenance.priority === null && priority) state.provenance.priority = priority;
    if (priority && state.provenance.priority !== priority) throw Object.assign(new Error(`This study is locked to ${state.provenance.priority} reveal priority.`), { status: 409 });
    if (!existing) {
      assignment.token = token(); assignment.attempts++; assignment.gameId = gameId;
      await write(state);
    }
    return {
      studyId: state.id, protocolId: state.protocol?.id ?? HUMAN_STUDY_PROTOCOL_ID,
      assignmentId: assignment.id, pairId: assignment.pairId, seedLabel: assignment.seedLabel,
      token: assignment.token!, arm: assignment.arm,
      slot: assignment.slot, total: state.assignments.length, seed: assignment.seed, opponent: state.provenance.opponent,
      profile: clone(state.provenance.stratGProfile), version: state.provenance.stratGVersion,
      instruction: assignment.arm === 'aggressive'
        ? 'Play aggressively toward Server destruction. Favor immediate pressure, Drain, and a Cycle-12 finish.'
        : 'Build card and lane value first, then pivot into destruction or win on VP even if the opponent threatens destruction.',
    };
  }
  function reserve(gameId: string, priority?: string) {
    const result = reservationQueue.then(() => reserveUnlocked(gameId, priority));
    reservationQueue = result.then(() => undefined, () => undefined);
    return result;
  }
  async function accept(evidence: Readonly<GameEvidence>, tag: HumanStudyTag, current: Pick<HumanStudyProvenance, 'rulesHash' | 'contentRevision' | 'contentHash'>) {
    const state = await read();
    if (!state || state.id !== tag.studyId || state.status !== 'collecting') return { accepted: false, complete: false, reason: 'Study is not active.' };
    if (state.games.some(game => game.id === evidence.id)) return { accepted: false, complete: false, reason: 'Duplicate game.' };
    const assignment = state.assignments.find(item => item.id === tag.assignmentId);
    let reason = '';
    if (!assignment || assignment.completedAt) reason = 'Assignment is unavailable.';
    else if (!assignment.token || assignment.token !== tag.token || assignment.arm !== tag.arm) reason = 'Assignment token is stale.';
    else if (tag.protocolId !== state.protocol?.id || tag.pairId !== assignment.pairId || tag.seedLabel !== assignment.seedLabel) reason = 'Assignment protocol metadata does not match.';
    else if (evidence.agent !== 'strat-g') reason = 'Study games must use Strat-G.';
    else if (!evidence.valid) reason = evidence.invalidReason ?? 'Game is incomplete.';
    else if (evidence.report.telemetry?.schemaVersion !== 2) reason = 'Game is missing Astra telemetry protocol v2.';
    else if (evidence.report.lastCycle !== state.provenance.lastCycle || evidence.report.serverPower?.primary !== state.provenance.serverPower.primary || evidence.report.serverPower?.backup !== state.provenance.serverPower.backup) reason = 'Game setup does not match the frozen Epoch.';
    else if (current.rulesHash !== state.provenance.rulesHash || current.contentRevision !== state.provenance.contentRevision || current.contentHash !== state.provenance.contentHash) reason = 'Epoch or content changed during the study.';
    if (reason) {
      state.invalid.push({ at: now(), gameId: evidence.id, reason });
      if (assignment && !assignment.completedAt) { assignment.token = null; assignment.gameId = null; }
      await write(state);
      return { accepted: false, complete: false, reason };
    }
    assignment!.completedAt = now(); assignment!.gameId = evidence.id; assignment!.token = null;
    state.games.push(clone(evidence));
    const complete = state.assignments.every(item => item.completedAt);
    if (complete) { state.status = 'analyzing'; state.analysisStartedAt = now(); }
    await write(state);
    return { accepted: true, complete };
  }
  async function finish(reportId: string) {
    const state = await read(); if (!state) return null;
    state.status = 'complete'; state.reportId = reportId; state.error = null;
    return write(state);
  }
  async function beginRollout() {
    const state = await read(); if (!state) return null;
    if (state.status !== 'complete') throw Object.assign(new Error('Study analysis must be complete before rollout.'), { status: 409 });
    state.status = 'applying'; state.error = null;
    state.rollout = { startedAt: now(), completedAt: null, epochId: null };
    return write(state);
  }
  async function finishRollout(epochId: number) {
    const state = await read(); if (!state) return null;
    state.status = 'complete'; state.error = null;
    state.rollout = { startedAt: state.rollout?.startedAt || now(), completedAt: now(), epochId };
    return write(state);
  }
  async function fail(message: string) {
    const state = await read(); if (!state) return null;
    state.status = 'failed'; state.error = message.slice(0, 600);
    return write(state);
  }
  async function cancel() {
    const state = await read(); if (!state) return null;
    if (state.status === 'collecting') state.status = 'cancelled';
    return write(state);
  }
  const publicStatus = async () => {
    const state = await read();
    if (!state) return null;
    return {
      id: state.id, status: state.status, createdAt: state.createdAt, protocol: state.protocol ?? null,
      progress: {
        aggressive: state.assignments.filter(item => item.arm === 'aggressive' && item.completedAt).length,
        balanced: state.assignments.filter(item => item.arm === 'balanced' && item.completedAt).length,
        total: state.games.length,
      },
      target: {
        aggressive: state.assignments.filter(item => item.arm === 'aggressive').length,
        balanced: state.assignments.filter(item => item.arm === 'balanced').length,
        total: state.assignments.length,
      },
      next: state.assignments.find(item => !item.completedAt) ? {
        slot: state.assignments.find(item => !item.completedAt)!.slot,
        arm: state.assignments.find(item => !item.completedAt)!.arm,
        pairId: state.assignments.find(item => !item.completedAt)!.pairId,
        seedLabel: state.assignments.find(item => !item.completedAt)!.seedLabel,
        opponent: state.provenance.opponent,
      } : null,
      invalid: state.invalid.slice(-5), reportId: state.reportId, error: state.error, rollout: state.rollout ?? null,
    };
  };
  return { read, start, reserve, accept, finish, beginRollout, finishRollout, fail, cancel, publicStatus };
}
