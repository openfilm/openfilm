/** Account data has its own renderer origin. Studio (including plugin code), agents and
 * workbenches never get the account token or an IPC method that can use it. */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { paintPage } from './page-presentation.mjs';

const random = () => randomBytes(32).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest();
const version = 'summary-v1';
const views = new Set(['summary', 'usage', 'previous']);
const websitePages = new Set(['overview', 'usage', 'account', 'invoices', 'billing']);
const categories = ['video', 'image', 'audio', 'agent', 'other'];
const lotKinds = new Set(['plan', 'pack', 'permanent']);
const planSteps = { Free: 1, Starter: 1, Creator: 3, Studio: 4 };
const denied = { error: 'locked' };
const unavailable = { error: 'unavailable' };
const site = 'https://openfilm.dev';
const base = site + '/api/desktop/account';

const isDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

// What the balance is made of and when each part runs out. An older service does not say,
// and a part this version does not know leaves the whole list out, never the balance.
function visibleLots(lots) {
  if (!Array.isArray(lots) || lots.length > 1000 || !lots.every(lot => lotKinds.has(lot?.kind) &&
      Number.isFinite(lot.credits) && lot.credits > 0 &&
      (lot.kind === 'permanent' ? lot.expiresAt === null : isDate(lot.expiresAt)))) return null;
  return lots.map(({ kind, credits, expiresAt }) => ({ kind, credits, expiresAt }));
}

// Never forward the whole service response. A new server field must not silently
// expand what the account document can read.
function visibleData(view, body) {
  if (body?.view !== view) return null;
  if (view === 'summary') {
    const { plan, step, annual, balance, allowance, renewsAt } = body;
    // The service confirms the current level and annual entitlement. A monthly
    // credit refresh, pack or large balance says nothing about either of them.
    if (typeof plan !== 'string' || !Object.hasOwn(planSteps, plan) ||
        !Number.isInteger(step) || step < 1 || step > planSteps[plan] ||
        typeof annual !== 'boolean' || (annual && plan === 'Free')) return null;
    if (balance === null ? allowance !== null || renewsAt !== null : !Number.isFinite(balance)) return null;
    if (!(allowance === null || Number.isFinite(allowance)) ||
        !(renewsAt === null || isDate(renewsAt))) return null;
    const lots = balance === null ? null : visibleLots(body.lots);
    return { view, plan, step, annual, balance, allowance, renewsAt, ...(lots ? { lots } : {}) };
  }
  const { month, daily, breakdown } = body;
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      !Array.isArray(daily) || !daily.length || daily.length > 31 || !daily.every(Number.isFinite) ||
      !categories.every(name => Number.isFinite(breakdown?.[name]))) return null;
  return { view, month, daily, breakdown: Object.fromEntries(categories.map(name => [name, breakdown[name]])) };
}

function identity(account) {
  if (account?.baseUrl !== site + '/v1/agent' || !account.email || account.signingIn) return null;
  // Only the private Studio channel supplies this local id. The overview never needs a generation key.
  if (account.overview === true) {
    return account.connection === null && typeof account.accountId === 'string' && /^[0-9a-f]{16}$/.test(account.accountId)
      ? account.accountId : null;
  }
  if (!account.key || account.connection?.status !== 200) return null;
  return digest('account\n' + account.key).toString('hex').slice(0, 16);
}

const reconnect = { error: 'reconnect' };
const changed = { error: 'changed' };
const websiteOnly = { error: 'websiteOnly' };
const lifetime = 30_000;
const kept = 86_400_000;

