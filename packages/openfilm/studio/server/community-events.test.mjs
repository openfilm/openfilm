import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { communityEvent } from '../../src/community-event.mjs';
import { readNews } from './examples.mjs';
import { desktopEvents } from './community-events.mjs';

const day = '2026-12-21';
const last = Date.parse(day + 'T23:59:59.999Z');
const event = {
  id: '2026-12-21-after-sunset', from: day, until: day, popup: 'modal',
  title: { en: 'After sunset', es: 'Al atardecer' }, text: { en: 'Make a short film.' },
  image: 'https://openfilm.dev/assets/media/event/film.a1234bcdef.png', link: 'openfilm://community/examples',
};
const corner = { ...event, id: '2026-12-21-corner', popup: 'corner' };
const index = { version: 1, news: [corner, event] };

function isolated(t) {
  const home = mkdtempSync(join(tmpdir(), 'of-events-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const key of ['OPENFILM_COMMUNITY_URL', 'OPENFILM_API_URL', 'OPENFILM_EXAMPLES_INDEX']) {
    const old = process.env[key];
    delete process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  return { home, now: () => last, get: async () => Response.json(index) };
}

test('event cards are explicit, plain, public and active to the end of their last UTC day', () => {
  assert.deepEqual(communityEvent({ ...event, html: 'ignored' }, day), event);
  assert.deepEqual(communityEvent(corner, day), corner);
  const basic = { ...event, image: undefined, text: undefined, link: undefined };
  assert.deepEqual(communityEvent(basic, day), { ...basic, image: null, text: {}, link: null });
  assert.equal(communityEvent(event, '2026-12-20'), null);
  assert.equal(communityEvent(event, '2026-12-22'), null);
  for (const bad of [
    { popup: undefined }, { popup: 'window' }, { id: '../test' }, { id: day + '-a'.repeat(60) },
    { from: '2026-02-30' }, { until: undefined }, { until: '2026-12-33' },
    { title: { en: ' ' } }, { title: { en: 'a'.repeat(61) } }, { text: { en: '<script>' } },
    { title: { en: 'x\u202ehidden' } }, { title: { en: 'a\nb' } }, { text: { zh: 'b' } },
    { link: 'openfilm://community/publish' }, { link: 'https://openfilm.dev/account' },
    { link: 'https://openfilm.dev/docs/?next=other' }, { link: 'https://openfilm.dev@other.example/docs/' },
    { image: event.image + '?track=1' }, { image: event.image.replace('png', 'svg') },
    { image: event.image.replace('event', '..') }, { image: event.image.replace('dev', 'dev.example') },
  ]) assert.equal(communityEvent({ ...event, ...bad }, day), null, JSON.stringify(bad));
});

test('inbox keeps active events, even below future cards, without loading remote posters', () => {
  const later = { ...event, from: '2026-12-22', until: '2027-01-03' };
  const news = [...Array(26).fill(later), { ...event, popup: 'wrong' }, event];
  assert.deepEqual(readNews({ news }, day), [{ ...event, image: null }]);
  assert.deepEqual(readNews({ news }, '2026-12-20'), []);
  assert.deepEqual(readNews({ news: [{ ...event, popup: undefined }] }, day), [{ ...event }].map(({ popup, ...n }) => n));
});

test('public requests omit credentials, ignore custom sources and reject old, redirected, failed and large responses', async t => {
  const options = isolated(t);
  let attempts = 0;
  const service = desktopEvents({ ...options, get: async (url, init) => {
    attempts++;
    assert.equal(url, 'https://openfilm.dev/v1/community/index');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(Object.keys(init.headers), ['cache-control']);
    return Response.json({ version: 1, news: [...Array(40).fill({}), event] });
  } });
  for (const name of ['OPENFILM_COMMUNITY_URL', 'OPENFILM_API_URL', 'OPENFILM_EXAMPLES_INDEX']) {
    process.env[name] = 'https://elsewhere.example';
    assert.deepEqual(await service.list(), []);
    delete process.env[name];
  }
  assert.equal(attempts, 0);
  assert.deepEqual(await service.list(), [event]);
  assert.equal(attempts, 1);
  for (const get of [
    async () => { throw new Error('offline'); },
    async () => Response.json(index, { headers: { 'x-openfilm-edge': 'stale' } }),
    async () => Response.json(index, { headers: { 'content-length': '99999999' } }),
    async () => Response.json(index, { status: 302 }),
    async () => Response.json({ ...index, version: 2 }),
  ]) assert.deepEqual(await desktopEvents({ ...options, get }).list(), []);
});

test('only a recent offer may be claimed once across windows, restarts and account changes', async t => {
  const options = isolated(t);
  let busy = true;
  const one = desktopEvents({ ...options, busy: () => busy });
  const two = desktopEvents(options);
  assert.deepEqual(await one.list(), []);
  busy = false;
  assert.equal(one.claim(event.id), false);
  const offers = await Promise.all([one.list(), two.list()]);
  for (const offer of offers) assert.deepEqual(offer, [event, corner]);
  busy = true;
  assert.equal(one.claim(event.id), false);
  busy = false;
  assert.equal(one.claim('../outside'), false);
  assert.equal(one.claim(day + '-invented'), false);
  assert.equal(existsSync(join(options.home, 'event-notices')), false);
  assert.equal(one.claim(event.id), true);
  assert.equal(two.claim(event.id), false);
  assert.equal(one.claim(corner.id), false);
  assert.deepEqual(await one.list(), []);
  assert.deepEqual(readdirSync(join(options.home, 'event-notices')), [event.id + '.seen']);
  const next = desktopEvents(options);
  assert.deepEqual(await next.list(), [corner]);
  assert.equal(next.claim(corner.id), true);
  assert.deepEqual(await desktopEvents(options).list(), []);
});

test('withdrawn or expired events cannot be claimed from a stale list', async t => {
  const options = isolated(t);
  let time = last - 120_000;
  const service = desktopEvents({ ...options, now: () => time });
  assert.equal((await service.list()).length, 2);
  time = last;
  assert.equal(service.claim(event.id), false);
  assert.equal((await service.list()).length, 2);
  time++;
  assert.equal(service.claim(event.id), false);
  assert.deepEqual(await service.list(), []);
});

test('a live update supersedes an in-flight offer, even after an empty list, and withdraws the visible card', async t => {
  const options = isolated(t);
  let release;
  const old = new Promise(resolve => { release = () => resolve(Response.json(index)); });
  let published = false;
  const urls = [];
  const service = desktopEvents({ ...options, get: async url => {
    urls.push(url);
    if (urls.length === 1) return old;
    return Response.json({ version: 1, news: published ? [event] : [] });
  } });
  const stale = service.list();
  service.invalidate('"rev-2"');
  assert.deepEqual(await service.list(), []);
  assert.equal(urls[1], 'https://openfilm.dev/v1/community/index?v=%22rev-2%22');
  release();
  assert.deepEqual(await stale, []);
  assert.equal(service.claim(event.id), false);
  published = true;
  service.invalidate();
  assert.deepEqual(await service.list(), [event]);
  service.invalidate();
  assert.equal(service.claim(event.id), false);
  assert.deepEqual(await service.list(), [event]);
  assert.equal(service.claim(event.id), true);
  assert.equal(await service.active(corner.id), false);
  assert.equal(await service.active(event.id), true);
  published = false;
  service.invalidate();
  assert.equal(await service.active(event.id), false);
  assert.equal(await service.picture(event.id), null);
  assert.deepEqual(await service.list(), []);
});

test('a visible card is checked against fresh public data even when a live update was missed', async t => {
  const options = isolated(t);
  let time = last - 60_000;
  const service = desktopEvents({ ...options, now: () => time, get: async () => Response.json(time === last ? { version: 1, news: [corner] } : index) });
  await service.list();
  assert.ok(service.claim(event.id));
  assert.equal(await service.active(event.id), true);
  time = last;
  assert.equal(await service.active(event.id), false);
});

test('only the selected artwork is fetched without credentials, with bounded size and raster dimensions', async t => {
  const options = isolated(t);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  let asset = png;
  const requests = [];
  const service = desktopEvents({ ...options, get: async (url, init) => {
    requests.push(url);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    return url === event.image ? new Response(asset) : Response.json(index);
  } });
  await service.list();
  assert.equal(await service.picture(event.id), null);
  assert.ok(service.claim(event.id));
  assert.equal(await service.picture(corner.id), null);
  assert.deepEqual(await service.picture(event.id), png);
  assert.deepEqual(requests, ['https://openfilm.dev/v1/community/index', event.image]);
  for (const text of [
    '<svg width="32" height="32"></svg>',
    '<!doctype html><html><body><svg viewBox="0 0 32 32"></svg></body></html>',
    'GIF89a\u0001\0\u0001\0' + ' '.repeat(32),
  ]) {
    asset = Buffer.from(text);
    assert.equal(await service.picture(event.id), null);
  }
  for (const ext of ['jpg', 'jpeg', 'webp']) {
    const other = { ...event, id: event.id + '-' + ext, image: event.image.replace('png', ext) };
    const mismatched = desktopEvents({ ...options, get: async url => url === other.image ? new Response(png) : Response.json({ version: 1, news: [other] }) });
    await mismatched.list();
    assert.ok(mismatched.claim(other.id));
    assert.equal(await mismatched.picture(other.id), null);
  }
  asset = Buffer.alloc(4 * 1024 * 1024 + 1);
  assert.equal(await service.picture(event.id), null);
  asset = Buffer.from(png);
  asset.writeUInt32BE(99999999, 16);
  assert.equal(await service.picture(event.id), null);
});
