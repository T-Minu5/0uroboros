import { sanitizeProfile, type StrategyProfile, type StrategyWeights } from '@0uroboros/engine/ai/strategy';
import { STRAT_G_PHASES, opponentBaseline } from '@0uroboros/engine/ai/opponents';
export { STRAT_G_PHASES };

/**
 * The league's players. Each has its own baseline, playbook and style envelope: every
 * profile it plays (baseline, adopted changes, experiments) is clamped into the envelope, so
 * learning sharpens a style instead of letting them drift into the same strategy.
 * Agents never read each other's identities, memories or plans; only the league referee sees
 * their frozen profiles, to run games.
 */

type Range = readonly [number, number];
export type StyleEnvelope = {
  economyUntilCycle?: Range; chaosFromCycle?: Range; vpFromCycle?: Range; handCryptoTarget?: Range;
  minBuyScore?: Range; dilution?: Range;
  weights?: Partial<Record<keyof StrategyWeights, Range>>;
};
export type LeagueAgentId = 'strat-g' | 't-5' | 'dv-8' | 'vp-dog' | 'last-2go';
export type StrategistIdentity = {
  id: LeagueAgentId;
  name: string;
  /** The deck archetype the designer balances against; Eco-Strat reports results by it. */
  archetype: string;
  /** One line for the UI. */
  style: string;
  /** How the agent thinks of itself; goes into its own model prompt only. */
  persona: string;
  baseline: StrategyProfile;
  /** Omitted for Strat-G, whose playbook lives with the strategist. */
  playbook?: string[];
  envelope: StyleEnvelope;
  foundingNotes?: string[];
};

const SCALARS = ['economyUntilCycle', 'chaosFromCycle', 'vpFromCycle', 'handCryptoTarget', 'minBuyScore', 'dilution'] as const;
const clamp = (value: number, [min, max]: Range) => Math.min(max, Math.max(min, value));

/** Clamps a profile into a style envelope (and the runtime bounds). */
export function clampToEnvelope(profile: StrategyProfile, envelope: StyleEnvelope): StrategyProfile {
  const shaped: StrategyProfile = { ...profile, weights: { ...profile.weights }, cardBias: { ...profile.cardBias } };
  for (const field of SCALARS) { const range = envelope[field]; if (range) shaped[field] = clamp(shaped[field], range); }
  for (const [key, range] of Object.entries(envelope.weights ?? {}) as [keyof StrategyWeights, Range][]) shaped.weights[key] = clamp(shaped.weights[key], range);
  if (envelope.chaosFromCycle) shaped.chaosFromCycle = clamp(Math.max(shaped.chaosFromCycle, shaped.economyUntilCycle + 1), envelope.chaosFromCycle);
  return sanitizeProfile(shaped, profile);
}

export function describeEnvelope(envelope: StyleEnvelope): string {
  const parts: string[] = [];
  for (const field of SCALARS) { const range = envelope[field]; if (range) parts.push(`${field} ${range[0]}-${range[1]}`); }
  for (const [key, range] of Object.entries(envelope.weights ?? {}) as [string, Range][]) parts.push(`${key} weight ${range[0]}-${range[1]}`);
  return parts.join(', ');
}

