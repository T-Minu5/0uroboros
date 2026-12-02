import { describe, expect, it } from 'vitest';
import { starterCards, type Card, type Deployment } from '@0uroboros/engine/game';
import { createSession, seededRandom, type RuntimeSession } from '@0uroboros/engine/runtime';
import type { CardFilter, EffectStep } from '@0uroboros/engine/effects/types';
import type { CardTrigger } from '@0uroboros/engine/effects/triggers';
import authored from '../content/authored-content.json';

const card = (id: string, extra: Partial<Card> = {}): Card =>
  ({ ...starterCards[0], id, definitionId: id, name: id, power: 2, onReveal: [], ...extra });

type Internals = {
  isCardTargetLegal: (step: EffectStep, target: Deployment) => boolean;
  scaledPowerChange: (node: number, amount: number, target?: Deployment) => number;
  resolvePlaceCard: (ctx: unknown, step: EffectStep) => unknown;
  resolveStep: (ctx: unknown, step: EffectStep) => unknown;
  cardContext: (placement: Deployment) => unknown;
};
const internals = (game: RuntimeSession) => game as unknown as Internals;

function session(): RuntimeSession {
  const game = createSession({
    carryover: true, priorityPreference: 'higher', strategicMarket: true, evaluationContent: true,
    random: seededRandom(7), aiSeats: [], midCycleDraw: false,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [card(`hand-${seat}`)];
    player.draw = [];
    player.discard = [];
    player.wallet = 0;
  });
  game.state.turn = 1;
  game.state.phase = 'runtime';
  return game;
}

let order = 100;
function put(game: RuntimeSession, owner: 0 | 1, entry: Card, node: number, revealed = true): Deployment {
  const placement: Deployment = { card: entry, owner, node, order: ++order, revealed, ...(revealed ? { revealSequence: order } : {}) };
  game.state.nodes[node].cards[owner].push(placement);
  return placement;
}

const destroyStep: EffectStep = { action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'board' }, pick: { mode: 'random' } };
const drainStep: EffectStep = { action: 'changePower', amount: -1, target: { type: 'card', who: 'opponent', where: 'board' }, pick: { mode: 'random' } };
const guard = (kind: 'protectDestroy' | 'protectPower', scope?: 'self' | 'thisNode' | 'all'): CardTrigger => (scope ? { kind, scope } : { kind });

describe('scoped Ongoing protections', () => {
  for (const kind of ['protectDestroy', 'protectPower'] as const) {
    const step = kind === 'protectDestroy' ? destroyStep : drainStep;

    it(`${kind} with scope self covers only the host`, () => {
      const game = session();
      const host = put(game, 1, card('host', { triggers: [guard(kind, 'self')] }), 0);
      const neighbour = put(game, 1, card('neighbour'), 0);
      expect(internals(game).isCardTargetLegal(step, host)).toBe(false);
      expect(internals(game).isCardTargetLegal(step, neighbour)).toBe(true);
    });

    it(`${kind} with scope thisNode covers the owner's cards at that Node only`, () => {
      const game = session();
      const host = put(game, 1, card('host', { triggers: [guard(kind, 'thisNode')] }), 0);
      const here = put(game, 1, card('here'), 0);
      const away = put(game, 1, card('away'), 1);
      const enemyHere = put(game, 0, card('enemy-here'), 0);
      expect(internals(game).isCardTargetLegal(step, host)).toBe(false);
      expect(internals(game).isCardTargetLegal(step, here)).toBe(false);
      expect(internals(game).isCardTargetLegal(step, away)).toBe(true);
      expect(internals(game).isCardTargetLegal({ ...step, target: { type: 'card', who: 'self', where: 'board' } } as EffectStep, enemyHere)).toBe(true);
    });

    it(`${kind} without a scope still covers all the owner's cards`, () => {
      const game = session();
      put(game, 1, card('host', { triggers: [guard(kind)] }), 0);
      const away = put(game, 1, card('away'), 3);
      expect(internals(game).isCardTargetLegal(step, away)).toBe(false);
    });

    it(`${kind} does nothing while its host is face down`, () => {
      const game = session();
      put(game, 1, card('host', { triggers: [guard(kind)] }), 0, false);
      const target = put(game, 1, card('target'), 1);
      expect(internals(game).isCardTargetLegal(step, target)).toBe(true);
    });
  }

  it('protectPower zeroes a direct Power loss only on covered cards', () => {
    const game = session();
    const host = put(game, 1, card('host', { triggers: [guard('protectPower', 'self')] }), 0);
    const other = put(game, 1, card('other'), 0);
    expect(internals(game).scaledPowerChange(0, -2, host)).toBe(0);
    expect(internals(game).scaledPowerChange(0, -2, other)).toBe(-2);
  });
});

