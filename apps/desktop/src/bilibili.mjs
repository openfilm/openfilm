/** Studio sends record IDs, never an upload path, web origin, selector or browser script. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createCreatorBrowser } from './creator-browser.mjs';
import { fillPost, readPost, uploadUrl } from './bilibili-page.mjs';
import { bvidOf, reportUrl } from './bilibili-report.mjs';
import { coverOf } from './social-media.mjs';
import { wordsFor } from './i18n/bilibili.mjs';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const clean = value => String(value || '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 65);
const unavailable = { status: 'unavailable' };
const changed = { status: 'changed' };
const cancelled = { status: 'cancelled' };

function accountTarget(draft, accountId) {
  const selected = draft.targets.filter(t => t.account.id === accountId && t.selected && t.account.platform === 'bilibili');
  return selected.length === 1 ? selected[0] : null;
}

async function matches(media, source) {
  const info = await media.allowed(source.path).catch(() => null);
  return info && info.bytes === source.bytes && info.modified === source.modified;
}

// Freeze the same per-account copy as a manual check. Even a crash during dispatch must not invite a retry.
async function reserve(store, owner, draft, target, copy) {
  const targets = draft.targets.map(t => t === target
    ? { ...t, beforeCheck: t.overrides, overrides: copy, status: 'checking', assisted: true } : t);
  return store.save({ owner, key: draft.id, previous: draft.revision,
    json: JSON.stringify({ ...draft, targets, revision: draft.revision + 1, updatedAt: Date.now() }) });
}

export function registerBilibili({ ipcMain, app, nativeImage, store, media, fromPage, windowOf, language, ownOrigins,
  createBrowser = createCreatorBrowser, fill = fillPost, read = readPost }) {
  const sessions = new Map();
  function discard(entry) {
    if (entry.folder) {
      try { rmSync(entry.folder, { recursive: true, force: true }); } catch { /* The OS can still have the image open. */ }
      delete entry.folder;
    }
  }
  function stop(entry) {
    const task = entry.task;
    if (!task) return;
    task.controller.abort();
    entry.browser.toolbar({});
    task.resolve(cancelled);
  }
  function close(entry) {
    stop(entry);
    entry.browser.close();
    discard(entry);
  }
  app.once('will-quit', () => { for (const entry of sessions.values()) close(entry); });

  function sessionFor(event, key, owner, accountId) {
    const entry = { owner, parent: windowOf(event) };
    entry.browser = createBrowser({ parent: () => entry.parent, owner, accountId, ownOrigins, language,
      onClose: () => {
        stop(entry);
        discard(entry);
        if (!entry.clearing && sessions.get(key) === entry) sessions.delete(key);
      },
    });
    sessions.set(key, entry);
    return entry;
  }

  async function operate(event, args, entry, task) {
    const { owner, accountId, op, draftId, revision } = args;
    const { browser } = entry;
    const { signal } = task.controller;
    const draft = await store.read(owner, draftId);
    const target = accountTarget(draft, accountId);
    if (!target || draft.id !== draftId || draft.revision !== revision) return changed;
    const reporting = op === 'report';
    const bvid = bvidOf(target.link);
    const copy = { ...draft.common, ...target.overrides };
    const source = draft.source;
    let cover;
    if (reporting) {
      if (!bvid || !['submitted', 'live'].includes(target.status)) return unavailable;
    } else {
      if (target.status !== 'draft' || (!copy.title.trim() && !copy.body.trim()) ||
          (copy.time && !(Date.parse(copy.time) > Date.now())) || !await matches(media, source)) return changed;
      if (copy.cover) {
        cover = coverOf(copy.cover, nativeImage);
        if (!cover) return unavailable;
      }
    }
    if (signal.aborted) return cancelled;
    if (entry.post) {
      const previous = entry.post === draftId ? draft : await store.read(owner, entry.post).catch(() => null);
      if (signal.aborted) return cancelled;
      if (previous && accountTarget(previous, accountId)?.status === 'checking') {
        browser.window()?.focus();
        return { status: 'busy' };
      }
      // A new post must not reuse an old form, even on the same URL.
      if (!reporting) {
        browser.window()?.focus();
        return { status: 'busy' };
      }
      delete entry.post;
    }
    const words = wordsFor(language());
    const label = clean(target.account.label);
    const file = basename(source.path);
    browser.toolbar({ text: words.loading });
    // Closing the window or leaving the editor also ends the request during a slow initial load.
    const page = await Promise.race([
      browser.open(reporting ? reportUrl(bvid) : uploadUrl),
      task.promise.then(() => null),
    ]);
    if (!page || signal.aborted) return cancelled;
    const progress = name => { if (!signal.aborted) browser.toolbar({ text: words[name] }); };
    let coverPath;
    const prompt = (message) => {
      if (signal.aborted) return;
      const subject = reporting ? bvid : clean(file);
      browser.toolbar({ text: [label, subject, message].filter(Boolean).join(' · '),
        action: reporting ? words.read : words.upload, onAction: async () => {
          if (signal.aborted || task.running || entry.task !== task) return;
          task.running = true;
          try {
            if (event.sender.isDestroyed() || !fromPage(event)) return stop(entry);
            progress('checking');
            if (reporting) {
              const current = await store.read(owner, draftId);
              if (current.revision !== revision) { progress('changed'); return task.resolve(changed); }
              const result = await read({ page, signal, bvid });
              if (result.status === 'unverified') return prompt(words.noMatch);
              if (result.status === 'read') {
                progress('preview');
                if (!signal.aborted) entry.parent?.focus();
              }
              return task.resolve(result);
            }
            if (cover && !coverPath) {
              discard(entry);
              entry.folder = mkdtempSync(join(app.getPath('temp'), 'openfilm-post-'));
              coverPath = join(entry.folder, 'cover.jpg');
              writeFileSync(coverPath, cover.bytes, { mode: 0o600, flag: 'wx' });
            }
            const result = await fill({
              page, signal, videoPath: source.path, coverPath, progress,
              input: { title: copy.title, body: copy.body, tags: copy.tags, filename: file, cover: Boolean(cover) },
              beforeVideo: async () => {
                if (!await matches(media, source) || signal.aborted || !fromPage(event)) return false;
                if (!await reserve(store, owner, draft, target, copy)) return false;
                entry.post = draftId;
                return true;
              },
            });
            if (result.status === 'unavailable' || result.status === 'occupied') return prompt(words[result.status]);
            progress(result.status);
            task.resolve(result);
          } catch {
            progress('unavailable');
            task.resolve(unavailable);
          } finally { task.running = false; }
        } });
    };
    prompt(reporting ? words.report : words.prepare);
    return task.promise;
  }

  async function handle(event, args) {
    const { op, owner, accountId, requestId } = args;
    if (!fromPage(event) || typeof owner !== 'string' || !owner || owner.length > 1024) return unavailable;
    if (op === 'leave') {
      for (const entry of sessions.values()) if (entry.owner === owner) close(entry);
      return { status: 'closed' };
    }
    if (accountId !== 'bilibili' && !uuid(accountId)) return unavailable;
    const key = JSON.stringify([owner, accountId]);
    const existing = sessions.get(key);
    if (op === 'stop') {
      if (existing?.task?.id === requestId && existing?.task?.sender === event.sender) stop(existing);
      return cancelled;
    }
    if (op === 'focus' || (op === 'login' && existing?.browser.isOpen())) {
      const win = existing?.browser.window();
      if (win?.isMinimized()) win.restore();
      win?.focus();
      return { status: win ? 'opened' : 'closed' };
    }
    if (!['login', 'clear', 'prepare', 'report'].includes(op)) return unavailable;
    if (existing?.task || existing?.clearing) return { status: 'busy' };
    if (['prepare', 'report'].includes(op) && (!uuid(args.draftId) || !uuid(requestId) || !Number.isSafeInteger(args.revision))) return unavailable;
    const entry = existing ?? sessionFor(event, key, owner, accountId);
    entry.parent = windowOf(event);
    if (op === 'clear') {
      entry.clearing = true;
      try { await entry.browser.clear(); return { status: 'cleared' }; }
      finally { sessions.delete(key); }
    }
    if (op === 'login') {
      await entry.browser.open('https://member.bilibili.com/');
      return { status: 'opened' };
    }
    const task = { ...Promise.withResolvers(), id: requestId, sender: event.sender, controller: new AbortController() };
    entry.task = task;
    const abort = () => stop(entry);
    event.sender.once('destroyed', abort);
    event.sender.once('did-navigate', abort);
    try { return await operate(event, args, entry, task); }
    catch {
      if (task.controller.signal.aborted) return cancelled;
      entry.browser.toolbar({ text: wordsFor(language()).unavailable });
      return unavailable;
    } finally {
      if (!entry.post) discard(entry);
      event.sender.removeListener('destroyed', abort);
      event.sender.removeListener('did-navigate', abort);
      if (entry.task === task) delete entry.task;
      if (!entry.browser.isOpen() && sessions.get(key) === entry) sessions.delete(key);
    }
  }
  ipcMain.handle('desktop:social:bilibili', async (event, args) => {
    try { return await handle(event, args); } catch { return unavailable; }
  });
}
