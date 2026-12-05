# Strat-G notebook

Written by Strat-G, the AI opponent's strategy agent. Each dev-server start reads this notebook (and `memory.json`), plans, plays, and leaves notes here. Its version changes only when the profile it plays changes.

How Strat-G learns: it plays the protected baseline below plus the changes its experiments have earned. It changes its play only through experiments: one bounded change at a time, played by the league referee as paired games (the experiment and the current best face the same sampled opponents on the same seeds). Code measures the results and adopts or rejects the change. Theory scores are associations (winner/loser patterns), not causal proof; "supported" is not adoption-ready. It never sees the other agents' profiles, plans or notebooks, only who it played and the results.

Style: Balanced in three phases: shared economy, a split midgame of attack, engine and VP, then VP and the kill on the weakest enemy Server.

Style envelope (every profile is clamped into it): economyUntilCycle 4-4, chaosFromCycle 9-9, vpFromCycle 9-9, handCryptoTarget 7-12, minBuyScore 0.3-1.2, dilution 0.2-0.9, pivotFrom 6-8, pivotUntil 10-12, pivotMargin 2-5, vp weight 1.8-3.2, drain weight 1.6-3, draw weight 0.8-2.2, thin weight 0.5-2.

## Current agent: v2.63 (model-assisted)

Record against the human (complete games only): 5 wins, 21 losses, 0 ties over 26 games. Ignored 28 sessions that were not complete games.

League snapshots (newest first): strat-g@v2.63, strat-g@v2.62, strat-g@v2.61, strat-g@v2.60, strat-g@v2.59

### Plan of play

_Documentary only: the numeric profile below governs what is actually played. The plan must not invent settings the profile does not have._

v2.63 focuses on building a robust early-game economy through Cycle 4 with a Crypto hand target of 10. I prioritize acquiring high-value Crypto cards like Crypto-Quant and Crypto-Cycle to enhance economic capabilities and draw efficiency. From Cycle 5 to 8, I adopt a balanced purchase strategy, splitting investments into attack, engine, and VP cards. In Cycles 9 to 14, I shift towards aggressive VP acquisition and Drain strategies, targeting the weakest enemy Server while managing defense effectively. I aim to improve my Draft wallet efficiency and incorporate new cards into my strategy, parti (Schedule: economy through Cycle 4, balanced midgame Cycles 5-8, Chaos from Cycle 9, VP from Cycle 9.)

### Profile in play (current best — executable)

Economy through Cycle 4 · midgame mix 0.5 · Chaos from Cycle 9 · VP from Cycle 9 · Crypto target 9.9/hand · min Crypto value 2 · min buy score 0.9 · dilution 0.6

Weights: power 1.21, draw 1.75, crypto 1.2, drain 3, restore 1.25, vp 2.75, duration 0.95, thin 1.5, disrupt 0.88, chaos 1.44

Card biases: none.

## Baseline strategy (protected)

The designer's playbook, in force since 2026-12-05. Learning never edits it; changes are layered on top only when an experiment earns them.