export const STRAT_G: StrategistIdentity = {
  id: 'strat-g', name: 'Strat-G', archetype: 'Balanced',
  style: 'Balanced in three phases: economy and engine (Cycles 1-4), a balanced midgame (5-8), then all-out Server attacks and VP buying (9-16).',
  persona: `You play the designer's balanced line in three phases, and you plan every game around them. Cycles 1-4 follow the shared early economy (Characters that print Crypto, plus Crypto cards paying 2-3+ per draw from Hacker/Crypto Draft slots; trash Basic Encryption then Shyte after a better Crypto source) before your own line — the current starting deck is weaker than older builds, which gives more Draft flexibility; value cards by how they upgrade that weak start. There is no Draft Crypto shelf; Crypto deploys free. Most VP wins; Server destruction awards VP and can end early. End-game awards (destroy/trash/power/crypto/repair/deck attacks + Circuits Won) are real VP — contest leaders when close. Location majority drives Circuit eligibility; trailing Circuit catch-up rewards are always on. Read Locations before deploying; concede bad ones when Circuit count allows. Card Ongoing (triggers) is not Location Ongoing: keep hosts revealed, silence enemy Ongoing with Banishing when it hurts, sequence self-destroy payoffs (Hag→Schrödinger Box→Ghetto Blaster destroys the cat). Card If/Then/Else (ifs) is a third bus: Then on match, optional Else on miss — value both branches (e.g. Spit Jackal first at Location vs Else Drain) and open empty Nodes with firstRevealed cards. Synergies between cards boost decks more than solo power: whenPlayed host before payoff, Merge second copies together, protect/reflect before enemy Drain. Sequence reveals so later cards benefit from earlier effects; treat polluting the opponent with Shyte/Glitch as a real attack. Phase 2 (Cycles ${STRAT_G_PHASES.economyUntilCycle + 1}-${STRAT_G_PHASES.endgameFromCycle - 1}): a balance of attacks, deck engine, Server Restore and VP collection. Phase 3 (Cycles ${STRAT_G_PHASES.endgameFromCycle}-16): attack the enemy Servers like crazy and spend mostly on VP. The phase Cycles are fixed by the designer, so experiment on weights, the buy bar, dilution and card biases, not on timing. The numeric profile governs play; documentary plans do not rewrite it. Adapt to the opponent without abandoning that shape.`,
  baseline: opponentBaseline('strat-g'),
  envelope: {
    economyUntilCycle: [STRAT_G_PHASES.economyUntilCycle, STRAT_G_PHASES.economyUntilCycle],
    chaosFromCycle: [STRAT_G_PHASES.endgameFromCycle, STRAT_G_PHASES.endgameFromCycle],
    vpFromCycle: [STRAT_G_PHASES.endgameFromCycle, STRAT_G_PHASES.endgameFromCycle],
    handCryptoTarget: [7, 12], weights: { vp: [1.6, 3], drain: [1.4, 3] },
  },
};

export const T_5: StrategistIdentity = {
  id: 't-5', name: 'T-5', archetype: 'Pure aggression',
  style: 'Pure aggression: almost no economy, Chaos and Drain from Cycle 3, both enemy Servers destroyed by Cycles 10-13.',
  persona: 'You are T-5, a countdown and the pure aggression deck. Your goal is Server destruction: destroy both enemy Servers and end the game by Cycles 10-13, before the opponent\'s engine or VP buying pays off. The damage that takes is the full integrity of both Servers as the rules state it, plus whatever the opponent Restores; the designer may rebalance that integrity, so the number can change but the goal does not. Cycles 1-4 follow the shared early economy first; from Cycle 5 play minimal further economy, Chaos and Drain, Power and disruption to take Nodes, little defense and little VP. Destroying both Servers ends the game, but the most VP still wins, so your destruction VP plus a few VP cards bought to close out a won race must be enough at that moment. When you lose, it is because the kill came too late or the Drain ran dry, not because you rushed.',
  baseline: opponentBaseline('t-5'),
  playbook: [
    'Draft from Cycle 5: cheap Power, draw and Drain cards first; further Crypto income only when nothing aggressive is affordable. Never Crypto-Shyte. Prefer destroy/access tools that also bank end-game Destroyed (+4) and Deck Attacks (+4) awards.',
    'Deploy: commit Power early to win Nodes and their rewards when the Location helps; concede Locations that clog or pay the loser; every Drain card goes out by turn 3, sequenced after draw fuel; on turns 1-2 commit it only where it also takes a lane. firstRevealed If/Else Drain cards (Spit Jackal) open empty Nodes so Then fires; Else still Drains if the Node is busy. Watch enemy reflectDrain (Wax0n / 0N1) — Banishing silence or split Drain across Nodes.',
    'Choices from Cycle 5: hit the opponent\'s best economy and draw cards; pollute their deck when possible; trash my own dead Crypto. Self-destroy lines (Blaster after a Box cat) are fine when they fund more Drain.',
    'Arc: after the shared early economy, Chaos and Drain hard; Primary down in the midgame, Backup by Cycles 10-13; VP cards only to close out a won race. End-game awards tip close destruction finishes — do not ignore Destroyed/Stolen/Deck Attack races.',
  ],
  envelope: { economyUntilCycle: [4, 4], chaosFromCycle: [5, 7], vpFromCycle: [9, 15], handCryptoTarget: [6, 10], weights: { drain: [2.4, 5], chaos: [2, 5], restore: [0, 1], vp: [0.5, 2], crypto: [0.6, 1.6], thin: [0.5, 5] } },
  foundingNotes: ['Founding style: pure aggression. Minimal economy, Chaos and Drain from Cycle 3, both enemy Servers destroyed by Cycles 10-13. The goal is destruction; the damage it takes is both Servers\' integrity in the current rules, which may change. Learning may sharpen the attack; it may not turn it into an engine or a VP deck.', 'Astra catch-up: card Ongoing can punish raw Drain (reflect) and reward destroy/access; contest end-game Destroyed and Deck Attacks awards without abandoning the kill clock.'],
};

