/**
 * A single user-initiated operation in the dedicated Bilibili view. No browser commands come from the renderer.
 * The platform never receives a local path. Chromium attaches the authorized file to one exact input node.
 */
import { setTimeout as pause } from 'node:timers/promises';
import { uploadPage } from './bilibili-upload.mjs';
import { listPage, reportPage } from './bilibili-report.mjs';

export const uploadUrl = 'https://member.bilibili.com/platform/upload/video/frame';

function member(address) {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && url.host === 'member.bilibili.com' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function canOperate(address, mode) {
  const url = member(address);
  if (!url) return false;
  if (mode === 'list') return /^\/platform\/upload-manager\/article\/?$/.test(url.pathname);
  if (mode === 'report') return /^\/platform\/(?:upload-manager\/article|data-up\/video(?:\/dataCenter\/video)?)\/?$/.test(url.pathname);
  if (mode !== 'upload' || !/^\/platform\/upload\/video(?:\/frame)?\/?$/.test(url.pathname)) return false;
  const params = new URLSearchParams(url.searchParams);
  for (const [key, value] of new URLSearchParams(url.hash.slice(1).replace(/^.*?\?/, ''))) params.append(key, value);
  for (const [key, value] of params) {
    if (/^(?:bvid|aid|archive_?id|draft_?id)$/i.test(key) || (/^type$/i.test(key) && /^edit$/i.test(value))) return false;
  }
  return true;
}

async function scoped(page, mode, signal, run) {
  const address = page.getURL();
  let navigated = false;
  const navigation = (event, _url, _inPlace, main) => {
    if (event.isMainFrame ?? main) navigated = true;
  };
  const check = () => {
    signal.throwIfAborted();
    if (navigated) throw new Error('Navigation during operation');
    if (page.isDestroyed() || page.getURL() !== address || !canOperate(address, mode)) throw new Error('Unexpected page');
  };
  check();
  const debug = page.debugger;
  if (debug.isAttached()) throw new Error('View in use');
  debug.attach('1.3');
  page.on?.('did-start-navigation', navigation);
  async function command(name, params) {
    check();
    let timer;
    try {
      const reply = await Promise.race([
        debug.sendCommand(name, params),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Page timeout')), 5000); }),
      ]);
      check();
      return reply;
    } finally { clearTimeout(timer); }
  }
  try {
    let documentId;
    // The uploader can be mounted as a same-origin iframe after the initial page load.
    // Recheck the frame tree after reservation, but never switch to a different form.
    async function discover() {
      const { frameTree } = await command('Page.getFrameTree', {});
      documentId ??= frameTree.frame.loaderId;
      if (frameTree.frame.loaderId !== documentId) throw new Error('Document changed');
      const frames = [];
      await visit(frameTree, frames);
      return frames;
    }
    async function visit({ frame, childFrames = [] }, frames) {
      if (!member(frame.url)) return;
      if (frames.length >= 8) throw new Error('Ambiguous frame tree');
      const href = frame.url + (frame.urlFragment ?? '');
      const { executionContextId: contextId } = await command('Page.createIsolatedWorld', {
        frameId: frame.id, worldName: 'OpenFilm.Creator.' + mode,
      });
      // Bind each operation to the original document and visible, same-origin iframe chain.
      const evaluate = async (expression, byValue = true, receiver) => {
        const program = `(() => {
          if (location.href !== ${JSON.stringify(href)} || location.origin !== 'https://member.bilibili.com') return null;
          let w = window;
          while (w !== w.top) {
            const el = w.frameElement;
            if (!el || !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) ||
                el.clientWidth < 200 || el.clientHeight < 100) return null;
            w = w.parent;
          }
          return (${expression});
        })()`;
        const options = { returnByValue: byValue, awaitPromise: true, userGesture: false };
        const { result, exceptionDetails } = receiver
          ? await command('Runtime.callFunctionOn', { objectId: receiver, functionDeclaration: 'function() { return ' + program + '; }', ...options })
          : await command('Runtime.evaluate', { expression: program, contextId, ...options });
        if (exceptionDetails) throw new Error('Document changed');
        return byValue ? result.value : result.objectId;
      };
      const invoke = (fn, ...args) => evaluate('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
      const inputOf = async selector => {
        if (typeof selector !== 'string' || !selector || selector.length > 1000) throw new Error('No file selector');
        const objectId = await evaluate(`(() => {
          const items = document.querySelectorAll(${JSON.stringify(selector)});
          const el = items[0];
          return items.length === 1 && el instanceof HTMLInputElement && el.type === 'file' &&
            el.isConnected && !el.disabled && !el.webkitdirectory && !el.files.length ? el : null;
        })()`, false);
        if (!objectId) throw new Error('File control changed');
        return objectId;
      };
      // A storage write can outlive the page's original input. Two handles may name the same
      // DOM element even when Chromium assigned distinct remote object IDs.
      const sameInput = async (original, current) => {
        const { result } = await command('Runtime.callFunctionOn', {
          objectId: original, functionDeclaration: 'function (node) { return this === node && this.isConnected && !this.files.length; }',
          arguments: [{ objectId: current }], returnByValue: true, userGesture: false,
        });
        return result?.value === true;
      };
      // Keep the File objects and cover preview identity in this one isolated world. Nothing
      // is attached to the page or sent back to the host, even for two files with the same name.
      let receipt;
      const upload = async (name, input) => {
        receipt ??= await evaluate('({})', false);
        if (!receipt) throw new Error('No upload document');
        return evaluate('(' + uploadPage + ')(' + JSON.stringify(name) + ',' + JSON.stringify(input) + ',this)', true, receipt);
      };
      const attach = async (node, file, kind) => {
        await command('DOM.setFileInputFiles', { objectId: node, files: [file] });
        const { exceptionDetails } = await command('Runtime.callFunctionOn', {
          objectId: receipt, functionDeclaration: 'function(node, kind) { this[kind] = node.files[0] ?? null; }',
          arguments: [{ objectId: node }, { value: kind }], userGesture: false,
        });
        if (exceptionDetails) throw new Error('File control changed');
      };
      frames.push({ id: frame.id, invoke, inputOf, sameInput, upload, attach });
      for (const child of childFrames) await visit(child, frames);
    }
    return await run(discover);
  } finally {
    page.removeListener?.('did-start-navigation', navigation);
    if (debug.isAttached()) debug.detach();
  }
}

const marks = ['matched', 'missing', 'conflict', 'pending', 'skip'];
const keys = ['video', 'title', 'body', 'tags', 'cover'];
const checked = result => Object.fromEntries(keys.map(key => [key, marks.includes(result?.[key]) ? result[key] : 'pending']));

/** Called only from the browser's own toolbar. No retries after dispatch, even if Chromium loses the document. */
export async function fillPost({ page, signal, input, videoPath, coverPath, beforeVideo, progress, awaitVerification }) {
  let committed = false;
  let sent = false;
  let coverSent = false;
  let coverOpened = false;
  let coverConfirmed = false;
  const result = (status, fields) => ({ status, committed, sent, coverSent, fields: checked(fields) });
  try {
    return await scoped(page, 'upload', signal, async discover => {
      const probe = async () => {
        let found;
        for (const frame of await discover()) {
          const state = await frame.invoke(uploadPage, 'probe', { filename: input.filename });
          if (!state || state.status === 'waiting') continue;
          if (state.status === 'verification') return { status: 'unavailable', verification: true };
          if (state.status === 'blocked') return { status: 'unavailable' };
          if (state.status !== 'ready' || found) return { status: 'occupied' };
          found = frame;
        }
        return found ? { status: 'ready', form: found } : { status: 'waiting' };
      };
      const startBy = Date.now() + 3500;
      let surface = await probe();
      while (surface.status === 'waiting' && Date.now() < startBy) {
        await pause(250, undefined, { signal });
        surface = await probe();
      }
      if (surface.verification) return { ...result('unavailable'), verification: true };
      if (!surface.form) return result(surface.status === 'occupied' ? 'occupied' : 'unavailable');
      const { form } = surface;
      // If Bilibili asks the person to verify their account, stop at the current step.
      // A fresh native action can resume the same document, never the video dispatch.
      let paused = 0;
      const operationTime = () => Date.now() - paused;
      async function action(name, options) {
        for (;;) {
          const value = await form.upload(name, { ...input, coverSent, coverOpened, ...options });
          if (value?.status !== 'verification') return value;
          if (!sent || !awaitVerification) return { status: 'blocked' };
          const start = Date.now();
          if (!await awaitVerification()) throw new Error('Verification not resumed');
          paused += Date.now() - start;
          signal.throwIfAborted();
          progress(name === 'cover' ? 'cover' : 'filling');
        }
      }
      const video = await action('video');
      if (video?.status !== 'file') return result('unavailable');
      const node = await form.inputOf(video.selector);
      // Commit the local handoff before the first byte can leave. A conflict or changed file blocks the upload.
      if (!await beforeVideo()) return result('changed');
      committed = true;
      // Never retry a committed operation, even if no file has left yet. Don't replace a manual
      // selection or attach to a new input that appeared while the handoff was being saved.
      if ((await probe()).form?.id !== form.id) return result('partial');
      const current = await action('video');
      if (current?.status !== 'file' || current.selector !== video.selector ||
          !await form.sameInput(node, await form.inputOf(current.selector))) return result('partial');
      signal.throwIfAborted();
      sent = true;
      await form.attach(node, videoPath, 'video');
      progress('filling');
      const until = operationTime() + 45_000;
      let state, controlsBy;
      while (operationTime() < until) {
        await pause(400, undefined, { signal });
        state = await action('fields', { waitForControls: !controlsBy || operationTime() < controlsBy });
        if (state?.status === 'mounting') controlsBy ??= operationTime() + 2500;
        if (!state || state.status === 'blocked') return result('partial', state);
        if (state.status === 'form') break;
      }
      if (state?.status !== 'form' || Object.values(state).includes('conflict')) return result('partial', state);
      if (coverPath) {
        progress('cover');
        const coverUntil = operationTime() + 22_000;
        while (operationTime() < coverUntil) {
          await pause(400, undefined, { signal });
          const cover = await action('cover');
          if (!cover || cover.status === 'blocked') break;
          if (cover.status === 'opened') coverOpened = true;
          if (cover.status === 'confirmed') { coverConfirmed = coverSent; break; }
          if (cover.status === 'file') {
            if (coverSent) break;
            const node = await form.inputOf(cover.selector);
            const current = await action('cover');
            if (current?.status !== 'file' || current.selector !== cover.selector ||
                !await form.sameInput(node, await form.inputOf(current.selector))) return result('partial');
            coverSent = true;
            await form.attach(node, coverPath, 'cover');
          }
        }
      }
      // Some upload progress and preview updates lag behind the form's own events.
      // Allow them to settle without replaying a single write or retrying an upload.
      const verifyBy = operationTime() + 5000;
      let verification;
      do {
        await pause(650, undefined, { signal });
        const status = await action('verify');
        if (status?.status !== 'form') return result('partial');
        const previous = verification;
        verification = checked(status);
        if (Object.values(verification).includes('conflict')) break;
        // The editor can close before the new preview appears. Automatic tags can
        // also replace the selected ones just after the file row says "complete".
        if (verification.video === 'pending') continue;
        if (coverConfirmed && ['missing', 'pending'].includes(verification.cover)) continue;
        if (verification.tags === 'matched' && previous?.video !== 'matched') continue;
        break;
      } while (operationTime() < verifyBy);
      if (input.cover && !coverSent) verification.cover = 'missing';
      if (!coverConfirmed && verification.cover === 'matched') verification.cover = 'pending';
      return result(keys.every(key => ['matched', 'skip'].includes(verification[key])) ? 'prepared' : 'partial', verification);
    });
  } catch {
    return result(committed ? 'partial' : signal.aborted ? 'cancelled' : 'unavailable');
  }
}

export async function listPosts({ page, signal }) {
  const unknown = { status: 'unverified' };
  try {
    return await scoped(page, 'list', signal, async discover => {
      const posts = [];
      for (const frame of await discover()) {
        const result = await frame.invoke(listPage);
        if (result?.status !== 'listed') continue;
        if (posts.length || !Array.isArray(result.posts) || result.posts.length > 50) return unknown;
        for (const { bvid, title } of result.posts) {
          if (typeof bvid !== 'string' || !/^BV[a-zA-Z0-9]{10}$/.test(bvid) ||
              typeof title !== 'string' || !title.trim() || title.length > 240 || posts.some(p => p.bvid === bvid)) return unknown;
          posts.push({ bvid, title });
        }
      }
      return posts.length ? { status: 'listed', posts } : unknown;
    });
  } catch { return signal.aborted ? { status: 'cancelled' } : unknown; }
}

export async function readPost({ page, bvid, signal }) {
  try {
    return await scoped(page, 'report', signal, async discover => {
      const found = [];
      for (const frame of await discover()) {
        const row = await frame.invoke(reportPage, bvid);
        if (row?.status === 'ambiguous') return { status: 'unverified' };
        if (row?.status === 'ok' && row.bvid === bvid) found.push(row);
      }
      if (found.length !== 1) return { status: 'unverified' };
      const values = {};
      for (const key of ['views', 'likes', 'comments', 'shares', 'saves', 'coins', 'danmaku']) {
        const value = found[0].values?.[key];
        if (Number.isSafeInteger(value) && value >= 0) values[key] = value;
      }
      return Object.keys(values).length ? { status: 'read', bvid, values, observedAt: Date.now() } : { status: 'unverified' };
    });
  } catch { return { status: signal.aborted ? 'cancelled' : 'unverified' }; }
}
