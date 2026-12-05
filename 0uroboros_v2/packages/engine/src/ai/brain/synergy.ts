import type { Card } from '../../game';
import type { RuntimeHackDefinition } from '../../runtimeHacks';
import { inferSynergyLinks, type SynergyLink, type SynergyLinkType } from './signatures';

export type SynergyReport = {
  links: SynergyLink[];
  grouped: Record<SynergyLinkType, SynergyLink[]>;
  missing: string[];
};

const LINK_ORDER: readonly SynergyLinkType[] = ['creates', 'feeds', 'hosts', 'completes', 'answers'];

export function buildSynergyReport(cards: readonly Card[], runtimeHacks: readonly RuntimeHackDefinition[]): SynergyReport {
  const links = inferSynergyLinks(cards, runtimeHacks);
  const grouped = Object.fromEntries(LINK_ORDER.map(type => [type, links.filter(link => link.type === type)])) as Record<SynergyLinkType, SynergyLink[]>;
  return {
    links,
    grouped,
    missing: cards
      .filter(card => !links.some(link => link.fromId === (card.definitionId ?? card.id) || link.toId === (card.definitionId ?? card.id)))
      .map(card => card.name)
      .sort((a, b) => a.localeCompare(b)),
  };
}

export function synergyMarkdown(report: SynergyReport): string {
  const section = (type: SynergyLinkType) => {
    const rows = report.grouped[type];
    const title = type[0].toUpperCase() + type.slice(1);
    if (!rows.length) return `## ${title}\n\n_No links found._`;
    const table = [
      '| From | To | Why | Mark |',
      '| --- | --- | --- | --- |',
      ...rows.map(link => `| ${link.fromName} | ${link.toName} | ${link.why} |  |`),
    ].join('\n');
    return `## ${title}\n\n${table}`;
  };

  return [
    '# Synergy Report',
    '',
    'Generated from card and Runtime Hack data. Fill the `Mark` column with `ok`, `wrong`, or `missing` on review.',
    '',
    ...LINK_ORDER.map(section),
    '',
    '## Possibly Missing',
    '',
    report.missing.length ? report.missing.map(name => `- ${name}`).join('\n') : '_None._',
    '',
  ].join('\n');
}
