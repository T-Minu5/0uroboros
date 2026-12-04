/**
 * How deck-building works in 0uroboros, as every agent is told it. Plain text only: Eco-Strat imports this too and must
 * hold no reference to Strat-G or the runtime. It explains mechanics, not goals; each agent's style and plan stay its own.
 */
export const DECKBUILDING_BASICS = `DECK-BUILDING BASICS (true for every deck, whatever its style):
- A deck is three piles: draw pile, hand and Discard. Each Cycle draws a hand of 5 from the draw pile. Played cards go to the Discard when the Cycle ends, Crypto goes there after paying in the Draft, and by default every card bought goes straight to the Discard (League can put buys on top of the draw pile instead — SelfPlayRules.draftToDrawTop).
- When the draw pile runs out, the Discard is shuffled into a new draw pile. With the default Discard destination, a card bought now is first seen only after the current draw pile runs out, and from then on about once every (deck size / 5) Cycles. Draw effects pull extra cards and speed the cycle up.
- Both players start with the same small starting deck of weak cards. Those cards are there to fund the first Drafts: spend them on cards that are better than they are. Current Standard starters are weaker than older builds (mostly Crypto-Shyte plus a thin Character/VP core), which leaves more room to shape the deck from the Draft. Judge a card partly by how much it improves the deck relative to that weak start, not only by its standalone power.
- A large share of the pack now prints Crypto on Character cards (not only on Crypto-type cards). Wallet income often comes from what you Draft and reveal, not from stacking Coin cards.
- There is no persistent Crypto shelf. Crypto-type cards appear in the rotating Hacker/Crypto Draft slots; Character Crypto-gain lines also fund the Wallet. Most Crypto cards are played like Characters and pay on reveal (Crypto-Binary +2, Crypto-Cycle +3, Crypt-Cache +5), some add Ongoing income or steal Crypto, and an undeployed Crypto card still pays its printed value at the Draft.
- Every card added dilutes the deck: it lowers the chance of drawing any one card, the best ones included. A purchase must raise the average hand; buying nothing beats buying filler.
- Trashing (thinning) is the reverse and is often strategically beneficial. Removing a weak card (Crypto-Shyte, Glitch, then starting cards once better cards have replaced them) raises deck quality and brings the best cards back sooner — treat removal as an upgrade, not automatically as loss. Trash the weakest cards first, keep enough Crypto income to keep buying what the plan needs, and keep the VP cards the plan scores with.
- Deck pollution is an attack: adding Crypto-Shyte, Glitches or other low-value cards to the opponent's deck reduces their draw quality and tempo by making it harder to cycle back to strong cards. Value pollution effects as pressure on the opponent's future hands.
- Card order matters. The same set of cards can produce very different outcomes depending on play sequence: effects may help or hurt depending on what has already resolved and what will resolve next. Reason about sequences of actions before committing, not only about each card in isolation.
- Deck size is a trade-off: a lean deck sees its best cards often, a large one is steadier but slower. Thinning pays back over many reshuffles, so it is worth most early and little in the last Cycles.`;

/**
 * Shared opening for every AI player. Their win goals and later-Cycle objectives stay their own; Cycles 1-4 follow this
 * money-and-thinning line first. Playbook lines for the notebook; the playing code follows the same rule.
 */
export const EARLY_ECONOMY_THROUGH = 4;
export const EARLY_ECONOMY_PLAYBOOK = [
  `Cycles 1-${EARLY_ECONOMY_THROUGH} (all AI players, before your own objective): raise Wallet income and trash the weak starters. The current Standard starting deck is weaker than older builds: mostly Crypto-Shyte (+1 Crypto each when played) plus a thin Character/VP core (STARTING DECK lists it exactly). Its Crypto comes almost entirely from Shyte, so early hands are softer — and that softness is the flexibility: many more cards in the pack now print Crypto, so you shape the economy by Draft picks, not by a fixed starter engine.`,
  `Cycles 1-${EARLY_ECONOMY_THROUGH} Draft: prefer cards that raise Crypto per hand without bloating the deck — Characters that gain Crypto (net of anything they make you pay) and Crypto cards from the Hacker/Crypto slots, ranked by Crypto per draw. Every card takes a draw slot: one card paying 5 (Crypt-Cache) does the work of five Crypto-Shyte, so one dense payer beats several thin ones. Add draw/trash that set up your plan. Skip Crypto-Shyte; skip Chaos Attack/Horror and market VP unless nothing else is worth buying.`,
  `Cycles 1-${EARLY_ECONOMY_THROUGH} trash order: Basic Encryption first. Trash Crypto-Shyte once your Crypto per hand holds without it: when denser payers carry the hand, each Shyte that leaves raises Crypto per hand (a 5-payer frees several; a single 3-payer in the Shyte deck does not yet). Night Scythe and other trash effects are for this.`,
  `From Cycle ${EARLY_ECONOMY_THROUGH + 1}: follow your own objective and style (aggression, engine, pure VP, or balanced). The early economy is done.`,
] as const;

