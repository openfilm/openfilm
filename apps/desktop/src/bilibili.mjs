/** Studio sends record IDs, never an upload path, web origin, selector or browser script. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { packSocialDraft, socialCopyFor } from 'openfilm/kernel/social-profiles';
import { coverSlotsFor } from './social-profiles.mjs';
import { adapters } from './social-adapters.mjs';
import { createSocialBatches } from './social-batch.mjs';
import { confirmBatch } from './batch-confirm.mjs';
import { connectCreator } from './creator-account.mjs';
import { createCreatorBrowser } from './creator-browser.mjs';
import * as bilibili from './bilibili-page.mjs';
import * as douyin from './douyin-page.mjs';
import * as xiaohongshu from './xiaohongshu-page.mjs';
import { douyinCover, xiaohongshuCover } from './douyin-cover.mjs';
import { bvidOf, managementUrl, reportUrl } from './bilibili-report.mjs';
import { coverOf, matchesVideo } from './social-media.mjs';
import { wordsFor } from './i18n/bilibili.mjs';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const clean = value => String(value || '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 65);
const unavailable = { status: 'unavailable' };
const changed = { status: 'changed' };
const cancelled = { status: 'cancelled' };

// The caller can name a platform, never its URLs, adapter, or identity format.
const sites = new Map([
  ...adapters,
  ['bilibili', {
    ...bilibili, homeUrl: 'https://member.bilibili.com/', managementUrl, idKey: 'bvid', postIdOf: bvidOf,
    validId: id => Boolean(reportUrl(id)), login: url => url.startsWith('https://passport.bilibili.com/'),
  }],
  ['douyin', {
    ...douyin, idKey: 'postId', cardPicker: true, confirmsEmpty: true, prepareCover: douyinCover,
    login: url => /^https:\/\/creator\.douyin\.com\/(?:login\/?)?(?:[?#]|$)/.test(url),
  }],
  ['xiaohongshu', {
    ...xiaohongshu, idKey: 'postId', cardPicker: true, confirmsEmpty: true, refreshReports: true, prepareCover: xiaohongshuCover,
    login: url => /^https:\/\/creator\.xiaohongshu\.com\/login\/?(?:[?#]|$)/.test(url),
  }],
]);

function accountTarget(draft, accountId, platform) {
  const selected = draft.targets.filter(t => t.account.id === accountId && t.selected && t.account.platform === platform);
  return selected.length === 1 ? selected[0] : null;
}

// Only the absence of a version denotes the original. A broken override must
// never result in uploading another file, even when the original is readable.
function sourceOf(draft, target) {
  return Object.hasOwn(target, 'video') ? target.video : draft.source;
}

async function matches(media, source) {
  return matchesVideo(source, await media.allowed(source?.path).catch(() => null));
}

// Freeze the same per-account copy as a manual check. Even a crash during dispatch must not invite a retry.
async function reserve(store, owner, draft, target, copy, requestId, assisted = true) {
  const handoff = { id: requestId, status: 'checking', startedAt: Date.now() };
  const targets = draft.targets.map(t => t === target
    ? { ...t, beforeCheck: t.overrides, overrides: copy, status: 'checking', assisted, handoff } : t);
  return store.save({ owner, key: draft.id, previous: draft.revision,
    json: JSON.stringify(packSocialDraft({ ...draft, targets, revision: draft.revision + 1, updatedAt: Date.now() })) });
}

// A delayed file handoff or result must not revive a reset, submitted or re-edited task.
function reservedTarget(draft, { draftId, accountId, requestId, platform = 'bilibili' }, source) {
  if (draft?.id !== draftId) return null;
  const target = accountTarget(draft, accountId, platform);
  if (target?.status !== 'checking' || target.handoff?.id !== requestId || target.handoff.status !== 'checking') return null;
  const current = sourceOf(draft, target);
  return current?.path === source.path && matchesVideo(source, current) ? target : null;
}

async function recordOutcome(store, args, result, source) {
  const { owner, draftId } = args;
  const draft = await store.read(owner, draftId);
  const target = reservedTarget(draft, args, source);
  if (!target) return;
  const status = result.status === 'prepared' ? 'prepared' : 'partial';
  const handoff = { ...target.handoff, status, fields: result.fields ?? {} };
  const targets = draft.targets.map(t => t === target ? { ...t, handoff } : t);
  await store.save({ owner, key: draftId, previous: draft.revision,
    json: JSON.stringify(packSocialDraft({ ...draft, targets, revision: draft.revision + 1, updatedAt: Date.now() })) });
}

async function lookupAccount(store, owner, accountId, platform) {
  if (accountId === platform) return { platform, id: accountId, label: '' };
  const { accounts } = await store.read(owner, 'accounts').catch(error => {
    if (error.code === 'ENOENT') return { accounts: [] };
    throw error;
  });
  const matches = accounts.filter(a => a.id === accountId);
  return matches.length === 1 && matches[0].platform === platform ? matches[0] : null;
}

// A work card can have a title and publication time but no permalink.
// Never turn those labels (or the temporary handle) into an assumed video ID.
function listedCards(items) {
  if (!Array.isArray(items) || items.length > 50) return null;
  const cards = [];
  const keys = new Set();
  for (const item of items) {
    const { key, title, publishedAt, pending } = item ?? {};
    if (!uuid(key) || keys.has(key) || typeof pending !== 'boolean' ||
        typeof title !== 'string' || !title.trim() || title.length > 240 ||
        typeof publishedAt !== 'string' ||
        !/^\d{4}年(?:0?[1-9]|1[0-2])月(?:0?[1-9]|[12]\d|3[01])日 (?:[01]\d|2[0-3]):[0-5]\d$/.test(publishedAt)) return null;
    keys.add(key);
    cards.push({ key, title: title.trim(), publishedAt, pending });
  }
  return cards;
}

// The handle is valid only for this picker, Studio sender and unchanged site document.
function startPicker(entry, sender) {
  entry.picker?.clear();
  const picker = {
    sender,
    clear() {
      if (entry.picker !== picker) return;
      delete entry.picker;
      sender.removeListener('did-navigate', picker.clear);
      sender.removeListener('destroyed', picker.clear);
      picker.page?.removeListener('did-navigate', picker.clear);
      picker.page?.removeListener('did-navigate-in-page', picker.clear);
      picker.page?.removeListener('destroyed', picker.clear);
    },
    bind(page, label, cards) {
      picker.page = page;
      picker.label = label;
      picker.choices = new Map(cards.filter(card => !card.pending).map(card => [card.key, card.title]));
      page.once('did-navigate', picker.clear);
      page.once('did-navigate-in-page', picker.clear);
      page.once('destroyed', picker.clear);
    },
  };
  sender.once('did-navigate', picker.clear);
  sender.once('destroyed', picker.clear);
  entry.picker = picker;
  return picker;
}

export function registerBilibili({ ipcMain, app, nativeImage, store, media, fromPage, windowOf, language, ownOrigins,
  shell, confirm = confirmBatch, createBrowser = createCreatorBrowser, fill, list, read }) {
  const batches = createSocialBatches({ store, media, nativeImage, platforms: new Set(sites.keys()) });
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
    entry.picker?.clear();
    stop(entry);
    entry.browser.close();
    discard(entry);
  }
  app.once('will-quit', () => { batches.stop(); for (const entry of sessions.values()) close(entry); });

  function sessionFor(event, key, owner, accountId, platform) {
    const entry = { owner, platform, parent: windowOf(event) };
    entry.browser = createBrowser({ parent: () => entry.parent, owner, accountId, platform, ownOrigins, language,
      onClose: () => {
        entry.picker?.clear();
        stop(entry);
        discard(entry);
        if (!entry.clearing && sessions.get(key) === entry) sessions.delete(key);
      },
    });
    sessions.set(key, entry);
    return entry;
  }

  async function operate(event, args, entry, task) {
    const { owner, accountId, op, draftId, revision, cardKey } = args;
    const { browser, platform } = entry;
    const site = sites.get(platform);
    const { idKey, canOperate } = site;
    const { signal } = task.controller;
    const listing = op === 'list';
    const lookup = op === 'lookup' || listing;
    const reporting = op === 'report' || lookup;
    const draft = lookup ? null : await store.read(owner, draftId);
    const target = draft && accountTarget(draft, accountId, platform);
    if (!lookup && (!target || draft.id !== draftId || draft.revision !== revision)) return changed;
    const batch = Object.hasOwn(args, 'batchId');
    if (batch) {
      const grant = task.grant = await batches.claim(event.sender, args, draft);
      if (!grant) return unavailable;
      if (signal.aborted || grant.signal.aborted || event.sender.isDestroyed() || !fromPage(event)) return cancelled;
      task.revoke = () => stop(entry);
      grant.signal.addEventListener('abort', task.revoke, { once: true });
    }
    // A saved draft is historical, not authority to reopen a removed account.
    // Batches independently pin the directory row throughout their approval.
    const usesDirectory = lookup || (!batch && accountId !== platform);
    const account = usesDirectory ? await lookupAccount(store, owner, accountId, platform) : target.account;
    const picker = task.picker;
    if (picker && (entry.picker !== picker || !account || (cardKey && picker.label !== account.label))) {
      picker.clear();
      return changed;
    }
    if (!account) return changed;
    const postId = !reporting || listing ? null : lookup ? args[idKey] : site.postIdOf(target.link);
    if (reporting && !listing && !cardKey && !site.validId(postId)) return unavailable;
    const url = reporting ? site.managementUrl : site.uploadUrl;
    const copy = reporting ? null : socialCopyFor(draft, target);
    const source = reporting ? null : sourceOf(draft, target);
    const { coverRatio, portrait: second } = coverSlotsFor(copy, platform);
    let cover, portrait;
    if (reporting) {
      if (!lookup && !['submitted', 'live'].includes(target.status)) return unavailable;
    } else {
      if (target.status !== 'draft' || (!copy.title.trim() && !copy.body.trim()) ||
          (copy.time && !(Date.parse(copy.time) > Date.now()))) return changed;
      if (!await matches(media, source)) return batch ? unavailable : changed;
      if (copy.cover) {
        cover = coverOf(copy.cover, nativeImage);
        if (!cover) return unavailable;
        if (second) {
          portrait = coverOf(second, nativeImage);
          if (!portrait) return unavailable;
        }
      }
    }
    if (signal.aborted) return cancelled;
    // YouTube accepts the handoff in the system browser. Never sign in,
    // attach files, or manufacture a remote draft through an embedded page.
    if (platform === 'youtube') {
      if (!batch || !shell || !await task.grant.valid(draft) || signal.aborted || !fromPage(event)) return unavailable;
      await shell.openExternal(site.uploadUrl);
      if (signal.aborted || !await task.grant.valid(draft) || !fromPage(event)) return changed;
      if (!await reserve(store, owner, draft, target, copy, task.id, false)) return changed;
      return { status: 'manual' };
    }
    let replaceCompleted = false;
    if (entry.post) {
      const previous = entry.post === draftId && draft ? draft : await store.read(owner, entry.post).catch(() => null);
      if (signal.aborted) return cancelled;
      // Never replace an unconfirmed upload, or an editor that may now contain
      // a different manual draft. A completed post may have returned to a dashboard.
      const status = previous && accountTarget(previous, accountId, platform)?.status;
      const address = browser.address?.();
      replaceCompleted = batch && ['scheduled', 'submitted', 'live'].includes(status) && !!address &&
        (address === site.homeUrl || canOperate(address, 'list') || canOperate(address, 'report')) &&
        !canOperate(address, 'upload') && !canOperate(address, 'compose');
      if ((!reporting && !replaceCompleted) || !previous || status === 'checking') {
        if (!batch) {
          const win = browser.window();
          win?.show?.();
          win?.focus();
        }
        return { status: 'busy' };
      }
      browser.protect?.(false);
      delete entry.post;
      discard(entry);
    }
    delete entry.review;
    const words = wordsFor(language(), platform);
    const file = reporting ? null : basename(source.path);
    const title = cardKey ? clean(picker.choices.get(cardKey)) : postId;
    const subject = [clean(account.label), reporting ? title : clean(file)].filter(Boolean);
    const progress = name => { if (!signal.aborted) browser.toolbar({ text: words[name] }); };
    progress('loading');
    // A new RedNote list or ID request needs fresh review status and counts.
    // Picking a card must retain its original document. Never reload an editor or login.
    const previous = entry.reportPage;
    const refresh = site.refreshReports && reporting && !cardKey && previous &&
      !previous.isDestroyed() && previous.getURL() === url;
    // Closing the window or leaving the editor also ends the request during a slow initial load.
    const openOptions = batch ? { background: true, force: replaceCompleted } : refresh ? { force: true } : undefined;
    const page = await Promise.race([browser.open(url, openOptions), task.promise.then(() => null)]);
    if (!page || signal.aborted) return cancelled;
    if (site.refreshReports && reporting) entry.reportPage = page;
    if (cardKey && (picker !== entry.picker || page !== picker.page)) {
      picker.clear();
      progress('refreshList');
      return changed;
    }
    let coverPath, portraitPath;
    let version = 0;
    const mode = listing ? 'list' : reporting ? 'report' : 'upload';
    const ready = () => !page.isDestroyed() && canOperate(page.getURL(), mode);
    const active = () => !signal.aborted && entry.task === task;
    const sameAccount = async () => {
      const current = await lookupAccount(store, owner, accountId, platform);
      const same = current && current.label === account.label && (!picker || picker === entry.picker);
      if (!same) picker?.clear();
      return same;
    };
    function awaitVerification() {
      // The batch must not wait on a challenge or cross a login boundary.
      if (batch || !active() || !task.reserved) return false;
      return new Promise(resolve => {
        const finish = resume => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          page.removeListener('did-navigate', cancel);
          resolve(resume);
        };
        const cancel = () => finish(false);
        const timer = setTimeout(cancel, 300_000);
        signal.addEventListener('abort', cancel, { once: true });
        page.once('did-navigate', cancel);
        browser.toolbar({
          text: words.verifyAccount, action: words.resume,
          // Some sites transition to an editor after accepting the file. That route is
          // valid only for continuing this reserved handoff, never for a fresh upload.
          onAction: () => finish(active() && !event.sender.isDestroyed() && fromPage(event) &&
            (ready() || (!page.isDestroyed() && canOperate(page.getURL(), 'compose')))),
        });
      });
    }
    async function upload() {
      if (cover && !coverPath) {
        discard(entry);
        entry.folder = mkdtempSync(join(app.getPath('temp'), 'openfilm-post-'));
        coverPath = join(entry.folder, 'cover.jpg');
        const bytes = site.prepareCover && (!coverRatio || coverRatio === '4:3')
          ? site.prepareCover(cover.bytes, nativeImage) : cover.bytes;
        writeFileSync(coverPath, bytes, { mode: 0o600, flag: 'wx' });
        if (portrait) {
          portraitPath = join(entry.folder, 'portrait.jpg');
          writeFileSync(portraitPath, portrait.bytes, { mode: 0o600, flag: 'wx' });
        }
      }
      const stillApproved = async part => await matches(media, source) &&
        (task.grant ? await task.grant.valid() : !usesDirectory || await sameAccount()) &&
        active() && !event.sender.isDestroyed() && fromPage(event) &&
        (ready() || (part === 'cover' && !page.isDestroyed() && canOperate(page.getURL(), 'compose')));
      let result = await (fill ?? site.fillPost)({
        page, signal, videoPath: source.path, coverPath, portraitPath, progress, awaitVerification,
        input: { title: copy.title, body: copy.body, tags: copy.tags, filename: file, cover: Boolean(cover), ...(coverRatio && { coverRatio }) },
        beforeAttach: async part => task.reserved && !!reservedTarget(await store.read(owner, draftId), args, source) &&
          stillApproved(part),
        beforeVideo: async () => {
          if (task.reserved || !await stillApproved()) return false;
          if (!await reserve(store, owner, draft, target, copy, task.id)) return false;
          task.reserved = true;
          entry.post = draftId;
          if (active()) browser.protect?.(true);
          return true;
        },
      });
      if (task.reserved) {
        if (!await matches(media, source)) result = { status: 'partial', fields: { video: 'conflict' } };
        await recordOutcome(store, args, result, source).catch(() => {});
      }
      if (!active()) return;
      if (task.grant && !task.reserved && result.status === 'changed' && !await matches(media, source)) {
        return task.resolve(unavailable);
      }
      if (!task.reserved && ['unavailable', 'occupied'].includes(result.status)) {
        const message = result.verification ? words.verifyFirst : words[result.status];
        if (!task.grant) return prompt(message);
        browser.toolbar({ text: message });
        return task.resolve({ status: result.verification ? 'unverified' : result.status === 'occupied' ? 'busy' : 'unavailable' });
      }
      progress(result.status === 'prepared' && result.fields?.siteCheck === 'pending' ? 'siteCheck' : result.status);
      task.resolve(result);
    }
    if (coverRatio) subject.push(portrait ? '4:3 + 3:4' : coverRatio);
    const instruction = listing ? words.list : reporting ? words.report : words.prepare;
    const command = listing ? words.listAction : reporting ? words.read : words.upload;
    function prompt(message = instruction) {
      if (!active() || page.isDestroyed()) return;
      const current = ++version;
      const allowed = ready();
      const login = site.login(page.getURL());
      const description = allowed ? message : login ? words.signIn : words.wrongPage;
      const action = allowed ? command : (reporting ? words.goReport : words.goUpload);
      browser.toolbar({ text: [...subject, description].join(' · '), action, onAction: async () => {
        if (!active() || task.running || current !== version) return;
        if (event.sender.isDestroyed() || !fromPage(event)) return stop(entry);
        task.running = true;
        try {
          // A return from login/navigation is never treated as consent to attach or read.
          if (!allowed) {
            if (!ready()) {
              progress('loading');
              await browser.open(url, { force: true });
            }
            return prompt();
          }
          if (!ready()) return prompt();
          progress('checking');
          if (reporting) {
            const valid = (lookup || (await store.read(owner, draftId)).revision === revision) &&
              (!usesDirectory || await sameAccount());
            if (!valid) { progress(picker ? 'refreshList' : 'changed'); return task.resolve(changed); }
            if (!active()) return;
            if (current !== version || !ready()) return prompt();
            const result = listing ? await (list ?? site.listPosts)({ page, signal }) :
              await (read ?? site.readPost)({ page, signal, ...(cardKey ? { cardKey } : { [idKey]: postId }) });
            if (!active()) return;
            if (usesDirectory && !await sameAccount()) {
              progress(picker ? 'refreshList' : 'changed');
              return task.resolve(changed);
            }
            if (!active()) return;
            if (event.sender.isDestroyed() || !fromPage(event)) return stop(entry);
            if (current !== version || !ready()) return prompt();
            if (listing) {
              if (result.status === 'cancelled') return task.resolve(cancelled);
              if (result.status !== 'listed' || !Array.isArray(result.posts)) return prompt(words.noPosts);
              const cards = site.cardPicker && result.cards !== undefined ? listedCards(result.cards) : [];
              if (!cards || result.posts.length + cards.length > 50) return prompt(words.noPosts);
              // Accept an empty page only when the adapter explicitly recognizes that state.
              const empty = site.confirmsEmpty && !result.posts.length && !cards.length;
              // Titles and IDs are transient choices. Even an over-inclusive adapter cannot pass
              // counts through this operation. Reading a selection requires another toolbar action.
              const posts = result.posts.filter(post => site.validId(post?.[idKey]) && typeof post.title === 'string' && post.title.trim())
                .map(post => ({ title: post.title, [idKey]: post[idKey] }));
              if (!empty && !posts.length && !cards.length) return prompt(words.noPosts);
              if (cards.some(card => !card.pending)) picker.bind(page, account.label, cards);
              const selectable = posts.length || picker?.choices;
              progress(empty ? 'emptyList' : selectable ? 'choosePost' : 'pendingList');
              entry.parent?.focus();
              return task.resolve({ status: 'listed', posts, ...(cards.length ? { cards } : {}) });
            }
            if (cardKey && result.status === 'changed') {
              picker.clear();
              progress('refreshList');
              return task.resolve(changed);
            }
            if (result.status === 'unverified') return prompt(result.pending ? words.pendingList : words.noMatch);
            if (result.status === 'read') {
              if (cardKey ? result.cardKey !== cardKey || !site.validId(result.postId) || result.bvid !== undefined
                : result[idKey] !== postId) return prompt(words.noMatch);
              progress('preview');
              entry.parent?.focus();
              return task.resolve({ status: 'read', [idKey]: result[idKey], ...(cardKey ? { cardKey } : {}),
                values: result.values, observedAt: result.observedAt });
            }
            return task.resolve(result);
          }
          await upload();
        } catch {
          if (!active()) return;
          progress(task.reserved ? 'partial' : reporting ? 'reportUnavailable' : 'unavailable');
          task.resolve(task.reserved ? { status: 'partial', fields: {} } : unavailable);
        } finally { task.running = false; }
      } });
    }
    function navigated() {
      if (batch) {
        // A login or document change before dispatch voids the attempt. A site
        // may navigate to its own composer only after the reservation.
        if (!task.reserved && !ready()) stop(entry);
        return;
      }
      if (cardKey) { progress('refreshList'); return task.resolve(changed); }
      if (task.running && reporting) ++version;
      else if (!task.running && !task.reserved) prompt();
    }
    page.on('did-navigate', navigated);
    page.on('did-navigate-in-page', navigated);
    try {
      if (batch) {
        if (!ready() || site.login(page.getURL())) return { status: 'unverified' };
        if (!await task.grant.valid(draft) || !active() || !ready() || !fromPage(event)) return unavailable;
        task.running = true;
        progress('checking');
        await upload();
      } else prompt();
      return await task.promise;
    } finally {
      page.removeListener('did-navigate', navigated);
      page.removeListener('did-navigate-in-page', navigated);
    }
  }

  async function handle(event, args) {
    const { op, owner, accountId, requestId, cardKey, platform = 'bilibili' } = args;
    const site = sites.get(platform);
    if (!site || !fromPage(event) || typeof owner !== 'string' || !owner || owner.length > 1024) return unavailable;
    if (op === 'approveBatch') {
      let declined = false;
      const batchId = await batches.approve(event.sender, args, async (rows, signal) => {
        if (signal.aborted || !fromPage(event)) return false;
        const accepted = await confirm({ parent: windowOf(event), rows, language: language(), signal });
        declined = !accepted;
        return accepted && !signal.aborted && !event.sender.isDestroyed() && fromPage(event);
      });
      return batchId ? { status: 'approved', batchId } : declined ? cancelled : changed;
    }
    if (op === 'endBatch') {
      if (!uuid(args.batchId)) return unavailable;
      batches.revoke(event.sender, args.batchId);
      return { status: 'closed' };
    }
    if (Object.hasOwn(args, 'batchId') && (op !== 'prepare' || !uuid(args.batchId))) return unavailable;
    if (platform === 'youtube' && !['leave', 'clear', 'stop'].includes(op) &&
        !(op === 'prepare' && uuid(args.batchId))) return unavailable;
    if (cardKey !== undefined && (!site.cardPicker || op !== 'lookup' || !uuid(cardKey) ||
        'postId' in args || 'bvid' in args)) return unavailable;
    if (op === 'leave') {
      batches.leave(owner, args.platform);
      // A legacy owner change must also dispose of any newly supported site windows.
      for (const entry of sessions.values()) {
        if (entry.owner === owner && (args.platform === undefined || entry.platform === platform)) close(entry);
      }
      return { status: 'closed' };
    }
    if (accountId !== platform && !uuid(accountId)) return unavailable;
    if (op === 'connect' && args.update !== undefined && (args.update !== true || accountId === platform)) return unavailable;
    // Connecting creates a partition before the account exists. Focusing or
    // cancelling it, and clearing an orphan, must work without a directory row.
    if (op === 'login' && accountId !== platform) {
      if (!await lookupAccount(store, owner, accountId, platform)) return changed;
      if (event.sender.isDestroyed() || !fromPage(event)) return cancelled;
    }
    // The picker and its subsequent lookup share one page, including the user's scroll
    // position. They share the account's partition with the uploader but never its document.
    const primaryKey = JSON.stringify([owner, platform, accountId]);
    const managerKey = primaryKey + ':manager';
    const key = op === 'list' || op === 'lookup' ? managerKey : primaryKey;
    const existing = sessions.get(key);
    const manager = sessions.get(managerKey);
    const primary = sessions.get(primaryKey);
    const active = [primary, manager].find(entry => entry?.task);
    if (op === 'stop') {
      if (active && active.task.id === requestId && active.task.sender === event.sender) stop(active);
      return cancelled;
    }
    const focused = active ?? primary ?? manager;
    if (op === 'focus' || (op === 'login' && focused?.browser.isOpen())) {
      const win = focused?.browser.window();
      if (win?.isMinimized()) win.restore();
      win?.show?.();
      win?.focus();
      return { status: win ? 'opened' : 'closed' };
    }
    if (!['login', 'connect', 'clear', 'prepare', 'report', 'lookup', 'list', 'review'].includes(op)) return unavailable;
    if (op === 'review') {
      if (!uuid(args.draftId)) return unavailable;
      const current = await store.read(owner, args.draftId);
      if (accountTarget(current, accountId, platform)?.status !== 'checking') return changed;
      if (accountId !== platform && !await lookupAccount(store, owner, accountId, platform)) return changed;
      if (existing !== sessions.get(key) || existing?.clearing || event.sender.isDestroyed() || !fromPage(event)) return cancelled;
      if (existing?.browser.isOpen()) {
        const win = existing.browser.window();
        if (win?.isMinimized()) win.restore();
        win?.show?.();
        win?.focus();
        if (existing.post === args.draftId || existing.review === args.draftId) return { status: 'opened' };
        return { status: 'busy' };
      }
    }
    if ((op === 'lookup' || op === 'list' || op === 'connect') && !uuid(requestId)) return unavailable;
    // Never replace a previously opened editor with an account setup page.
    if (op === 'connect' && (primary?.browser.isOpen() || manager?.browser.isOpen())) return { status: 'busy' };
    if (cardKey && (manager?.picker?.sender !== event.sender || !manager.picker.choices?.has(cardKey))) return changed;
    if (op === 'lookup' && !cardKey && !site.validId(args[site.idKey])) return unavailable;
    if (primary?.clearing || sessions.get(primaryKey)?.task || sessions.get(managerKey)?.task) return { status: 'busy' };
    if (['prepare', 'report'].includes(op) && (!uuid(args.draftId) || !uuid(requestId) || !Number.isSafeInteger(args.revision))) return unavailable;
    const entry = existing ?? sessionFor(event, key, owner, accountId, platform);
    entry.parent = windowOf(event);
    if (op === 'clear') {
      batches.leave(owner, platform, accountId);
      entry.clearing = true;
      try {
        if (manager) close(manager);
        await entry.browser.clear();
        return { status: 'cleared' };
      } finally { sessions.delete(key); }
    }
    if (op === 'review') {
      // A missing window must never recreate a blank form or dispatch the file a second time.
      entry.review = args.draftId;
      entry.browser.toolbar({ text: wordsFor(language(), platform).verify });
      await entry.browser.open(site.managementUrl);
      return { status: 'opened' };
    }
    if (op === 'login') {
      await entry.browser.open(site.homeUrl);
      return { status: 'opened' };
    }
    const wasOpen = entry.browser.isOpen();
    const task = { ...Promise.withResolvers(), id: requestId, sender: event.sender, controller: new AbortController() };
    if (op === 'list' || op === 'lookup') {
      for (const session of sessions.values()) {
        if (session.picker?.sender === event.sender && (op === 'list' || session !== entry)) session.picker.clear();
      }
      if (op === 'list' && site.cardPicker) task.picker = startPicker(entry, event.sender);
      else if (cardKey) task.picker = entry.picker;
    }
    entry.task = task;
    const abort = () => stop(entry);
    event.sender.once('destroyed', abort);
    event.sender.once('did-navigate', abort);
    try {
      if (op === 'connect') {
        const live = () => entry.task === task && !task.controller.signal.aborted && !event.sender.isDestroyed() && fromPage(event);
        task.controller.signal.addEventListener('abort', () => entry.browser.close(), { once: true });
        const update = args.update === true;
        const canUpdate = async () => {
          const row = await lookupAccount(store, owner, accountId, platform);
          return row && !row.profile?.subject;
        };
        if (update && !await canUpdate()) return changed;
        if (!live()) return cancelled;
        const result = await connectCreator({ site, browser: entry.browser, task, language: language(), live, update });
        if (update && result.status === 'connected' && !await canUpdate()) return changed;
        return live() ? result : cancelled;
      }
      return await operate(event, args, entry, task);
    } catch {
      if (task.controller.signal.aborted) return cancelled;
      if (op === 'connect') return unavailable;
      const words = wordsFor(language(), platform);
      entry.browser.toolbar({ text: op === 'prepare' ? words.unavailable : words.reportUnavailable });
      return unavailable;
    } finally {
      if (task.grant) {
        if (task.revoke) task.grant.signal.removeEventListener('abort', task.revoke);
        task.grant.finish();
        entry.browser.finishBackground?.();
      }
      if (op === 'list' && !task.picker?.choices) task.picker?.clear();
      if (!entry.post) discard(entry);
      event.sender.removeListener('destroyed', abort);
      event.sender.removeListener('did-navigate', abort);
      if (entry.task === task) delete entry.task;
      if (op === 'connect') entry.browser.close();
      // Never leave an unreachable login, error, or blank window behind.
      if (task.grant && !wasOpen && !entry.post && entry.browser.isOpen() &&
          !entry.browser.window()?.isVisible?.()) entry.browser.close();
      if (!entry.browser.isOpen() && sessions.get(key) === entry) sessions.delete(key);
    }
  }
  ipcMain.handle('desktop:social:bilibili', async (event, args) => {
    try { return await handle(event, args); } catch { return unavailable; }
  });
}
