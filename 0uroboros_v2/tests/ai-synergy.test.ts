import { describe, expect, it } from 'vitest';
import authored from '../content/authored-content.json';
import { compileContent, type ContentDocument } from '@0uroboros/engine/authoring/contentModel';
import { buildSynergyReport } from '@0uroboros/engine/ai/brain/synergy';

const content = compileContent(structuredClone((authored as { document: ContentDocument }).document));
const report = buildSynergyReport(content.cards, content.runtimeHacks);

const hasLink = (type: string, from: string, to: string) => report.links.some(link => link.type === type && link.fromName === from && link.toName === to);
const hasPair = (type: string, left: string, right: string) => hasLink(type, left, right) || hasLink(type, right, left);

describe('AI synergy signatures', () => {
  it('finds the roadmap create/feed/host/complete/answer links from card structure', () => {
    expect(hasLink('creates', 'The Heisenberg Hag', 'Schrödinger Box')).toBe(true);
    expect(hasLink('feeds', 'Ghetto Blaster', 'Crypto-Echo')).toBe(true);
    expect(hasLink('feeds', 'Ghetto Blaster', 'Ms. Mosquito')).toBe(true);
    expect(hasLink('creates', 'Bitten Brittin', 'Batz')).toBe(true);
    expect(hasLink('hosts', 'Bitten Brittin', 'Batz')).toBe(true);
    expect(hasLink('hosts', 'Crypto-Drone', 'Crypto-Shyte')).toBe(true);
    expect(hasLink('hosts', 'Bloody Mary', 'Rezz Razor')).toBe(true);
    expect(hasPair('completes', 'Rezz Razor', 'Rezz Blade')).toBe(true);
    expect(hasLink('answers', 'Banishing-3R14N', 'Wax0n-Wax0ff')).toBe(true);
    expect(hasLink('answers', 'Banishing-3R14N', 'Banshee')).toBe(true);
    expect(hasLink('answers', 'Banishing-3R14N', '0N1.exe')).toBe(true);
  });
});
