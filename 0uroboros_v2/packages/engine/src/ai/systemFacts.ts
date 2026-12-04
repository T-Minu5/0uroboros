/**
 * The implemented game as plain data, compiled from the stored content and the rules constants
 * the runtime actually uses. Evaluators read this instead of importing the engine.
 */
import type { ContentDocument } from "../authoring/contentModel";
import { DRAFT_COPIES_PER_PLAYER, DRAFT_COST_SUMMARY, DRAFT_OFFER_COUNT, DRAFT_OFFER_WEIGHT_SUMMARY, DRAFT_PHASE_SUMMARY, DRAFT_SLOT_SUMMARY, DRAFT_SOLAR_MONK_COUNT } from "../evaluationMarket";
import { DEFAULT_BUILTIN_MODS } from "../builtinMods";
import { defaultNodeWinVP, defaultServerVP, initialWeights, serverMaximums, type Card } from "../game";
import { compileForSelfPlay } from "./selfPlay";
import { locationRead } from "./strategy";

export type ConfigurableFact = {
  id: string;
  /** Where Mel changes it today. */
  surface: "configure" | "content-studio" | "code-constant" | "session-fixed" | "legacy";
  label: string;
  default: string | number | boolean;
  /** What Eco-Strat / league self-play uses unless noted otherwise. */
  cohortDefault: string | number | boolean;
  notes: string;
};

export type SystemFacts = {
  rules: Record<string, string | number>;
  /** Pieces Mel can change today, with defaults and cohort assumptions. */
  configurable: ConfigurableFact[];
  market: Record<string, string | number>;
  startingDeck: { name: string; count: number }[];
  cards: { id: string; name: string; pool: string; type: string; cardClass?: string; cost: number; power: number; vp?: number; cryptoValue?: number; duration?: number; text: string; effects: CardEffectsFact }[];
  locations: { id: string; name: string; rule: string; read: string }[];
  circuitRewards: { id: string; name: string; text: string; awardTrailing?: boolean }[];
  mods: { id: string; name: string; badge?: string; text: string; kind: "authored" | "builtin" }[];
};

export type CardEffectsFact = Partial<Pick<Card, "onReveal" | "onCollapse" | "recurring" | "schedule" | "triggers" | "ifs" | "aura" | "powerSource">>;

/** The authored effects buses an agent must read in addition to printed card text. */
export function cardEffectsFact(card: Card): CardEffectsFact {
  return {
    ...(card.onReveal?.length ? { onReveal: card.onReveal } : {}),
    ...(card.onCollapse?.length ? { onCollapse: card.onCollapse } : {}),
    ...(card.recurring?.length ? { recurring: card.recurring } : {}),
    ...(card.schedule?.length ? { schedule: card.schedule } : {}),
    ...(card.triggers?.length ? { triggers: card.triggers } : {}),
    ...(card.ifs?.length ? { ifs: card.ifs } : {}),
    ...(card.aura !== undefined ? { aura: card.aura } : {}),
    ...(card.powerSource ? { powerSource: card.powerSource } : {}),
  };
}

