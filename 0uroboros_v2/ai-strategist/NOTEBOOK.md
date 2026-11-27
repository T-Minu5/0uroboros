# Strat-G notebook

Written by Strat-G, the AI opponent's strategy agent. Each dev-server start reads this notebook (and `memory.json`), plans, plays, and leaves notes here. Its version changes only when the profile it plays changes.

How Strat-G learns: it plays the protected baseline below plus the changes its experiments have earned. It changes its play only through experiments: one bounded change at a time, played by the league referee as paired games (the experiment and the current best face the same sampled opponents on the same seeds). Code measures the results and adopts or rejects the change. Theory scores are associations (winner/loser patterns), not causal proof; "supported" is not adoption-ready. It never sees the other agents' profiles, plans or notebooks, only who it played and the results.

Style: Balanced in three phases: economy and engine (Cycles 1-4), a balanced midgame (5-8), then all-out Server attacks and VP buying (9-16).

Style envelope (every profile is clamped into it): economyUntilCycle 4-4, chaosFromCycle 9-9, vpFromCycle 9-9, handCryptoTarget 7-12, vp weight 1.6-3, drain weight 1.4-3.

## Current agent: v1.49 (model-assisted)

Record against the human (complete games only): 3 wins, 16 losses, 0 ties over 19 games. Ignored 28 sessions that were not complete games.

League snapshots (newest first): strat-g@v1.49, strat-g@v1.48, strat-g@v1.47, strat-g@v1.46, strat-g@v1.45

### Plan of play

_Documentary only: the numeric profile below governs what is actually played. The plan must not invent settings the profile does not have._

I will maximize Wallet income in Cycles 1-4 by drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and Crypto-Shyte. This strategy aims to strengthen my economy for future phases. In Cycles 5-8, I will implement a balanced approach with a mix of aggressive strategies, engine development, Server Restore, and VP collection while adapting to the dynamics of Locations. From Cycle 9 onwards, I will intensify my attacks on the opponent's Servers and prioritize acquiring high-value VP cards, guided by my numeric profile. (Schedule: economy through Cycle 4, (Schedule: economy through Cycle 4, balanced midgame Cycles 5-8, Chaos from Cycle 9, VP from Cycle 9.)

### Profile in play (current best — executable)

Economy through Cycle 4 · midgame mix 0.5 · Chaos from Cycle 9 · VP from Cycle 9 · Crypto target 11.8/hand · min Crypto value 2 · min buy score 1.83 · dilution 0.89

Weights: power 1.69, draw 2.58, crypto 2.07, drain 3, restore 1.72, vp 2.67, duration 0.98, thin 1.83, disrupt 0.83, chaos 1.38

Card biases: none.

## Baseline strategy (protected)

The designer's playbook, in force since 2026-11-25. Learning never edits it; changes are layered on top only when an experiment earns them.