// Only filtered results live here, in the main process: no disk or renderer storage. For 30 s
// (the server's revocation check interval) one is the answer. After that it is still what the
// page opens with, `stale`, while the page asks again: nobody waits for a balance they saw a
// minute ago. A revoked, changed, locked or signed-out account drops it at once; a network that
// fails does not, and the page says from when it is.
export function createAccountView({ readAccount, openExternal, fetchImpl = fetch, now = Date.now }) {
  let current = null;
  let credential;
  let revision = 0;
  let validated = -Infinity;
  let viewed = -Infinity;
  let controller = new AbortController();
  const cached = new Map();
  const pending = new Map();
  const listeners = new Set();
  function forget(action) {
    clearTimeout(cached.get(action)?.timer);
    cached.delete(action);
  }
  function reset(reason) {
    revision++;
    current = null;
    credential = undefined;
    validated = viewed = -Infinity;
    controller.abort();
    controller = new AbortController();
    pending.clear();
    for (const action of cached.keys()) forget(action);
    for (const listener of listeners) listener(reason);
  }
  function observe(account) {
    // Transient model catalog failures say nothing about the independent account service.
    if (!account?.overview && account?.key && account.email && !account.signingIn &&
        account.baseUrl === site + '/v1/agent' && account.connection?.status !== 200 &&
        ![401, 403].includes(account.connection?.status) &&
        digest('account\n' + account.key).toString('hex').slice(0, 16) === current) return account;
    const id = identity(account);
    // Drop a changed identity without binding the next session to a rejected read.
    if (current && current !== id) reset();
    else current = id;
    return account;
  }
  async function local() {
    const stamp = revision;
    const account = await readAccount();
    if (stamp !== revision) return null;
    observe(account);
    if (!current || stamp !== revision) return null;
    const token = account.accountToken;
    const fingerprint = typeof token === 'string' && /^ofview_[\w-]{43}$/.test(token)
      ? digest(token).toString('hex') : null;
    if (credential !== undefined && (fingerprint !== credential || account.canKeepView === false)) {
      reset();
      return null;
    }
    if (account.canKeepView === false) return { error: 'storage' };
    credential = fingerprint;
    return { id: current, token: fingerprint ? token : null };
  }
  function recent(at, ttl = lifetime) {
    const age = now() - at;
    return age >= 0 && age < ttl;
  }
  // Its 30 s, and the UTC day it was counted on.
  function fresh(entry) {
    return recent(entry.at, entry.ttl) &&
      new Date(entry.at).toISOString().slice(0, 10) === new Date(now()).toISOString().slice(0, 10);
  }
  async function fetchView(action, token, stamp, prefetch) {
    const probe = action === 'support';
    const check = action === 'check';
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(probe ? 3500 : check ? 5000 : 9000)]);
    const options = { redirect: 'error', cache: 'no-store', credentials: 'omit', signal };
    const response = probe
      ? await fetchImpl(base + '/authorize', options)
      : await fetchImpl(check ? base : base + '?view=' + action, {
        ...options, method: check ? 'HEAD' : 'GET',
        headers: { authorization: 'Bearer ' + token, 'x-openfilm-desktop': version,
          ...(prefetch && !check ? { 'x-openfilm-prefetch': '1' } : {}) },
      });
    if (stamp !== revision) return changed;
    if (probe) {
      if (response.status === 204 && response.headers.get('x-openfilm-desktop') === version) return reconnect;
      return response.ok || [404, 405, 410].includes(response.status) ? websiteOnly : unavailable;
    }
    if (response.status === 401 || response.status === 403) {
      reset('reconnect');
      return reconnect;
    }
    if ([404, 405, 410].includes(response.status)) return websiteOnly;
    if (response.status !== (check ? 204 : 200)) return unavailable;
    const data = check ? null : visibleData(action, await response.json());
    if (!check && !data) return unavailable;
    if (stamp !== revision) return changed;
    validated = now();
    if (!check && !prefetch) viewed = validated;
    return check ? { ok: true } : { data };
  }
  function obtain(action, token, reuse, prefetch = false) {
    // Both sections of an old login use a single anonymous capability probe.
    if (!token) action = 'support';
    if (action === 'check') {
      // A background read must never extend the 90-day idle lease. When the
      // panel actually stays open, use its first check for a foreground read.
      if (!prefetch && validated !== -Infinity && !recent(viewed, 86_400_000)) {
        return Promise.resolve(obtain('summary', token, false)).then(result => (result.data ? { ok: true } : result));
      }
      if (recent(validated)) return { ok: true };
    }
    const entry = cached.get(action);
    if (reuse && entry && fresh(entry)) return entry;
    if (pending.has(action)) return pending.get(action);
    if (action === 'support') forget(action);
    const stamp = revision;
    const request = fetchView(action, token, stamp, prefetch).catch(() => unavailable).then(result => {
      if (stamp !== revision) return result === reconnect ? reconnect : changed;
      pending.delete(action);
      if (result.data || (action === 'support' && [websiteOnly, reconnect].includes(result))) {
        const ttl = action === 'support' ? 120_000 : lifetime;
        forget(action);
        const item = { ...result, at: now(), ttl, timer: setTimeout(() => forget(action), action === 'support' ? ttl : kept).unref() };
        cached.set(action, item);
        return item;
      }
      return result;
    });
    pending.set(action, request);
    return request;
  }
  // Warm once at startup, on a new login and on return to the app. No background polling.
  async function warm() {
    try {
      const session = await local();
      if (!session?.id) return;
      await Promise.all((session.token ? ['summary', 'usage'] : ['support']).map(action => obtain(action, session.token, true, true)));
    } catch { /* A normal page request can retry. */ }
  }
  async function run({ id, action, destination, offset, preferCache }, frame) {
    if (!frame.valid() || (offset != null && offset !== '')) return denied;
    if (action === 'website') {
      if (!websitePages.has(destination) || !await frame.activated() || !frame.valid()) return denied;
      await openExternal(site + '/account#' + destination);
      return { ok: true };
    }
    if (action !== 'check' && !views.has(action)) return denied;
    const stamp = revision;
    const active = () => stamp === revision && frame.valid();
    const session = await local();
    if (!active() || !session) return changed;
    if (session.error) return session;
    if (session.id !== id) return changed;
    // The page opens with the last answer, whatever its age, of the same month, and then asks for a new one.
    const last = preferCache === true && session.token && action !== 'check' ? cached.get(action) : undefined;
    const shown = last?.data && recent(last.at, kept) && new Date(last.at).toISOString().slice(0, 7) === new Date(now()).toISOString().slice(0, 7) ? last : null;
    const result = shown ?? await obtain(action, session.token, preferCache === true, frame.foreground?.() === false);
    if (result.error === 'reconnect' && frame.valid()) return reconnect;
    if (action === 'check' && result.error === 'unavailable' && frame.valid()) return unavailable;
    if (!active()) return changed;
    if (result.error) return { error: result.error };
    if (result.ok) return { ok: true };
    // Recheck the local binding even after a cache hit. An old or detached frame never gets another account's data.
    const again = await local();
    if (!active() || again?.id !== id || again.token !== session.token) return changed;
    return preferCache === true ? { data: result.data, updatedAt: result.at, ...(fresh(result) ? {} : { stale: true }) } : { data: result.data };
  }
  return {
    observe, reset, warm, onReset: listener => listeners.add(listener),
    run: async (input, frame) => {
      try { return await run(input, frame); } catch { return unavailable; }
    },
  };
}

