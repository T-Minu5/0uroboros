#!/usr/bin/env node
/**
 * Builds one immutable, self-identifying production release.
 *
 * Production defaults are deliberately strict:
 *   npm run release:build
 *
 * Local iteration may opt out explicitly:
 *   OUROBOROS_ALLOW_DIRTY_RELEASE=1 OUROBOROS_RELEASE_SKIP_CHECKS=1 npm run release:build
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve('.');
const serverUrl = process.env.VITE_GAME_SERVER_URL || 'wss://api.0uroboros.net';
if (!/^wss:\/\//.test(serverUrl)) fail(`Production releases require a wss:// server URL (received ${serverUrl}).`);

const sha = git(['rev-parse', 'HEAD']).trim();
const shortSha = git(['rev-parse', '--short=12', 'HEAD']).trim();
const dirty = git(['status', '--porcelain']).trim().length > 0;
if (dirty && process.env.OUROBOROS_ALLOW_DIRTY_RELEASE !== '1') {
  fail('Refusing to build a dirty production release. Commit the intended files or set OUROBOROS_ALLOW_DIRTY_RELEASE=1 for a non-production diagnostic build.');
}

const stored = JSON.parse(readFileSync(resolve(root, 'content/authored-content.json'), 'utf8'));
const revision = Number(stored.revision);
if (!Number.isInteger(revision)) fail('content/authored-content.json has no integer revision.');
const packHash = hashPack(stored.document);
const builtAt = new Date().toISOString();
const releaseId = process.env.OUROBOROS_RELEASE_ID || `${shortSha}-pack${revision}`;
if (!/^[A-Za-z0-9._-]{1,100}$/.test(releaseId)) fail(`Unsafe release id: ${releaseId}`);

const env = {
  ...process.env,
  VITE_GAME_SERVER_URL: serverUrl,
  VITE_APP_VERSION: releaseId,
  OUROBOROS_RELEASE: releaseId,
  OUROBOROS_RELEASE_COMMIT: sha,
  OUROBOROS_RELEASE_BUILT_AT: builtAt,
  OUROBOROS_RELEASE_DIRTY: dirty ? 'true' : 'false',
  OUROBOROS_PACK_REVISION: String(revision),
  OUROBOROS_PACK_HASH: packHash,
};

if (process.env.OUROBOROS_RELEASE_SKIP_CHECKS !== '1') {
  run('npm', ['run', 'content:check'], env);
  run('npm', ['run', 'assets:check'], env);
  run('npx', ['tsc', '--noEmit'], env);
  run('npm', ['run', 'lint:boundaries'], env);
  run('npx', ['vitest', 'run', '--reporter=dot', '--testTimeout=15000', '--maxWorkers=2'], { ...env, OUROBOROS_AGENTS: 'off' });
}

run('npm', ['run', 'server:build'], env);
run('npm', ['run', 'build:site'], env);

const manifest = {
  schema: 1,
  releaseId,
  commit: sha,
  dirty,
  builtAt,
  protocol: 1,
  pack: { revision, hash: packHash },
  serverUrl,
};
const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
writeFileSync(resolve(root, 'dist/server/release.json'), manifestText);
writeFileSync(resolve(root, 'dist/site/release.json'), manifestText);
run('node', ['dist/server/main.mjs'], {
  ...env,
  OUROBOROS_RELEASE_SMOKE: '1',
  OUROBOROS_REQUIRE_RELEASE: '1',
});

const releaseRoot = resolve(root, 'dist/releases', releaseId);
rmSync(releaseRoot, { recursive: true, force: true });
mkdirSync(releaseRoot, { recursive: true });
cpSync(resolve(root, 'dist/server'), resolve(releaseRoot, 'server'), { recursive: true });
cpSync(resolve(root, 'dist/site'), resolve(releaseRoot, 'site'), { recursive: true });
writeFileSync(resolve(releaseRoot, 'release.json'), manifestText);

for (const required of ['server/main.mjs', 'server/release.json', 'site/index.html', 'site/version.json', 'site/release.json']) {
  if (!existsSync(resolve(releaseRoot, required))) fail(`Release is incomplete: ${required} is missing.`);
}
const clientVersion = JSON.parse(readFileSync(resolve(releaseRoot, 'site/version.json'), 'utf8'));
if (clientVersion.releaseId !== releaseId || clientVersion.pack?.hash !== packHash || clientVersion.server !== serverUrl) {
  fail('Client version metadata does not match the release manifest.');
}

console.log(`Release ready: ${releaseRoot}`);
console.log(manifestText.trim());

function run(command, args, commandEnv) {
  console.log(`\n==> ${command} ${args.join(' ')}`);
  execFileSync(command, args, { cwd: root, env: commandEnv, stdio: 'inherit' });
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
}

function fnv1a(text, seed) {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function hashPack(document) {
  const text = canonicalJson(document);
  return fnv1a(text, 0x811c9dc5).toString(16).padStart(8, '0') + fnv1a(text, 0x9747b28c).toString(16).padStart(8, '0');
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