describe('Blockaid', () => {
  const blockaid = () => card('barltonio', { power: 0, triggers: [{ kind: 'blockPlays' }] });

  it('stops both seats playing at its Location once revealed, and the view lists the Node', () => {
    const game = session();
    put(game, 1, blockaid(), 0);
    expect(() => game.deploy('hand-0', 0, 0)).toThrow(/Blockaid/);
    expect(() => game.deploy('hand-1', 0, 1)).toThrow(/Blockaid/);
    expect(game.view(0).playBlockedNodes).toEqual([0]);
    expect(game.view(1).playBlockedNodes).toEqual([0]);
    game.deploy('hand-0', 1, 0);
    expect(game.state.nodes[1].cards[0].some(entry => entry.card.id === 'hand-0')).toBe(true);
  });

  it('does not block while face down', () => {
    const game = session();
    put(game, 1, blockaid(), 0, false);
    game.deploy('hand-0', 0, 0);
    expect(game.view(0).playBlockedNodes).toEqual([]);
  });

  it('still lets cards move in and placing effects put cards there', () => {
    const game = session();
    put(game, 1, blockaid(), 0);
    put(game, 0, card('traveler', { modifiers: [{ id: 'm', kind: 'movableEachTurn' }] }), 1);
    game.relocateCard('traveler', 0);
    expect(game.state.nodes[0].cards[0].some(entry => entry.card.id === 'traveler')).toBe(true);
    const source = put(game, 0, card('placer'), 0);
    game.state.players[0].discard = [card('spare')];
    internals(game).resolvePlaceCard(internals(game).cardContext(source), { action: 'placeCard', target: { type: 'card', who: 'self', where: 'discard' }, pick: { mode: 'random' } });
    expect(game.state.nodes[0].cards[0].some(entry => entry.card.id === 'spare')).toBe(true);
  });

  it('is on Barltonio in the authored content', () => {
    const barltonio = (authored as { document: { cards: { id: string; triggers?: CardTrigger[] }[] } }).document.cards.find(entry => entry.id === 'card-drqkc1mo');
    expect(barltonio?.triggers).toEqual([{ kind: 'blockPlays' }]);
  });
});

describe('Place a card here from Discard or deck', () => {
  const place = (game: RuntimeSession, where: 'discard' | 'deck', filter?: CardFilter, optional = false) => {
    const source = put(game, 0, card('placer'), 2);
    internals(game).resolvePlaceCard(internals(game).cardContext(source), {
      action: 'placeCard', target: { type: 'card', who: 'self', where, ...(filter ? { filter } : {}) }, pick: { mode: 'random' }, ...(optional ? { optional } : {}),
    });
    return game.state.nodes[2].cards[0].map(entry => entry.card.id).filter(id => id !== 'placer');
  };

  it('takes a random card from the Discard', () => {
    const game = session();
    game.state.players[0].discard = [card('a'), card('b')];
    const placed = place(game, 'discard');
    expect(placed).toHaveLength(1);
    expect(game.state.players[0].discard).toHaveLength(1);
  });

  it('takes a named card from the deck', () => {
    const game = session();
    game.state.players[0].draw = [card('x'), card('wanted'), card('y')];
    expect(place(game, 'deck', { definitionId: 'wanted' })).toEqual(['wanted']);
    expect(game.state.players[0].draw.map(entry => entry.id)).toEqual(['x', 'y']);
  });

  it('takes a card of a subtype from the deck', () => {
    const game = session();
    game.state.players[0].draw = [card('plain', { cardClass: 'Utility' }), card('hacker', { cardClass: 'Hacker' })];
    expect(place(game, 'deck', { cardClass: 'Hacker' })).toEqual(['hacker']);
  });

  it('lets the player choose from the deck, then shuffles what is left', () => {
    const game = session();
    game.state.players[0].draw = Array.from({ length: 8 }, (_, i) => card(`d${i}`));
    const source = put(game, 0, card('placer'), 2);
    internals(game).resolvePlaceCard(internals(game).cardContext(source), { action: 'placeCard', target: { type: 'card', who: 'self', where: 'deck' }, pick: { mode: 'choose' } });
    expect(game.state.choice?.options.map(option => option.id)).toContain('card-d3');
    game.choose('card-d3', 0);
    expect(game.state.nodes[2].cards[0].some(entry => entry.card.id === 'd3')).toBe(true);
    const left = game.state.players[0].draw.map(entry => entry.id);
    expect([...left].sort()).toEqual(['d0', 'd1', 'd2', 'd4', 'd5', 'd6', 'd7']);
  });

  it('skips when nothing matches in the deck', () => {
    const game = session();
    game.state.players[0].draw = [card('x')];
    expect(place(game, 'deck', { definitionId: 'missing' }, true)).toEqual([]);
    expect(game.state.players[0].draw).toHaveLength(1);
  });
});

