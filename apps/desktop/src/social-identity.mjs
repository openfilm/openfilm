/**
 * One-shot OAuth profile lookup for Creator Studio. No API publishing, no token store and
 * no assumption about who is signed in to a separate upload window. Only the main process
 * reads the operator's client registrations. See docs/design/social-account-oauth.zh-CN.md.
 */
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { lstat, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { channelPage, publicChannel } from './youtube-channel.mjs';
import { iconSize, isLocalHost } from './browser-policy.mjs';
import { SIGNED_IN_ELSEWHERE as back } from './i18n/social-identity.mjs';

const hash = (value, encoding = 'hex') => createHash('sha256').update(value).digest(encoding);
const unavailable = { status: 'unavailable' };
const cancelled = { status: 'cancelled' };
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,256}$/.test(value);
const clean = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 80).toWellFormed() : '';

async function registrations(dataDir) {
  const clients = new Map();
  try {
    const file = join(dataDir, 'creator-studio', 'oauth.json');
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 16384) return clients;
    const { youtube, x, tiktok } = JSON.parse(await readFile(file, 'utf8'));
    if (validId(youtube?.client_id) && youtube.client_id.endsWith('.apps.googleusercontent.com') &&
        (!youtube.client_secret || validId(youtube.client_secret))) {
      clients.set('youtube', {
        id: youtube.client_id, secret: youtube.client_secret, scope: 'https://www.googleapis.com/auth/youtube.readonly',
        auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
      });
    }
    if (validId(x?.client_id) && Number.isInteger(x.port) && x.port >= 1024 && x.port <= 65535) {
      clients.set('x', {
        id: x.client_id, scope: 'tweet.read users.read', port: x.port,
        auth: 'https://x.com/i/oauth2/authorize', token: 'https://api.x.com/2/oauth2/token',
      });
    }
    // TikTok requires a confidential server to exchange the grant. Only this operator-set
    // origin may receive it. The renderer cannot override the URL, client, scope or callback.
    if (validId(tiktok?.client_key) && typeof tiktok.profile_origin === 'string') {
      const url = new URL(tiktok.profile_origin);
      if (url.protocol === 'https:' && tiktok.profile_origin === url.origin && !url.port && !isLocalHost(url.hostname)) {
        clients.set('tiktok', {
          id: tiktok.client_key, scope: 'user.info.basic', auth: 'https://www.tiktok.com/v2/auth/authorize/',
          exchange: url.origin + '/openfilm/tiktok/profile',
        });
      }
    }
  } catch { /* No implicit credentials. Unconfigured providers use the existing local flow. */ }
  return clients;
}

async function request(fetch, url, options, limit = 256 * 1024) {
  const response = await fetch(url, { ...options, redirect: 'error', credentials: 'omit', cache: 'no-store',
    signal: AbortSignal.any([options.signal, AbortSignal.timeout(12000)]) });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Identity request failed');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('Identity response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Never forward a remote image URL into a Studio tab or send OAuth credentials to a CDN.
const images = {
  youtube: /^(?:yt3\.(?:ggpht|googleusercontent)\.com|lh[0-9]+\.googleusercontent\.com)$/,
  x: /^pbs\.twimg\.com$/,
  tiktok: /^(?:[a-z0-9-]+\.)+(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv)\.com$/,
};
async function avatar({ nativeImage, fetch, signal, platform }, address) {
  try {
    if (typeof address !== 'string' || address.length > 4096) return;
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !images[platform].test(url.hostname)) return;
    const bytes = await request(fetch, url.href, { signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) }, 512 * 1024);
    const size = iconSize(bytes);
    if (!size || size > 1024 || !(bytes[0] === 0x89 || bytes[0] === 0xff || bytes[0] === 0x52)) return;
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return;
    const jpeg = image.resize({ width: 80, height: 80, quality: 'best' }).toJPEG(84);
    if (jpeg.length && jpeg.length <= 16384) return 'data:image/jpeg;base64,' + jpeg.toString('base64');
  } catch { /* An unavailable avatar does not invalidate the account. */ }
}

async function identities(context, grant) {
  const { platform, client, signal, fetch } = context;
  const json = async (url, options) => JSON.parse((await request(fetch, url, { ...options, signal })).toString('utf8'));
  const post = (url, args) => json(url, { method: 'POST', body: new URLSearchParams(args) });
  const records = [];
  if (platform === 'tiktok') {
    const user = await post(client.exchange, { ...grant, client_key: client.id });
    records.push([user.open_id, user.display_name, '', user.avatar_url]);
  } else {
    const params = { ...grant, client_id: client.id, grant_type: 'authorization_code' };
    if (client.secret) params.client_secret = client.secret;
    const token = await post(client.token, params);
    if (typeof token.access_token !== 'string' || !token.access_token || token.error) throw new Error('Authorization failed');
    const headers = { Authorization: 'Bearer ' + token.access_token };
    if (platform === 'youtube') {
      const url = new URL('https://www.googleapis.com/youtube/v3/channels');
      url.search = new URLSearchParams({ mine: 'true', part: 'snippet', maxResults: '50',
        fields: 'nextPageToken,items(id,snippet(title,customUrl,thumbnails/default/url))' });
      for (let page = 0; page < 4; page++) {
        const result = await json(url.href, { headers });
        for (const ch of result.items ?? []) {
          if (!/^UC[\w-]{22}$/.test(ch?.id)) continue;
          const { title, customUrl, thumbnails } = ch.snippet ?? {};
          records.push([ch.id, title, customUrl?.startsWith('@') ? customUrl : '', thumbnails?.default?.url]);
        }
        if (!result.nextPageToken) break;
        url.searchParams.set('pageToken', result.nextPageToken);
      }
    } else {
      const { data } = await json('https://api.x.com/2/users/me?user.fields=profile_image_url', { headers });
      if (/^\d{1,24}$/.test(data?.id)) records.push([data.id, data.name, data.username, data.profile_image_url]);
    }
  }
  const seen = new Set();
  const profiles = [];
  for (const [id, name, handle, image] of records) {
    if (!validId(id) || seen.has(id)) continue;
    const label = clean(name);
    const username = clean(handle).replace(/^@/, '');
    if (!label && !username) continue;
    const subject = hash(JSON.stringify([platform, client.id, id]));
    profiles.push({ subject, ...(label && { name: label }), ...(username && { handle: username }) });
    seen.add(id);
    signal.throwIfAborted();
    // Fetch only a bounded number of thumbnails; every choice still has its label.
    if (profiles.length <= 12) profiles.at(-1).image = image;
  }
  await Promise.all(profiles.map(async p => {
    const data = await avatar(context, p.image);
    delete p.image;
    if (data) p.avatar = data;
  }));
  signal.throwIfAborted();
  return profiles.length ? { status: 'connected', profiles } : unavailable;
}