/** Per-game Configure options, authored content Mel edits in Studio, and fixed session policies. */
export function configurableFacts(): ConfigurableFact[] {
  return [
    {
      id: "serverVP.primary", surface: "configure", label: "Primary Server destruction VP",
      default: defaultServerVP.primary, cohortDefault: defaultServerVP.primary,
      notes: "VP awarded when you destroy the enemy Primary. Configure UI; not Server integrity. Current league Floor often uses 12 (with Backup 20 = 32 total); Mel's theory is that market VP can then race destruction — test that claim, do not assume it.",
    },
    {
      id: "serverVP.backup", surface: "configure", label: "Backup Server destruction VP",
      default: defaultServerVP.backup, cohortDefault: defaultServerVP.backup,
      notes: "VP awarded when you destroy the enemy Backup. Configure UI; not Server integrity. Current league Floor often uses 20 (with Primary 12 = 32 total); Mel hopes Economy vs Destruction stays close and Balanced leads — evidence can refute that.",
    },
    {
      id: "noLocations", surface: "configure", label: "No location text",
      default: false, cohortDefault: false,
      notes: "When on, every Node is No Man's Land for the whole game (no Location effects). Landing-screen Circuit mode Closed (Location text off); Open and Short keep Location text. League epochs may turn this on deliberately to isolate card and reward balance — read the epoch note before treating it as a bug.",
    },
    {
      id: "middleNodesOnly", surface: "configure", label: "Circuit mode Short (3 Locations)",
      default: false, cohortDefault: false,
      notes: "Circuit mode Short: only Nodes 2–4 are in play; one opens each Runtime turn (random order). Nodes 1 and 5 stay closed — no deploys, moves, holograms, Power push/pull, Locations, or Collapse. Circuit mode Open (default) and Closed use all five Nodes. Open-order weights use the first three buckets (30/25/20) on Short Nodes. Picked on the landing screen.",
    },
    {
      id: "circuitRewards", surface: "configure", label: "Circuit rewards",
      default: false, cohortDefault: false,
      notes: "When on, after Collapse one random Circuit Reward is drawn for Draft claim. Off maps to noCircuitRewards and skips the lottery (no Draft privilege). End-game Most Circuits VP is separate. Default off.",
    },
    {
      id: "trailingRewards", surface: "configure", label: "Trailing rewards",
      default: false, cohortDefault: false,
      notes: "Only applies when Circuit rewards are on. When on, Circuit Rewards with awardTrailing stay in the pool from Cycle 8 onward (Cycles 1–7 never draw catch-up). Off maps to noTrailingRewards and strips catch-up rewards from the draw. Default off.",
    },
    {
      id: "runtimeHacks", surface: "configure", label: "Runtime Hacks",
      default: true, cohortDefault: true,
      notes: "Player's Configure toggle. When on, the pack's Runtime Hacks unlock when their reveal pattern is met and award their effect. Off maps to noRuntimeHacks and no Hack ever unlocks. League and self-play games keep Hacks on. Default on.",
    },
    {
      id: "tenCardDraft", surface: "code-constant", label: "10-card Draft (engine)",
      default: false, cohortDefault: false,
      notes: "Configure no longer exposes this. Default Draft is 8 rotating offers; engine still supports tenCardDraft for harnesses (two Chaos fills).",
    },
    {
      id: "draftSeconds", surface: "configure", label: "Draft timer",
      default: 300, cohortDefault: "off",
      notes: "Optional countdown for the Draft phase. Default is 300s; Off leaves Draft untimed. Separate from the Runtime turn timer.",
    },
    {
      id: "nodeWinVP", surface: "configure", label: "Node win Collapse VP",
      default: defaultNodeWinVP, cohortDefault: 0,
      notes: "On Wave Collapse, the seat that controls a Node (strict Power lead) earns this many VP, counted as location VP. Tied Nodes award nothing. 0 disables. Configure / online default is 1; headless cohorts omit it unless the harness passes a value. With noLocations (No Man's Land), Location text is off but nodeWinVP still pays — so tallied Location VP is mostly this Node-win award (~1 VP × Nodes won across the game).",
    },
    {
      id: "mostCircuitsBonusVP", surface: "legacy", label: "Retired Most Circuits bonus",
      default: 0, cohortDefault: 0,
      notes: "Retired: always 0 and awards no VP. Circuit-win counters remain visible as standings and season statistics.",
    },
    {
      id: "endGameAwards", surface: "legacy", label: "Retired end-game achievement awards",
      default: "off", cohortDefault: "off",
      notes: "Retired: achievement counters remain as zero-VP standings and season statistics. Deck attacks still count card-sourced enemy deck/hand access for telemetry and Crypto-Canary Listen.",
    },
    {
      id: "turnSeconds", surface: "configure", label: "Runtime turn timer",
      default: "off", cohortDefault: "off",
      notes: "Optional countdown per Runtime turn in human games. Headless cohorts are untimed.",
    },
    {
      id: "startingDeck", surface: "configure", label: "Starting deck",
      default: "active pack deck", cohortDefault: "active pack deck",
      notes: "Human games and cohorts both use the pack's activeStartingDeckId (Content Studio “Load in game”). Configure no longer picks a deck.",
    },
    {
      id: "opponent", surface: "configure", label: "Opponent",
      default: "first authored opponent", cohortDefault: "mirror Strat-G / league agents",
      notes: "Human games pick an authored opponent. Eco cohorts and league matches are AI-vs-AI under their own harness.",
    },
    {
      id: "cards", surface: "content-studio", label: "Market / generated cards",
      default: "authored pack", cohortDefault: "authored pack",
      notes: "Costs, Power, VP, Crypto value, duration, effect steps, pool (Base/Chaos/VP/Crypto), enable flags. Primary balance surface.",
    },
    {
      id: "locations", surface: "content-studio", label: "Locations",
      default: "authored pack", cohortDefault: "authored pack",
      notes: "Collapse / ongoing / on-play effects and conditions. Dealt one per Node each Cycle unless noLocations.",
    },
    {
      id: "circuitRewards", surface: "content-studio", label: "Circuit Rewards",
      default: "authored pack", cohortDefault: "authored pack",
      notes: "Including awardTrailing catch-up rewards. Those stay in the pool every game (Configure no longer toggles them).",
    },
    {
      id: "runtimeHacks", surface: "content-studio", label: "Runtime Hacks",
      default: "authored pack", cohortDefault: "authored pack",
      notes: "Secret reveal combos (game/cycle/turn/location/locationCycle windows). Unlock once per seat per hack after the completing reveal resolves; award typically gains a card into hand. Not a Configure option.",
    },
    {
      id: "mods", surface: "content-studio", label: "Authored mods",
      default: "authored pack", cohortDefault: "authored pack",
      notes: "Attachable modifiers (e.g. Aura Farming, Lefty, Superpositioning hooks). Built-in mods also exist in code.",
    },
    {
      id: "startingDecks", surface: "content-studio", label: "Starting deck definitions",
      default: "authored pack", cohortDefault: "active deck",
      notes: "Named decks Mel authors; the one marked “Load in game” is the starting deck for every game.",
    },
    {
      id: "serverPower", surface: "configure", label: "Server Power (Primary / Backup integrity)",
      default: `${serverMaximums.primary} / ${serverMaximums.backup}`, cohortDefault: `${serverMaximums.primary} / ${serverMaximums.backup}`,
      notes: "Epoch-owned starting and maximum integrity for both Servers. Apply Epoch also sets it for client and online games.",
    },
    {
      id: "lastCycle", surface: "configure", label: "Last Cycle",
      default: 16, cohortDefault: 16,
      notes: "The final Draft completes before game-over scoring. Epoch-owned; Apply Epoch sets it for client and online games. Current design direction is to accelerate the full game to Last Cycle 12.",
    },
    {
      id: "nodeWeights", surface: "code-constant", label: "Initial Circuit probability weights",
      default: initialWeights.join("/"), cohortDefault: initialWeights.join("/"),
      notes: "Buckets 30/25/20/15/10 assign by open order (first Node to open gets 30, … last gets 10). Middle-Nodes tables use only 30/25/20. Probability transfer can still move weight during Runtime. ControlledWeight drives reveal priority; a Collapse particle Node is rolled from final weights for UI.",
    },
    {
      id: "actionCarryover", surface: "session-fixed", label: "Legacy session carryover flag",
      default: true, cohortDefault: true,
      notes: "There is no Action resource anymore. Sessions still require the carryover boolean for API compatibility; it does not change play. User-facing and cohort sessions pass carryover: true.",
    },
    {
      id: "priorityPreference", surface: "session-fixed", label: "Next-reveal priority from ControlledWeight",
      default: "higher", cohortDefault: "higher",
      notes: "Higher ControlledWeight gets next reveal priority; ties keep current priority. User-facing and cohorts use higher.",
    },
  ];
}