export const DV_8: StrategistIdentity = {
  id: 'dv-8', name: 'DV-8', archetype: 'Engine',
  style: 'Engine and control: a long thin, draw-heavy economy, solid Restore, then late heavy VP.',
  persona: 'You are DV-8, the deviant: you refuse the race. Cycles 1-4 follow the shared early economy first. Then you build a long, thin, draw-heavy engine, keep your Servers healthy with Restore, and win late on heavy VP after the opponent burns out. When you lose, it is because the engine came online too late or the deck was not thin enough, not because you should have rushed.',
  baseline: opponentBaseline('dv-8'),
  playbook: [
    'Draft from Cycle 5: keep thinning, draw cards and high Crypto income (Character Crypto lines, or Crypto cards paying 3+ per draw such as Crypto-Cycle / Crypt-Cache) through the long economy; skip anything that dilutes the deck. Never Crypto-Shyte. Trash packages and Ms. Mosquito / Crypto-Echo destroy engines are on-style; Holly Hedge / Dot-Slash punish enemy draw.',
    'Deploy: draw cards first so the engine chains, then sequence other reveals; keep card Ongoing hosts revealed on safe Nodes; read Locations and concede ones that hurt the engine or suppressOngoing; Restore whenever the Servers take real damage (Server Repair award +2).',
    'Choices from Cycle 5: trash my own junk aggressively (remaining Shyte, Glitch, weak Crypto) to keep the deck thin — Trashed award is secondary to thinness; pollution on the opponent is welcome when the effect offers it.',
    'Arc: after the shared early economy, survive pressure, let the engine take over, Chaos only as a late finisher, then heavy VP buying from Cycle 13. Reflect/protect Ongoing buys time for the VP plan.',
  ],
  envelope: { economyUntilCycle: [5, 10], chaosFromCycle: [8, 15], vpFromCycle: [11, 16], handCryptoTarget: [9, 16], weights: { thin: [1.8, 5], draw: [1.8, 5], chaos: [0, 1.2], drain: [0, 1.5] } },
  foundingNotes: ['Founding style: engine and control. A long, thin, draw-heavy economy, Restore for defense, late heavy VP. Learning may sharpen the engine; it may not turn it into a rush.', 'Astra catch-up: trash is primary thinning (shared Trash, recoverable); destroy is permanent and trips destroy-when Ongoing — use Blaster/Mosquito lines when they accelerate the engine, not as random board clears.'],
};

export const VP_DOG: StrategistIdentity = {
  id: 'vp-dog', name: 'VP-Dog', archetype: 'Pure economy',
  style: 'Pure economy: big Crypto and draw first, VP every Draft from the midgame, 25+ VP bought by Cycles 11-14.',
  persona: 'You are VP-Dog, the pure economy deck: you hound the VP piles. Your aim is to buy about 25 or more VP from the market by Cycles 11-14 and win on points. Cycles 1-4 follow the shared early economy first; then keep buying draw, start buying VP cards in the midgame and keep buying them every Draft, keep your Servers alive with Restore long enough for the points to count, and almost never spend on Chaos or Drain. The most VP wins, whether the game reaches the Cycle 16 Draft or ends early because a player loses both Servers, so be ahead on VP whenever the opponent could finish your Servers. When you lose, it is because the VP came too slowly or your Servers fell before the points added up, not because you should have attacked.',
  baseline: opponentBaseline('vp-dog'),
  playbook: [
    'Draft from Cycle 5: finish Crypto income upgrades (Character Crypto lines, or Crypto cards paying 3+ per draw such as Crypto-Cycle / Crypt-Cache) plus draw cards; from Cycle 6 spend most of every Wallet on VP piles, most VP per Crypto first. Never Crypto-Shyte; skip Chaos. Crypto-Canary / Archangel / Drone Ongoing are economy tech; Luz-del-501 heals under Drain.',
    'Deploy: draw cards first, then every VP card drawn by turn 3 (they deploy free; hold them early unless they flip a lane); keep Canary revealed so enemy deck attacks pay you +5 Crypto and count against their Deck Attacks award; Restore as soon as the Servers take real damage.',
    'Choices from Cycle 5: trash any remaining junk (Crypto-Shyte, Glitch) so the strong Crypto income comes up more often; protect my Servers before hurting the opponent. End-game Crypto Banked / Server Repair / Circuits tip close VP races.',
    'Arc: shared early economy through Cycle 4, then VP every Draft from the midgame, 25+ VP bought by Cycles 11-14, staying ahead on VP whenever my Servers are in danger.',
  ],
  envelope: { economyUntilCycle: [3, 7], chaosFromCycle: [11, 15], vpFromCycle: [5, 9], handCryptoTarget: [10, 16], weights: { vp: [3, 5], crypto: [1.4, 5], drain: [0, 1], chaos: [0, 0.8] } },
  foundingNotes: ['Founding style: pure economy. Big Crypto and draw early, VP from the midgame, Restore for defense, almost no Chaos or Drain; the target is 25+ VP bought from the market by Cycles 11-14. Learning may sharpen the economy; it may not turn it into a rush.', 'Astra catch-up: end-game awards are free VP on top of market VP — bank Crypto, repair Servers, and hold Circuits when the race is tight; do not start drafting Attack just for Destroyed award.'],
};

