/**
 * One-shot: set availableDraftCycles on non-generated authored cards from classic
 * slot match + fitsDraftCost. Cards that fit every cycle 1–16 stay unset (All).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AuthoredCard, ContentDocument } from '../packages/engine/src/authoring/contentModel.ts';
import {
  DRAFT_SLOTS,
  acceptsDraftSlot,
  fitsDraftCost,
  type MarketCategory,
} from '../packages/engine/src/evaluationMarket.ts';

const file = resolve(process.cwd(), 'content/authored-content.json');
const pack = JSON.parse(readFileSync(file, 'utf8')) as { revision: number; document: ContentDocument };
const doc = pack.document;

const categoryOf = (card: AuthoredCard): MarketCategory => {
  if (card.pool === 'Base' || card.pool === 'Chaos' || card.pool === 'VP' || card.pool === 'Crypto') return card.pool;
  if (card.type === 'VP') return 'VP';
  if (card.type === 'Crypto') return 'Crypto';
  return card.cardClass === 'Attack' || card.cardClass === 'Horror' || card.cardClass === 'Hacker' ? 'Chaos' : 'Base';
};

const classicFitsCycle = (card: AuthoredCard, cycle: number): boolean => {
  const entry = { card, category: categoryOf(card) };
  return DRAFT_SLOTS.some((slot, slotIndex) => {
    if (!acceptsDraftSlot(slot, entry)) return false;
    return fitsDraftCost(card, cycle, entry.category, { slotIndex, slotCount: DRAFT_SLOTS.length });
  });
};

let restricted = 0;
let cleared = 0;
let untouched = 0;

for (const card of doc.cards) {
  if (card.generated) {
    if (card.availableDraftCycles) {
      delete card.availableDraftCycles;
      cleared++;
    } else untouched++;
    continue;
  }
  const cycles = Array.from({ length: 16 }, (_, i) => i + 1).filter(cycle => classicFitsCycle(card, cycle));
  if (cycles.length === 16) {
    if (card.availableDraftCycles) {
      delete card.availableDraftCycles;
      cleared++;
    } else untouched++;
    continue;
  }
  card.availableDraftCycles = cycles;
  restricted++;
}

pack.revision = (pack.revision ?? 0) + 1;
writeFileSync(file, `${JSON.stringify(pack, null, 2)}\n`);
console.log(`migrate-draft-cycles: restricted=${restricted} cleared=${cleared} untouched=${untouched} total=${doc.cards.length} revision=${pack.revision}`);