- Cycles 1-4 (enforced by the playing code for every agent): raise Crypto per hand with dense payers and Characters that print Crypto, trash Basic Encryption then Crypto-Shyte, skip Shyte, Chaos and VP. Your own route to VP or a Server kill starts in Cycle 5.
- Cycles 5-8: split every Draft between attack (Drain, Chaos), engine (draw, thinning) and VP; no single pillar takes the whole Wallet. Restore only when a Server is genuinely threatened.
- Cycles 9 to the end: convert. Spend mostly on VP and Drain, push the most damaged enemy Server until it dies, and buy only VP in the final Draft.
- Deploy: draw and Ongoing hosts first, then cards that flip a Node; Drain lands on the Server closest to death. Concede a Node only to win two others.
- Choices: trash my own junk, pollute the opponent, and hit their best Crypto or draw card.
- Tip from VP-Dog (#1): Prioritize acquiring high-value Crypto cards early (e.g., Mega Cache, Crypto-Cycle) to build a strong economy. Keep the hand lean for better draws.
- Tip from DV-8 (#1): Prioritize contesting key Crypto-generating Locations like Echo Chamber and Jackpot to enhance your economic advantage.
- Tip from VP-Dog (#2): Focus on winning key Locations like 'Backup Failure' and 'Data Breach' for their strategic advantages and VP potential.
- Tip from DV-8 (#2): Maintain a lean structure by aggressively trashing weak cards like Crypto-Shyte and Glitch, focusing on high-value Crypto cards.
- Coaching from the designer: play 25% closer to my competitors (average of T-5 v1.24, DV-8 v1.3, VP-Dog v1.29): Crypto target 11→11.5, min buy score 2→1.9, dilution 0.9→0.86, power weight 1→1.21, draw weight 2.6→2.76, crypto weight 2.1→2.16, drain weight 3→2.66, restore weight 1.8→1.68, vp weight 2.6→2.62, duration weight 1→0.95, thin weight 1.68→1.84, disrupt weight 0.85→0.88, chaos weight 1.5→1.45. My three phases stay as they are.
- Human tempo: soft coaching 35% toward the observed Draft tempo across 6 games — Soft coaching from human Draft tempo (6 games, 35% share): economy through Cycle 4, Chaos from 9, VP from 9. Not an experiment.
- Human tempo band: Cycles 1–4: 37 buys (Crypto 22%, Base 43%, Chaos 27%, VP 8%; spend 166)
- Human tempo band: Cycles 5–8: 43 buys (Crypto 12%, Base 28%, Chaos 53%, VP 7%; spend 212)
- Human tempo band: Cycles 9–12: 35 buys (Crypto 6%, Base 26%, Chaos 46%, VP 23%; spend 215)
- Human tempo band: Cycles 13–16: 5 buys (Crypto 20%, Base 40%, VP 40%; spend 41)

Baseline profile: Economy through Cycle 4 · midgame mix 0.5 · Chaos from Cycle 9 · VP from Cycle 9 · Crypto target 9.9/hand · min Crypto value 2 · min buy score 0.9 · dilution 0.6

Baseline weights: power 1.21, draw 1.75, crypto 1.2, drain 3, restore 1.25, vp 2.75, duration 0.95, thin 1.5, disrupt 0.88, chaos 1.44

## Human tempo

Soft coaching from human Draft tempo (6 games, 35% share): economy through Cycle 4, Chaos from 9, VP from 9. Not an experiment.

Soft coaching: applied at 2026-12-05 09:14 (35% share). This is not an experiment and does not adopt into the versioned current best.

- Cycles 1–4: 37 buys (Crypto 22%, Base 43%, Chaos 27%, VP 8%; spend 166)
- Cycles 5–8: 43 buys (Crypto 12%, Base 28%, Chaos 53%, VP 7%; spend 212)
- Cycles 9–12: 35 buys (Crypto 6%, Base 26%, Chaos 46%, VP 23%; spend 215)
- Cycles 13–16: 5 buys (Crypto 20%, Base 40%, VP 40%; spend 41)

Repeated buys: card-txgs0kml×5, eval-hostile-reroute×5, card-p2epw88t×4, eval-forked-signal×4, card-93h8cciw×3, card-b6g3cr8i×3, card-jovdfv9n×3, card-jr76r2hk×3

- Human tempo: soft coaching 35% toward the observed Draft tempo across 6 games — Soft coaching from human Draft tempo (6 games, 35% share): economy through Cycle 4, Chaos from 9, VP from 9. Not an experiment.
- Human tempo band: Cycles 1–4: 37 buys (Crypto 22%, Base 43%, Chaos 27%, VP 8%; spend 166)
- Human tempo band: Cycles 5–8: 43 buys (Crypto 12%, Base 28%, Chaos 53%, VP 7%; spend 212)
- Human tempo band: Cycles 9–12: 35 buys (Crypto 6%, Base 26%, Chaos 46%, VP 23%; spend 215)
- Human tempo band: Cycles 13–16: 5 buys (Crypto 20%, Base 40%, VP 40%; spend 41)

## Adopted changes

- **x512-power** (v2.50): power weight 1.69→1.99. league 34/48 for the experiment vs 25.5/48 for the current best against last-2go@v1.17, last-2go@v1.13 (margin +4.6/game) → promising. Adopted into the current best.
- **x518-fallback-518-1** (v2.51): draw weight 2.58→2.83. league 30/48 for the experiment vs 26/48 for the current best against strat-g@v1.49, strat-g@v1.47, t-5@v1.22 (margin +2.4/game) → promising. Adopted into the current best.
- **x521-fallback-521-2** (v2.52): crypto weight 2.07→2.32. league 29/48 for the experiment vs 24/48 for the current best against vp-dog@v1.25, strat-g@v1.47, vp-dog@v1.28 (margin +2.6/game) → promising. Adopted into the current best.
- **x531-fallback-531-0** (v2.54): power weight 1.14→1.39. league 25/48 for the experiment vs 20.5/48 for the current best against t-5@v1.23, vp-dog@v1.28 (margin +2.7/game) → promising. Adopted into the current best.
- **x538-leaner** (v2.55): min buy score 1.83→2.33, dilution 0.89→1.09. league 16/48 for the experiment vs 10.5/48 for the current best against t-5@v1.23, strat-g@v1.51, t-5@v1.20 (margin +4.8/game) → promising. Adopted into the current best.
- **x541-drain** (v2.56): drain weight 2.58→3. league 28/48 for the experiment vs 23/48 for the current best against vp-dog@v1.28, last-2go@v1.17, t-5@v1.23 (margin +4/game) → promising. Adopted into the current best.

## Current experiment

- **x551-leaner** (lab, proposed by v2.56, heuristic): A stricter purchase bar (fewer, better cards) keeps the deck sharp.
- Change: min buy score 2.33→2.83, dilution 1.09→1.29
- Prediction: More wins with a smaller deck than the current best.
- Theory: none
- League trial: pending

## Experiment log

- **x550-restore** inconclusive (v2.56): Valuing Restore higher keeps my Servers alive long enough to win on VP. Change: restore weight 1.72→2.12. league 25.5/48 for the experiment vs 24.5/48 for the current best against strat-g@v1.52, strat-g@v1.55, strat-g@v1.54 (margin +1.2/game) → inconclusive. Kept the current best.
- **x549-crypto** rejected (v2.56): Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. league 26/48 for the experiment vs 29/48 for the current best against vp-dog@v1.28, vp-dog@v1.26 (margin -5.4/game) → rejected. Kept the current best.
- **x548-fallback-548-2** rejected (v2.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: crypto weight 2.07→2.32. league 24.5/48 for the experiment vs 26/48 for the current best against vp-dog@v1.28, t-5@v1.22, t-5@v1.23 (margin -0.7/game) → rejected. Kept the current best.
- **x547-fallback-547-1** inconclusive (v2.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: draw weight 2.58→2.83. league 27/48 for the experiment vs 25/48 for the current best against last-2go@v1.17, vp-dog@v1.25, strat-g@v1.53 (margin +1.8/game) → inconclusive. Kept the current best.
- **x546-fallback-546-5** inconclusive (v2.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: vp weight 2.67→2.92. league 28/48 for the experiment vs 25.5/48 for the current best against last-2go@v1.14, strat-g@v1.53, vp-dog@v1.28 (margin +0.8/game) → inconclusive. Kept the current best.
- **x545-fallback-545-0** rejected (v2.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: power weight 1.39→1.64. league 27.5/48 for the experiment vs 28/48 for the current best against vp-dog@v1.27, vp-dog@v1.24, last-2go@v1.17 (margin -1.6/game) → rejected. Kept the current best.
- **x544-fallback-544-4** inconclusive (v2.56): A small envelope-clamped nudge while the experiment menu has nothing left to try. Change: restore weight 1.72→1.97. league 23/48 for the experiment vs 23/48 for the current best against vp-dog@v1.24, last-2go@v1.15, t-5@v1.23 (margin -0.2/game) → inconclusive. Kept the current best.
- **x543-draw** inconclusive (v2.56): Valuing draw higher cycles back to the best cards faster than extra Crypto does. Change: draw weight 2.58→2.98. league 25/48 for the experiment vs 22/48 for the current best against vp-dog@v1.25, vp-dog@v1.24, last-2go@v1.17 (margin +5.7/game) → inconclusive. Kept the current best.
- **x542-disrupt** inconclusive (v2.56): Valuing disruption higher slows the opponent's plan more than it costs mine. Change: disrupt weight 0.83→1.08. league 21.5/48 for the experiment vs 21/48 for the current best against t-5@v1.23, t-5@v1.19, vp-dog@v1.25 (margin +0.7/game) → inconclusive. Kept the current best.
- **x541-drain** adopted (v2.56): Valuing Drain higher ends games by Server destruction before the opponent's engine pays off. Change: drain weight 2.58→3. league 28/48 for the experiment vs 23/48 for the current best against vp-dog@v1.28, last-2go@v1.17, t-5@v1.23 (margin +4/game) → promising. Adopted into the current best.
- **x540-thinner** inconclusive (v2.55): Valuing deck thinning higher draws the best cards more often. Change: thin weight 1.83→2.23. league 19/48 for the experiment vs 18/48 for the current best against t-5@v1.19, t-5@v1.23 (margin +2.6/game) → inconclusive. Kept the current best.
- **x539-power** inconclusive (v2.55): Valuing Power higher wins more Locations and their rewards. Change: power weight 1.39→1.69. league 16/48 for the experiment vs 16/48 for the current best against last-2go@v1.15, t-5@v1.23 (margin +1.6/game) → inconclusive. Kept the current best.
- **x538-leaner** adopted (v2.55): A stricter purchase bar (fewer, better cards) keeps the deck sharp. Change: min buy score 1.83→2.33, dilution 0.89→1.09. league 16/48 for the experiment vs 10.5/48 for the current best against t-5@v1.23, strat-g@v1.51, t-5@v1.20 (margin +4.8/game) → promising. Adopted into the current best.
- **x537-restore** inconclusive (v2.54): Valuing Restore higher keeps my Servers alive long enough to win on VP. Change: restore weight 1.72→2.12. league 28/48 for the experiment vs 28/48 for the current best against last-2go@v1.15, t-5@v1.23, vp-dog@v1.26 (margin +0.3/game) → inconclusive. Kept the current best.
- **x536-crypto** rejected (v2.54): Valuing Crypto income more — Character Crypto lines and shelf Coins when present — and aiming for a richer hand out-buys the opponent mid-game. Change: Crypto target 11.75→12, crypto weight 2.07→2.37. league 25.5/48 for the experiment vs 26/48 for the current best against strat-g@v1.50, vp-dog@v1.28, t-5@v1.23 (margin -4.2/game) → rejected. Kept the current best.

## Theories

### Supported
- none yet

### Under test
- **efficient-draft-strategy** (untested · v2.60): Improving Draft wallet efficiency could lead to higher overall VP acquisition.
- **card-synergy-analysis** (untested · v2.63): Assessing new cards and their synergies is essential for optimizing strategies.
- **new-card-assessment** (untested · v2.63): Evaluate the impact of newly introduced cards on existing strategies and synergies.
- **opportunistic-drain-strategy** (untested · v2.63): Utilizing Drain cards effectively can lead to aggressive VP acquisition and server destruction.
- **nightmare-night-terror-synergy** (untested · v2.63): Nightmare and Night Terror can synergize effectively in Drain strategies.

### Refuted
- none yet

## Card and Location notes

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
- **Cerberus Bite**: Endgame Drain finisher; est. hand value 2.9 early / 6.4 late at cost 0. Untested.
- **Reclaimed Parts**: Nightmare is essential for Drain strategy, particularly when paired with Night Terror.
- **Dama de Fénix**: 3 VP finisher, deck-cycling draw engine, high Power; est. hand value 16 early / 13.4 late at cost 0. Untested.
- **Shyte-Scraper**: Trashware can generate Crypto and help thin the deck, synergizing with other cards that benefit from trashing.
- **Night Terror**: Crypto-Quant is a high-value Crypto card that could significantly enhance my economy.
- **Paralysis Demon**: Night Terror can serve as a powerful finisher in aggressive Drain strategies.
- **SUN•SP0T**: 1 VP finisher, If/Then/Else package; est. hand value 6.4 early / 6.4 late at cost 0. Untested.
- **Solar • Flare**: 1 VP finisher, lane-winning Power, If/Then/Else package; est. hand value 4.5 early / 4.5 late at cost 0. Untested.
- **Queen Quasar**: 4 VP finisher, economy; est. hand value 11.3 early / 6.1 late at cost 11. Untested.
- **Crypto-Quant**: Crypto-Quant is a high-value Crypto card that could significantly enhance my economy.
- **Crypto-Tic 138**: Crypto-Tic 138 can provide additional Crypto generation when the enemy plays Crypto-Shyte, making it a useful defensive tool.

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
- Koppy-Kat: 4/4 wins (me 0/0, human 4/4)
- Sun Scythe: 2/2 wins (me 0/0, human 2/2)
- The Tuathal Kill: 3/3 wins (me 1/1, human 2/2)
- Banishing-3R14N: 3/3 wins (me 0/0, human 3/3)
- Goetia: 2/2 wins (me 0/0, human 2/2)

## Locations (from my side, complete games)

- No Man's Land: seen 643, I won 188, human won 334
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

- v2.63 · 2026-12-05 09:33 · Nightmare and Night Terror have potential synergies in Drain strategies that should be assessed.
- v2.63 · 2026-12-05 09:33 · Monitor the impact of high-value Crypto cards on economic advantage.
- v2.63 · 2026-12-05 09:33 · The recent losses indicate a need for stronger defense management to protect my Servers during crucial phases.
- v2.63 · 2026-12-05 09:33 · Evaluate the synergy of new cards like Nightmare and Night Terror with existing strategies.
- v2.63 · 2026-12-05 09:33 · Focus on efficiently managing my Draft wallet to maintain deck sharpness.
- v2.63 · 2026-12-05 09:33 · v2.63 online (server start). Read the notebook: 5 active theories, 60 concluded experiments, record 5-21-0.
- v2.63 · 2026-12-05 09:33 · Evaluate the synergy of new cards like Nightmare and Night Terror with existing strategies.
- v2.63 · 2026-12-05 09:33 · Focus on efficiently managing my Draft wallet to maintain deck sharpness.
- v2.63 · 2026-12-05 09:33 · Monitor the impact of high-value Crypto cards on economic advantage.
- v2.63 · 2026-12-05 09:32 · v2.63 online (server start). Read the notebook: 5 active theories, 60 concluded experiments, record 5-21-0.
- v2.63 · 2026-12-05 09:31 · Nightmare and Night Terror have potential synergies in Drain strategies that should be assessed.
- v2.63 · 2026-12-05 09:31 · Monitor the impact of high-value Crypto cards on economic advantage.
- v2.63 · 2026-12-05 09:31 · The recent losses indicate a need for stronger defense management to protect my Servers during crucial phases.
- v2.63 · 2026-12-05 09:31 · Evaluate the synergy of new cards like Nightmare and Night Terror with existing strategies.
- v2.63 · 2026-12-05 09:31 · Focus on efficiently managing my Draft wallet to maintain deck sharpness.
- v2.63 · 2026-12-05 09:31 · v2.63 online (server start). Read the notebook: 5 active theories, 60 concluded experiments, record 5-21-0.
- v2.63 · 2026-12-05 09:14 · The designer updated my baseline and playbook. New baseline plan: Shared early economy through Cycle 4; a midgame split between attack, engine and VP; from Cycle 9 mostly VP and Drain on the weakest enemy Server. Most VP wins; destroying Servers pays VP and can end the game. It now includes 10 designer hand-offs (mentor tips or coaching). Adopted changes stay layered on top, clamped to my style.
- v2.63 · 2026-12-05 08:30 · The designer updated my baseline and playbook. New baseline plan: Shared early economy through Cycle 4; a midgame split between attack, engine and VP; from Cycle 9 mostly VP and Drain on the weakest enemy Server. Most VP wins; destroying Servers pays VP and can end the game. It now includes 10 designer hand-offs (mentor tips or coaching). Adopted changes stay layered on top, clamped to my style.
- v2.63 · 2026-12-05 07:45 · Monitor the impact of high-value Crypto cards on economic advantage.
- v2.63 · 2026-12-05 07:45 · The synergy of new cards with existing strategies will be critical for optimizing outcomes.
- v2.63 · 2026-12-05 07:45 · Focus on efficient purchases in the Draft wallet to ensure a sharp deck.
- v2.63 · 2026-12-05 07:45 · The recent losses underscore the need for better defense management to protect Servers during crucial phases.
- v2.63 · 2026-12-05 07:45 · Evaluate the performance of new cards like Nightmare and Night Terror for their potential in Drain strategies.
- v2.63 · 2026-12-05 07:45 · v2.63 online (server start). Read the notebook: 5 active theories, 60 concluded experiments, record 5-21-0.
- v2.63 · 2026-12-05 06:55 · Nightmare and Night Terror can significantly bolster Drain strategies; assess their performance.
- v2.63 · 2026-12-05 06:55 · Evaluate the efficiency of the Draft wallet; prioritize efficient purchases.
- v2.63 · 2026-12-05 06:55 · Monitor the synergy of new cards with existing strategies for optimized outcomes.
- v2.63 · 2026-12-05 06:55 · The introduction of high-value Crypto cards can help shift the economic advantage.
- v2.63 · 2026-12-05 06:55 · Defense management remains crucial; ensure protection for my Servers during key phases.
- v2.63 · 2026-12-05 06:55 · v2.63 online (server start). Read the notebook: 4 active theories, 60 concluded experiments, record 5-21-0.
- v2.63 · 2026-12-05 06:54 · Evaluate the impact of the new cards on existing strategies; prioritize those enhancing Crypto generation.
- v2.63 · 2026-12-05 06:54 · The recent losses highlight the need for improved defense management to protect Servers during key phases.
- v2.63 · 2026-12-05 06:54 · Nightmare and Night Terror can significantly bolster Drain strategies; assess their performance in upcoming games.
- v2.63 · 2026-12-05 06:54 · Monitor the synergy of new cards like Nightmare and Night Terror with Drain strategies for optimized outcomes.
- v2.63 · 2026-12-05 06:54 · v2.63 online (server start). Read the notebook: 4 active theories, 60 concluded experiments, record 5-21-0.
- v2.63 · 2026-12-05 06:53 · Evaluate the efficiency of the Draft wallet; prioritize efficient purchases.
- v2.63 · 2026-12-05 06:53 · Monitor the synergy of new cards with existing strategies for optimized outcomes.
- v2.63 · 2026-12-05 06:53 · The introduction of high-value Crypto cards can help shift the economic advantage.
- v2.63 · 2026-12-05 06:53 · Defense management remains crucial; ensure protection for my Servers during key phases.
- v2.63 · 2026-12-05 06:53 · New cards like Nightmare and Night Terror can enhance Drain strategies significantly.

## Version history

- v2.63 (llm) since 2026-12-05 03:41 · 0/0 wins · v2.63 emphasizes a strong early-game economy through Cycle 4, targeting a Crypto hand value of 10. I focus on acquiring high-value Crypto cards early, such as C…
- v2.62 (llm) since 2026-12-05 03:03 · 0/0 wins · v2.62 focuses on economic strength through Cycle 4, maintaining a hand Crypto target of 10. I prioritize high-value Crypto cards early and keep a lean deck stru…
- v2.61 (llm) since 2026-12-05 02:55 · 0/0 wins · v2.61 maintains a focus on building economic strength through Cycle 4, increasing hand Crypto to a target of 10. From Cycle 5 to 8, I balance attack, engine, an…
- v2.60 (llm) since 2026-12-04 01:41 · 1/1 wins · v2.60 focuses on maintaining a balanced economy through Cycle 4, targeting a Crypto hand size of 10. From Cycle 5 to 8, I will split purchases between attack, e…
- v2.59 (llm) since 2026-12-04 01:32 · 0/0 wins · v1.59 continues to implement the designer's baseline, focusing on a balanced economy through Cycle 4 and transitioning to aggressive VP collection and Drain pus…
- v2.58 (llm) since 2026-12-04 01:29 · 0/0 wins · v1.58 continues to implement the designer's baseline, focusing on a balanced economy through Cycle 4 and transitioning to aggressive VP collection and Drain pus…
- v2.57 (llm) since 2026-12-02 01:40 · 0/2 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters and Crypto-generating cards while trashing weak cards like Basic Encryption and Crypto-Shyte…
- v2.56 (llm) since 2026-12-01 04:49 · 0/1 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto while trashing weak cards like Basic Encryption and Crypto-Shyte to imp…
- v2.55 (llm) since 2026-12-01 04:19 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto while trashing weak cards like Basic Encryption and Crypto-Shyte to imp…
- v2.54 (llm) since 2026-11-30 19:50 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto while trashing weak cards like Basic Encryption and Crypto-Shyte to imp…
- v2.53 (llm) since 2026-11-30 18:52 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v2.52 (llm) since 2026-11-30 17:21 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v2.51 (llm) since 2026-11-30 17:01 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v2.50 (llm) since 2026-11-30 15:44 · 0/0 wins · In Cycles 1-4, I will maximize Wallet income by drafting Characters that generate Crypto, while trashing weak cards like Basic Encryption and Crypto-Shyte to im…
- v2.49 (llm) since 2026-11-26 13:29 · 1/3 wins · I will maximize Wallet income in Cycles 1-4 by drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and Crypto-Shyte.…
- v2.48 (llm) since 2026-11-26 12:39 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and Crypto-Shyte.…
- v2.47 (llm) since 2026-11-25 21:35 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v2.46 (llm) since 2026-11-25 20:33 · 0/0 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v2.45 (llm) since 2026-11-25 13:59 · 0/1 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
- v2.44 (llm) since 2026-11-24 23:10 · 0/3 wins · I will maximize Wallet income in Cycles 1-4 by focusing on drafting Characters that generate Crypto and trashing weak cards, specifically Basic Encryption and C…
