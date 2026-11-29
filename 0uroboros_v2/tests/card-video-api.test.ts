import { afterEach, describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCardVideoApi } from '../server/cardVideoApi';

/** Minimal ISO BMFF with an `ftyp` box so the upload validator accepts it. */
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31]);
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(cleanup.splice(0).map(fn => fn())); });

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'ouroboros-videos-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'Chaos'), { recursive: true });
  await writeFile(join(root, 'Chaos', 'rezz_blade.mp4'), MP4);
  await writeFile(join(root, 'Chaos', 'rezz_blade_onFX.mp4'), MP4);
  const middleware = createCardVideoApi({ root, maxBytes: 64 });
  async function request(method: string, options: {
    query?: string;
    body?: Buffer;
    type?: string;
    cardName?: string;
    kind?: string;
    remote?: string;
  } = {}) {
    const incoming = Object.assign(Readable.from([options.body ?? Buffer.alloc(0)]), {
      method, url: `/api/card-video${options.query ?? ''}`,
      headers: {
        host: '127.0.0.1:5173',
        ...(options.type ? { 'content-type': options.type } : {}),
        ...(options.cardName ? { 'x-card-name': encodeURIComponent(options.cardName) } : {}),
        ...(options.kind ? { 'x-video-kind': options.kind } : {}),
      },
      socket: { remoteAddress: options.remote ?? '127.0.0.1' },
    }) as unknown as IncomingMessage;
    let status = 200;
    let output = '';
    const response = {
      get statusCode() { return status; }, set statusCode(value: number) { status = value; },
      setHeader() { return this; }, end(value?: string) { output = value ?? ''; return this; },
    } as unknown as ServerResponse;
    await middleware(incoming, response, () => { status = 404; });
    return { status, body: output ? JSON.parse(output) : null };
  }
  return { root, request };
}

describe('local card video API', () => {
  it('finds inspect and effect clips by card name key', async () => {
    const { request } = await setup();
    const { status, body } = await request('GET', { query: '?name=Rezz%20Blade' });
    expect(status).toBe(200);
    expect(body.inspect.path).toBe('/assets/videos/Chaos/rezz_blade.mp4');
    expect(body.effect.path).toBe('/assets/videos/Chaos/rezz_blade_onFX.mp4');
  });

  it('stores uploads under uploads/ named after the card', async () => {
    const { root, request } = await setup();
    const first = await request('POST', {
      body: MP4, type: 'video/mp4', cardName: 'Orobas Fulminate!',
    });
    expect(first.status).toBe(201);
    expect(first.body).toEqual({
      path: '/assets/videos/uploads/orobas-fulminate.mp4',
      folder: 'uploads',
      name: 'orobas-fulminate',
      kind: 'inspect',
    });
    expect(await readFile(join(root, 'uploads/orobas-fulminate.mp4'))).toEqual(MP4);

    const effect = await request('POST', {
      body: MP4, type: 'video/mp4', cardName: 'Orobas Fulminate', kind: 'effect',
    });
    expect(effect.body.path).toBe('/assets/videos/uploads/orobas-fulminate_onFX.mp4');
    expect(effect.body.kind).toBe('effect');

    const status = await request('GET', { query: '?name=Orobas%20Fulminate' });
    expect(status.body.inspect.path).toBe('/assets/videos/uploads/orobas-fulminate.mp4');
    expect(status.body.effect.path).toBe('/assets/videos/uploads/orobas-fulminate_onFX.mp4');
  });

  it('rejects remote requests, wrong types, bad bytes and oversized files', async () => {
    const { request } = await setup();
    expect((await request('GET', { query: '?name=x', remote: '10.0.0.4' })).status).toBe(403);
    expect((await request('POST', { body: MP4, type: 'video/webm', cardName: 'x' })).status).toBe(415);
    expect((await request('POST', { body: Buffer.from('not mp4'), type: 'video/mp4', cardName: 'x' })).status).toBe(400);
    expect((await request('POST', { body: Buffer.concat([MP4, Buffer.alloc(80)]), type: 'video/mp4', cardName: 'x' })).status).toBe(413);
    expect((await request('POST', { body: MP4, type: 'video/mp4' })).status).toBe(400);
    expect((await request('DELETE')).status).toBe(405);
  });
});
