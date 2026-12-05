import type { Servers } from '../../game';
import { PIVOT_DEFAULTS, type PivotStance, type StrategyProfile } from '../strategy';

/** Public scoreboard after one Cycle's Collapse, this seat first. */
export type RaceSnapshot = { cycle: number; servers: readonly [Servers, Servers]; vp: readonly [number, number] };

export type RaceProjection = {
  /** Net integrity each side takes off the other per Cycle (rolling window), this seat first. */
  pace: [number, number];
  /** VP per Cycle each side gains from everything but Server destruction. */
  vpPace: [number, number];
  /** Cycle in which each side's double kill lands, or null when it does not land by the Cycle limit. */
  kill: [number | null, number | null];
  /** When and how the game is projected to end. */
  endsAt: number;
  ender: 'me' | 'them' | 'limit';
  /** Projected VP at the end, destruction VP of every projected kill included. */
  vp: [number, number];
  margin: number;
};

/** Cycles of pace history the projection averages. */
export const PACE_WINDOW = 3;

const integrity = (servers: Servers) => servers.primary + servers.backup;
const destructionVP = (servers: Servers, serverVP: Servers) => (servers.primary <= 0 ? serverVP.primary : 0) + (servers.backup <= 0 ? serverVP.backup : 0);

/** Cycles until both Servers fall at this pace; Drain does not spill from Primary into Backup. Null when the pace is nil. */
function cyclesToKill(servers: Servers, pace: number): { first: number; both: number } | null {
  if (servers.primary <= 0 && servers.backup <= 0) return { first: 0, both: 0 };
  if (pace <= 1e-6) return null;
  const primary = servers.primary > 0 ? Math.ceil(servers.primary / pace - 1e-9) : 0;
  const backup = servers.backup > 0 ? Math.ceil(servers.backup / pace - 1e-9) : 0;
  return { first: primary || backup, both: primary + backup };
}

/**
 * SPEC Section 8 race projection from public history only. `history` runs oldest to newest and ends with the current
 * scoreboard; `start` is the opening scoreboard (Cycle 0). A double kill ends the game at once, so the projection
 * stops at the first one and scores VP there.
 */
export function projectRace(history: readonly RaceSnapshot[], start: RaceSnapshot, rules: { serverVP: Servers; finalCycle: number }): RaceProjection {
  const now = history.at(-1) ?? start;
  const base = [start, ...history].filter(snapshot => snapshot.cycle >= now.cycle - PACE_WINDOW)[0] ?? start;
  const span = Math.max(1, now.cycle - base.cycle);
  const pace: [number, number] = [
    Math.max(0, (integrity(base.servers[1]) - integrity(now.servers[1])) / span),
    Math.max(0, (integrity(base.servers[0]) - integrity(now.servers[0])) / span),
  ];
  const vpPace: [number, number] = [0, 1].map(side => {
    const enemy = 1 - side;
    const gained = now.vp[side] - base.vp[side];
    const fromKills = destructionVP(now.servers[enemy], rules.serverVP) - destructionVP(base.servers[enemy], rules.serverVP);
    return Math.max(0, (gained - fromKills) / span);
  }) as [number, number];
  const left = Math.max(0, rules.finalCycle - now.cycle);
  const kills = [0, 1].map(side => cyclesToKill(now.servers[1 - side], pace[side]));
  const kill = kills.map(entry => entry && entry.both >= 1 && entry.both <= left ? now.cycle + entry.both : null) as [number | null, number | null];
  // The other seat's kill wins a same-Cycle tie: the projection is meant to be cautious.
  const ender: RaceProjection['ender'] = kill[1] !== null && (kill[0] === null || kill[1] <= kill[0]) ? 'them' : kill[0] !== null ? 'me' : 'limit';
  const endsAt = ender === 'me' ? kill[0]! : ender === 'them' ? kill[1]! : rules.finalCycle;
  const vpAt = (side: number) => {
    const enemy = now.servers[1 - side];
    const entry = kills[side];
    const elapsed = endsAt - now.cycle;
    let destruction = 0;
    if (entry && entry.both > 0) {
      const primaryCycles = enemy.primary > 0 ? Math.ceil(enemy.primary / pace[side] - 1e-9) : 0;
      if (enemy.primary > 0 && primaryCycles <= elapsed) destruction += rules.serverVP.primary;
      if (enemy.backup > 0 && entry.both <= elapsed) destruction += rules.serverVP.backup;
    }
    return now.vp[side] + vpPace[side] * elapsed + destruction;
  };
  const vp: [number, number] = [vpAt(0), vpAt(1)];
  return { pace, vpPace, kill, endsAt, ender, vp, margin: vp[0] - vp[1] };
}

/**
 * The seat's playing profile under a stance: weights shift so the Draft, the turn planner and choices all follow the
 * pivot. `control` adds VP, Power and Drain until one enemy Server falls (its destruction VP), and Restore when the
 * other seat's double kill is coming.
 */
export function stanceProfile(profile: StrategyProfile, stance: PivotStance, facts: { enemyPrimaryDown: boolean; theirKillProjected: boolean }): StrategyProfile {
  const w = profile.weights;
  const weights = (() => {
    switch (stance) {
      case 'control': return { ...w, vp: w.vp * 1.3, power: w.power * 1.3, drain: facts.enemyPrimaryDown ? w.drain : w.drain * 2, restore: facts.theirKillProjected ? w.restore * 1.4 : w.restore };
      case 'closeVP': return { ...w, vp: w.vp * 1.3 };
      case 'intoDrain': return { ...w, drain: w.drain * 1.3, vp: w.vp * 0.85 };
      case 'kill': return { ...w, drain: w.drain * 1.2 };
      default: return w;
    }
  })();
  return weights === w ? profile : { ...profile, weights };
}

export type PivotDecision = { stance: PivotStance; losing: boolean; inWindow: boolean };

/**
 * The stance for the coming Cycle. New pivots start only inside the personality's window (T-5 follows its kill
 * projection every Cycle from `pivotFrom`); leaving one needs the projection to swing by `pivotMargin` the other way.
 */
export function decidePivot(profile: StrategyProfile, projection: RaceProjection, previous: PivotStance, cycle: number): PivotDecision {
  const from = profile.pivotFrom ?? PIVOT_DEFAULTS.from;
  const until = profile.pivotUntil ?? PIVOT_DEFAULTS.until;
  const margin = profile.pivotMargin ?? PIVOT_DEFAULTS.margin;
  const inWindow = cycle >= from && cycle <= until;
  const losing = projection.margin < margin;
  const winningBack = projection.margin >= margin * 2;
  const stance = ((): PivotStance => {
    switch (profile.pivotMode) {
      case 'full':
        if (previous === 'control') return winningBack ? 'race' : 'control';
        return inWindow && losing ? 'control' : previous;
      case 'attack':
        if (cycle < from) return previous;
        return projection.kill[0] === null ? 'closeVP' : 'race';
      case 'reverse': {
        if (previous === 'intoDrain') return winningBack ? 'race' : 'intoDrain';
        const vpPile = projection.vpPace[1] > projection.vpPace[0];
        return inWindow && losing && vpPile ? 'intoDrain' : previous;
      }
      // Node majority is Last2Go's own plan, so the choice is between that and going for the kill.
      case 'majority':
        if (!inWindow) return previous;
        return projection.ender === 'me' && projection.margin > 0 ? 'kill' : 'race';
      default: return 'race';
    }
  })();
  return { stance, losing, inWindow };
}