async function authorize(context) {
  const { client, platform, signal, shell, language } = context;
  const state = randomBytes(32).toString('hex');
  const verifier = randomBytes(48).toString('base64url');
  const path = platform === 'youtube' ? '/' : '/callback/';
  const callback = Promise.withResolvers();
  let received = false;
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Connection', 'close');
    const bad = () => res.writeHead(400).end();
    if (received || req.method !== 'GET' || !req.url.startsWith(path + '?') || req.headers.host !== host) return bad();
    const query = new URLSearchParams(req.url.slice(path.length + 1));
    if (query.getAll('state').length !== 1 || query.get('state') !== state) return bad();
    const [code, error] = [query.get('code'), query.get('error')];
    if (query.getAll('code').length + query.getAll('error').length !== 1 || !(code || error)) return bad();
    received = true;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(back[language()] ?? back.en, () => callback.resolve({ code, error }));
  });
  let host;
  const stop = () => callback.resolve({});
  signal.addEventListener('abort', stop, { once: true });
  let redirect;
  let result;
  try {
    signal.throwIfAborted();
    server.listen({ host: '127.0.0.1', port: client.port ?? 0, signal });
    await once(server, 'listening', { signal });
    host = '127.0.0.1:' + server.address().port;
    redirect = 'http://' + host + path;
    const auth = new URL(client.auth);
    auth.search = new URLSearchParams({
      [platform === 'tiktok' ? 'client_key' : 'client_id']: client.id,
      redirect_uri: redirect, response_type: 'code', scope: client.scope, state, code_challenge_method: 'S256',
      code_challenge: hash(verifier, platform === 'tiktok' ? 'hex' : 'base64url'),
      ...(platform === 'youtube' && { prompt: 'select_account', access_type: 'online' }),
    });
    signal.throwIfAborted();
    void Promise.resolve(shell.openExternal(auth.href)).catch(() => callback.resolve({ error: 'open' }));
    result = await callback.promise;
  } finally {
    signal.removeEventListener('abort', stop);
    server.close();
    server.closeAllConnections();
  }
  signal.throwIfAborted();
  if (result.error === 'access_denied') return cancelled;
  if (!result.code) return { status: 'failed' };
  return identities(context, { code: result.code, redirect_uri: redirect, code_verifier: verifier });
}

export function registerSocialIdentityIpc({ ipcMain, fromPage, dataDir, shell, nativeImage, fetch = globalThis.fetch,
  language = () => 'en', timeout = 180000 }) {
  const clients = registrations(dataDir);
  const active = new Map();
  ipcMain.handle('desktop:social:identity', async (event, args) => {
    if (!fromPage(event) || !args || typeof args !== 'object') return unavailable;
    const { owner, requestId, op, platform } = args;
    if (op === 'providers') return { platforms: [...(await clients).keys()] };
    if (typeof owner !== 'string' || !owner || owner.length > 1024 ||
        typeof requestId !== 'string' || !/^[\w-]{1,96}$/.test(requestId)) return unavailable;
    const sender = event.sender;
    const previous = active.get(sender);
    if (op === 'cancel') {
      if (previous?.owner === owner && previous.requestId === requestId) previous.cancel();
      return cancelled;
    }
    const preview = op === 'channel' && platform === 'youtube' && channelPage(args.link);
    if ((op !== 'authorize' && !preview) || previous) return unavailable;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
    active.set(sender, { owner, requestId, cancel });
    sender.once('destroyed', cancel);
    sender.once('render-process-gone', cancel);
    sender.once('did-navigate', cancel);
    try {
      if (preview) {
        const data = await publicChannel(fetch, preview, signal);
        const name = clean(data?.name);
        if (!name) return unavailable;
        const image = await avatar({ nativeImage, fetch, signal, platform }, data.image);
        signal.throwIfAborted();
        return { status: 'preview', profile: { name, ...(preview.handle && { handle: preview.handle }),
          ...(image && { avatar: image }) } };
      }
      const client = (await clients).get(platform);
      if (!client) return unavailable;
      return await authorize({ platform, client, shell, nativeImage, fetch, signal, language });
    } catch {
      return controller.signal.aborted ? cancelled : { status: 'failed' };
    } finally {
      active.delete(sender);
      sender.off('destroyed', cancel);
      sender.off('render-process-gone', cancel);
      sender.off('did-navigate', cancel);
    }
  });
}