export function systemFacts(document: ContentDocument): SystemFacts {
  const content = compileForSelfPlay(document);
  const pool = (card: Card) => content.chaosCards.some(item => item.id === card.id) ? "Chaos" : content.vpCards.some(item => item.id === card.id) ? "VP" : content.cryptoCards.some(item => item.id === card.id) ? "Crypto" : "Base";
  const deck = new Map<string, number>();
  for (const card of content.startingDeck) deck.set(card.name, (deck.get(card.name) ?? 0) + 1);
  const authoredMods = (content.mods ?? []).map(mod => {
    const hooks = (["onReveal", "onCollapse", "recurring"] as const).filter(hook => Array.isArray(mod[hook]) && mod[hook]!.length);
    return {
      id: mod.id, name: mod.name, kind: "authored" as const,
      text: hooks.length ? `${mod.name} (${hooks.join(", ")})` : mod.name,
    };
  });
  const builtinMods = (Object.keys(DEFAULT_BUILTIN_MODS) as (keyof typeof DEFAULT_BUILTIN_MODS)[]).map(id => ({
    id, name: DEFAULT_BUILTIN_MODS[id].name, badge: DEFAULT_BUILTIN_MODS[id].badge, text: DEFAULT_BUILTIN_MODS[id].text, kind: "builtin" as const,
  }));
  return {
    rules: {
      format: "Two-player competitive deck-builder. Runtime Mode: three deployment turns per Cycle, then Wave Collapse, then Draft. Last Cycle is Epoch-configurable; the current design direction is to accelerate complete games to 12 Cycles.",
      designIntent: "Tune play, card valuation and pacing for a full scheduled game of 12 Cycles. Treat Server attacks as one route to VP, not the only plan: Power growth, Power auras/multipliers and targeted Power boosts should flip Nodes, win Locations, earn nodeWinVP and secure Circuit eligibility.",
      cycleLoop: "Runtime (turns 1–3) → Wave Collapse (Nodes 1–5, then Effect Bank) → probabilistic Circuit selection → End of Cycle cleanup → Draft → End Draft → New Cycle (Wallet 0, new Locations, start-of-Cycle effects, draw 5).",
      cycles: 16, runtimeTurnsPerCycle: 3, handSize: 5, nodes: 5, maxCardsPerSidePerNode: 4,
      opening: "Extended runtime (default): a shuffled reveal order opens three Nodes on turn 1, four on turn 2, five on turn 3 (turns 2–3 also grant a draw at start). Short Circuit (middleNodesOnly): only Nodes 2–4 are in play; one opens each Runtime turn; Nodes 1 and 5 stay closed. Open Nodes stay playable until Collapse.",
      actions: "There is no Action resource. Characters and VP cards deploy free during Runtime; wallet Crypto settles at Draft, but generated Crypto with printed Power (e.g. Crypto-Shyte) can deploy. Legacy gainActions steps on cards are ignored.",
      midCycleDraw: "Fixed rule: each player draws 1 card at the start of Runtime turns 2 and 3.",
      draftCrypto: "Removed. There is no persistent Crypto shelf. Crypto-type cards appear in the rotating Hacker/Crypto Draft slots; Wallet also comes from Character Crypto effects and held Crypto that auto-resolves at Draft.",
      startingDeck: "Both seats use the active starting deck from content. Current Standard is weaker than older builds (mostly Crypto-Shyte plus a thin Character/VP core), so early hands are softer and the Draft shapes the economy more.",
      deploy: "Cards deploy face down. Max 4 cards+holograms per seat per Node. Characters, VP and Crypto all deploy free. Crypto left in hand still auto-resolves cryptoValue at Draft; Crypto played fires onReveal/onCollapse (currency cards typically reprint their payout on reveal). Reveal alternates priority seat then other, chronological within a seat; each reveal fully resolves its onReveal before the next.",
      aiDeploy: "Players need not play every card each turn; the hand carries across Runtime turns 1–3 and only empties at Cycle end. The AI players play draw cards and card Ongoing hosts early (draw fuels later turns; hosts fire only while revealed), hold cards that do not draw (plain Power, VP, Drain, Crypto payouts) on turns 1–2 unless they flip a contested Node or one whose Location is worth holding, and empty the hand on turn 3. Deploy order is reveal order within a seat, so hosts go before payoffs: whenPlayed-at-this-Location payoffs go to the host's Node, Power stacks onto own multiplyNode / aura Nodes. Last2Go additionally skips turn 1 entirely.",
      power: "Higher numeric Power controls a Node (negatives allowed; empty side is 0 so 0 beats negative). Equal totals tie and split ControlledWeight. ControlledWeight = sum of weights of Nodes you win + half the weights of ties; higher ControlledWeight gets next reveal priority (ties keep current).",
      primaryServer: serverMaximums.primary, backupServer: serverMaximums.backup,
      destructionVP: `Destroying a Primary Server gives +${defaultServerVP.primary} VP, a Backup +${defaultServerVP.backup} VP (Configure can change those awards). Losing both Servers ends the game after the current Collapse Node finishes; most VP still wins.`,
      drainRestore: "Drain damages available enemy Primary then Backup (clamps at 0, no spill). Restore repairs available Primary then Backup up to max and cannot resurrect a destroyed Server. Destroying a Server awards destruction VP once.",
      nodeWeights: initialWeights.join(", ") + " assigned by open order",
      collapse: "Resolve Nodes 1→5. At each Node: card onCollapse → recalculate Power → winner/tie → optional nodeWinVP to the controller (ties get 0) → Location Reward. Then Effect Bank onCollapse (oldest first). Then a weight lottery picks a particle Node for the ControlledWeight UI; Circuit eligibility stays Location-lead based.",
      locations: "Each Cycle deals one Location onto each of the 5 Nodes (unless noLocations). Whoever has more Power at a Node when it collapses wins that Location and its collapse effects fire once with the winner as the actor. When nodeWinVP > 0, that controller also earns that many VP (tied Nodes earn none). Location 'Ongoing' effects fire at the start of turns 2 and 3 for whoever leads the Node then; 'when a card is played here' effects fire for that card's owner. Card Ongoing (card.triggers) is separate: reactive rules while a revealed host stays on the board, silenced by Location suppressOngoing or Banishing-style Cycle silence. Text says who benefits: you (the winner), your opponent (the loser), both players, the player with the least VP. A Location that rewards the loser, or hands out Glitch/Crypto-Shyte junk, is worth conceding; one that draws, Drains or pays VP is worth contesting. Locations won also count toward the Circuit Reward. 'read' is the default AI's valuation at Cycle 8.",
      cardOngoing: "Card Ongoing (triggers) stays live while the host is revealed. Most kinds are stopped when the Location has suppressOngoing or a Cycle silence covers the host: resource-formula when, mirrorCrypto (copy enemy Crypto gains), reflectDrain (percent of enemy Drain returned; reflected Drain does not bounce again), protectPower / protectDestroy (scope: the host only, your cards at its Location, or all your cards), blockPlays (Blockaid: nobody can play cards at the host's Location; moves and placing effects still arrive), multiplyNode (× Power at the host Node), and listenAccess (card-sourced deck/hand access — Crypto-Canary; location sources do not fire). Five listening kinds ignore Silence and suppressOngoing: whenPlayed, powerDoubled, powerTripled, powerLost and powerReached. Self-destroy payoffs (Ghetto Blaster) intentionally enable Ms. Mosquito / Crypto-Echo / Blaster+cat lines. Every card fact includes its structured effects object; that object, not printed prose alone, is the authoritative effects bus.",
      cardIfs: "Card If bus (card.ifs) is parallel to Ongoing. On the card's reveal (or Node Collapse for nodeOutcome), the runtime checks the condition: firstRevealed (turn / Cycle / this Location), lastRevealed this Cycle, twoAtLocation (second matching copy here), enemyPlayedHere, cardPlayedHere (any next reveal here, either side), selfPlayedHere (same-side / this controller’s next play here — e.g. Widow Maker), enemyPlayedHereThisTurn (after this turn’s reveal window: Then if an enemy played here this turn, Else if not — e.g. The Pitt Boss), nodeOutcome (win/lose/tie). Then steps run when it matches; optional Else steps run when it does not (Else is never required — older cards are Then-only). If/Else packages are real effects (Drain, Draw, Crypto, Merge, …): AI valuation must read ifs.then/else, not only onReveal. firstRevealed at a Location wants an empty Node and early deploy; twoAtLocation wants the second copy on the same Node; enemyPlayedHere / cardPlayedHere / selfPlayedHere fire on hosts already revealed when another card lands there; enemyPlayedHereThisTurn resolves once per host per turn after reveals.",
      effectSynergies: "Packages beat solo cards when sequenced: whenPlayed host before matching payoff on the same Node; multiplyNode/aura before stacking Power there; firstRevealed If before other reveals at that Location; Merge If with a second copy on the same Node; Hag → Blaster → Schrödinger Box destroy-when chain; reflect/protect Ongoing before enemy Drain. Draft toward completing packages already in the deck.",
      circuit: "When Configure Circuit rewards is on: whoever won more Locations in the Cycle is eligible for one random Circuit Reward; a Locations-won tie makes both eligible for a normal (non-trailing) Circuit Reward — awardTrailing catch-up rewards are excluded from that draw. When Location counts differ, a reward with awardTrailing goes instead to the trailing player: lower projected score = current VP + unfinished enemy Server damage (share of destruction VP matching health lost); both eligible when level. Catch-up stays in the pool only when Trailing rewards is on and only from Cycle 8 onward; noTrailingRewards strips them always. Configure defaults both Circuit rewards and Trailing rewards off (noCircuitRewards / noTrailingRewards). End-game achievement and Most Circuits VP bonuses are retired.",
      runtimeHacks: "Secret authored reveal combos. After a card's reveal effects (and Location on-play / opening schedule queued with that reveal) finish, if that seat has revealed every required card inside the hack's window (game, Cycle, Runtime turn, same Node across the game, or same Node within one Cycle), both seats see the award modal; only the unlocking seat gets the reward (usually a card into hand). Each hack fires at most once per seat per game. Face-down deploys do not count.",
      draft: `Spendable Crypto comes from Character effects, Crypto cards bought from the rotating Hacker/Crypto slots, and any held Crypto that auto-resolves at Draft. Default Draft is 8 fixed slots (Action/Utility ×2, Hacker/Crypto ×2, Attack, Horror, Solar Monk, VP); engine tenCardDraft expands to 10 with two Chaos fills (Configure no longer exposes it). Offers prefer identities not seen in the last 3 Drafts. Cycle cost guidance: ${DRAFT_COST_SUMMARY}. Late closer weighting: ${DRAFT_OFFER_WEIGHT_SUMMARY}. There is no persistent Crypto shelf. Crypto/Wallet resets each Cycle; unspent Crypto is lost. Bought cards go to the Discard by default; League SelfPlayRules.draftToDrawTop puts them on top of the draw pile instead. Draft timer is Off by default; Configure can set a Draft-phase countdown separately from the Runtime turn timer.`,
      zones: "Draw, Hand, Discard, Nodes (board), Effect Bank (duration cards), Trash (shared, recoverable when text allows), Destroyed (permanent — usually no recover). Trash thins without permanent loss; destroy fills Destroyed for non-Runtime cards, trips destroy-when Ongoing (Ms. Mosquito, Crypto-Echo), and end-game Cards Destroyed. Runtime-class cards that are destroyed/trashed leave play without entering those piles, but a destroy still fires anyCardDestroyed — Schrödinger Box cats are Runtime, so Hag→Blaster pays Blaster's then and wakes Mosquito/Echo. End-of-Cycle: remaining hand to Discard; new Cycle draws 5.",
      mods: "Mods attach to host cards (Circuit/collection awards often choose between two hosts, prefer unmodded). Built-ins include double printed effects, Power aura to allies at the Location, and movable-each-turn. Authored mods (Aura Farming, Lefty, etc.) add hooks such as onReveal / recurring. Holograms: a card can create a hologram at the mirrored Node (1↔5, 2↔4; center does nothing); holograms occupy a slot, add Power, cannot be targeted, and clear after that Node's Collapse.",
      vpSources: "Final VP = destruction VP (Server kills) + printed VP on owned cards in active zones (Draw/Hand/Discard/Nodes; Destroyed excluded) + Location/Circuit/effect VP tracked as reward VP. When nodeWinVP > 0, controlling a Node on Collapse (strict Power lead) adds that many location VP; ties award nothing. End-game achievement and Most Circuits bonuses are retired; their counters remain zero-VP standings and season statistics. Market VP is the printed VP on bought VP-category cards.",
      victory: "Most VP after the configured Last Cycle Draft (default 16), or when a player loses both Servers (finish current Collapse Node, skip remaining Nodes/Draft). Equal VP is a tie.",
      setup: "Configurable per game — see facts.configurable. Server VP, Node win VP, Most Circuits VP, end-game awards, Circuit/Trailing reward switches, and draftToDrawTop in the game client come from the League epoch last applied with Apply Epoch (content/client-rules.json); players pick Circuit mode and timers (the epoch's Circuit mode only governs League games), plus End-game VP when the epoch allows it. Read those flags before assuming mid-cycle draws or Locations are in play. Crypto is drafted from Hacker/Crypto slots (no shelf). Trailing Circuit Rewards are always in the pool. Cohorts use Configure defaults unless noted in configurable.cohortDefault.",
    },
    configurable: configurableFacts(),
    market: {
      gameCharacterPiles: 0, gameVpPiles: 0,
      currency: "none — no persistent Crypto shelf; Crypto-type cards rotate through Hacker/Crypto Draft slots (2 copies per player when offered)",
      rotatingOffersPerDraft: DRAFT_OFFER_COUNT, rotatingSolarMonksPerDraft: `${DRAFT_SOLAR_MONK_COUNT} Solar-monk slot when any is enabled (VP Character: 1 Action to play)`, rotatingCopiesPerPlayer: DRAFT_COPIES_PER_PLAYER,
      rotatingOfferSlots: DRAFT_SLOT_SUMMARY,
      rotatingOfferRules: DRAFT_PHASE_SUMMARY,
      cycleCostGuidance: DRAFT_COST_SUMMARY,
      lateOfferWeights: DRAFT_OFFER_WEIGHT_SUMMARY,
    },
    startingDeck: [...deck].map(([name, count]) => ({ name, count })),
    // Include generated cards too: agents need to understand cards created by the effects bus even when they are not Draft offers.
    cards: content.cards.map(card => ({
      id: card.definitionId ?? card.id, name: card.name, pool: pool(card), type: card.type, ...(card.cardClass ? { cardClass: card.cardClass } : {}),
      cost: card.cost, power: card.power ?? 0, ...(card.vp ? { vp: card.vp } : {}), ...(card.cryptoValue !== undefined ? { cryptoValue: card.cryptoValue } : {}),
      ...(card.duration ? { duration: card.duration } : {}), text: card.effect, effects: cardEffectsFact(card),
    })),
    locations: content.locations.map(location => ({ id: location.id, name: location.name, rule: location.rule, read: locationRead(location) })),
    circuitRewards: content.circuitRewards.map(reward => ({ id: reward.id, name: reward.name, text: reward.text ?? reward.name, ...(reward.awardTrailing ? { awardTrailing: true } : {}) })),
    mods: [...builtinMods, ...authoredMods],
  };
}
