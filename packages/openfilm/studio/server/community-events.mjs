// @ts-check
/** A single optional announcement per Studio run. Never use saved news, a mirror, or an account request. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { communityEvent } from '../../src/community-event.mjs';
import { sharedHome } from '../../src/locations.mjs';
import { communityService } from './community-index.mjs';
import { imageSize } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

/** @typedef {import('../../src/community-event.mjs').CommunityEvent} EventCard */
const SITE = 'https://openfilm.dev';
const INDEX = SITE + '/v1/community/index';
const FRESH = 60_000;
const official = () => communityService() === SITE && (!process.env.OPENFILM_EXAMPLES_INDEX || process.env.OPENFILM_EXAMPLES_INDEX === 'openfilm');

/** imageSize also recognizes GIF and inline SVG. Only allow the raster format named by the asset.
 * @param {Buffer} bytes @param {string} url */
function raster(bytes, url) {
  if (bytes.length < 32) return false;
  if (url.endsWith('.png')) return bytes.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452';
  if (url.endsWith('.webp')) return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) === bytes.length - 8 &&
    ['WEBPVP8 ', 'WEBPVP8L', 'WEBPVP8X'].includes(bytes.toString('latin1', 8, 16));
  return /\.jpe?g$/.test(url) && bytes.readUIntBE(0, 3) === 0xffd8ff && bytes.readUInt16BE(bytes.length - 2) === 0xffd9 &&
    !/<svg\b/i.test(bytes.toString('latin1', 0, 4096));
}

/** @param {typeof fetch} get @param {string} url @param {number} limit
 * @param {boolean} [moves] it may be answered from another address: only for bytes the caller knows by their sum */
export async function download(get, url, limit, moves = false) {
  const response = await get(url, {
    redirect: moves ? 'follow' : 'error', credentials: 'omit', signal: AbortSignal.timeout(10_000),
    cache: 'no-store', headers: { 'cache-control': 'no-cache' },
  });
  const body = response.body;
  if (!body) return null;
  if (response.status !== 200 || (!moves && (response.redirected || (response.url && response.url !== url))) ||
      response.headers.get('x-openfilm-edge') === 'stale' || Number(response.headers.get('content-length')) > limit) {
    await body.cancel();
    return null;
  }
  const reader = body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.length;
    if (size > limit) { await reader.cancel(); return null; }
    parts.push(next.value);
  }
  return Buffer.concat(parts);
}

/** @param {{get?: typeof fetch, home?: string, busy?: () => boolean, now?: () => number}} [options] */
export function desktopEvents({ get = serviceFetch, home = sharedHome(), busy = () => false, now = Date.now } = {}) {
  const dir = join(home, 'event-notices');
  const file = (/** @type {EventCard} */ card) => join(dir, card.id + '.seen');
  const today = () => new Date(now()).toISOString().slice(0, 10);
  /** @type {EventCard | null} */
  let shown = null;
  /** @type {EventCard[]} */
  let available = [];
  let checked = -Infinity;
  let revision = 0;
  let address = INDEX;
  /** @type {Promise<void> | null} */
  let asking = null;

  /** A live update supersedes even a request in flight. Use the versioned public URL to skip the edge's old copy.
   * @param {string | null} [tag] */
  function invalidate(tag) {
    revision++;
    address = tag && tag.length <= 128 ? INDEX + '?v=' + encodeURIComponent(tag) : INDEX;
    checked = -Infinity;
    available = [];
    asking = null;
  }
  /** @returns {Promise<EventCard[]>} */
  async function check() {
    const bytes = await download(get, address, 8 * 1024 * 1024);
    const index = bytes && JSON.parse(bytes.toString('utf8'));
    if (index?.version !== 1 || !Array.isArray(index.news)) return [];
    const cards = [];
    const day = today();
    for (const item of index.news) {
      const card = communityEvent(item, day);
      if (card && (shown ? shown.id === card.id : !existsSync(file(card)))) cards.push(card);
      if (cards.length >= 20) break;
    }
    return cards.sort((a, b) => Number(b.popup === 'modal') - Number(a.popup === 'modal') || b.from.localeCompare(a.from));
  }
  const fresh = () => now() >= checked && now() - checked < FRESH;
  async function refresh() {
    if (fresh()) return;
    const stamp = revision;
    asking ??= check().catch(() => []).then(cards => {
      if (stamp !== revision) return;
      available = cards;
      address = INDEX;
      checked = now();
      asking = null;
    });
    await asking;
  }
  async function list() {
    if (shown || busy() || !official()) return [];
    const stamp = revision;
    await refresh();
    return stamp !== revision || shown || busy() || !official() ? [] : available.filter(card => card.from <= today() && card.until >= today() && !existsSync(file(card)));
  }
  /** The very same public card must still be live. A withdrawn or edited event closes without offering another.
   * @param {string} id */
  async function active(id) {
    if (!shown || shown.id !== id || !official() || busy()) return false;
    await refresh();
    return fresh() && shown.from <= today() && shown.until >= today() &&
      available.some(row => row.id === id && JSON.stringify(row) === JSON.stringify(shown));
  }
  /** Only an id just offered to the window can win. The exclusive create also covers another app process.
   * @param {string} id */
  function claim(id) {
    if (shown || busy() || !official() || !fresh()) return false;
    const card = available.find(row => row.id === id);
    if (!card || card.from > today() || card.until < today()) return false;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(card), '', { flag: 'wx', mode: 0o600 });
      shown = card;
      return true;
    } catch { return false; }
  }
  /** Only the chosen event's fixed public asset may be requested. Never put a remote URL into the page.
   * @param {string} id */
  async function picture(id) {
    if (!shown?.image || !await active(id)) return null;
    const stamp = revision;
    const bytes = await download(get, shown.image, 4 * 1024 * 1024);
    if (stamp !== revision || !bytes || !raster(bytes, shown.image)) return null;
    const size = imageSize(bytes);
    if (!size || size.w <= 0 || size.h <= 0 || size.w * size.h > 16_000_000) return null;
    return bytes;
  }
  return { list, claim, active, invalidate, picture };
}