/**
 * How every AI player uses its hand during Runtime, whatever its style. Playbook lines for the notebook; the playing code
 * follows the same rules (hold lane cards until they matter, draw and Ongoing hosts first, combo hosts before payoffs).
 */
export const RUNTIME_PLAY_PLAYBOOK = [
  'Designer direction: tune the whole plan for a complete 12-Cycle game. Engines and pivots must pay off by Cycle 12; always obey the session’s authoritative Last Cycle when it differs.',
  'Runtime (all AI players): you do not have to play every card in hand each turn. Turn 3 is the last chance before Wave Collapse, so empty the hand then; on turns 1 and 2, play only cards that earn their slot now and hold the rest to answer what the opponent reveals.',
  'Play early: cards that draw (they fuel later turns, and a drawn card can still be played on turn 2 or 3), card Ongoing hosts (they react only while revealed), and firstRevealed If cards (they want to be the first reveal in their window). Hold: cards that do not draw — plain Power, VP cards, Drain, Crypto payouts — unless they take a contested lane or a Location worth holding (Location Ongoing pays whoever leads at the start of turns 2 and 3, so an early lead there collects it twice). Their effects resolve the same whether revealed on turn 1 or turn 3, but held they can be placed where they flip a Node.',
  'Lane placement: one card that takes a Node beats three that pad a Node already won. Count the full effects bus, not only printed Power: immediate Power boosts, enemy Power reduction, auras, multiplyNode, whenPlayed payoffs and If branches can flip a Node. Seek those lane-winning lines for Location rewards, nodeWinVP and Circuit eligibility; direct Server attack is only one route to winning.',
  'Card Ongoing (card.triggers): a host only works while revealed on the board, and a Location that suppresses Ongoing (or Banishing silence) turns it off. Kinds include when/whenPlayed, mirrorCrypto, reflectDrain, protect*, multiplyNode, listenAccess. Defensive hosts should be revealed before the opponent\'s attacks land — play them early on Nodes the opponent is unlikely to wipe.',
  'Card If / Then / Else (card.ifs): parallel to Ongoing, but it checks a moment (first/last reveal, second copy at a Location, enemy played here, Node win/lose/tie). Then runs when the check matches; optional Else runs when it does not. Existing cards may have Then only. Effects that live only under If are still real Drain/Draw/Crypto — value both branches, not just the printed On Reveal line.',
  'Order matters: within a seat cards reveal in the order you deployed them, across turns too. Lay the host before its payoff: whenPlayed "at this Location" hosts first, then the matching cards onto the same Node; multiplyNode and Power-aura cards on the Node where your Power is gathering; self-destroy payoffs in sequence (Heisenberg Hag → Ghetto Blaster → Schrödinger Box cat). Read every current card’s structured onReveal, onCollapse, recurring, schedule, triggers and ifs buses before valuing or sequencing it; printed effect prose is only a summary.',
] as const;

/**
 * Short practice hands every AI player reviews. Concrete board situations so synergies (Ongoing, If/Else, sequencing)
 * are not abstract rules — they change Draft buys and Runtime order.
 */