describe('Ongoing reaction to an enemy Crypto attack', () => {
  const guardian = () => card('guardian', { triggers: [{ kind: 'when', event: 'enemyAttacksCrypto', then: [{ action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'board', relation: 'trigger' } }] }] });
  const run = (game: RuntimeSession, attacker: Deployment, step: EffectStep) => {
    const resolve = (game as unknown as { resolveStep: (ctx: unknown, step: EffectStep) => unknown }).resolveStep.bind(game);
    resolve(internals(game).cardContext(attacker), step);
    for (let n = 0; n < 50 && (game.pendingCount || game.state.choice); n++) game.state.choice ? game.choose(game.state.choice.options[0]!.id, game.state.choice.owner) : game.step();
  };
  const destroyedIds = (game: RuntimeSession, owner: 0 | 1) => game.state.players[owner].destroyed.map(entry => entry.id);

  for (const [label, step] of [
    ['steal', { action: 'stealCrypto', amount: 2, target: { type: 'player', who: 'opponent' } }],
    ['bump', { action: 'bump', amount: 1, target: { type: 'zone', who: 'opponent', zone: 'wallet' } }],
  ] as [string, EffectStep][]) {
    it(`destroys the enemy card that tries to ${label} your Crypto`, () => {
      const game = session();
      game.state.players[0].wallet = 5;
      put(game, 0, guardian(), 0);
      const attacker = put(game, 1, card('thief'), 1);
      run(game, attacker, step);
      expect(game.state.nodes[1].cards[1]).not.toContain(attacker);
      expect(destroyedIds(game, 1)).toContain('thief');
    });
  }

  it('ignores your own Crypto effects and attacks on the enemy', () => {
    const game = session();
    game.state.players[1].wallet = 5;
    put(game, 0, guardian(), 0);
    const mine = put(game, 0, card('mine'), 1);
    run(game, mine, { action: 'stealCrypto', amount: 1, target: { type: 'player', who: 'opponent' } });
    expect(game.state.nodes[1].cards[0]).toContain(mine);
  });

  it('is on 3R41N - 34N6! in the authored content', () => {
    const entry = (authored as { document: { cards: { id: string; triggers?: CardTrigger[] }[] } }).document.cards.find(item => item.id === 'card-f7cwhyq6');
    expect(entry?.triggers?.[0]).toMatchObject({ kind: 'when', event: 'enemyAttacksCrypto' });
  });
});