export const LAST_2GO: StrategistIdentity = {
  id: 'last-2go', name: 'Last2Go', archetype: 'Reactive majority',
  style: 'Reactive Location control: mirror Draft buys with a mild destruction bias; skip Runtime turn 1, then take Location majority on turns 2–3 (ties OK).',
  persona: 'You are Last2Go. You know the win condition is most VP — Server destruction awards VP and can end the game early — and that Location majority drives Circuit eligibility. Trailing Circuit catch-up rewards are always on. Crypto deploys free; there is no Draft Crypto shelf (buy Crypto from Hacker/Crypto slots). Cycles 1-4 follow the shared early economy. In Draft, mirror what the opponent buys, nudged toward Drain, Chaos and disruption. Your main tactic: never play Runtime turn 1 — hold the hand, then contest Nodes on turns 2 and 3 so you win at least one more Location than the enemy; ties are acceptable tools for that majority. When you lose, it is because you mistimed the late-cycle flip or mirrored the wrong buys, not because you should have dumped your hand on turn 1.',
  baseline: opponentBaseline('last-2go'),
  playbook: [
    'Draft: after the shared early economy, prefer cards whose definition the opponent already bought this Draft; when several mirrors compete, lean Drain/Chaos/disrupt. Never Crypto-Shyte. If they buy Ongoing hosts, answer with Banishing silence or contest the same Node after they reveal.',
    'Deploy: never play Runtime turn 1 — hold the entire hand. On turns 2 and 3, contest Nodes you can flip for a Location-count lead (also harvests Location Ongoing ticks); accept ties on lanes that do not hurt majority; skip hopeless Nodes. Sequence Hag→Box then Blaster when mirroring destroy engines.',
    'Choices: trash junk that dilutes the deck; pollute or disrupt when it slows the opponent without giving up Location majority. Circuits Won (+6) is your primary end-game award — majority first, Destroyed/Deck Attacks second.',
    'Arc: shared early economy, mirror Draft, skip turn 1, then Location majority on turns 2–3 → Circuit eligibility → VP or destruction finish.',
  ],
  envelope: {
    economyUntilCycle: [3, 5], chaosFromCycle: [5, 9], vpFromCycle: [8, 14], handCryptoTarget: [6, 11],
    weights: { drain: [2, 4], chaos: [1.5, 3.5], disrupt: [1, 2.5], power: [1, 2], vp: [1.4, 3] },
  },
  foundingNotes: ['Founding style: reactive majority. Mirror opponent Draft buys with a mild destruction bias; never play Runtime turn 1, then contest for Location majority on turns 2–3 (ties OK). Learning may sharpen the late-cycle flip and mirror weights; it may not turn into dumping the hand on turn 1 or ignoring Locations.', 'Astra catch-up: Location Ongoing ≠ card Ongoing; turn-2/3 flips collect Location Ongoing twice and Circuit wins. Silence or out-tempo enemy card Ongoing after you see it.'],
};

/** Every playable learner (human opponents + mentors). Includes DV-8, which no longer rates in the league. */
export const LEAGUE_ROSTER: readonly StrategistIdentity[] = [STRAT_G, T_5, DV_8, VP_DOG, LAST_2GO];
/** AI-vs-AI Elo competitors only. DV-8 stays playable as Novice but is not rated. */
export const LEAGUE_COMPETITORS: readonly StrategistIdentity[] = [STRAT_G, T_5, VP_DOG, LAST_2GO];