- Cycles 1-4 (all AI players, before your own objective): raise Wallet income and trash the weak starters. The current Standard starting deck is weaker than older builds: mostly Crypto-Shyte (+1 Crypto each when played) plus a thin Character/VP core (STARTING DECK lists it exactly). Its Crypto comes almost entirely from Shyte, so early hands are softer — and that softness is the flexibility: many more cards in the pack now print Crypto, so you shape the economy by Draft picks, not by a fixed starter engine.
- Cycles 1-4 Draft: prefer cards that raise Crypto per hand without bloating the deck — Characters that gain Crypto (net of anything they make you pay) and Crypto cards from the Hacker/Crypto slots, ranked by Crypto per draw. Every card takes a draw slot: one card paying 5 (Crypt-Cache) does the work of five Crypto-Shyte, so one dense payer beats several thin ones. Add draw/trash that set up your plan. Skip Crypto-Shyte; skip Chaos Attack/Horror and market VP unless nothing else is worth buying.
- Cycles 1-4 trash order: Basic Encryption first. Trash Crypto-Shyte once your Crypto per hand holds without it: when denser payers carry the hand, each Shyte that leaves raises Crypto per hand (a 5-payer frees several; a single 3-payer in the Shyte deck does not yet). Night Scythe and other trash effects are for this.
- From Cycle 5: follow your own objective and style (aggression, engine, pure VP, or balanced). The early economy is done.
- Runtime (all AI players): you do not have to play every card in hand each turn. Turn 3 is the last chance before Wave Collapse, so empty the hand then; on turns 1 and 2, play only cards that earn their slot now and hold the rest to answer what the opponent reveals.
- Play early: cards that draw (they fuel later turns, and a drawn card can still be played on turn 2 or 3), card Ongoing hosts (they react only while revealed), and firstRevealed If cards (they want to be the first reveal in their window). Hold: cards that do not draw — plain Power, VP cards, Drain, Crypto payouts — unless they take a contested lane or a Location worth holding (Location Ongoing pays whoever leads at the start of turns 2 and 3, so an early lead there collects it twice). Their effects resolve the same whether revealed on turn 1 or turn 3, but held they can be placed where they flip a Node.
- Lane placement: one card that takes a Node beats three that pad a Node already won. Do not stack Power where you already lead; spread it where it flips or ties a Node that matters, and concede lanes whose Location pays the loser or clogs your deck.
- Card Ongoing (card.triggers): a host only works while revealed on the board, and a Location that suppresses Ongoing (or Banishing silence) turns it off. Kinds include when/whenPlayed, mirrorCrypto, reflectDrain, protect*, multiplyNode, listenAccess. Defensive hosts should be revealed before the opponent's attacks land — play them early on Nodes the opponent is unlikely to wipe.
- Card If / Then / Else (card.ifs): parallel to Ongoing, but it checks a moment (first/last reveal, second copy at a Location, enemy played here, Node win/lose/tie). Then runs when the check matches; optional Else runs when it does not. Existing cards may have Then only. Effects that live only under If are still real Drain/Draw/Crypto — value both branches, not just the printed On Reveal line.
- Order matters: within a seat cards reveal in the order you deployed them, across turns too. Lay the host before its payoff: whenPlayed "at this Location" hosts first, then the matching cards onto the same Node; multiplyNode and Power-aura cards on the Node where your Power is gathering; self-destroy payoffs in sequence (Heisenberg Hag → Ghetto Blaster → Schrödinger Box cat). Look for these synergies in hand before deploying anything.
- Practice — Spit Jackal If/Else: Hand has Spit Jackal (If: first card revealed at this Location → Drain 300, Draw, Crypto; Else → Drain 350) and a plain Power card. Empty Node: deploy Jackal first so Then fires. Node that already has your revealed card: Jackal's Else still pays Drain — it is not a blank. Prefer opening empty Nodes with firstRevealed cards; do not treat Else as worthless.
- Practice — whenPlayed host + payoff: Hand has a whenPlayed "at this Location" host and a matching Attack. Deploy the host first onto the Node you will contest, then the Attack onto the same Node so the host's Then fires on the Attack's reveal. Reverse order and the Attack reveals with no host live — the synergy is wasted.
- Practice — two at Location / Merge: Hand has two copies that Merge when the second reveals at the same Location. Play the first copy, then the second onto the same Node so the If matches and Merge absorbs Power (and Drain when absorbDrain is set). Splitting them across Nodes skips the Merge.
- Practice — destroy-when chain: Hand has Heisenberg Hag, Ghetto Blaster, and a Schrödinger Box. Reveal Hag (gains Box), then Blaster before the Box so Blaster destroys the morphing Runtime cat, pays its Then, and wakes destroy-when Ongoing (Ms. Mosquito / Crypto-Echo). Box before Blaster breaks the line.
- Practice — Ongoing defense before Drain: Enemy has Drain in hand; you have reflectDrain or protectPower. Reveal the Ongoing host early on a safe Node so it is live when their Drain resolves. A late host on turn 3 after they already drained does nothing for that hit.
- Draft synergy check: before buying a card, ask what it pairs with that you already own or will buy — hosts need payoffs, firstRevealed wants empty Nodes, Merge wants a second copy, destroy-when needs a destroy payoff. A strong solo card can still be worse than a weaker card that completes a package in your deck.
- Phase 2, midgame (Cycles 5-8): balance four things every Draft: attacks (Chaos and Drain), the deck engine, Server Restore and VP collection. No single pillar takes the whole Wallet.
- Phase 3, endgame (Cycles 9-16): attack the enemy Servers like crazy, deploying every Drain card I draw by turn 3 (earlier only where it also takes a lane), and spend most of each Wallet on VP cards. The final Draft buys only VP.
- Draft after Cycle 4: score every card from its actual effects (no fixed table) and by how much it improves the weak starting deck; buy the best set the whole Wallet affords; skip cards that would only dilute the deck.
- Deploy: draw and engine cards first so they fuel later turns; then sequence other reveals so later cards benefit from earlier effects. Contest Nodes whose Location pays the winner; concede Locations that pay the loser or clog my deck when Circuit count allows.
- Choices after Cycle 4: trash, discard and Scry are picked deliberately: trash my own junk (Crypto-Shyte, Glitch), pollute the opponent when the effect puts junk in their deck, and hit their best cards.
- Tip from VP-Dog (#1): Focus on acquiring dense Crypto cards early (like Crypt-Cache) to maximize hand value and efficiency. Aim for handCryptoTarget of 14.
- Tip from DV-8 (#1): Focus on thinning your deck early to improve draw quality. Maintain a low deck size by trashing weaker cards like Crypto-Shyte and Glitch as soon as you can.
- Tip from VP-Dog (#2): Prioritize draw cards to cycle through your deck faster and access high-value cards earlier. Set draw weight to 3.5.
- Tip from DV-8 (#2): Prioritize early draw cards to fuel your engine. Cards that provide card draw should be drafted early to ensure you cycle through your best cards faster.
- Coaching from the designer: play 25% closer to my competitors (average of T-5 v1.22, DV-8 v1.3, VP-Dog v1.21): Crypto target 11→11.75, min buy score 2→1.83, dilution 0.9→0.89, power weight 1→1.14, draw weight 2.6→2.58, crypto weight 2.1→2.07, drain weight 3→2.58, restore weight 1.8→1.72, vp weight 2.6→2.67, duration weight 1→0.98, thin weight 1.68→1.83, disrupt weight 0.85→0.83, chaos weight 1.5→1.38. My three phases stay as they are.

Baseline profile: Economy through Cycle 4 · midgame mix 0.5 · Chaos from Cycle 9 · VP from Cycle 9 · Crypto target 11.8/hand · min Crypto value 2 · min buy score 1.83 · dilution 0.89

Baseline weights: power 1.14, draw 2.58, crypto 2.07, drain 2.58, restore 1.72, vp 2.67, duration 0.98, thin 1.83, disrupt 0.83, chaos 1.38

## Human tempo (vs VP-Dog)

Watching Draft tempo vs VP-Dog (2/3 games before soft coaching). Inferred schedule economy→4, Chaos→5, VP→13.

Soft coaching: accumulating (2/3 games; tips stay empty until then). This is not an experiment and does not adopt into the versioned current best.

- Cycles 1–4: 15 buys (Crypto 27%, Base 27%, Chaos 40%, VP 7%; spend 65)
- Cycles 5–8: 18 buys (Crypto 28%, Base 28%, Chaos 39%, VP 6%; spend 89)
- Cycles 9–12: 18 buys (Crypto 6%, Base 22%, Chaos 61%, VP 11%; spend 124)
- Cycles 13–16: 21 buys (Base 10%, Chaos 19%, VP 71%; spend 140)

Repeated buys: zenith-worx×4, 1337_speaker×3, chrome-mitchell×3, bios-archive×2, byte-heist×2, card-55s9aexv×2, card-kcc86x0f×2, card-soulvmyc×2

- Human tempo (vs VP-Dog): watching — 2/3 complete games before soft-applying. Cycles 1–4: 15 buys (Crypto 27%, Base 27%, Chaos 40%, VP 7%; spend 65) · Cycles 5–8: 18 buys (Crypto 28%, Base 28%, Chaos 39%, VP 6%; spend 89) · Cycles 9–12: 18 buys (Crypto 6%, Base 22%, Chaos 61%, VP 11%; spend 124) · Cycles 13–16: 21 buys (Base 10%, Chaos 19%, VP 71%; spend 140)

## Adopted changes

- **x433-drain** (v1.45): drain weight 2.75→3. league 24/48 for the experiment vs 19/48 for the current best against t-5@v1.18, t-5@v1.22, last-2go@v1.14 (margin +4.7/game) → promising. Adopted into the current best.
- **x444-drain** (v1.47): drain weight 2.58→3. league 21/48 for the experiment vs 17/48 for the current best against t-5@v1.18, t-5@v1.22 (margin +2.6/game) → promising. Adopted into the current best.
- **x460-power** (v1.48): power weight 1.14→1.44. league 31/48 for the experiment vs 22/48 for the current best against t-5@v1.22, vp-dog@v1.23, last-2go@v1.14 (margin +10.1/game) → promising. Adopted into the current best.
- **x464-fallback-464-0** (v1.49): power weight 1.44→1.69. league 22/48 for the experiment vs 17.5/48 for the current best against last-2go@v1.16, t-5@v1.22 (margin +4.6/game) → promising. Adopted into the current best.

## Current experiment

- **x489-disrupt** (lab, proposed by v1.49, heuristic): Valuing disruption higher slows the opponent's plan more than it costs mine.
- Change: disrupt weight 0.83→1.08
- Prediction: More wins and a better margin than the current best.
- Theory: none
- League trial: pending

## Experiment log

- **x488-thinner** inconclusive (v1.49): Valuing deck thinning higher draws the best cards more often. Change: thin weight 1.83→2.23. league 27/48 for the experiment vs 27/48 for the current best against vp-dog@v1.26, last-2go@v1.17, t-5@v1.20 (margin +0.3/game) → inconclusive. Kept the current best.
- **x487-crypto** rejected (v1.49): Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. league 31/48 for the experiment vs 32.5/48 for the current best against last-2go@v1.17, vp-dog@v1.25, vp-dog@v1.26 (margin -6.3/game) → rejected. Kept the current best.
- **x486-power** rejected (v1.49): Valuing Power higher wins more Locations and their rewards. Change: power weight 1.69→1.99. league 29.5/48 for the experiment vs 31.5/48 for the current best against last-2go@v1.16, t-5@v1.22 (margin -4.6/game) → rejected. Kept the current best.
- **x485-restore** inconclusive (v1.49): Valuing Restore higher keeps my Servers alive long enough to win on VP. Change: restore weight 1.72→2.12. league 25/48 for the experiment vs 25.5/48 for the current best against t-5@v1.21, last-2go@v1.16, strat-g@v1.47 (margin +1.8/game) → inconclusive. Kept the current best.
- **x484-leaner** inconclusive (v1.49): A stricter purchase bar (fewer, better cards) keeps the deck sharp. Change: min buy score 1.83→2.33, dilution 0.89→1.09. league 15/48 for the experiment vs 11.5/48 for the current best against t-5@v1.22, t-5@v1.21 (margin -6.9/game) → inconclusive. Kept the current best.
- **x483-fallback-483-5** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: vp weight 2.67→2.92. league 18/34 for the experiment vs 18/34 for the current best against last-2go@v1.17, strat-g@v1.46, t-5@v1.20 (margin -0.6/game) → inconclusive. Kept the current best.
- **x482-fallback-482-4** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: restore weight 1.72→1.97. league 27/48 for the experiment vs 26/48 for the current best against t-5@v1.22, last-2go@v1.17, last-2go@v1.14 (margin +2/game) → inconclusive. Kept the current best.
- **x481-draw** inconclusive (v1.49): Valuing draw higher cycles back to the best cards faster than extra Crypto does. Change: draw weight 2.58→2.98. league 19/48 for the experiment vs 18/48 for the current best against last-2go@v1.14, t-5@v1.19, t-5@v1.22 (margin +1.7/game) → inconclusive. Kept the current best.
- **x480-fallback-480-2** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: crypto weight 2.07→2.32. league 21/48 for the experiment vs 20/48 for the current best against t-5@v1.22, last-2go@v1.17, t-5@v1.19 (margin +1.1/game) → inconclusive. Kept the current best.
- **x479-fallback-479-1** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: draw weight 2.58→2.83. league 30.5/48 for the experiment vs 34/48 for the current best against t-5@v1.21, last-2go@v1.15, vp-dog@v1.24 (margin +0.7/game) → inconclusive. Kept the current best.
- **x478-fallback-478-0** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: power weight 1.69→1.94. league 18/48 for the experiment vs 18/48 for the current best against vp-dog@v1.24, last-2go@v1.17, t-5@v1.22 (margin -0.2/game) → inconclusive. Kept the current best.
- **x477-fallback-477-6** rejected (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: duration weight 0.98→1.23. league 19/48 for the experiment vs 20/48 for the current best against vp-dog@v1.24, last-2go@v1.17 (margin -0.8/game) → rejected. Kept the current best.
- **x476-disrupt** inconclusive (v1.49): Valuing disruption higher slows the opponent's plan more than it costs mine. Change: disrupt weight 0.83→1.08. league 19.5/48 for the experiment vs 19/48 for the current best against vp-dog@v1.23, t-5@v1.22, strat-g@v1.48 (margin +0/game) → inconclusive. Kept the current best.
- **x475-thinner** rejected (v1.49): Valuing deck thinning higher draws the best cards more often. Change: thin weight 1.83→2.23. league 22.5/48 for the experiment vs 23.5/48 for the current best against last-2go@v1.17, t-5@v1.20, t-5@v1.22 (margin -1.7/game) → rejected. Kept the current best.
- **x474-crypto** inconclusive (v1.49): Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. league 21.5/48 for the experiment vs 18.5/48 for the current best against t-5@v1.22, vp-dog@v1.23 (margin -0.2/game) → inconclusive. Kept the current best.

## Theories

### Supported
- none yet

### Under test
- none

### Refuted
- none yet

## Card and Location notes

- **1nti**: 8 VP finisher; est. hand value 4.2 early / 4.2 late at cost 0. Untested.
- **R.0.1. Matrix**: 2 VP finisher; est. hand value 2 early / 2 late at cost 7. Untested.
- **Trixy**: Monitor for its ability to gain VP while restoring Power.
- **0N1.exe**: utility; est. hand value 3 early / 3 late at cost 11. Untested.
- **A Mayan Victory**: New Location: "On collapse: Destroy the strongest revealed card on the winning side here, then drain -150 from the losing player's server." Read: contest it: holding it is worth about 2.78 hand points more than losing it. Untested; watch who wins it and how it shifts the economy.
- **Recover-Continuity**: 3 VP finisher, Server defense; est. hand value 5.8 early / 5.8 late at cost 7. Untested.
- **Pu1sar**: 2 VP finisher; est. hand value 3.8 early / 3.8 late at cost 9. Untested.
- **Bitten Brittin**: utility; est. hand value 0 early / 0 late at cost 5. Untested.
- **Marlie Murder**: utility; est. hand value 5.7 early / 5.7 late at cost 7. Untested.
- **Mel Anoma**: utility; est. hand value -3 early / -3 late at cost 6. Untested.
- **Crypto-Vault**: low-value Crypto (skip), economy; est. hand value 0 early / 0 late at cost 4. Untested.
- **Access Binding**: utility; est. hand value 1 early / 1 late at cost 3. Untested.
- **The Tuathal Kill**: utility; est. hand value 2 early / 2 late at cost 7. Untested.
- **Andras Asura**: utility; est. hand value 2 early / 2 late at cost 5. Untested.
- **Bug Basher**: utility; est. hand value 1 early / 1 late at cost 3. Untested.
- **Barltonio**: utility; est. hand value 0 early / 0 late at cost 8. Untested.
- **Killa-B**: Crypto paying 1 per draw; est. hand value 4.8 early / 2.5 late at cost 7. Untested.
- **Killa-T**: Utility; est. hand value 6 early / 6 late at cost 7. Untested.
- **Bella the Blinding**: Monitor for its potential to significantly change defensive strategies.
- **Crimson Brujo**: High Power; est. hand value 8 early / 8 late at cost 7. Untested.
- **Calavera-Dorada**: Consider for its ability to gain VP while restoring Power.
- **Goetia**: Monitor its performance in gaining Power through card movement.
- **Rip Pack**: 3 VP finisher; est. hand value -9.3 early / -0.1 late at cost 6. Untested.
- **The Assay of Anubis**: utility; est. hand value 0 early / 0 late at cost 11. Untested.
- **Spit Jackal**: utility; est. hand value 0 early / 0 late at cost 9. Untested.
- **The Pitt Boss**: utility; est. hand value 2 early / 2 late at cost 9. Untested.
- **Yaz**: endgame Drain finisher; est. hand value 4.8 early / 10.4 late at cost 8. Untested.
- **M4N.0.W4R **: utility; est. hand value 4.8 early / 5.8 late at cost 8. Untested.
- **Arachnid**: utility; est. hand value 0 early / 0 late at cost 0. Untested.
- **Cerberus**: utility; est. hand value 1.1 early / 1.1 late at cost 7. Untested.
- **Skin Walker**: utility; est. hand value 0 early / 0 late at cost 6. Untested.
- **Mr Bink**: Crypto paying 0 per draw; est. hand value 14.6 early / 6.9 late at cost 8. Untested.
- **The Hobo Mancer**: utility; est. hand value 4.8 early / 4.8 late at cost 6. Untested.
- **A Small Victory**: utility; est. hand value 6.1 early / 6.1 late at cost 0. Untested.
- **Gimmie Gimmie**: deck-cycling draw engine; est. hand value 9.4 early / 9.4 late at cost 0. Untested.
- **Hobo Penny**: utility; est. hand value 8.5 early / 7 late at cost 0. Untested.
- **Magik Potion**: utility; est. hand value 1 early / 1 late at cost 0. Untested.
- **Bindle Byte**: economy; est. hand value 10.2 early / 7.1 late at cost 0. Untested.
- **Don't Tread on Me**: utility; est. hand value 0.4 early / 0.4 late at cost 0. Untested.
- **Trim the Fat**: utility; est. hand value 5.6 early / 2.5 late at cost 0. Untested.

## Card results (complete games where a side bought it)

- mega-cache: 6/6 wins (me 0/0, human 6/6)
- Zenith Wetware: 2/2 wins (me 0/0, human 2/2)
- Kim Dracula: 3/3 wins (me 0/0, human 3/3)
- Zenith Worx: 2/2 wins (me 0/0, human 2/2)
- Node Feratu: 2/2 wins (me 0/0, human 2/2)
- Invocation of the Sword: 3/3 wins (me 1/1, human 2/2)
- 501.AR: 2/2 wins (me 0/0, human 2/2)
- The Qubit Kid: 2/2 wins (me 0/0, human 2/2)
- Jump ship: 2/2 wins (me 0/0, human 2/2)
- Trash Collector: 2/2 wins (me 0/0, human 2/2)
- Slash-ØN1: 3/3 wins (me 0/0, human 3/3)
- Astra Wraith: 3/3 wins (me 0/0, human 3/3)
- Dolly DoS: 5/5 wins (me 0/0, human 5/5)
- Koppy-Kat: 2/2 wins (me 0/0, human 2/2)
- Sun Scythe: 2/2 wins (me 0/0, human 2/2)

## Locations (from my side, complete games)

- No Man's Land: seen 258, I won 78, human won 146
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
- Trash Collector: seen 24, I won 7, human won 15
- Catch me up: seen 24, I won 11, human won 10

## Recent notes

- v1.49 · 2026-11-27 03:18 · Monitor the impact of new Locations on game dynamics and adjust my strategy accordingly.
- v1.49 · 2026-11-27 03:18 · Defense (Restore) matters now; my Servers are vulnerable.
- v1.49 · 2026-11-27 03:18 · Focus on acquiring powerful Crypto cards to boost my economy early.
- v1.49 · 2026-11-27 03:18 · I need to improve my Power to contest more Locations effectively.
- v1.49 · 2026-11-27 03:18 · v1.49 online (server start). Read the notebook: 0 active theories, 60 concluded experiments, record 3-16-0.
- v1.49 · 2026-11-27 02:50 · Defense (Restore) matters now; my Servers are vulnerable.
- v1.49 · 2026-11-27 02:50 · The human's Draft wallet outpaces mine, indicating a stronger economy.
- v1.49 · 2026-11-27 02:50 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-27 02:50 · Monitor the impact of new Locations on game dynamics and adjust my strategy accordingly.
- v1.49 · 2026-11-27 02:50 · Focus on acquiring powerful Crypto cards to boost my economy early.
- v1.49 · 2026-11-27 02:50 · I need to improve my Power to contest more Locations effectively.
- v1.49 · 2026-11-27 02:50 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 3-16-0.
- v1.49 · 2026-11-27 02:33 · The human's Draft wallet outpaces mine, indicating a stronger economy.
- v1.49 · 2026-11-27 02:33 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-27 02:33 · Monitor the impact of new Locations on game dynamics and adjust my strategy accordingly.
- v1.49 · 2026-11-27 02:33 · Focus on acquiring powerful Crypto cards to boost my economy early.
- v1.49 · 2026-11-27 02:33 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 3-16-0.
- v1.49 · 2026-11-27 02:04 · The human's Draft wallet outpaces mine, indicating a stronger economy.
- v1.49 · 2026-11-27 02:04 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-27 02:04 · I need to improve my Power to contest more Locations effectively.
- v1.49 · 2026-11-27 02:04 · Monitor the impact of new Locations on game dynamics and adjust my strategy accordingly.
- v1.49 · 2026-11-27 02:04 · Focus on acquiring powerful Crypto cards to boost my economy early.
- v1.49 · 2026-11-27 02:04 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 3-16-0.
- v1.49 · 2026-11-26 22:17 · New experiment x489-disrupt: Valuing disruption higher slows the opponent's plan more than it costs mine. Change: disrupt weight 0.83→1.08. Prediction: More wins and a better margin than the current best.
- v1.49 · 2026-11-26 22:17 · Experiment x488-thinner inconclusive: league 27/48 for the experiment vs 27/48 for the current best against vp-dog@v1.26, last-2go@v1.17, t-5@v1.20 (margin +0.3/game) → inconclusive. Kept the current best.
- v1.49 · 2026-11-26 22:07 · New experiment x488-thinner: Valuing deck thinning higher draws the best cards more often. Change: thin weight 1.83→2.23. Prediction: More wins and bigger mid-game Wallets than the current best.
- v1.49 · 2026-11-26 22:07 · Experiment x487-crypto rejected: league 31/48 for the experiment vs 32.5/48 for the current best against last-2go@v1.17, vp-dog@v1.25, vp-dog@v1.26 (margin -6.3/game) → rejected. Kept the current best.
- v1.49 · 2026-11-26 21:58 · New experiment x487-crypto: Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. Prediction: Bigger mid-game Wallets and more wins than the current best.
- v1.49 · 2026-11-26 21:58 · Experiment x486-power rejected: league 29.5/48 for the experiment vs 31.5/48 for the current best against last-2go@v1.16, t-5@v1.22 (margin -4.6/game) → rejected. Kept the current best.
- v1.49 · 2026-11-26 21:46 · New experiment x486-power: Valuing Power higher wins more Locations and their rewards. Change: power weight 1.69→1.99. Prediction: More Locations won and more wins than the current best.
- v1.49 · 2026-11-26 21:46 · Experiment x485-restore inconclusive: league 25/48 for the experiment vs 25.5/48 for the current best against t-5@v1.21, last-2go@v1.16, strat-g@v1.47 (margin +1.8/game) → inconclusive. Kept the current best.
- v1.49 · 2026-11-26 21:28 · New experiment x485-restore: Valuing Restore higher keeps my Servers alive long enough to win on VP. Change: restore weight 1.72→2.12. Prediction: Fewer losses by Server destruction than the current best.
- v1.49 · 2026-11-26 21:28 · Experiment x484-leaner inconclusive: league 15/48 for the experiment vs 11.5/48 for the current best against t-5@v1.22, t-5@v1.21 (margin -6.9/game) → inconclusive. Kept the current best.
- v1.49 · 2026-11-26 20:57 · Monitor the impact of new Locations on game dynamics and adjust my strategy accordingly.
- v1.49 · 2026-11-26 20:57 · Focus on acquiring powerful Crypto cards to boost my economy early.
- v1.49 · 2026-11-26 20:57 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-26 20:57 · I need to improve my Power to contest more Locations effectively.
- v1.49 · 2026-11-26 20:57 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 3-16-0.
- v1.49 · 2026-11-26 19:32 · Monitor the impact of new Locations on game dynamics and adjust my strategy accordingly.
- v1.49 · 2026-11-26 19:32 · Focus on acquiring powerful Crypto cards to boost my economy early.

## Version history

- v1.49 (llm) since 2026-11-26 13:29 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and Crypto-Shyte.…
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
- v1.37 (llm) since 2026-11-21 02:10 · 0/1 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, specifically targeting Basi…
- v1.36 (llm) since 2026-11-19 21:37 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, specifically targeting Basi…
- v1.35 (llm) since 2026-11-19 17:06 · 0/0 wins · In Cycles 1-4, I will focus on maximizing Wallet income by drafting Characters that generate Crypto and trashing weak cards from my starting deck, specifically …
- v1.34 (llm) since 2026-11-19 09:52 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.33 (llm) since 2026-11-19 08:36 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.32 (llm) since 2026-11-19 05:39 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.31 (llm) since 2026-11-18 10:00 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.30 (llm) since 2026-11-16 20:26 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, particularly Basic Encrypti…