export const EFFECTS_SYNERGY_PRACTICE = [
  'Practice — Spit Jackal If/Else: Hand has Spit Jackal (If: first card revealed at this Location → Drain 300, Draw, Crypto; Else → Drain 350) and a plain Power card. Empty Node: deploy Jackal first so Then fires. Node that already has your revealed card: Jackal\'s Else still pays Drain — it is not a blank. Prefer opening empty Nodes with firstRevealed cards; do not treat Else as worthless.',
  'Practice — whenPlayed host + payoff: Hand has a whenPlayed "at this Location" host and a matching Attack. Deploy the host first onto the Node you will contest, then the Attack onto the same Node so the host\'s Then fires on the Attack\'s reveal. Reverse order and the Attack reveals with no host live — the synergy is wasted.',
  'Practice — two at Location / Merge: Hand has two copies that Merge when the second reveals at the same Location. Play the first copy, then the second onto the same Node so the If matches and Merge absorbs Power (and Drain when absorbDrain is set). Splitting them across Nodes skips the Merge.',
  'Practice — destroy-when chain: Hand has Heisenberg Hag, Ghetto Blaster, and a Schrödinger Box. Reveal Hag (gains Box), then Blaster before the Box so Blaster destroys the morphing Runtime cat, pays its Then, and wakes destroy-when Ongoing (Ms. Mosquito / Crypto-Echo). Box before Blaster breaks the line.',
  'Practice — Ongoing defense before Drain: Enemy has Drain in hand; you have reflectDrain or protectPower. Reveal the Ongoing host early on a safe Node so it is live when their Drain resolves. A late host on turn 3 after they already drained does nothing for that hit.',
  'Draft synergy check: before buying a card, ask what it pairs with that you already own or will buy — hosts need payoffs, firstRevealed wants empty Nodes, Merge wants a second copy, destroy-when needs a destroy payoff. A strong solo card can still be worse than a weaker card that completes a package in your deck.',
] as const;

/** The shared opening as one playbook line; the playing code enforces it, so the agents only need to know it. */
export const EARLY_ECONOMY_LINE = `Cycles 1-${EARLY_ECONOMY_THROUGH} (enforced by the playing code for every agent): raise Crypto per hand with dense payers and Characters that print Crypto, trash Basic Encryption then Crypto-Shyte, skip Shyte, Chaos and VP. Your own route to VP or a Server kill starts in Cycle ${EARLY_ECONOMY_THROUGH + 1}.`;

/**
 * Card interaction knowledge for the player agents, condensed from the basics, Runtime and practice lines above.
 * Every line ends in what it buys toward VP or a Server kill.
 */
export const CARD_SYNERGY_ESSENTIALS = `CARD SYNERGY ESSENTIALS (read each card's structured effects, not just its name):
- Deck: every buy dilutes; buy only cards that raise the average hand or complete a package you own. Trashing junk (Shyte, Glitch, spent starters) is an upgrade; polluting the enemy deck with junk is an attack. Thinning pays early, VP pays late.
- Order: cards reveal in the order you deploy them. Host before payoff on the same Node (whenPlayed payoffs), second Merge copy onto the first, Hag → Schrödinger Box → Ghetto Blaster for destroy-when chains.
- If/Then/Else: firstRevealed cards want an empty Node so Then fires (Spit Jackal); Else branches are real effects, not blanks.
- Card Ongoing works only while the host stays revealed: reveal reflectDrain / protect hosts before enemy Drain lands; Banishing silences enemy Ongoing at its Node.
- Lanes: one card that flips a Node beats three that pad a won one. Count Power boosts, auras, multiplyNode and enemy Power cuts, not only printed Power.
- Runtime: draw and Ongoing hosts early; hold plain Power, Drain and VP until they take a lane; empty the hand on turn 3.
- Value test: a combo is worth its slot only if it adds VP, wins Nodes that pay VP, or brings an enemy Server closer to destruction.`;

/** What the playing heuristic does with these ideas; for the agents that tune its profile. */
export const DECKBUILDING_PROFILE_NOTE = `Deck-building technique (what you buy, what you trash, how lean you run) is strategy, and yours to change through experiments after Cycle ${EARLY_ECONOMY_THROUGH}. Your goal is not: how you win and by which Cycle stay as your style states. How the playing code applies these basics through your profile: Cycles 1-${EARLY_ECONOMY_THROUGH} force the shared early economy (Characters that print Crypto, plus Crypto cards ranked by what they pay per draw when they appear in Hacker/Crypto Draft slots; trash Basic Encryption first, then Shyte once the deck's Crypto per hand holds without it, and buys add consolidation value for the Shyte a dense payer replaces); after that a purchase must beat dilution x the deck's average card, and trash picks follow your bar. weights.crypto values Wallet income from Crypto cards (reveal payouts and Ongoing) and from Character Crypto effects, weights.thin values trash and Scry effects when Drafting, weights.draw values card draw, and cardBias can favour specific thinning or draw cards. The playing code also scores card Ongoing (triggers) and card If/Then/Else (ifs) from the structured effects — not only On Reveal — and boosts deploy priority for Ongoing hosts and firstRevealed If cards.`;
