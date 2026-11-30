#!/usr/bin/env node
/**
 * Verifies a `build:client` output: no studio chunks, and reports the shipped size so CI can track it.
 * Usage: node scripts/check-client-bundle.mjs [dist/client]
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const out = process.argv[2] ?? 'dist/client';
const manifest = JSON.parse(readFileSync(resolve('packages/content/art-manifest.json'), 'utf8'));
const FORBIDDEN = /AuthoringApp|AgentsPanel|TestGamesPanel|LeagueRulesPanel|AgentChatPanel|leagueControls|AgentsPage|AgentReader|devGameLog|contentApi|depthPipeline|agents\/|DevSkipLogin|dev-skip|devSkipLogin/i;
const FORBIDDEN_CONTENT = /DevSkipLogin|Dev:\s*skip login|\/auth\/dev-login|login-dev-skip|devSkipLogin/;
let total = 0; const offenders = []; const contentHits = []; const byKind = {};
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name), s = statSync(p);
    if (s.isDirectory()) { walk(p); continue; }
    total += s.size;
    const r = relative(out, p);
    const kind = r.startsWith('assets/') && !/\.(js|css)$/.test(r) ? r.split('/')[1] ?? 'assets' : (r.match(/\.(\w+)$/)?.[1] ?? 'other');
    byKind[kind] = (byKind[kind] ?? 0) + s.size;
    if (/\.js$/.test(r) && FORBIDDEN.test(r)) offenders.push(r);
    if (/\.(js|css|html)$/.test(r)) {
      const text = readFileSync(p, 'utf8');
      if (FORBIDDEN_CONTENT.test(text)) contentHits.push(r);
    }
  }
})(out);
const mb = n => `${(n / 1048576).toFixed(1)} MB`;
console.log(`Client bundle ${out}: ${mb(total)} total`);
for (const [kind, size] of Object.entries(byKind).sort((a, b) => b[1] - a[1])) console.log(`  ${kind.padEnd(14)} ${mb(size)}`);
if (offenders.length) { console.error(`Studio code leaked into the client bundle:\n  ${offenders.join('\n  ')}`); process.exit(1); }
if (contentHits.length) { console.error(`Dev-only auth leaked into the client bundle:\n  ${contentHits.join('\n  ')}`); process.exit(1); }
const missingAssets = manifest.files.filter(file => !statSafe(resolve(out, file)));
if (missingAssets.length) { console.error(`Manifest assets missing from the client bundle:\n  ${missingAssets.join('\n  ')}`); process.exit(1); }
const inspectVideos = manifest.files.filter(file => /^assets\/videos\/.+\.mp4$/i.test(file) && !/_onfx\d*\.mp4$/i.test(file));
console.log(`Verified ${manifest.files.length} manifest assets, including ${inspectVideos.length} inspect videos.`);
console.log('No studio chunks or Dev Skip login in the client bundle.');

function statSafe(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}