describe('Ongoing reaction to an enemy move (T-Minu5)', () => {
  const tMinus = () => card('t-minus', { triggers: [{ kind: 'when', event: 'cardMoved', then: [{ action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'board', relation: 'trigger' }, pick: { mode: 'choose' }, then: [{ action: 'gainCrypto', amount: 3, target: { type: 'player', who: 'self' } }] }] }] });
  const move = (game: RuntimeSession, source: Deployment, destination: number, target: Deployment) => {
    (game as unknown as { movePlacement: (s: Deployment, d: number, t: Deployment) => unknown }).movePlacement(source, destination, target);
    for (let n = 0; n < 50 && (game.pendingCount || game.state.choice); n++) game.state.choice ? game.choose(game.state.choice.options[0]!.id, game.state.choice.owner) : game.step();
  };

  it('destroys the enemy card that moved, then gains +3 Crypto', () => {
    const game = session();
    put(game, 0, tMinus(), 0);
    const mover = put(game, 1, card('runner'), 1);
    move(game, mover, 2, mover);
    expect(game.state.nodes[2].cards[1]).not.toContain(mover);
    expect(game.state.players[1].destroyed.map(entry => entry.id)).toContain('runner');
    expect(game.state.players[0].wallet).toBe(3);
  });

  it('destroys the enemy mover when it moves one of your cards', () => {
    const game = session();
    put(game, 0, tMinus(), 0);
    const yours = put(game, 0, card('pawn'), 1);
    const mover = put(game, 1, card('shover'), 3);
    move(game, mover, 2, yours);
    expect(game.state.nodes[2].cards[0]).toContain(yours);
    expect(game.state.players[1].destroyed.map(entry => entry.id)).toContain('shover');
  });

  it('destroys Dolly DoS when Dolly causes one of your cards to move', () => {
    const game = session();
    const definitions = (authored as { document: { cards: Card[] } }).document.cards;
    const killaDefinition = definitions.find(entry => entry.id === 'card-6qgklfyk')!;
    const dollyDefinition = definitions.find(entry => entry.id === 'eval-hostile-reroute')!;
    put(game, 0, card('killa', killaDefinition), 0);
    const yours = put(game, 0, card('pawn'), 1);
    const dolly = put(game, 1, card('dolly', dollyDefinition), 1);

    internals(game).resolveStep(internals(game).cardContext(dolly), dolly.card.onReveal![0]! as EffectStep);
    for (let n = 0; n < 50 && (game.pendingCount || game.state.choice); n++) {
      game.state.choice ? game.choose(game.state.choice.options[0]!.id, game.state.choice.owner) : game.step();
    }

    expect(game.state.nodes[1].cards[0]).not.toContain(yours);
    expect(game.state.players[1].destroyed.map(entry => entry.id)).toContain('eval-hostile-reroute');
  });

  it('destroys an enemy card that your Dolly DoS causes to move', () => {
    const game = session();
    const definitions = (authored as { document: { cards: Card[] } }).document.cards;
    const killaDefinition = definitions.find(entry => entry.id === 'card-6qgklfyk')!;
    const dollyDefinition = definitions.find(entry => entry.id === 'eval-hostile-reroute')!;
    put(game, 0, card('killa', killaDefinition), 0);
    const enemy = put(game, 1, card('enemy'), 1);
    const dolly = put(game, 0, card('dolly', dollyDefinition), 1);

    internals(game).resolveStep(internals(game).cardContext(dolly), dolly.card.onReveal![0]! as EffectStep);
    for (let n = 0; n < 50 && (game.pendingCount || game.state.choice); n++) {
      game.state.choice ? game.choose(game.state.choice.options[0]!.id, game.state.choice.owner) : game.step();
    }

    expect(game.state.players[1].destroyed.map(entry => entry.id)).toContain('enemy');
    expect(game.state.players[0].wallet).toBe(2);
  });

  it('ignores your own moves', () => {
    const game = session();
    put(game, 0, tMinus(), 0);
    const mine = put(game, 0, card('mine'), 1);
    move(game, mine, 2, mine);
    expect(game.state.nodes[2].cards[0]).toContain(mine);
    expect(game.state.players[0].wallet).toBe(0);
  });
});

describe('Ongoing "destroy the card that triggered it" on every When event', () => {
  const destroyIt: EffectStep = { action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'board', relation: 'trigger' } };
  const watcher = (event: string) => card(`watch-${event}`, { triggers: [{ kind: 'when', event, then: [destroyIt] } as CardTrigger] });
  const run = (game: RuntimeSession, attacker: Deployment, step: EffectStep) => {
    (game as unknown as { resolveStep: (ctx: unknown, step: EffectStep) => unknown }).resolveStep(internals(game).cardContext(attacker), step);
    for (let n = 0; n < 50 && (game.pendingCount || game.state.choice); n++) game.state.choice ? game.choose(game.state.choice.options[0]!.id, game.state.choice.owner) : game.step();
  };
  const cases: [string, EffectStep][] = [
    ['enemyDrainsYou', { action: 'damageServer', amount: 10, target: { type: 'server', who: 'opponent', server: 'auto' } }],
    ['anyCardDestroyed', { action: 'destroyCard', target: { type: 'card', who: 'opponent', where: 'board', filter: { definitionId: 'bystander' } }, pick: { mode: 'random' } }],
    ['handDiscarded', { action: 'discardCards', amount: 1, target: { type: 'player', who: 'opponent' } } as EffectStep],
  ];
  for (const [event, step] of cases) {
    it(`${event}: destroys the enemy card whose effect fired it`, () => {
      const game = session();
      put(game, 0, watcher(event), 0);
      put(game, 0, card('bystander'), 2);
      const attacker = put(game, 1, card('attacker'), 1);
      run(game, attacker, step);
      expect(game.state.players[1].destroyed.map(entry => entry.id)).toContain('attacker');
    });
  }

  it('fizzles when the source is not on the board', () => {
    const game = session();
    put(game, 0, watcher('enemyDrainsYou'), 0);
    const banked: Deployment = { card: card('banked'), owner: 1, node: -1, order: 999, revealed: true };
    run(game, banked, cases[0]![1]);
    expect(game.state.players[1].destroyed).toHaveLength(0);
  });
});

