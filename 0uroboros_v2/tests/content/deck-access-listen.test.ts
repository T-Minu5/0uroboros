import { describe, expect, it } from 'vitest';
import { starterCards, type Card } from '@0uroboros/engine/game';
import type { EffectStep } from '@0uroboros/engine/effects/types';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import { liveContent as live } from '../fixtures/liveContent';

const byName = (name: string): Card => structuredClone(live.cards.find(card => card.name === name)!);
const pad = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, type: 'Character', power: 2, onReveal: [], ...extra } as Card);

function table(): RuntimeSession {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true, content: live,
    random: seededRandom(3), aiSeats: [], midCycleDraw: false, noLocations: true, noCircuitRewards: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [pad(`h${seat}a`), pad(`h${seat}b`)];
    player.draw = [pad(`d${seat}a`), pad(`d${seat}b`), pad(`d${seat}c`)];
    player.discard = [pad(`x${seat}a`)];
    player.wallet = 0;
  });
  game.state.turn = 1;
  game.state.phase = 'runtime';
  game.state.nodes[2].cards[0].push({ card: byName('Crypto-Canary'), owner: 0, node: 2, order: 1, revealed: true });
  return game;
}

/** Seat 1 reveals `attacker`; returns how many times seat 0's Crypto-Canary heard an access. */
function canaryFires(game: RuntimeSession, attacker: Card): number {
  game.state.players[1].hand.push(attacker);
  game.deploy(attacker.id, 0, 1);
  game.endTurn(0);
  game.endTurn(1);
  const texts: string[] = [];
  for (let n = 0; (game.pendingCount || game.state.choice) && n < 300; n++) {
    const choice = game.state.choice;
    if (choice) {
      const open = choice.options.filter(option => !option.disabled);
      game.choose(choice.select ? open.slice(0, Math.max(1, choice.select.min)).map(option => option.id) : (open[0] ?? choice.options[0]).id, choice.owner);
    } else texts.push(game.step()!.event.text);
  }
  return texts.filter(text => text.startsWith('Crypto-Canary: +2')).length;
}

const enemyStep = (id: string, step: EffectStep) => pad(id, { onReveal: [step] });

describe('Listen: enemy accesses your deck or hand', () => {
  it('hears Deepfake searching the deck even when nothing there can be copied', () => {
    expect(canaryFires(table(), byName('Deepfake'))).toBe(1);
  });

  it.each([
    ['trash from your deck', { action: 'trashCards', amount: 1, target: { type: 'card', who: 'opponent', where: 'deck' } }],
    ['trash from your Discard', { action: 'trashCards', amount: 1, target: { type: 'card', who: 'opponent', where: 'discard' } }],
    ['destroy from your Discard', { action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'discard' }, pick: { mode: 'first' } }],
    ['destroy from your hand', { action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'hand' }, pick: { mode: 'random' } }],
    ['Power change on your top card', { action: 'changePower', amount: -1, target: { type: 'card', who: 'opponent', where: 'deckTop' } }],
    ['a mod on a card in your deck', { action: 'attachModifier', modifier: 'powerAuraAtLocation', amount: 1, target: { type: 'card', who: 'opponent', where: 'deck' }, pick: { mode: 'random' } }],
  ] as [string, EffectStep][])('hears %s exactly once', (label, step) => {
    expect(canaryFires(table(), enemyStep(`attacker-${label.replace(/\W+/g, '-')}`, step))).toBe(1);
  });

  it('stays quiet when the enemy reaches into an empty Discard', () => {
    const game = table();
    game.state.players[0].discard = [];
    expect(canaryFires(game, enemyStep('empty-discard', { action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'discard' }, pick: { mode: 'first' } } as EffectStep))).toBe(0);
  });
});
