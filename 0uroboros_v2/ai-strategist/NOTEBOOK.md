# Strat-G notebook

Written by Strat-G, the AI opponent's strategy agent. Each dev-server start reads this notebook (and `memory.json`), plans, plays, and leaves notes here. Its version changes only when the profile it plays changes.

How Strat-G learns: it plays the protected baseline below plus the changes its experiments have earned. It changes its play only through experiments: one bounded change at a time, played by the league referee as paired games (the experiment and the current best face the same sampled opponents on the same seeds). Code measures the results and adopts or rejects the change. Theory scores are associations (winner/loser patterns), not causal proof; "supported" is not adoption-ready. It never sees the other agents' profiles, plans or notebooks, only who it played and the results.

Style: Balanced in three phases: economy and engine (Cycles 1-4), a balanced midgame (5-8), then all-out Server attacks and VP buying (9-16).

Style envelope (every profile is clamped into it): economyUntilCycle 4-4, chaosFromCycle 9-9, vpFromCycle 9-9, handCryptoTarget 7-12, vp weight 1.6-3, drain weight 1.4-3.

## Current agent: v1.49 (model-assisted)

Record against the human (complete games only): 4 wins, 18 losses, 0 ties over 22 games. Ignored 28 sessions that were not complete games.

League snapshots (newest first): strat-g@v1.49, strat-g@v1.48, strat-g@v1.47, strat-g@v1.46, strat-g@v1.45

### Plan of play

_Documentary only: the numeric profile below governs what is actually played. The plan must not invent settings the profile does not have._

I will maximize Wallet income in Cycles 1-4 by drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and Crypto-Shyte. This strategy aims to strengthen my economy for future phases, focusing on dense Crypto cards and effective draw mechanics. In Cycles 5-8, I will implement a balanced approach with a mix of aggressive strategies, engine development, Server Restore, and VP collection while adapting to the dynamics of Locations. From Cycle 9 onwards, I will intensify my attacks on the opponent's Servers and prioritize acquiring high-value VP cards. (Sche (Schedule: economy through Cycle 4, balanced midgame Cycles 5-8, Chaos from Cycle 9, VP from Cycle 9.)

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

- **x460-power** (v1.48): power weight 1.14→1.44. league 31/48 for the experiment vs 22/48 for the current best against t-5@v1.22, vp-dog@v1.23, last-2go@v1.14 (margin +10.1/game) → promising. Adopted into the current best.
- **x464-fallback-464-0** (v1.49): power weight 1.44→1.69. league 22/48 for the experiment vs 17.5/48 for the current best against last-2go@v1.16, t-5@v1.22 (margin +4.6/game) → promising. Adopted into the current best.

## Current experiment

- **x511-restore** (lab, proposed by v1.49, heuristic): Valuing Restore higher keeps my Servers alive long enough to win on VP.
- Change: restore weight 1.72→2.12
- Prediction: Fewer losses by Server destruction than the current best.
- Theory: none
- League trial: pending

## Experiment log

