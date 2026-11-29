import { describe, expect, it } from 'vitest';
import { compileContent, normalizeDocument, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { starterCards, type Card } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeEvent, type RuntimeSession } from '@0uroboros/engine/runtime';
import authored from '../content/authored-content.json';

const ENTROPIC = 'card-ofxi9tfh';
const ALPHA = 'card-uaj2a23p';
const BRAVO = 'card-wwvja4dh';
const CHARLIE = 'card-y2q9a5mt';

const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 1, onReveal: [], ...extra });

function finish(game: RuntimeSession) {
  const events: RuntimeEvent[] = [];
  while (game.pendingCount || game.state.choice) {
    if (game.state.choice) {
      const open = game.state.choice.options.filter(option => !option.disabled);
      events.push(game.choose((open[0] ?? game.state.choice.options[0]!).id, game.state.choice.owner));
    } else events.push(game.step()!.event);
    if (events.length > 1000) throw new Error('Entropic resolution stalled.');
  }
  return events;
}

function make() {
  const content = compileContent(normalizeDocument((authored as { document: ContentDocument }).document));
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(17), content, aiSeats: [1], midCycleDraw: false, noLocations: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = [pad(`pad-${seat}-a`), pad(`pad-${seat}-b`), pad(`pad-${seat}-c`), pad(`pad-${seat}-d`), pad(`pad-${seat}-e`)];
    player.discard = [];
    player.wallet = 0;
  });
  return game;
}

function take(definitionId: string): Card {
  const def = compileContent(normalizeDocument((authored as { document: ContentDocument }).document))
    .cards.find(card => (card.definitionId ?? card.id) === definitionId);
  if (!def) throw new Error(`Missing ${definitionId}`);
  return { ...structuredClone(def), id: `copy-${definitionId}` };
}

function playThroughCycle(game: RuntimeSession) {
  finish(game);
  game.endTurn(); finish(game);
  game.endTurn(); finish(game);
  if (game.state.phase === 'draft') {
    game.endDraft(0); game.endDraft(1); game.nextCycle(); finish(game);
  }
  game.state.nodeOrder = [0, 1, 2, 3, 4];
}

function findCopy(game: RuntimeSession) {
  const id = `copy-${ENTROPIC}`;
  for (const player of game.state.players) {
    for (const zone of [player.hand, player.discard, player.draw] as Card[][]) {
      const hit = zone.find(card => card.id === id);
      if (hit) return hit;
    }
    for (const entry of player.bank) if (entry.card.id === id) return entry.card;
  }
  for (const node of game.state.nodes) for (const side of node.cards) for (const placement of side) {
    if (placement.card.id === id) return placement.card;
  }
  return undefined;
}