describe('Move a card: random, left, right, or left-or-right', () => {
  const run = (game: RuntimeSession, source: Deployment, step: EffectStep) => {
    (game as unknown as { resolveStep: (ctx: unknown, step: EffectStep) => unknown }).resolveStep(internals(game).cardContext(source), step);
  };
  const moveHere = (moveDir?: 'left' | 'right' | 'either'): EffectStep => ({ action: 'moveCard', ...(moveDir ? { moveDir } : {}), target: { type: 'card', who: 'self', where: 'thisNode', filter: { definitionId: 'pawn' } as CardFilter }, pick: { mode: 'random' } });

  it('either: offers only Left and Right, never a Node list', () => {
    const game = session();
    const source = put(game, 0, card('jumper'), 2);
    const pawn = put(game, 0, card('pawn'), 2);
    run(game, source, moveHere('either'));
    expect(game.state.choice?.options.map(option => option.id)).toEqual(['left', 'right']);
    game.choose('right', 0);
    expect(pawn.node).toBe(3);
  });

  it('either: moves straight to the only open side', () => {
    const game = session();
    const source = put(game, 0, card('jumper'), 0);
    const pawn = put(game, 0, card('pawn'), 0);
    run(game, source, moveHere('either'));
    expect(game.state.choice).toBeFalsy();
    expect(pawn.node).toBe(1);
  });

  it('default: moves to a random Node with no prompt', () => {
    const game = session();
    const source = put(game, 0, card('jumper'), 2);
    const pawn = put(game, 0, card('pawn'), 2);
    run(game, source, moveHere());
    expect(game.state.choice).toBeFalsy();
    expect(pawn.node).not.toBe(2);
  });

  it('Jump Ship is authored as left-or-right for your card here', () => {
    const entry = (authored as { document: { cards: { id: string; onReveal?: EffectStep[] }[] } }).document.cards.find(item => item.id === 'eval-relocation-relay');
    expect(entry?.onReveal?.find(step => step.action === 'moveCard')).toMatchObject({ moveDir: 'either', target: { who: 'self', where: 'thisNode' } });
  });
});

describe('silenced Ongoing cards in the view', () => {
  it('lists revealed Ongoing cards covered by a Silence, and only those', () => {
    const game = session();
    const watcher = card('watcher', { triggers: [{ kind: 'protectDestroy' }] });
    put(game, 1, watcher, 0);
    put(game, 1, card('when-only', { triggers: [{ kind: 'when', event: 'enemyDraws', then: [] }] }), 0);
    put(game, 1, card('mixed', { triggers: [{ kind: 'when', event: 'enemyDraws', then: [] }, { kind: 'protectDestroy' }] }), 0);
    put(game, 1, card('plain'), 0);
    put(game, 1, card('elsewhere', { triggers: [{ kind: 'protectDestroy' }] }), 3);
    expect(game.view().silencedCardIds).toEqual([]);
    const silencer = put(game, 0, card('silencer'), 0);
    (game as unknown as { resolveStep: (ctx: unknown, step: EffectStep) => unknown }).resolveStep(internals(game).cardContext(silencer),
      { action: 'silenceOngoing', target: { type: 'card', who: 'opponent', where: 'thisNode' } } as EffectStep);
    expect(game.view().silencedCardIds).toEqual(['watcher', 'when-only', 'mixed']);
  });
});
