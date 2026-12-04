# Strat-G notebook

Written by Strat-G, the AI opponent's strategy agent. Each dev-server start reads this notebook (and `memory.json`), plans, plays, and leaves notes here. Its version changes only when the profile it plays changes.

How Strat-G learns: it plays the protected baseline below plus the changes its experiments have earned. It changes its play only through experiments: one bounded change at a time, played by the league referee as paired games (the experiment and the current best face the same sampled opponents on the same seeds). Code measures the results and adopts or rejects the change. Theory scores are associations (winner/loser patterns), not causal proof; "supported" is not adoption-ready. It never sees the other agents' profiles, plans or notebooks, only who it played and the results.

Style: Balanced in three phases for a 12-Cycle game: economy and engine (1-4), balanced midgame (5-8), then VP, lane Power and Server pressure (9-12).

Style envelope (every profile is clamped into it): economyUntilCycle 4-4, chaosFromCycle 9-9, vpFromCycle 9-9, handCryptoTarget 7-12, vp weight 1.6-3, drain weight 1.4-3.

## Current agent: v1.57 (model-assisted)

Record against the human (complete games only): 4 wins, 21 losses, 0 ties over 25 games. Ignored 28 sessions that were not complete games.

League snapshots (newest first): strat-g@v1.57, strat-g@v1.56, strat-g@v1.55, strat-g@v1.54, strat-g@v1.53

### Plan of play

_Documentary only: the numeric profile below governs what is actually played. The plan must not invent settings the profile does not have._