export const accountScheme = 'openfilm-account';
const origin = accountScheme + '://view';

// Runs exclusively in the bundled, cross-origin document. One real click on a
// visible button can trigger one external action. Focus or activation inherited
// from a click in the parent document alone does not qualify.
function startDocument(key) {
  let clicked = -Infinity;
  // A real mouse event can still land on a transparent or covered iframe.
  // Chromium's visibility tracking includes the embedding page and clipping.
  const visible = new WeakSet();
  const visibility = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isVisible && entry.intersectionRatio >= 0.95) visible.add(entry.target);
      else visible.delete(entry.target);
    }
  }, { trackVisibility: true, delay: 100, threshold: 0.95 });
  const watch = () => {
    visibility.disconnect();
    for (const button of document.querySelectorAll('button')) visibility.observe(button);
  };
  new MutationObserver(watch).observe(document.body, { childList: true, subtree: true });
  watch();
  const focused = () => document.visibilityState === 'visible' && document.hasFocus() && navigator.userActivation.isActive;
  window.addEventListener('click', event => {
    clicked = -Infinity;
    if (!event.isTrusted || !focused()) return;
    const button = event.target.closest?.('button');
    if (visible.has(button) && !button.disabled && button.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      clicked = performance.now();
    }
  }, true);
  window.takeAccountClick = () => {
    const valid = focused() && performance.now() - clicked < 1500;
    clicked = -Infinity;
    return valid;
  };
  window.startAccount(key);
}

