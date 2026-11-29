import { mkdir, open, readdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isLocalRequest } from './contentApi';

export type CardVideoClip = { path: string; folder: string; name: string; kind: 'inspect' | 'effect' };
export type CardVideoApiOptions = { root?: string; urlBase?: string; maxBytes?: number };
type Next = (error?: unknown) => void;

const ON_FX = /_onfx\d*$/i;
const UPLOAD_FOLDER = 'uploads';

function reply(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify(value));
}

/** Same key the game uses to match clips to cards (`rezz_blade`, `Rezz Blade` → `rezzblade`). */
export const videoNameKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Filesystem-safe stem for a new upload. */
function uploadStem(name: string) {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'card-video';
}

function headerValue(header: string | string[] | undefined) {
  const raw = Array.isArray(header) ? header[0] : header ?? '';
  try { return decodeURIComponent(raw); } catch { return raw; }
}

async function readBytes(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error(`Videos must be ${Math.round(maxBytes / 1024 / 1024)} MB or smaller.`), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function isMp4(bytes: Buffer) {
  // ISO BMFF: bytes 4..7 are usually `ftyp`.
  return bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp';
}

async function listClips(root: string, urlBase: string): Promise<CardVideoClip[]> {
  const clips: CardVideoClip[] = [];
  async function walk(directory: string) {
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'Board') continue;
        await walk(full);
        continue;
      }
      if (!entry.isFile() || !/\.mp4$/i.test(entry.name)) continue;
      const rel = relative(root, full).split(sep).join('/');
      const stem = entry.name.replace(/\.mp4$/i, '');
      const kind = ON_FX.test(stem) ? 'effect' as const : 'inspect' as const;
      const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
      clips.push({ path: `${urlBase}/${rel}`, folder, name: stem, kind });
    }
  }
  await walk(root);
  return clips;
}

function matchClips(clips: readonly CardVideoClip[], keys: readonly string[]) {
  const keySet = new Set(keys.filter(Boolean));
  let inspect: CardVideoClip | null = null;
  let effect: CardVideoClip | null = null;
  for (const clip of clips) {
    const key = videoNameKey(clip.name.replace(ON_FX, ''));
    if (!keySet.has(key)) continue;
    if (clip.kind === 'inspect') inspect = clip;
    else effect = clip;
  }
  return { inspect, effect };
}

/** Local-only Vite middleware for card video status and uploads into `assets/videos/uploads`. */
export function createCardVideoApi(options: CardVideoApiOptions = {}) {
  const root = options.root ?? resolve(process.cwd(), 'assets/videos');
  const urlBase = options.urlBase ?? '/assets/videos';
  const maxBytes = options.maxBytes ?? 80 * 1024 * 1024;
  return async (request: IncomingMessage, response: ServerResponse, next: Next) => {
    const url = new URL(request.url ?? '/', 'http://local');
    if (url.pathname !== '/api/card-video') return next();
    if (!isLocalRequest(request)) { reply(response, 403, { error: 'Card video API is available only from this local app.' }); return; }

    if (request.method === 'GET') {
      try {
        const name = url.searchParams.get('name') ?? '';
        const definitionId = url.searchParams.get('definitionId') ?? '';
        const keys = [videoNameKey(name), videoNameKey(definitionId)].filter(Boolean);
        if (!keys.length) { reply(response, 400, { error: 'Provide a card name.' }); return; }
        const clips = await listClips(root, urlBase);
        reply(response, 200, matchClips(clips, keys));
      } catch (error) {
        reply(response, 500, { error: error instanceof Error ? error.message : 'Unable to look up card video.' });
      }
      return;
    }

    if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); reply(response, 405, { error: 'Method not allowed.' }); return; }

    const type = String(request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (type !== 'video/mp4' && type !== 'application/mp4') {
      reply(response, 415, { error: 'Upload an MP4 video.' });
      return;
    }
    const cardName = headerValue(request.headers['x-card-name']).trim();
    if (!cardName) { reply(response, 400, { error: 'X-Card-Name is required so the clip can be matched to this card.' }); return; }
    const kindRaw = headerValue(request.headers['x-video-kind']).trim().toLowerCase();
    const kind = kindRaw === 'effect' ? 'effect' as const : 'inspect' as const;

    let bytes: Buffer;
    try { bytes = await readBytes(request, maxBytes); }
    catch (error) { reply(response, (error as { status?: number }).status ?? 400, { error: error instanceof Error ? error.message : 'Invalid upload.' }); return; }
    if (!bytes.length || !isMp4(bytes)) { reply(response, 400, { error: 'The file content does not look like an MP4.' }); return; }

    try {
      const directory = join(root, UPLOAD_FOLDER);
      await mkdir(directory, { recursive: true });
      const stem = `${uploadStem(cardName)}${kind === 'effect' ? '_onFX' : ''}`;
      const fileName = `${stem}.mp4`;
      const full = join(directory, fileName);
      // Replace this card's previous upload of the same kind so re-uploads stay 1:1 with the card.
      const handle = await open(full, 'w', 0o644);
      try { await handle.writeFile(bytes); } finally { await handle.close(); }
      const clip: CardVideoClip = {
        path: `${urlBase}/${UPLOAD_FOLDER}/${fileName}`,
        folder: UPLOAD_FOLDER,
        name: stem,
        kind,
      };
      reply(response, 201, clip);
    } catch (error) {
      reply(response, 500, { error: error instanceof Error ? error.message : 'Unable to save the video.' });
    }
  };
}