describe('Entropic Infantry', () => {
  it('becomes Alpha Team on first reveal and runs Alpha On Reveal', () => {
    const game = make();
    const source = take(ENTROPIC);
    game.state.players[0].hand.unshift(source);
    game.deploy(source.id, 0);
    game.endTurn();
    const events = finish(game);
    expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe(ALPHA);
    expect(events.some(event => event.kind === 'morph' && event.definitionId === ALPHA)).toBe(true);
    expect(game.state.choice || events.some(event => event.kind === 'draw' || event.kind === 'crypto')).toBeTruthy();
  });

  it('fires Alpha / Bravo / Charlie nodeOutcome Ifs while that form is on the board', () => {
    // Alpha tie → +2 Crypto
    const tieGame = make();
    const alpha = take(ALPHA);
    alpha.id = 'alpha-live';
    tieGame.state.players[0].hand.unshift(alpha);
    tieGame.state.players[1].hand.unshift(pad('enemy-tie', { power: 2 }));
    tieGame.deploy(alpha.id, 0);
    // Place enemy directly so AI does not move it.
    tieGame.state.nodes[0].cards[1].push({ card: tieGame.state.players[1].hand.shift()!, owner: 1, node: 0, order: 2, revealed: false });
    const walletBefore = tieGame.state.players[0].wallet;
    tieGame.endTurn(); finish(tieGame);
    tieGame.endTurn(); finish(tieGame);
    tieGame.endTurn(); finish(tieGame);
    expect(tieGame.state.players[0].wallet).toBeGreaterThanOrEqual(walletBefore + 2);

    // Bravo win → +1 VP (reward VP)
    const winGame = make();
    const bravo = take(BRAVO);
    bravo.id = 'bravo-live';
    winGame.state.players[0].hand.unshift(bravo);
    const vpBefore = winGame.state.players[0].rewardVP;
    winGame.deploy(bravo.id, 1);
    winGame.endTurn(); finish(winGame);
    winGame.endTurn(); finish(winGame);
    winGame.endTurn(); finish(winGame);
    expect(winGame.state.players[0].rewardVP).toBe(vpBefore + 1);

    // Charlie lose → +1 VP
    const loseGame = make();
    const charlie = take(CHARLIE);
    charlie.id = 'charlie-live';
    loseGame.state.players[0].hand.unshift(charlie);
    loseGame.state.players[1].hand.unshift(pad('enemy-win', { power: 5 }));
    const vpMid = loseGame.state.players[0].rewardVP;
    loseGame.deploy(charlie.id, 2);
    loseGame.state.nodes[2].cards[1].push({ card: loseGame.state.players[1].hand.shift()!, owner: 1, node: 2, order: 2, revealed: false });
    loseGame.endTurn(); finish(loseGame);
    loseGame.endTurn(); finish(loseGame);
    loseGame.endTurn(); finish(loseGame);
    expect(loseGame.state.players[0].rewardVP).toBe(vpMid + 1);
  });

  it('stays Alpha after the first Entropic → Alpha play, then becomes Bravo after the next play', () => {
    const game = make();
    const source = take(ENTROPIC);
    source.id = `copy-${ENTROPIC}`;
    game.state.players[0].hand.unshift(source);
    game.deploy(source.id, 0);
    game.endTurn();
    finish(game);
    expect(game.state.nodes[0].cards[0][0].card.definitionId).toBe(ALPHA);
    playThroughCycle(game);
    // Generator first transform counts as this Cycle's evolve — cleanup must not advance again.
    expect(findCopy(game)?.definitionId).toBe(ALPHA);

    const id = `copy-${ENTROPIC}`;
    const live = findCopy(game)!;
    for (const player of game.state.players) {
      player.hand = player.hand.filter(card => card.id !== id);
      player.discard = player.discard.filter(card => card.id !== id);
      player.draw = player.draw.filter(card => card.id !== id);
      player.bank = player.bank.filter(entry => entry.card.id !== id);
    }
    for (const node of game.state.nodes) for (const side of [0, 1] as const) {
      node.cards[side] = node.cards[side].filter(placement => placement.card.id !== id);
    }
    game.state.players[0].hand.unshift(live);
    game.deploy(id, 0);
    game.endTurn();
    playThroughCycle(game);
    expect(findCopy(game)?.definitionId).toBe(BRAVO);
  });

  it('cycles Alpha → Bravo → Charlie → Alpha across plays', () => {
    const game = make();
    const source = take(ENTROPIC);
    source.id = `copy-${ENTROPIC}`;
    game.state.players[0].hand.unshift(source);
    game.deploy(source.id, 0);
    game.endTurn();
    playThroughCycle(game);
    expect(findCopy(game)?.definitionId).toBe(ALPHA);

    const playForm = () => {
      const id = `copy-${ENTROPIC}`;
      const live = findCopy(game)!;
      for (const player of game.state.players) {
        player.hand = player.hand.filter(card => card.id !== id);
        player.discard = player.discard.filter(card => card.id !== id);
        player.draw = player.draw.filter(card => card.id !== id);
        player.bank = player.bank.filter(entry => entry.card.id !== id);
      }
      for (const node of game.state.nodes) for (const side of [0, 1] as const) {
        node.cards[side] = node.cards[side].filter(placement => placement.card.id !== id);
      }
      game.state.players[0].hand.unshift(live);
      game.deploy(id, 0);
      game.endTurn();
      playThroughCycle(game);
    };

    playForm();
    expect(findCopy(game)?.definitionId).toBe(BRAVO);
    playForm();
    expect(findCopy(game)?.definitionId).toBe(CHARLIE);
    playForm();
    expect(findCopy(game)?.definitionId).toBe(ALPHA);
  });
});
