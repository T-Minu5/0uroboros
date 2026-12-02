import type { CompiledContent } from "@0uroboros/engine/authoring/contentModel";
import { starterCards, type Card } from "@0uroboros/engine/game";
import { createSession, seededRandom, type RuntimeSession } from "@0uroboros/engine/runtime";

const ENTROPIC = "card-ofxi9tfh";
const ALPHA = "card-uaj2a23p";
const BRAVO = "card-wwvja4dh";

/**
 * Deterministic semantic smoke run inside the exact bundled server artifact.
 * It guards the production regression where Entropic entered Alpha but failed to advance to Bravo at cleanup.
 */
export function runReleaseSmoke(content: CompiledContent): { entropicAfterFirstCycle: string } {
  const definition = content.cards.find(card => (card.definitionId ?? card.id) === ENTROPIC);
  if (!definition) throw new Error("Release smoke: Entropic Infantry is missing from the published pack.");
  const game = createSession({
    content,
    carryover: true,
    priorityPreference: "higher",
    strategicMarket: true,
    evaluationContent: true,
    random: seededRandom(17),
    aiSeats: [1],
    midCycleDraw: false,
    noLocations: true,
  });
  game.state.nodeOrder = [0, 1, 2, 3, 4];
  game.state.players.forEach((player, seat) => {
    player.hand = [];
    player.draw = Array.from({ length: 5 }, (_, index) => pad(`release-pad-${seat}-${index}`));
    player.discard = [];
    player.wallet = 0;
  });
  const physical: Card = { ...structuredClone(definition), id: `release-copy-${ENTROPIC}` };
  game.state.players[0].hand.unshift(physical);
  game.deploy(physical.id, 0);
  game.endTurn();
  finish(game);
  const live = game.state.nodes[0].cards[0][0]?.card;
  if ((live?.definitionId ?? live?.id) !== ALPHA) throw new Error("Release smoke: Entropic did not become Alpha on reveal.");
  game.endTurn(); finish(game);
  game.endTurn(); finish(game);
  const after = findPhysical(game, physical.id);
  const afterDefinition = after?.definitionId ?? after?.id;
  if (afterDefinition !== BRAVO) {
    throw new Error(`Release smoke: Entropic did not advance after its first Cycle (expected Bravo, received ${afterDefinition ?? "missing"}).`);
  }
  return { entropicAfterFirstCycle: afterDefinition };
}

function finish(game: RuntimeSession) {
  for (let guard = 0; game.pendingCount || game.state.choice; guard++) {
    if (guard > 1_000) throw new Error("Release smoke: Entropic resolution stalled.");
    if (game.state.choice) {
      const option = game.state.choice.options.find(entry => !entry.disabled) ?? game.state.choice.options[0];
      if (!option) throw new Error("Release smoke: choice has no legal option.");
      game.choose(option.id, game.state.choice.owner);
    } else game.step();
  }
}

function findPhysical(game: RuntimeSession, id: string): Card | undefined {
  for (const player of game.state.players) {
    for (const zone of [player.hand, player.draw, player.discard, player.destroyed]) {
      const found = zone.find(card => card.id === id);
      if (found) return found;
    }
    const banked = player.bank.find(entry => entry.card.id === id);
    if (banked) return banked.card;
  }
  for (const node of game.state.nodes) for (const side of node.cards) {
    const found = side.find(entry => entry.card.id === id);
    if (found) return found.card;
  }
  return undefined;
}

function pad(id: string): Card {
  return { ...starterCards[0], id, definitionId: id, name: id, power: 1, onReveal: [] };
}