// The host document is never a principal for this protocol. No CORS, dynamic file
// paths, untrusted HTML, external scripts, service workers or credential-bearing URLs.
export function accountProtocol(view, studioOrigin, inFront) {
  // Electron custom protocol responses may be fetched by unrelated renderers.
  // Keep assets public. Only the actual bundled document in a Studio tab gets a
  // per-frame capability, invalidated on navigation or destruction.
  const frames = new Map();
  const captures = new WeakMap();
  let sweep;
  function discard(key, entry) {
    frames.delete(key);
    entry.controller.abort();
    if (!frames.size) { clearInterval(sweep); sweep = undefined; }
  }
  function prune() {
    for (const [key, entry] of frames) if (!trusted(entry.frame, entry.contents)) discard(key, entry);
  }
  // A switch or lock in one tab must also blank any already rendered views in the other tabs.
  function notify(script) {
    prune();
    for (const { frame } of frames.values()) void frame.executeJavaScript(script).catch(() => {});
  }
  view.onReset?.(reason => {
    notify(reason === 'reconnect' ? "window.lockAccount?.('reconnect')"
      : reason === 'unavailable' ? "window.lockAccount?.('unavailable')"
      : reason === 'sleep' ? "window.lockAccount?.('sleep')" : 'window.lockAccount?.()');
  });

  // The tab's own screenshot bridge can otherwise read the pixels of a cross-origin
  // subframe. Refuse the entire capture, including one started before the frame loaded.
  // After removal, wait for the compositor to replace the old pixels before resuming.
  async function capture(contents, box) {
    const state = captures.get(contents);
    const epoch = state?.epoch;
    const safe = () => !contents.isDestroyed() && epoch === state?.epoch &&
      !contents.mainFrame.framesInSubtree.some(frame => frame.origin === origin);
    try {
      if (!safe()) return null;
      if (state?.dirty) {
        if (!await paintPage(contents) || !safe()) return null;
        state.dirty = false;
      }
      const result = await contents.capturePage(box);
      return safe() ? result : null;
    } catch { return null; }
  }
  function trusted(frame, contents) {
    try {
      if (!frame || frame.isDestroyed() || frame.detached || contents.isDestroyed()) return false;
      const page = new URL(frame.url);
      return frame.origin === origin && page.protocol === accountScheme + ':' && page.host === 'view'
        && !page.username && !page.password && !page.hash
        && page.pathname === '/index.html' && frame.parent === contents.mainFrame
        && frame.parent.origin === studioOrigin();
    } catch { return false; }
  }
  async function activated({ frame, contents }) {
    const focused = () => inFront(contents) && contents.focusedFrame === frame && trusted(frame, contents);
    return focused() && await frame.executeJavaScript('window.takeAccountClick?.()') === true && focused();
  }
  function attach(contents, webFrameMain) {
    const state = { epoch: 0, dirty: false };
    captures.set(contents, state);
    contents.on('did-start-navigation', event => {
      if (event.isSameDocument) return;
      for (const [key, entry] of frames) {
        if (entry.contents === contents && (event.isMainFrame || entry.frame === event.frame)) discard(key, entry);
      }
    });
    contents.on('did-frame-finish-load', async (_event, main, processId, routingId) => {
      if (main) return;
      const frame = webFrameMain.fromId(processId, routingId);
      for (const [key, entry] of frames) {
        if (frame === entry.frame || !trusted(entry.frame, entry.contents)) discard(key, entry);
      }
      if (!trusted(frame, contents)) return;
      const key = random();
      const params = new URL(frame.url).searchParams;
      const id = params.get('id');
      if (!/^[0-9a-f]{16}$/.test(id) || params.get('page') !== 'account') return;
      state.epoch++;
      state.dirty = true;
      const entry = { frame, contents, id, controller: new AbortController() };
      frames.set(key, entry);
      // Removing an iframe does not necessarily fire a navigation event.
      sweep ??= setInterval(prune, 500).unref();
      // Only a random base64url string is interpolated. No payload, URL or account data.
      try {
        await frame.executeJavaScript(`if (location.origin === '${origin}') (${startDocument.toString()})('${key}')`);
      } catch { discard(key, entry); }
    });
    contents.once('destroyed', () => {
      for (const [key, entry] of frames) if (entry.contents === contents) discard(key, entry);
    });
  }
  const assets = new Map(['index.html', 'view.js', 'halo.js', 'i18n/words.js', 'style.css'].map(name =>
    ['/' + name, readFileSync(new URL('./account/' + name, import.meta.url), 'utf8')]));
  async function handle(req) {
    const url = new URL(req.url);
    const blocked = () => new Response(null, { status: 403 });
    if (url.host !== 'view' || url.protocol !== accountScheme + ':' || url.username || url.password || !studioOrigin()) return blocked();
    const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
    if (req.method === 'POST' && url.pathname === '/action') {
      const from = req.headers.get('origin');
      if ((from && from !== origin) || url.search || url.hash) return blocked();
      const key = req.headers.get('x-account-view');
      const entry = frames.get(key);
      const validFrame = () => entry && frames.get(key) === entry && trusted(entry.frame, entry.contents);
      if (!validFrame()) return blocked();
      const input = await req.json().catch(() => null);
      if (!validFrame() || !entry.id || input?.id !== entry.id) return blocked();
      const result = await view.run(input, {
        valid: validFrame, activated: () => activated(entry), signal: entry.controller.signal,
        foreground: () => input.visible === true && inFront(entry.contents),
      });
      return validFrame() ? Response.json(result, { headers }) : blocked();
    }
    if (req.method !== 'GET' || !assets.has(url.pathname)) return blocked();
    const html = url.pathname === '/index.html';
    const body = assets.get(url.pathname);
    return new Response(body, { headers: {
      ...headers,
      'Content-Type': (html ? 'text/html' : url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css') + '; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors " + studioOrigin(),
    } });
  }
  return { handle, attach, capture, reset: view.reset, warm: view.warm, resume: () => notify('window.resumeAccount?.()') };
}
