/** One native confirmation authorizes a fixed set of upload attempts. The
 * renderer receives an opaque id. Everything else is read from the native
 * store, including each account's overrides and the actual file receipt. */
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { coverSlotsFor } from './social-profiles.mjs';
import { creatorPages, socialCopyFor } from 'openfilm/kernel/social-profiles';
import { coverOf, matchesVideo } from './social-media.mjs';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const lifetime = 60 * 60 * 1000;

function selection(draft, route, now, requestId) {
  const { accountId, platform } = route;
  const matches = draft.targets.filter(t => t.account.id === accountId);
  const [target] = matches;
  if (matches.length !== 1 || target.selected !== true || target.account.platform !== platform) return null;
  if (requestId) {
    if (target.status !== 'checking' || target.handoff?.id !== requestId || target.handoff.status !== 'checking') return null;
  } else if (target.status !== 'draft' || target.handoff) return null;
  const { label } = target.account;
  const { placement = '' } = target;
  const copy = socialCopyFor(draft, target);
  const { title, body, tags, time = '', cover } = copy;
  const { coverRatio, portrait } = coverSlotsFor(copy, platform);
  if (![label, placement, title, body, tags, time, cover].every(v => typeof v === 'string') ||
      (!title.trim() && !body.trim()) || (time && !(Date.parse(time) > now))) return null;
  const video = Object.hasOwn(target, 'video') ? target.video : draft.source;
  if (!video?.path) return null;
  return { platform, accountId, label, placement, title, body, tags, time, cover, coverRatio, portrait, video };
}

// A reserved handoff writes once, and may write a second time for its
// outcome. An attempt that stopped before reservation contributes no writes.
function followsBatch(batch, draft, accountId, revision) {
  const previous = new Set();
  for (const t of draft.targets) {
    if (t.account.id !== accountId && t.status === 'checking' && t.handoff?.id &&
        batch.claims.get(t.account.id) === t.handoff.id) previous.add(t.account.id);
  }
  const writes = revision - batch.revision;
  return writes >= previous.size && writes <= 2 * previous.size;
}

function display({ platform, accountId, label, placement, title, body, tags, time, cover, coverRatio, portrait, video }) {
  return Object.freeze({
    platform, accountId, label, placement, title, body, tags, time, cover: !!cover, ...(coverRatio && { coverRatio }), ...(portrait && { dualCover: true }),
    file: basename(video.path), bytes: video.bytes, destination: new URL(creatorPages[platform].homeUrl).hostname,
  });
}

