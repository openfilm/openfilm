/**
 * A single user-initiated operation in the dedicated Bilibili view. No browser commands come from the renderer.
 * The platform never receives a local path. Chromium attaches the authorized file to one exact input node.
 */
import { setTimeout as pause } from 'node:timers/promises';
import { uploadPage } from './bilibili-upload.mjs';
import { reportPage } from './bilibili-report.mjs';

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
  if (mode === 'report') return /^\/platform\/(?:upload-manager\/article|data-up\/video(?:\/dataCenter\/video)?)\/?$/.test(url.pathname);
  if (mode !== 'upload' || !/^\/platform\/upload\/video(?:\/frame)?\/?$/.test(url.pathname)) return false;
  for (const [key, value] of url.searchParams) {
    if (/^(?:bvid|aid|archive_?id|draft_?id)$/i.test(key) || (/^type$/i.test(key) && /^edit$/i.test(value))) return false;
  }
  return true;
}

async function scoped(page, mode, signal, run) {
  const address = page.getURL();
  const check = () => {
    signal.throwIfAborted();
    if (page.isDestroyed() || page.getURL() !== address || !canOperate(address, mode)) throw new Error('Unexpected page');
  };
  check();
  const debug = page.debugger;
  if (debug.isAttached()) throw new Error('View in use');
  debug.attach('1.3');
  async function command(name, params) {
    check();
    let timer;
    try {
      return await Promise.race([
        debug.sendCommand(name, params),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Page timeout')), 5000); }),
      ]);
    } finally { clearTimeout(timer); }
  }
  try {
    const { frameTree } = await command('Page.getFrameTree', {});
    const frames = [];
    async function visit({ frame, childFrames = [] }) {
      if (!member(frame.url)) return;
      if (frames.length >= 8) throw new Error('Ambiguous frame tree');
      const href = frame.url + (frame.urlFragment ?? '');
      const { executionContextId: contextId } = await command('Page.createIsolatedWorld', {
        frameId: frame.id, worldName: 'OpenFilm.Creator.' + mode,
      });
      // Bind each operation to the original document and visible, same-origin iframe chain.
      const evaluate = async (expression, byValue = true) => {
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
        const { result, exceptionDetails } = await command('Runtime.evaluate', {
          expression: program, contextId, returnByValue: byValue, awaitPromise: true, userGesture: false,
        });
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
      frames.push({ invoke, inputOf, sameInput });
      for (const child of childFrames) await visit(child);
    }
    await visit(frameTree);
    return await run(frames, (objectId, file) => command('DOM.setFileInputFiles', { objectId, files: [file] }));
  } finally {
    if (debug.isAttached()) debug.detach();
  }
}

const marks = ['matched', 'missing', 'conflict', 'pending', 'skip'];
const keys = ['video', 'title', 'body', 'tags', 'cover'];
const checked = result => Object.fromEntries(keys.map(key => [key, marks.includes(result?.[key]) ? result[key] : 'pending']));

/** Called only from the browser's own toolbar. No retries after dispatch, even if Chromium loses the document. */
export async function fillPost({ page, signal, input, videoPath, coverPath, beforeVideo, progress }) {
  let committed = false;
  let sent = false;
  let coverSent = false;
  let coverOpened = false;
  let coverConfirmed = false;
  const result = (status, fields) => ({ status, committed, sent, coverSent, fields: checked(fields) });
  try {
    return await scoped(page, 'upload', signal, async (frames, attach) => {
      const matches = [];
      for (const frame of frames) {
        const state = await frame.invoke(uploadPage, 'probe', { filename: input.filename });
        if (!state || state.status === 'waiting') continue;
        if (state.status !== 'ready') return result('occupied');
        matches.push(frame);
      }
      if (matches.length !== 1) return result('unavailable');
      const form = matches[0];
      const action = (name) => form.invoke(uploadPage, name, { ...input, coverSent, coverOpened });
      const video = await action('video');
      if (video?.status !== 'file') return result('unavailable');
      const node = await form.inputOf(video.selector);
      // Commit the local handoff before the first byte can leave. A conflict or changed file blocks the upload.
      if (!await beforeVideo()) return result('changed');
      committed = true;
      // Never retry a committed operation, even if no file has left yet. Don't replace a manual
      // selection or attach to a new input that appeared while the handoff was being saved.
      const current = await action('video');
      if (current?.status !== 'file' || current.selector !== video.selector ||
          !await form.sameInput(node, await form.inputOf(current.selector))) return result('partial');
      signal.throwIfAborted();
      sent = true;
      await attach(node, videoPath);
      progress('filling');
      const until = Date.now() + 45_000;
      let state;
      while (Date.now() < until) {
        await pause(400, undefined, { signal });
        state = await action('fields');
        if (!state || state.status === 'blocked') return result('partial', state);
        if (state.status === 'form') break;
      }
      if (state?.status !== 'form') return result('partial', state);
      if (coverPath) {
        progress('cover');
        const coverUntil = Date.now() + 22_000;
        while (Date.now() < coverUntil) {
          await pause(400, undefined, { signal });
          const cover = await action('cover');
          if (!cover || cover.status === 'blocked') break;
          if (cover.status === 'opened') coverOpened = true;
          if (cover.status === 'confirmed') { coverConfirmed = coverSent; break; }
          if (cover.status === 'file') {
            if (coverSent) break;
            const node = await form.inputOf(cover.selector);
            coverSent = true;
            await attach(node, coverPath);
          }
        }
      }
      await pause(650, undefined, { signal });
      const verification = checked(await action('verify'));
      if (input.cover && !coverSent) verification.cover = 'missing';
      if (!coverConfirmed && verification.cover === 'matched') verification.cover = 'pending';
      return result(keys.every(key => ['matched', 'skip'].includes(verification[key])) ? 'prepared' : 'partial', verification);
    });
  } catch {
    return result(committed ? 'partial' : signal.aborted ? 'cancelled' : 'unavailable');
  }
}

export async function readPost({ page, bvid, signal }) {
  try {
    return await scoped(page, 'report', signal, async frames => {
      const found = [];
      for (const frame of frames) {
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
