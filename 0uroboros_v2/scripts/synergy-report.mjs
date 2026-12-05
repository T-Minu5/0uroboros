#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const root = resolve(process.cwd());
const authored = JSON.parse(readFileSync(resolve(root, 'content/authored-content.json'), 'utf8'));
const document = authored.document ?? {};
const cards = (document.cards ?? []).filter(card => card && card.enabled !== false);
const hacks = (document.runtimeHacks ?? []).filter(hack => hack && hack.enabled !== false);
const cardById = new Map(cards.map(card => [card.definitionId ?? card.id, card]));

const walk = (value, visit) => {
  if (!value) return;
  if (Array.isArray(value)) return void value.forEach(item => walk(item, visit));
  if (typeof value !== 'object') return;
  if (typeof value.action === 'string') visit(value);
  for (const key of ['then', 'effects', 'cost', 'onReveal', 'onCollapse', 'activate', 'recurring']) walk(value[key], visit);
  if (Array.isArray(value.options)) value.options.forEach(option => { walk(option.effects, visit); walk(option.cost, visit); });
};

const effectSteps = card => {
  const out = [];
  walk(card.onReveal, step => out.push(step));
  walk(card.onCollapse, step => out.push(step));
  walk(card.activate, step => out.push(step));
  walk(card.recurring, step => out.push(step));
  (card.schedule ?? []).forEach(entry => walk(entry.effects, step => out.push(step)));
  (card.triggers ?? []).forEach(trigger => walk(trigger.then, step => out.push(step)));
  (card.ifs ?? []).forEach(trigger => walk(trigger.then, step => out.push(step)));
  return out;
};

const keyOf = card => card.definitionId ?? card.id;
const links = [];
const push = link => {
  const key = `${link.type}:${link.fromId}:${link.toId}`;
  if (!push.seen.has(key)) {
    push.seen.add(key);
    links.push(link);
  }
};
push.seen = new Set();

for (const card of cards) {
  for (const step of effectSteps(card)) {
    if (step.action === 'gainCard') {
      const ids = [...(step.cardId ? [step.cardId] : []), ...(step.cardIds ?? [])];
      for (const id of ids) {
        const target = cardById.get(id);
        if (!target) continue;
        push({ type: 'creates', fromId: keyOf(card), fromName: card.name, toId: keyOf(target), toName: target.name, why: `it can gain ${target.name}` });
      }
    }
    if (step.action === 'destroyCard' || step.action === 'trashCard') {
      for (const host of cards.filter(candidate => (candidate.triggers ?? []).some(trigger => trigger.kind === 'when' && trigger.event === 'anyCardDestroyed'))) {
        push({ type: 'feeds', fromId: keyOf(card), fromName: card.name, toId: keyOf(host), toName: host.name, why: 'it destroys cards, which can fire that Ongoing payoff' });
      }
    }
    if (step.action === 'silenceOngoing' && step.target?.who === 'opponent') {
      for (const target of cards.filter(candidate => (candidate.triggers?.length ?? 0) > 0 || (candidate.recurring?.length ?? 0) > 0)) {
        push({ type: 'answers', fromId: keyOf(card), fromName: card.name, toId: keyOf(target), toName: target.name, why: 'it can silence enemy Ongoings' });
      }
    }
  }

  for (const trigger of card.triggers ?? []) {
    if (trigger.kind !== 'whenPlayed') continue;
    const matches = trigger.match.definitionId ? cards.filter(candidate => keyOf(candidate) === trigger.match.definitionId)
      : trigger.match.definitionIds?.length ? cards.filter(candidate => trigger.match.definitionIds.includes(keyOf(candidate)))
      : trigger.match.cardClass ? cards.filter(candidate => candidate.cardClass === trigger.match.cardClass)
      : trigger.match.cardType ? cards.filter(candidate => candidate.type === trigger.match.cardType)
      : [];
    for (const target of matches) push({
      type: 'hosts',
      fromId: keyOf(card),
      fromName: card.name,
      toId: keyOf(target),
      toName: target.name,
      why: trigger.match.cardClass ? `its Ongoing pays off when a ${trigger.match.cardClass} card is played`
        : trigger.match.cardType ? `its Ongoing pays off when a ${trigger.match.cardType} card is played`
        : 'its Ongoing watches for that card being played',
    });
  }
}

for (const hack of hacks) {
  const members = hack.cards.map(id => cardById.get(id)).filter(Boolean);
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      push({
        type: 'completes',
        fromId: keyOf(members[i]),
        fromName: members[i].name,
        toId: keyOf(members[j]),
        toName: members[j].name,
        why: `${hack.name} unlocks when both are revealed in the same ${hack.window === 'locationCycle' ? 'Node and Cycle' : hack.window}`,
      });
    }
  }
}

links.sort((a, b) => a.type.localeCompare(b.type) || a.fromName.localeCompare(b.fromName) || a.toName.localeCompare(b.toName));
const groups = Object.fromEntries(['creates', 'feeds', 'hosts', 'completes', 'answers'].map(type => [type, links.filter(link => link.type === type)]));
const missing = cards.filter(card => !links.some(link => link.fromId === keyOf(card) || link.toId === keyOf(card))).map(card => card.name).sort((a, b) => a.localeCompare(b));

const markdown = [
  '# Synergy Report',
  '',
  'Generated from authored card and Runtime Hack data. Fill the `Mark` column with `ok`, `wrong`, or `missing`.',
  '',
  ...Object.entries(groups).flatMap(([type, rows]) => [
    `## ${type[0].toUpperCase()}${type.slice(1)}`,
    '',
    rows.length
      ? ['| From | To | Why | Mark |', '| --- | --- | --- | --- |', ...rows.map(link => `| ${link.fromName} | ${link.toName} | ${link.why} |  |`)].join('\n')
      : '_No links found._',
    '',
  ]),
  '## Possibly Missing',
  '',
  missing.length ? missing.map(name => `- ${name}`).join('\n') : '_None._',
  '',
].join('\n');

const jsonPath = resolve(root, 'ai-agents/architect/synergy-report.json');
const mdPath = resolve(root, 'ai-agents/architect/synergy-report.md');
mkdirSync(dirname(jsonPath), { recursive: true });
writeFileSync(jsonPath, `${JSON.stringify({ links, groups, missing }, null, 2)}\n`);
writeFileSync(mdPath, `${markdown}\n`);
console.log(`Wrote ${mdPath} and ${jsonPath}`);