export function createSocialBatches({ store, media, nativeImage, platforms, now = Date.now }) {
  const sessions = new Map();

  // Keep the live native stamp even for old drafts that only stored mtime
  // and size. Re-granting a replaced file must never inherit the approval.
  async function snapshot(owner, draft, route, requestId) {
    const item = selection(draft, route, now(), requestId);
    if (!item) return null;
    if (item.accountId !== item.platform) {
      const { accounts } = await store.read(owner, 'accounts');
      const rows = accounts.filter(a => a.id === item.accountId);
      if (rows.length !== 1 || rows[0].platform !== item.platform || rows[0].label !== item.label) return null;
    }
    const info = await media.allowed(item.video.path);
    if (!matchesVideo(item.video, info)) return null;
    return { item, stamp: info.stamp };
  }

  function create(sender, owner, draftId, revision, routes) {
    const id = randomUUID();
    const controller = new AbortController();
    const closing = () => end(true);
    const events = ['destroyed', 'did-navigate', 'did-navigate-in-page', 'render-process-gone'];
    const pending = new Map();
    const running = new Set();
    const batch = {
      id, sender, owner, draftId, revision, routes, pending, running, claims: new Map(),
      ready: false, signal: controller.signal, closing,
      live: () => sessions.get(id) === batch && !sender.isDestroyed(),
      // Expiry prevents fresh attempts. A transfer already in progress can
      // still finish, or be stopped by the owner or the original Studio tab.
      expire() {
        pending.clear();
        if (!running.size) closing();
      },
      release(key) {
        running.delete(key);
        if (!running.size && !pending.size) end(false);
      },
    };
    function end(cancel) {
      if (!sessions.delete(id)) return;
      clearTimeout(timer);
      for (const event of events) sender.removeListener(event, closing);
      pending.clear();
      if (cancel) controller.abort();
    }
    batch.until = now() + lifetime;
    const timer = setTimeout(batch.expire, lifetime);
    timer.unref();
    sessions.set(id, batch);
    for (const event of events) sender.once(event, closing);
    return batch;
  }

  async function approve(sender, { owner, draftId, revision, targets }, confirm) {
    if (sender.isDestroyed() || typeof owner !== 'string' || !owner.trim() || owner.length > 1024 ||
        !uuid(draftId) || !Number.isSafeInteger(revision) || revision < 1 || !Array.isArray(targets) || !targets.length ||
        [...sessions.values()].some(b => b.sender === sender || b.owner === owner && b.draftId === draftId)) return null;
    const routes = new Map();
    for (const target of targets) {
      const { platform, accountId } = target ?? {};
      if (!platforms.has(platform) || (accountId !== platform && !uuid(accountId)) || routes.has(accountId) ||
          Object.keys(target).some(k => k !== 'platform' && k !== 'accountId')) return null;
      routes.set(accountId, { platform, accountId });
    }
    const batch = create(sender, owner, draftId, revision, routes);
    try {
      const saved = async () => {
        const draft = await store.read(owner, draftId);
        return draft.id === draftId && draft.revision === revision && batch.live() && now() < batch.until ? draft : null;
      };
      const draft = await saved();
      if (!draft) return null;
      const rows = [];
      for (const route of routes.values()) {
        const approved = await snapshot(owner, draft, route);
        if (!approved || !batch.live() || [approved.item.cover, approved.item.portrait]
          .some(value => value && !coverOf(value, nativeImage))) return null;
        batch.pending.set(route.accountId, structuredClone(approved));
        rows.push(display(approved.item));
      }
      if (now() >= batch.until || await confirm(Object.freeze(rows), batch.signal) !== true) return null;
      const current = await saved();
      if (!current) return null;
      for (const route of routes.values()) {
        const actual = await snapshot(owner, current, route);
        if (!isDeepStrictEqual(actual, batch.pending.get(route.accountId))) return null;
      }
      if (!batch.live() || now() >= batch.until) return null;
      batch.ready = true;
      return batch.id;
    } catch { return null; }
    finally { if (!batch.ready) batch.closing(); }
  }

  async function claim(sender, { op, batchId, owner, draftId, requestId, revision, accountId, platform = 'bilibili' }, draft) {
    const batch = sessions.get(batchId);
    if (op !== 'prepare' || !batch?.ready || batch.sender !== sender || batch.owner !== owner || batch.draftId !== draftId ||
        !batch.live() || !uuid(requestId) || !Number.isSafeInteger(revision) || revision < batch.revision ||
        batch.routes.get(accountId)?.platform !== platform || !batch.pending.has(accountId) ||
        [...batch.claims.values()].includes(requestId)) return null;
    if (now() >= batch.until) { batch.expire(); return null; }
    // Consume before the first await. A stale, cancelled or failed attempt
    // cannot be retried silently, including by a second concurrent invocation.
    const approved = batch.pending.get(accountId);
    batch.pending.delete(accountId);
    batch.running.add(accountId);
    batch.claims.set(accountId, requestId);
    const live = () => batch.live() && batch.running.has(accountId);
    const finish = () => batch.release(accountId);
    async function check(candidate, initial) {
      if (!live()) return false;
      try {
        const current = await store.read(owner, draftId);
        const reserved = !initial && current.revision === revision + 1 && current.targets.some(t =>
          t.account.id === accountId && t.status === 'checking' && t.handoff?.id === requestId);
        if (current.id !== draftId || (!reserved && current.revision !== revision) ||
            !followsBatch(batch, current, accountId, revision)) return false;
        if (candidate) {
          if (candidate.id !== draftId || (candidate.revision !== revision && candidate.revision !== current.revision)) return false;
          const copy = selection(candidate, approved.item, now(), candidate.revision === revision ? undefined : requestId);
          if (!isDeepStrictEqual(approved.item, copy)) return false;
        }
        const actual = await snapshot(owner, current, approved.item, reserved ? requestId : undefined);
        return live() && isDeepStrictEqual(approved, actual);
      } catch { return false; }
    }
    if (draft?.id !== draftId || draft.revision !== revision || !await check(draft, true)) { finish(); return null; }
    return Object.freeze({ valid: candidate => check(candidate, false), finish, signal: batch.signal });
  }

  return {
    approve, claim,
    revoke(sender, id) {
      for (const batch of sessions.values()) if (batch.sender === sender && (id === undefined || batch.id === id)) batch.closing();
    },
    leave(owner, platform, accountId) {
      for (const batch of sessions.values()) {
        if (batch.owner === owner && [...batch.routes.values()].some(r =>
          (platform === undefined || platform === r.platform) && (accountId === undefined || accountId === r.accountId))) batch.closing();
      }
    },
    stop() { for (const batch of sessions.values()) batch.closing(); },
  };
}