In Cycles 1-4, I will maximize Wallet income by drafting high-value Crypto-generating cards and Characters while trashing weak cards like Crypto-Shyte. From Cycle 5, I will balance aggression, engine development, and Server Restore while adapting to Locations for effective VP collection. In Cycles 9-12, my strategy will focus on aggressive attacks on opponent Servers, prioritizing high-value VP cards and leveraging Server destruction for additional VP. My profile emphasizes a handCryptoTarget of 11.5 and a minimum buy score of 1.9, with adjusted weights for draw and power. (Schedule: economy t (Schedule: economy through Cycle 4, balanced midgame Cycles 5-8, Chaos from Cycle 9, VP from Cycle 9.)

### Profile in play (current best — executable)

Economy through Cycle 4 · midgame mix 0.5 · Chaos from Cycle 9 · VP from Cycle 9 · Crypto target 11.8/hand · min Crypto value 2 · min buy score 1.9 · dilution 0.86

Weights: power 1.21, draw 2.65, crypto 2.08, drain 3, restore 1.68, vp 2.65, duration 0.95, thin 1.9, disrupt 0.88, chaos 1.44

Card biases: Crypto-Wraith +0.52, 501.AR +0.31, Atomic Unit +0.21, Byte Drone +0.21, Sun Scythe +0.21

## Baseline strategy (protected)

The designer's playbook, in force since 2026-12-02. Learning never edits it; changes are layered on top only when an experiment earns them.

- Cycles 1-4 (all AI players, before your own objective): raise Wallet income and trash the weak starters. The current Standard starting deck is weaker than older builds: mostly Crypto-Shyte (+1 Crypto each when played) plus a thin Character/VP core (STARTING DECK lists it exactly). Its Crypto comes almost entirely from Shyte, so early hands are softer — and that softness is the flexibility: many more cards in the pack now print Crypto, so you shape the economy by Draft picks, not by a fixed starter engine.
- Cycles 1-4 Draft: prefer cards that raise Crypto per hand without bloating the deck — Characters that gain Crypto (net of anything they make you pay) and Crypto cards from the Hacker/Crypto slots, ranked by Crypto per draw. Every card takes a draw slot: one card paying 5 (Crypt-Cache) does the work of five Crypto-Shyte, so one dense payer beats several thin ones. Add draw/trash that set up your plan. Skip Crypto-Shyte; skip Chaos Attack/Horror and market VP unless nothing else is worth buying.
- Cycles 1-4 trash order: Basic Encryption first. Trash Crypto-Shyte once your Crypto per hand holds without it: when denser payers carry the hand, each Shyte that leaves raises Crypto per hand (a 5-payer frees several; a single 3-payer in the Shyte deck does not yet). Night Scythe and other trash effects are for this.
- From Cycle 5: follow your own objective and style (aggression, engine, pure VP, or balanced). The early economy is done.
- Designer direction: tune the whole plan for a complete 12-Cycle game. Engines and pivots must pay off by Cycle 12; always obey the session’s authoritative Last Cycle when it differs.
- Runtime (all AI players): you do not have to play every card in hand each turn. Turn 3 is the last chance before Wave Collapse, so empty the hand then; on turns 1 and 2, play only cards that earn their slot now and hold the rest to answer what the opponent reveals.
- Play early: cards that draw (they fuel later turns, and a drawn card can still be played on turn 2 or 3), card Ongoing hosts (they react only while revealed), and firstRevealed If cards (they want to be the first reveal in their window). Hold: cards that do not draw — plain Power, VP cards, Drain, Crypto payouts — unless they take a contested lane or a Location worth holding (Location Ongoing pays whoever leads at the start of turns 2 and 3, so an early lead there collects it twice). Their effects resolve the same whether revealed on turn 1 or turn 3, but held they can be placed where they flip a Node.
- Lane placement: one card that takes a Node beats three that pad a Node already won. Count the full effects bus, not only printed Power: immediate Power boosts, enemy Power reduction, auras, multiplyNode, whenPlayed payoffs and If branches can flip a Node. Seek those lane-winning lines for Location rewards, nodeWinVP and Circuit eligibility; direct Server attack is only one route to winning.
- Card Ongoing (card.triggers): a host only works while revealed on the board, and a Location that suppresses Ongoing (or Banishing silence) turns it off. Kinds include when/whenPlayed, mirrorCrypto, reflectDrain, protect*, multiplyNode, listenAccess. Defensive hosts should be revealed before the opponent's attacks land — play them early on Nodes the opponent is unlikely to wipe.
- Card If / Then / Else (card.ifs): parallel to Ongoing, but it checks a moment (first/last reveal, second copy at a Location, enemy played here, Node win/lose/tie). Then runs when the check matches; optional Else runs when it does not. Existing cards may have Then only. Effects that live only under If are still real Drain/Draw/Crypto — value both branches, not just the printed On Reveal line.
- Order matters: within a seat cards reveal in the order you deployed them, across turns too. Lay the host before its payoff: whenPlayed "at this Location" hosts first, then the matching cards onto the same Node; multiplyNode and Power-aura cards on the Node where your Power is gathering; self-destroy payoffs in sequence (Heisenberg Hag → Ghetto Blaster → Schrödinger Box cat). Read every current card’s structured onReveal, onCollapse, recurring, schedule, triggers and ifs buses before valuing or sequencing it; printed effect prose is only a summary.
- Practice — Spit Jackal If/Else: Hand has Spit Jackal (If: first card revealed at this Location → Drain 300, Draw, Crypto; Else → Drain 350) and a plain Power card. Empty Node: deploy Jackal first so Then fires. Node that already has your revealed card: Jackal's Else still pays Drain — it is not a blank. Prefer opening empty Nodes with firstRevealed cards; do not treat Else as worthless.
- Practice — whenPlayed host + payoff: Hand has a whenPlayed "at this Location" host and a matching Attack. Deploy the host first onto the Node you will contest, then the Attack onto the same Node so the host's Then fires on the Attack's reveal. Reverse order and the Attack reveals with no host live — the synergy is wasted.
- Practice — two at Location / Merge: Hand has two copies that Merge when the second reveals at the same Location. Play the first copy, then the second onto the same Node so the If matches and Merge absorbs Power (and Drain when absorbDrain is set). Splitting them across Nodes skips the Merge.
- Practice — destroy-when chain: Hand has Heisenberg Hag, Ghetto Blaster, and a Schrödinger Box. Reveal Hag (gains Box), then Blaster before the Box so Blaster destroys the morphing Runtime cat, pays its Then, and wakes destroy-when Ongoing (Ms. Mosquito / Crypto-Echo). Box before Blaster breaks the line.
- Practice — Ongoing defense before Drain: Enemy has Drain in hand; you have reflectDrain or protectPower. Reveal the Ongoing host early on a safe Node so it is live when their Drain resolves. A late host on turn 3 after they already drained does nothing for that hit.
- Draft synergy check: before buying a card, ask what it pairs with that you already own or will buy — hosts need payoffs, firstRevealed wants empty Nodes, Merge wants a second copy, destroy-when needs a destroy payoff. A strong solo card can still be worse than a weaker card that completes a package in your deck.
- Designer direction: accelerate the complete game to a 12-Cycle schedule. Plan engines, pivots and payoff timing to matter by Cycle 12, while still reading the authoritative session Last Cycle.
- Phase 2, midgame (Cycles 5-8): balance four things every Draft: attacks (Chaos and Drain), the deck engine, Server Restore and VP collection. No single pillar takes the whole Wallet.
- Phase 3, endgame (Cycles 9-12): convert the engine into VP and pressure. Server Drain is one route; Power boosts, auras and multipliers that flip Nodes are equally real ways to win Locations, node VP and Circuit eligibility. The final Draft buys only VP.
- Draft after Cycle 4: score every card from its actual effects (no fixed table) and by how much it improves the weak starting deck; buy the best set the whole Wallet affords; skip cards that would only dilute the deck.
- Deploy: draw and engine cards first so they fuel later turns; then sequence other reveals so later cards benefit from earlier effects. Contest Nodes whose Location pays the winner; concede Locations that pay the loser or clog my deck when Circuit count allows.
- Choices after Cycle 4: trash, discard and Scry are picked deliberately: trash my own junk (Crypto-Shyte, Glitch), pollute the opponent when the effect puts junk in their deck, and hit their best cards.
- Tip from VP-Dog (#1): Prioritize acquiring high-value Crypto cards early (e.g., Mega Cache, Crypto-Cycle) to build a strong economy. Keep the hand lean for better draws.
- Tip from DV-8 (#1): Prioritize contesting key Crypto-generating Locations like Echo Chamber and Jackpot to enhance your economic advantage.
- Tip from VP-Dog (#2): Focus on winning key Locations like 'Backup Failure' and 'Data Breach' for their strategic advantages and VP potential.
- Tip from DV-8 (#2): Maintain a lean structure by aggressively trashing weak cards like Crypto-Shyte and Glitch, focusing on high-value Crypto cards.
- Coaching from the designer: play 25% closer to my competitors (average of T-5 v1.24, DV-8 v1.3, VP-Dog v1.29): Crypto target 11→11.5, min buy score 2→1.9, dilution 0.9→0.86, power weight 1→1.21, draw weight 2.6→2.76, crypto weight 2.1→2.16, drain weight 3→2.66, restore weight 1.8→1.68, vp weight 2.6→2.62, duration weight 1→0.95, thin weight 1.68→1.84, disrupt weight 0.85→0.88, chaos weight 1.5→1.45. My three phases stay as they are.
- Astra study: soft coaching from the designer's 4 completed human games.
- Human tempo: soft coaching 35% toward the observed Draft tempo across 4 games — Soft coaching from human Draft tempo (4 games, 35% share): economy through Cycle 4, Chaos from 9, VP from 9. Not an experiment.
- Human tempo band: Cycles 1–4: 22 buys (Crypto 32%, Base 23%, Chaos 36%, VP 9%; spend 106)
- Human tempo band: Cycles 5–8: 26 buys (Crypto 15%, Base 31%, Chaos 42%, VP 12%; spend 131)
- Human tempo band: Cycles 9–12: 19 buys (Base 16%, Chaos 47%, VP 37%; spend 104)
- Human tempo band: Cycles 13–16: no buys yet

Baseline profile: Economy through Cycle 4 · midgame mix 0.5 · Chaos from Cycle 9 · VP from Cycle 9 · Crypto target 11.8/hand · min Crypto value 2 · min buy score 1.9 · dilution 0.86

Baseline weights: power 1.21, draw 2.65, crypto 2.08, drain 3, restore 1.68, vp 2.65, duration 0.95, thin 1.9, disrupt 0.88, chaos 1.44

## Human tempo

Astra study coaching from 4 human games: Soft coaching from human Draft tempo (4 games, 35% share): economy through Cycle 4, Chaos from 9, VP from 9. Not an experiment.

Soft coaching: applied at 2026-12-02 01:39 (35% share). This is not an experiment and does not adopt into the versioned current best.

- Cycles 1–4: 22 buys (Crypto 32%, Base 23%, Chaos 36%, VP 9%; spend 106)
- Cycles 5–8: 26 buys (Crypto 15%, Base 31%, Chaos 42%, VP 12%; spend 131)
- Cycles 9–12: 19 buys (Base 16%, Chaos 47%, VP 37%; spend 104)
- Cycles 13–16: no buys yet

Repeated buys: card-txgs0kml×5, card-93h8cciw×3, atomic-mass×2, byte-drone×2, card-55s9aexv×2, card-jr76r2hk×2, card-p2epw88t×2, card-qfsa1vey×2

- Astra study: soft coaching from the designer's 4 completed human games.
- Human tempo: soft coaching 35% toward the observed Draft tempo across 4 games — Soft coaching from human Draft tempo (4 games, 35% share): economy through Cycle 4, Chaos from 9, VP from 9. Not an experiment.
- Human tempo band: Cycles 1–4: 22 buys (Crypto 32%, Base 23%, Chaos 36%, VP 9%; spend 106)
- Human tempo band: Cycles 5–8: 26 buys (Crypto 15%, Base 31%, Chaos 42%, VP 12%; spend 131)
- Human tempo band: Cycles 9–12: 19 buys (Base 16%, Chaos 47%, VP 37%; spend 104)
- Human tempo band: Cycles 13–16: no buys yet

## Adopted changes

- **x512-power** (v1.50): power weight 1.69→1.99. league 34/48 for the experiment vs 25.5/48 for the current best against last-2go@v1.17, last-2go@v1.13 (margin +4.6/game) → promising. Adopted into the current best.
- **x518-fallback-518-1** (v1.51): draw weight 2.58→2.83. league 30/48 for the experiment vs 26/48 for the current best against strat-g@v1.49, strat-g@v1.47, t-5@v1.22 (margin +2.4/game) → promising. Adopted into the current best.
- **x521-fallback-521-2** (v1.52): crypto weight 2.07→2.32. league 29/48 for the experiment vs 24/48 for the current best against vp-dog@v1.25, strat-g@v1.47, vp-dog@v1.28 (margin +2.6/game) → promising. Adopted into the current best.
- **x531-fallback-531-0** (v1.54): power weight 1.14→1.39. league 25/48 for the experiment vs 20.5/48 for the current best against t-5@v1.23, vp-dog@v1.28 (margin +2.7/game) → promising. Adopted into the current best.
- **x538-leaner** (v1.55): min buy score 1.83→2.33, dilution 0.89→1.09. league 16/48 for the experiment vs 10.5/48 for the current best against t-5@v1.23, strat-g@v1.51, t-5@v1.20 (margin +4.8/game) → promising. Adopted into the current best.
- **x541-drain** (v1.56): drain weight 2.58→3. league 28/48 for the experiment vs 23/48 for the current best against vp-dog@v1.28, last-2go@v1.17, t-5@v1.23 (margin +4/game) → promising. Adopted into the current best.

## Current experiment

- **x551-leaner** (lab, proposed by v1.56, heuristic): A stricter purchase bar (fewer, better cards) keeps the deck sharp.
- Change: min buy score 2.33→2.83, dilution 1.09→1.29
- Prediction: More wins with a smaller deck than the current best.
- Theory: none
- League trial: pending

## Experiment log

- **x550-restore** inconclusive (v1.56): Valuing Restore higher keeps my Servers alive long enough to win on VP. Change: restore weight 1.72→2.12. league 25.5/48 for the experiment vs 24.5/48 for the current best against strat-g@v1.52, strat-g@v1.55, strat-g@v1.54 (margin +1.2/game) → inconclusive. Kept the current best.
- **x549-crypto** rejected (v1.56): Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. league 26/48 for the experiment vs 29/48 for the current best against vp-dog@v1.28, vp-dog@v1.26 (margin -5.4/game) → rejected. Kept the current best.
- **x548-fallback-548-2** rejected (v1.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: crypto weight 2.07→2.32. league 24.5/48 for the experiment vs 26/48 for the current best against vp-dog@v1.28, t-5@v1.22, t-5@v1.23 (margin -0.7/game) → rejected. Kept the current best.
- **x547-fallback-547-1** inconclusive (v1.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: draw weight 2.58→2.83. league 27/48 for the experiment vs 25/48 for the current best against last-2go@v1.17, vp-dog@v1.25, strat-g@v1.53 (margin +1.8/game) → inconclusive. Kept the current best.
- **x546-fallback-546-5** inconclusive (v1.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: vp weight 2.67→2.92. league 28/48 for the experiment vs 25.5/48 for the current best against last-2go@v1.14, strat-g@v1.53, vp-dog@v1.28 (margin +0.8/game) → inconclusive. Kept the current best.
- **x545-fallback-545-0** rejected (v1.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: power weight 1.39→1.64. league 27.5/48 for the experiment vs 28/48 for the current best against vp-dog@v1.27, vp-dog@v1.24, last-2go@v1.17 (margin -1.6/game) → rejected. Kept the current best.
- **x544-fallback-544-4** inconclusive (v1.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: restore weight 1.72→1.97. league 23/48 for the experiment vs 23/48 for the current best against vp-dog@v1.24, last-2go@v1.15, t-5@v1.23 (margin -0.2/game) → inconclusive. Kept the current best.
- **x543-draw** inconclusive (v1.56): Valuing draw higher cycles back to the best cards faster than extra Crypto does. Change: draw weight 2.58→2.98. league 25/48 for the experiment vs 22/48 for the current best against vp-dog@v1.25, vp-dog@v1.24, last-2go@v1.17 (margin +5.7/game) → inconclusive. Kept the current best.
- **x542-disrupt** inconclusive (v1.56): Valuing disruption higher slows the opponent's plan more than it costs mine. Change: disrupt weight 0.83→1.08. league 21.5/48 for the experiment vs 21/48 for the current best against t-5@v1.23, t-5@v1.19, vp-dog@v1.25 (margin +0.7/game) → inconclusive. Kept the current best.
- **x541-drain** adopted (v1.56): Valuing Drain higher ends games by Server destruction before the opponent's engine pays off. Change: drain weight 2.58→3. league 28/48 for the experiment vs 23/48 for the current best against vp-dog@v1.28, last-2go@v1.17, t-5@v1.23 (margin +4/game) → promising. Adopted into the current best.
- **x540-thinner** inconclusive (v1.55): Valuing deck thinning higher draws the best cards more often. Change: thin weight 1.83→2.23. league 19/48 for the experiment vs 18/48 for the current best against t-5@v1.19, t-5@v1.23 (margin +2.6/game) → inconclusive. Kept the current best.
- **x539-power** inconclusive (v1.55): Valuing Power higher wins more Locations and their rewards. Change: power weight 1.39→1.69. league 16/48 for the experiment vs 16/48 for the current best against last-2go@v1.15, t-5@v1.23 (margin +1.6/game) → inconclusive. Kept the current best.
- **x538-leaner** adopted (v1.55): A stricter purchase bar (fewer, better cards) keeps the deck sharp. Change: min buy score 1.83→2.33, dilution 0.89→1.09. league 16/48 for the experiment vs 10.5/48 for the current best against t-5@v1.23, strat-g@v1.51, t-5@v1.20 (margin +4.8/game) → promising. Adopted into the current best.
- **x537-restore** inconclusive (v1.54): Valuing Restore higher keeps my Servers alive long enough to win on VP. Change: restore weight 1.72→2.12. league 28/48 for the experiment vs 28/48 for the current best against last-2go@v1.15, t-5@v1.23, vp-dog@v1.26 (margin +0.3/game) → inconclusive. Kept the current best.
- **x536-crypto** rejected (v1.54): Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. league 25.5/48 for the experiment vs 26/48 for the current best against strat-g@v1.50, vp-dog@v1.28, t-5@v1.23 (margin -4.2/game) → rejected. Kept the current best.

## Theories

### Supported
- none yet

### Under test
- **human-economy-advantage** (untested · v1.57): The human's economy is significantly stronger due to early investments in high-value Crypto cards.
- **drain-push-opportunity** (untested · v1.57): A focused Drain push could capitalize on the human's vulnerable Servers.
- **new-card-synergies** (untested · v1.57): New cards like Dumpster Fire and Trashware may enhance my early game strategy by promoting deck thinning.

### Refuted
- none yet

## Card and Location notes

- **Glitch-D**: -1 VP finisher; est. hand value -1.1 early / -1.1 late at cost 0. Untested.
- **Glitch-E**: -1 VP finisher; est. hand value -1.1 early / -1.1 late at cost 0. Untested.
- **Mary Malice**: endgame Drain finisher; est. hand value 4 early / 7.5 late at cost 0. Untested.
- **Mary Malware**: endgame Drain finisher; est. hand value 3.5 early / 10.4 late at cost 0. Untested.
- **Typhoid Mary**: endgame Drain finisher; est. hand value 7 early / 20.9 late at cost 0. Untested.
- **Mary Mallon**: light Drain; est. hand value 2 early / 3.8 late at cost 0. Untested.
- **Gluon**: utility; est. hand value 2.7 early / 2.7 late at cost 0. Untested.
- **Quark**: utility; est. hand value 2.7 early / 2.7 late at cost 0. Untested.
- **Big Cat**: economy; est. hand value 10 early / 4.9 late at cost 0. Untested.
- **A Dead Cat**: utility; est. hand value 0 early / 0 late at cost 0. Untested.
- **Attack Cat**: light Drain; est. hand value 2.3 early / 4.6 late at cost 0. Untested.
- **Hack Cat**: lane-winning Power; est. hand value 2.2 early / 2.2 late at cost 0. Untested.
- **Cool Cat**: lane-winning Power; est. hand value 3.7 early / 1.1 late at cost 0. Untested.
- **Cat Skills**: utility; est. hand value 6.3 early / 3.7 late at cost 0. Untested.
- **Mad Cat**: lane-winning Power; est. hand value 1.3 early / 1.3 late at cost 0. Untested.
- **Schrödinger Box**: utility; est. hand value 0 early / 0 late at cost 0. Untested.
- **Dead Cat**: utility; est. hand value 0 early / 0 late at cost 0. Untested.
- **A Dead Cat**: utility; est. hand value 0 early / 0 late at cost 0. Untested.
- **A Dying Cat**: utility; est. hand value 1.1 early / 1.1 late at cost 0. Untested.
- **Lamia**: endgame Drain finisher, lane-winning Power; est. hand value 6.4 early / 13.4 late at cost 0. Untested.
- **Widow Maker**: If/Then/Else package; est. hand value -2.3 early / -2.3 late at cost 0. Untested.
- **Empusa**: light Drain, Ongoing host; est. hand value 6 early / 8.3 late at cost 0. Untested.
- **Banshee**: endgame Drain finisher, Ongoing host; est. hand value 4.6 early / 8.1 late at cost 0. Untested.
- **Lilith**: endgame Drain finisher, If/Then/Else package; est. hand value 7.7 early / 9.2 late at cost 0. Untested.
- **Alpha Team**: If/Then/Else package; est. hand value 8.5 early / 7.4 late at cost 0. Untested.
- **Bravo Team**: If/Then/Else package; est. hand value 11.1 early / 5 late at cost 0. Untested.
- **Charlie Team**: If/Then/Else package; est. hand value 11.1 early / 11.1 late at cost 0. Untested.
- **Ching Dai**: endgame Drain finisher; est. hand value 6.3 early / 9.8 late at cost 0. Untested.
- **Batz**: light Drain, If/Then/Else package; est. hand value 1.4 early / 1.8 late at cost 0. Untested.
- **Lesion**: utility; est. hand value 2.1 early / 1.8 late at cost 0. Untested.
- **Cerberus Bark**: deck-cycling draw engine; est. hand value 6.3 early / 6.3 late at cost 0. Untested.
- **Cerberus Bite**: endgame Drain finisher; est. hand value 2.9 early / 6.4 late at cost 0. Untested.
- **Reclaimed Parts**: utility; est. hand value 4.3 early / 4.3 late at cost 0. Untested.
- **Dama de Fénix**: 3 VP finisher, deck-cycling draw engine, high Power; est. hand value 16 early / 13.4 late at cost 0. Untested.
- **Shyte-Scraper**: utility; est. hand value 3.7 early / 1.1 late at cost 0. Untested.
- **Night Terror**: endgame Drain finisher; est. hand value 8.6 early / 19.1 late at cost 0. Untested.
- **Paralysis Demon**: endgame Drain finisher, Ongoing host; est. hand value 8.1 early / 20.9 late at cost 0. Untested.
- **SUN•SP0T**: 1 VP finisher, If/Then/Else package; est. hand value 6.4 early / 6.4 late at cost 0. Untested.
- **Solar • Flare**: 1 VP finisher, lane-winning Power, If/Then/Else package; est. hand value 4.5 early / 4.5 late at cost 0. Untested.
- **Queen Quasar**: 4 VP finisher, economy; est. hand value 11.3 early / 6.1 late at cost 11. Untested.

## Card results (complete games where a side bought it)

- mega-cache: 6/6 wins (me 0/0, human 6/6)
- Zenith Wetware: 2/2 wins (me 0/0, human 2/2)
- Zenith Worx: 2/2 wins (me 0/0, human 2/2)
- Invocation of the Sword: 3/3 wins (me 1/1, human 2/2)
- 501.AR: 4/4 wins (me 0/0, human 4/4)
- The Qubit Kid: 2/2 wins (me 0/0, human 2/2)
- Jump ship: 2/2 wins (me 0/0, human 2/2)
- The Trash Man: 2/2 wins (me 0/0, human 2/2)
- Slash-ØN1: 5/5 wins (me 0/0, human 5/5)
- Astra Wraith: 5/5 wins (me 0/0, human 5/5)
- Dolly DoS: 6/6 wins (me 0/0, human 6/6)
- Koppy-Kat: 4/4 wins (me 0/0, human 4/4)
- Sun Scythe: 2/2 wins (me 0/0, human 2/2)
- The Tuathal Kill: 2/2 wins (me 0/0, human 2/2)
- Banishing-3R14N: 3/3 wins (me 0/0, human 3/3)

## Locations (from my side, complete games)

- No Man's Land: seen 593, I won 171, human won 313
- Quantum commons: seen 33, I won 12, human won 17
- The Hangout: seen 31, I won 11, human won 15
- FX Bumper: seen 30, I won 10, human won 16
- Make 'em bleed: seen 28, I won 12, human won 15
- location-qn2xfxg2: seen 27, I won 11, human won 14
- occult_archive: seen 27, I won 13, human won 12
- Buggie Smalls: seen 27, I won 12, human won 7
- Sludge core: seen 26, I won 8, human won 12
- Wind fall: seen 26, I won 6, human won 15
- Ticking-tacking: seen 26, I won 14, human won 7
- breach_relay: seen 25, I won 13, human won 3
- Wing clip: seen 25, I won 10, human won 10
- The Trash Man: seen 24, I won 7, human won 15
- Catch me up: seen 24, I won 11, human won 10

## Recent notes

- v1.57 · 2026-12-04 00:48 · The human's Draft wallet consistently outpaces mine; I need to enhance my economy.
- v1.57 · 2026-12-04 00:48 · I need to improve my board Power to contest Locations more effectively.
- v1.57 · 2026-12-04 00:48 · Warning: My Servers are critically low; defense (Restore) is crucial now.
- v1.57 · 2026-12-04 00:48 · Focus on aggressive VP collection and disruption to catch up with human opponents.
- v1.57 · 2026-12-04 00:48 · v1.57 online (server start). Read the notebook: 3 active theories, 60 concluded experiments, record 4-21-0.
- v1.57 · 2026-12-03 21:51 · New cards like Dumpster Fire and Trashware may enhance my early game strategy by promoting deck thinning.
- v1.57 · 2026-12-03 21:51 · A focused Drain push could capitalize on the human's vulnerable Servers.
- v1.57 · 2026-12-03 21:51 · Observation: The human's Draft wallet consistently outpaces mine; I need to enhance my economy.
- v1.57 · 2026-12-03 21:51 · Warning: My Servers are critically low; defense (Restore) is crucial now.
- v1.57 · 2026-12-03 21:51 · v1.57 online (server start). Read the notebook: 0 active theories, 60 concluded experiments, record 4-21-0.
- v1.57 · 2026-12-03 21:01 · My Servers are critically low; defense and Restore strategies are crucial now.
- v1.57 · 2026-12-03 21:01 · The human's Draft wallet consistently outpaces mine; I need to enhance my economy.
- v1.57 · 2026-12-03 21:01 · I need to improve my board Power to contest Locations more effectively.
- v1.57 · 2026-12-03 21:01 · New cards like Dumpster Fire and Trashware may enhance my early game strategy.
- v1.57 · 2026-12-03 21:01 · v1.57 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-21-0.
- v1.57 · 2026-12-03 21:00 · New cards like Dumpster Fire and Trashware may enhance my early game strategy.
- v1.57 · 2026-12-03 21:00 · A focused Drain push could capitalize on the human's vulnerable Servers.
- v1.57 · 2026-12-03 21:00 · The human's Draft wallet consistently outpaces mine; I need to enhance my economy.
- v1.57 · 2026-12-03 21:00 · Warning: My Servers are critically low; defense (Restore) is crucial now.
- v1.57 · 2026-12-03 21:00 · Focus on aggressive VP collection and disruption to catch up with human opponents.
- v1.57 · 2026-12-03 21:00 · v1.57 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-21-0.
- v1.57 · 2026-12-03 21:00 · New cards like Dumpster Fire and Trashware may enhance my early game strategy.
- v1.57 · 2026-12-03 21:00 · Focus on aggressive VP collection and disruption to catch up with human opponents.
- v1.57 · 2026-12-03 21:00 · Warning: My Servers are critically low; defense (Restore) is crucial now.
- v1.57 · 2026-12-03 21:00 · The human's Draft wallet consistently outpaces mine; I need to enhance my economy.
- v1.57 · 2026-12-03 21:00 · v1.57 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-21-0.
- v1.57 · 2026-12-03 20:48 · The human's Draft wallet consistently outpaces mine; I need to enhance my economy.
- v1.57 · 2026-12-03 20:48 · Improve board Power to contest critical Locations more effectively.
- v1.57 · 2026-12-03 20:48 · Focus on aggressive VP collection and disruption to catch up with human opponents.
- v1.57 · 2026-12-03 20:48 · v1.57 online (server start). Read the notebook: 0 active theories, 60 concluded experiments, record 4-21-0.
- v1.57 · 2026-12-03 20:32 · I need to improve my board Power to contest Locations more effectively.
- v1.57 · 2026-12-03 20:32 · Warning: My Servers are critically low; defense (Restore) is crucial now.
- v1.57 · 2026-12-03 20:32 · The human's early investment in high-value Crypto cards (e.g., Mega Cache) significantly boosted their economy.
- v1.57 · 2026-12-03 20:32 · New cards like Dumpster Fire and Trashware may enhance my early game strategy by promoting deck thinning.
- v1.57 · 2026-12-03 20:32 · A focused Drain push could capitalize on the human's vulnerable Servers.
- v1.57 · 2026-12-03 20:32 · v1.57 online (server start). Read the notebook: 0 active theories, 60 concluded experiments, record 4-21-0.
- v1.57 · 2026-12-03 20:32 · My Servers are critically low; defense and Restore strategies are crucial now.
- v1.57 · 2026-12-03 20:32 · A focused Drain push could capitalize on the human's vulnerable Servers.
- v1.57 · 2026-12-03 20:32 · The human's economy is significantly stronger due to early investments in high-value Crypto cards.
- v1.57 · 2026-12-03 20:32 · v1.57 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-21-0.

## Version history

- v1.57 (llm) since 2026-12-02 01:40 · 0/2 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters and Crypto-generating cards while trashing weak cards like Basic Encryption and Crypto-Shyte…
- v1.56 (llm) since 2026-12-01 04:49 · 0/1 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto while trashing weak cards like Basic Encryption and Crypto-Shyte to imp…
- v1.55 (llm) since 2026-12-01 04:19 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto while trashing weak cards like Basic Encryption and Crypto-Shyte to imp…
- v1.54 (llm) since 2026-11-30 19:50 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto while trashing weak cards like Basic Encryption and Crypto-Shyte to imp…
- v1.53 (llm) since 2026-11-30 18:52 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v1.52 (llm) since 2026-11-30 17:21 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v1.51 (llm) since 2026-11-30 17:01 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v1.50 (llm) since 2026-11-30 15:44 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v1.49 (llm) since 2026-11-26 13:29 · 1/3 wins · I will maximize Wallet income in Cycles 1-4 by drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and Crypto-Shyte.…
- v1.48 (llm) since 2026-11-26 12:39 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and Crypto-Shyte.…
- v1.47 (llm) since 2026-11-25 21:35 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.46 (llm) since 2026-11-25 20:33 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.45 (llm) since 2026-11-25 13:59 · 0/1 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.44 (llm) since 2026-11-24 23:10 · 0/3 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.43 (llm) since 2026-11-24 20:21 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.42 (llm) since 2026-11-24 15:15 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.41 (llm) since 2026-11-23 22:58 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.40 (llm) since 2026-11-23 21:37 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.39 (llm) since 2026-11-23 20:17 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v1.38 (llm) since 2026-11-23 16:32 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
