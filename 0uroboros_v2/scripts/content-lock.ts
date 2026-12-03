/**
 * Content lock for content/authored-content.json.
 *   node scripts/content-lock.ts           write content/content-lock.json from the current pack (content:approve)
 *   node scripts/content-lock.ts --check   exit 1 and list changed entries when the pack no longer matches the lock
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildContentLock, describeLockChanges, diffContentLock, serializeContentLock, type ContentLock } from '../packages/content/lock.ts';

const root = resolve(import.meta.dirname, '..');
const contentFile = resolve(root, 'content/authored-content.json');
const lockFile = resolve(root, 'content/content-lock.json');
const document = (JSON.parse(readFileSync(contentFile, 'utf8')) as { document: unknown }).document;

if (process.argv.includes('--check')) {
  if (!existsSync(lockFile)) {
    console.error('content/content-lock.json is missing. Run: npm run content:approve');
    process.exit(1);
  }
  const changes = diffContentLock(JSON.parse(readFileSync(lockFile, 'utf8')) as ContentLock, document);
  if (changes.length) {
    console.error(`Card content changed outside the Content Studio (${changes.length} entries):\n${describeLockChanges(changes)}`);
    console.error('If these changes are intended, run: npm run content:approve');
    process.exit(1);
  }
  console.log('Content lock matches content/authored-content.json.');
} else {
  writeFileSync(lockFile, serializeContentLock(buildContentLock(document)));
  console.log('Wrote content/content-lock.json.');
}