- **x510-leaner** inconclusive (v1.49): A stricter purchase bar (fewer, better cards) keeps the deck sharp. Change: min buy score 1.83→2.33, dilution 0.89→1.09. league 16.5/48 for the experiment vs 15/48 for the current best against t-5@v1.22 (margin -2.6/game) → inconclusive. Kept the current best.
- **x509-fallback-509-5** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: vp weight 2.67→2.92. league 27/48 for the experiment vs 26.5/48 for the current best against last-2go@v1.17, strat-g@v1.48 (margin +1.8/game) → inconclusive. Kept the current best.
- **x508-fallback-508-4** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: restore weight 1.72→1.97. league 26/48 for the experiment vs 26/48 for the current best against last-2go@v1.16, last-2go@v1.13, last-2go@v1.17 (margin +0.6/game) → inconclusive. Kept the current best.
- **x507-draw** inconclusive (v1.49): Valuing draw higher cycles back to the best cards faster than extra Crypto does. Change: draw weight 2.58→2.98. league 25/48 for the experiment vs 24/48 for the current best against last-2go@v1.17, strat-g@v1.47 (margin +1.3/game) → inconclusive. Kept the current best.
- **x506-fallback-506-2** rejected (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: crypto weight 2.07→2.32. league 25.5/48 for the experiment vs 27.5/48 for the current best against t-5@v1.22, last-2go@v1.14, strat-g@v1.47 (margin -2.9/game) → rejected. Kept the current best.
- **x505-fallback-505-1** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: draw weight 2.58→2.83. league 34.5/48 for the experiment vs 31/48 for the current best against vp-dog@v1.28 (margin +3.3/game) → inconclusive. Kept the current best.
- **x504-fallback-504-0** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: power weight 1.69→1.94. league 21/48 for the experiment vs 20.5/48 for the current best against t-5@v1.20, t-5@v1.18, strat-g@v1.45 (margin +1.2/game) → inconclusive. Kept the current best.
- **x503-fallback-503-6** inconclusive (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: duration weight 0.98→1.23. league 19.5/48 for the experiment vs 19/48 for the current best against t-5@v1.19, t-5@v1.22, last-2go@v1.17 (margin +0.1/game) → inconclusive. Kept the current best.
- **x502-disrupt** rejected (v1.49): Valuing disruption higher slows the opponent's plan more than it costs mine. Change: disrupt weight 0.83→1.08. league 23/48 for the experiment vs 25/48 for the current best against vp-dog@v1.28, t-5@v1.22 (margin -2.6/game) → rejected. Kept the current best.
- **x501-thinner** rejected (v1.49): Valuing deck thinning higher draws the best cards more often. Change: thin weight 1.83→2.23. league 20/48 for the experiment vs 23/48 for the current best against strat-g@v1.45, strat-g@v1.48, last-2go@v1.17 (margin -2.7/game) → rejected. Kept the current best.
- **x500-crypto** rejected (v1.49): Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. league 24/48 for the experiment vs 32/48 for the current best against last-2go@v1.13, vp-dog@v1.26, last-2go@v1.16 (margin -7.5/game) → rejected. Kept the current best.
- **x499-power** rejected (v1.49): Valuing Power higher wins more Locations and their rewards. Change: power weight 1.69→1.99. league 18/48 for the experiment vs 20/48 for the current best against last-2go@v1.17, t-5@v1.21 (margin -1.1/game) → rejected. Kept the current best.
- **x498-restore** inconclusive (v1.49): Valuing Restore higher keeps my Servers alive long enough to win on VP. Change: restore weight 1.72→2.12. league 25/48 for the experiment vs 24/48 for the current best against vp-dog@v1.26, t-5@v1.20, t-5@v1.18 (margin +0.8/game) → inconclusive. Kept the current best.
- **x497-leaner** inconclusive (v1.49): A stricter purchase bar (fewer, better cards) keeps the deck sharp. Change: min buy score 1.83→2.33, dilution 0.89→1.09. league 17/48 for the experiment vs 17/48 for the current best against t-5@v1.22 (margin +3.4/game) → inconclusive. Kept the current best.
- **x496-fallback-496-5** rejected (v1.49): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: vp weight 2.67→2.92. league 28/48 for the experiment vs 29/48 for the current best against last-2go@v1.17, vp-dog@v1.26 (margin -1.6/game) → rejected. Kept the current best.

## Theories

### Supported
- none yet

### Under test
- **new-theory-1** (untested · v1.49): Evaluate new cards like Dumpster Fire and Trashware for their potential to improve early game economy and board presence.
  - hyp: These cards can enhance early Crypto generation and deck efficiency. · test: Test the impact of drafting Dumpster Fire and Trashware on early game outcomes.

### Refuted
- none yet

## Card and Location notes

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
- **Solar Power Pack**: 2 VP finisher; est. hand value 1.7 early / 1.7 late at cost 4. Untested.
- **Recycle Bot**: utility; est. hand value 1.7 early / 1.7 late at cost 6. Untested.
- **Dama de Ícaro**: 1 VP finisher; est. hand value 0.4 early / 0.4 late at cost 2. Untested.
- **Dumpster Fire**: utility; est. hand value 3.4 early / 3.4 late at cost 5. Untested.
- **Trashware**: utility; est. hand value 4.8 early / 4.8 late at cost 2. Untested.

## Card results (complete games where a side bought it)

- mega-cache: 6/6 wins (me 0/0, human 6/6)
- Zenith Wetware: 2/2 wins (me 0/0, human 2/2)
- Zenith Worx: 2/2 wins (me 0/0, human 2/2)
- Invocation of the Sword: 3/3 wins (me 1/1, human 2/2)
- 501.AR: 3/3 wins (me 0/0, human 3/3)
- The Qubit Kid: 2/2 wins (me 0/0, human 2/2)
- Jump ship: 2/2 wins (me 0/0, human 2/2)
- The Trash Man: 2/2 wins (me 0/0, human 2/2)
- Slash-ØN1: 4/4 wins (me 0/0, human 4/4)
- Astra Wraith: 4/4 wins (me 0/0, human 4/4)
- Dolly DoS: 5/5 wins (me 0/0, human 5/5)
- Koppy-Kat: 3/3 wins (me 0/0, human 3/3)
- Sun Scythe: 2/2 wins (me 0/0, human 2/2)
- The Tuathal Kill: 2/2 wins (me 0/0, human 2/2)
- Banishing-3R14N: 2/2 wins (me 0/0, human 2/2)

## Locations (from my side, complete games)

- No Man's Land: seen 448, I won 136, human won 229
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

- v1.49 · 2026-11-28 06:50 · Evaluate new cards like Dumpster Fire and Trashware for their potential to improve early game economy and board presence.
- v1.49 · 2026-11-28 06:50 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-28 06:50 · The human's Draft wallet consistently outpaces mine, indicating a need for stronger early game economy.
- v1.49 · 2026-11-28 06:50 · Warning: My Servers are frequently at risk; I must prioritize defense (Restore) in upcoming games.
- v1.49 · 2026-11-28 06:50 · Balance aggression and VP collection to adapt to the opponent's strategy.
- v1.49 · 2026-11-28 06:50 · Focus on drafting dense Crypto cards early to maximize hand value.
- v1.49 · 2026-11-28 06:49 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-18-0.
- v1.49 · 2026-11-28 06:49 · Evaluate new cards like Dumpster Fire and Trashware for their potential to improve early game economy and board presence.
- v1.49 · 2026-11-28 06:49 · I lost many Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-28 06:49 · The human's Draft wallet consistently outpaces mine, indicating a need for stronger early game economy.
- v1.49 · 2026-11-28 06:49 · Warning: My Servers are frequently at risk; I must prioritize defense (Restore) in upcoming games.
- v1.49 · 2026-11-28 06:49 · Balance aggression and VP collection to adapt to the opponent's strategy.
- v1.49 · 2026-11-28 06:49 · Focus on drafting dense Crypto cards early to maximize hand value.
- v1.49 · 2026-11-28 06:49 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-18-0.
- v1.49 · 2026-11-28 06:49 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-28 06:49 · The human's Draft wallet consistently outpaces mine, indicating a need for stronger early game economy.
- v1.49 · 2026-11-28 06:49 · Warning: My Servers are frequently at risk; I must prioritize defense (Restore) in upcoming games.
- v1.49 · 2026-11-28 06:49 · Balance aggression and VP collection to adapt to the opponent's strategy.
- v1.49 · 2026-11-28 06:49 · I need to prioritize dense Crypto cards and effective draw mechanics early on.
- v1.49 · 2026-11-28 06:48 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-18-0.
- v1.49 · 2026-11-28 06:43 · Monitor the new cards and Locations for their potential impact on strategies, particularly healing and board control.
- v1.49 · 2026-11-28 06:43 · Prioritize draw cards to cycle through the deck faster and access high-value cards earlier.
- v1.49 · 2026-11-28 06:43 · Focus on acquiring dense Crypto cards early to maximize hand value and efficiency.
- v1.49 · 2026-11-28 06:43 · v1.49 online (server start). Read the notebook: 1 active theories, 60 concluded experiments, record 4-18-0.
- v1.49 · 2026-11-28 06:41 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-28 06:41 · The human's Draft wallet consistently outpaces mine, indicating a need for stronger early game economy.
- v1.49 · 2026-11-28 06:41 · Warning: My Servers are frequently at risk; I must prioritize defense (Restore) in upcoming games.
- v1.49 · 2026-11-28 06:41 · Balance aggression and VP collection to adapt to the opponent's strategy.
- v1.49 · 2026-11-28 06:41 · I need to prioritize dense Crypto cards for early economy.
- v1.49 · 2026-11-28 06:40 · v1.49 online (server start). Read the notebook: 0 active theories, 60 concluded experiments, record 4-18-0. New cards since last version: Dumpster Fire, Trashware.
- v1.49 · 2026-11-28 04:22 · The human effectively utilized cards that synergized well with their strategy, such as Crypto-Drone and Nyx Luna.
- v1.49 · 2026-11-28 04:22 · My lack of strong Power cards led to losing critical Locations, impacting my overall strategy.
- v1.49 · 2026-11-28 04:22 · Key cards like Iterative Incubus and Tihkal Hound were pivotal for the human's aggressive strategy.
- v1.49 · 2026-11-28 04:22 · I struggled to win Locations, which limited my VP collection and Server restoration options.
- v1.49 · 2026-11-28 04:22 · The human's early economy was significantly stronger, allowing for aggressive purchases and board presence.
- v1.49 · 2026-11-28 04:22 · Signals worth an experiment: my Servers fell below 40%; the human Servers were nearly destroyed; the human won on VP bought before my VP window.
- v1.49 · 2026-11-28 04:22 · Debrief: The human won at Cycle 14 (Both Servers destroyed. T-Minu5 wins, 75 to 25 VP.). VP human 75 / me 25. Servers human 910 / me 0. Human bought: Cowl Obscyra x2, Bump Key x2, Tihkal Hound x2, Dama de Ícaro, Slash-ØN1, i0N, H3l3-iOS, Crypto-Wraith, Crypto-Drone, Nyx Luna, Iterative Incubus, Thorn Shadow, Solar Power Pack, Root Rune, The Shoggoth, Dot-Slash, 1337 Speaker, Node Feratu, M4N.0.W4R , Astra Wraith. I bought: Iterative Incubus x2, Dama de Ícaro x2, Byte Drone, Mr Bink, Cowl Obscyra, Crypto-Wraith, The Shiva of CERN, Nyx Luna, Summon the Acolytes, Kim Dracula, Time Slide, Bloodlet Drone, Temporal Rift, 1337 Speaker, Tihkal Hound, Slash-Dot, Node Feratu, Bushido.io.
- v1.49 · 2026-11-27 21:39 · I lost most Locations this Cycle; my board Power is too low.
- v1.49 · 2026-11-27 21:39 · The human's Draft wallet consistently outpaces mine, indicating a need for stronger early game economy.
- v1.49 · 2026-11-27 21:39 · Warning: My Servers are frequently at risk; I must prioritize defense (Restore) in upcoming games.

## Version history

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
- v1.37 (llm) since 2026-11-21 02:10 · 0/1 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, specifically targeting Basi…
- v1.36 (llm) since 2026-11-19 21:37 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, specifically targeting Basi…
- v1.35 (llm) since 2026-11-19 17:06 · 0/0 wins · In Cycles 1-4, I will focus on maximizing Wallet income by drafting Characters that generate Crypto and trashing weak cards from my starting deck, specifically …
- v1.34 (llm) since 2026-11-19 09:52 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.33 (llm) since 2026-11-19 08:36 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.32 (llm) since 2026-11-19 05:39 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.31 (llm) since 2026-11-18 10:00 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, focusing on Basic Encryptio…
- v1.30 (llm) since 2026-11-16 20:26 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto and trash weak cards from my starting deck, particularly Basic Encrypti…
