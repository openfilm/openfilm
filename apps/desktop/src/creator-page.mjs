/**
 * One native toolbar action in an isolated creator window. Only the desktop site adapters
 * supply executable code, origins, paths, field names and exact document transitions.
 */
import { setTimeout as pause } from 'node:timers/promises';

async function scoped(page, mode, signal, site, run) {
  const { origin, canOperate, uploadPage } = site;
  // Only built-in adapters supply this fixed selector table and ID resolver.
  // Bind them inside the isolated world, so work URLs never leave the page.
  const script = fn => site.controls
    ? '(' + fn + ').bind(null,' + JSON.stringify(site.controls) + ',(' + site.resolveId + '))' : fn.toString();
  let address = page.getURL();
  let navigated = false, videoDispatched = false, composing = false, editingCover = false;
  // Douyin uses pushState to mount its editor immediately after taking the file.
  // Permit just this transition, in the original document with the same isolated receipt.
  function advance(next) {
    if (!videoDispatched || composing || mode !== 'upload' || !site.editor || !site.editor(next)) return false;
    address = next;
    composing = true;
    return true;
  }
  const navigation = (event, url, inPlace, main) => {
    if (!(event.isMainFrame ?? main)) return;
    const next = event.url ?? url;
    if (event.isSameDocument ?? event.isInPlace ?? inPlace) {
      // Xiaohongshu pushes an identical history entry for its cover overlay.
      // Keep the original receipt and document. A reload or a new URL still ends it.
      if (editingCover && site.coverHistory && next === address) return;
      if (advance(next)) return;
    }
    navigated = true;
  };
  const check = () => {
    signal.throwIfAborted();
    if (navigated) throw new Error('Navigation during operation');
    if (page.isDestroyed()) throw new Error('Closed page');
    const current = page.getURL();
    if (current !== address && !advance(current)) throw new Error('Unexpected page');
    if (!canOperate(address, composing ? 'compose' : mode)) throw new Error('Unexpected page');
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
      await visit(frameTree, frames, true);
      return frames;
    }
    async function visit({ frame, childFrames = [] }, frames, main = false) {
      const url = new URL(frame.url);
      if ((site.topOnly && !main) || url.origin !== origin || url.protocol !== 'https:' || url.username || url.password) return;
      if (frames.length >= 8) throw new Error('Ambiguous frame tree');
      const href = frame.url + (frame.urlFragment ?? '');
      if (site.topOnly && href !== address) throw new Error('Creator page changed');
      const { executionContextId: contextId } = await command('Page.createIsolatedWorld', {
        frameId: frame.id, worldName: 'OpenFilm.Creator.' + mode,
      });
      // Bind each operation to the original document and visible, same-origin iframe chain.
      const evaluate = async (expression, byValue = true, receiver) => {
        check();
        const program = `(() => {
          if (location.href !== ${JSON.stringify(main && composing ? address : href)} || location.origin !== ${JSON.stringify(origin)}) return null;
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
      const invoke = (fn, ...args) => evaluate('(' + script(fn) + ')(...' + JSON.stringify(args) + ')');
      const inputOf = async (selector, paired = false) => {
        if (typeof selector !== 'string' || !selector || selector.length > 1000) throw new Error('No file selector');
        const objectId = await evaluate(`(() => {
          const items = document.querySelectorAll(${JSON.stringify(selector)});
          // For two labelled tiles the isolated reader has already pinned the exact input.
          const el = ${paired ? 'this.activeCoverInput' : 'items[0]'};
          return items.length === ${paired ? 2 : 1} && [...items].includes(el) &&
            el instanceof HTMLInputElement && el.type === 'file' &&
            el.isConnected && !el.disabled && !el.webkitdirectory && !el.files.length ? el : null;
        })()`, false, paired ? receipt : undefined);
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
        if (main && name === 'cover' && videoDispatched) editingCover = true;
        receipt ??= await evaluate('({})', false);
        if (!receipt) throw new Error('No upload document');
        return evaluate('(' + script(uploadPage) + ')(' + JSON.stringify(name) + ',' + JSON.stringify(input) + ',this)', true, receipt);
      };
      const attach = async (node, file, kind) => {
        if (kind === 'video' && main) videoDispatched = true;
        await command('DOM.setFileInputFiles', { objectId: node, files: [file] });
        const { exceptionDetails } = await command('Runtime.callFunctionOn', {
          objectId: receipt, functionDeclaration: 'function(node, kind) { this[kind] = node.files[0] ?? null; }',
          arguments: [{ objectId: node }, { value: kind }], userGesture: false,
        });
        if (exceptionDetails) throw new Error('File control changed');
      };
      // Some sites render buttons instead of links. A backend DOM node is scoped
      // to this renderer. It lets the picker reject replacements even after detach.
      const bind = async (fn, ...args) => {
        const objectId = await evaluate('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', false);
        if (!objectId) return null;
        const { node } = await command('DOM.describeNode', { objectId, depth: 0 });
        if (!Number.isSafeInteger(node.backendNodeId) || node.nodeType !== 1) return null;
        return {
          nodeId: node.backendNodeId, loader: frame.loaderId,
          invoke: (fn, ...params) => evaluate('(' + fn.toString() + ').call(this,...' + JSON.stringify(params) + ')', true, objectId),
        };
      };
      frames.push({ id: frame.id, main, invoke, bind, inputOf, sameInput, upload, attach });
      for (const child of childFrames) await visit(child, frames);
    }
    return await run(discover, command);
  } finally {
    page.removeListener?.('did-start-navigation', navigation);
    if (debug.isAttached()) debug.detach();
  }
}

const marks = ['matched', 'missing', 'conflict', 'pending', 'skip'];
const keys = ['video', 'title', 'body', 'tags', 'cover'];
const checked = result => ({
  ...Object.fromEntries(keys.map(key => [key, marks.includes(result?.[key]) ? result[key] : 'pending'])),
  ...(result?.siteCheck === 'pending' ? { siteCheck: 'pending' } : {}),
});

/** Authorized by the native toolbar or a single-use batch grant. Never retry a dispatch. */
export async function fillCreatorPost({ page, signal, input, videoPath, coverPath, portraitPath, beforeVideo, beforeAttach, progress, awaitVerification }, site) {
  const { uploadPage } = site;
  let committed = false;
  let sent = false;
  const dualCover = Boolean(portraitPath);
  const targetedCover = dualCover || Boolean(input.coverRatio);
  let portrait = false, portraitSent = false;
  let coverSent = false;
  let coverOpened = false;
  let coverConfirmed = false;
  const result = (status, fields) => ({ status, committed, sent, coverSent, fields: checked(fields) });
  if (targetedCover && (!site.dualCover || !coverPath || !input.cover || (dualCover && input.coverRatio && input.coverRatio !== '4:3'))) return result('unavailable');
  try {
    return await scoped(page, 'upload', signal, site, async (discover, command) => {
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
      // If the site asks the person to verify their account, stop at the current step.
      // A fresh native action can resume the same document, never the video dispatch.
      let paused = 0;
      const operationTime = () => Date.now() - paused;
      async function action(name, options, canPause = true) {
        for (;;) {
          const value = await form.upload(name, {
            ...input, dualCover, portrait, coverSent: portrait ? portraitSent : coverSent, coverOpened, ...options,
          });
          if (value?.status !== 'verification') return value;
          if (!canPause || !sent || !awaitVerification) return { status: 'blocked' };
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
      // A disk write and editor recheck intervened since the original grant.
      if (beforeAttach && !await beforeAttach()) return result('partial');
      if (current?.status !== 'file' || current.selector !== video.selector ||
          !await form.sameInput(node, await form.inputOf(current.selector))) return result('partial');
      signal.throwIfAborted();
      sent = true;
      await form.attach(node, videoPath, 'video');
      progress('filling');
      const until = operationTime() + (site.formTimeout ?? 45_000);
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
        let coverUntil = operationTime() + 22_000;
        while (operationTime() < coverUntil) {
          await pause(400, undefined, { signal });
          const cover = await action('cover');
          if (!cover || cover.status === 'blocked') break;
          // Some editors reveal their cover action only on a real pointer hover.
          // Never synthesize a click at these coordinates.
          if (cover.status === 'hover' && site.hoverCover && form.main && !coverOpened && !coverSent) {
            const { x, y } = cover;
            if (![x, y].every(n => Number.isSafeInteger(n) && n >= 0)) break;
            await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
            continue;
          }
          if (cover.status === 'opened') coverOpened = true;
          if (cover.status === 'confirmed') {
            if (dualCover && !portrait && coverSent) {
              portrait = true;
              coverOpened = cover.nextOpened === true;
              coverUntil = operationTime() + 22_000;
              continue;
            }
            coverConfirmed = dualCover ? portraitSent : coverSent;
            break;
          }
          if (cover.status === 'file') {
            if (portrait ? portraitSent : coverSent) break;
            const paired = targetedCover && cover.paired === true;
            const node = await form.inputOf(cover.selector, paired);
            // For a specified crop, check the slot label again after the disk check. A challenge
            // between approval and dispatch hands off to the person instead of waiting on a stale grant.
            if (targetedCover && beforeAttach && !await beforeAttach('cover')) return result('partial');
            const current = await action('cover', undefined, !targetedCover);
            if (current?.status !== 'file' || current.selector !== cover.selector || current.paired !== cover.paired ||
                !await form.sameInput(node, await form.inputOf(current.selector, paired))) return result('partial');
            if (!targetedCover && beforeAttach && !await beforeAttach('cover')) return result('partial');
            signal.throwIfAborted();
            if (portrait) portraitSent = true;
            else coverSent = true;
            await form.attach(node, portrait ? portraitPath : coverPath, portrait ? 'portrait' : 'cover');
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
      if (dualCover && coverSent && !portraitSent) verification.cover = 'pending';
      return result(keys.every(key => ['matched', 'skip'].includes(verification[key])) ? 'prepared' : 'partial', verification);
    });
  } catch {
    return result(committed ? 'partial' : signal.aborted ? 'cancelled' : 'unavailable');
  }
}

export async function listCreatorPosts({ page, signal }, site) {
  const { listPage, idKey, validId } = site;
  const unknown = { status: 'unverified' };
  try {
    return await scoped(page, 'list', signal, site, async discover => {
      const posts = [];
      const frames = await discover();
      const cards = await site.listCards?.(page, frames.find(frame => frame.main));
      if (cards) return cards;
      let listed = false;
      for (const frame of frames) {
        const result = await frame.invoke(listPage);
        if (result?.status !== 'listed') continue;
        if (listed || !Array.isArray(result.posts) || result.posts.length > 50) return unknown;
        listed = true;
        for (const { [idKey]: id, title } of result.posts) {
          if (!validId(id) ||
              typeof title !== 'string' || !title.trim() || title.length > 240 || posts.some(p => p[idKey] === id)) return unknown;
          posts.push({ [idKey]: id, title });
        }
      }
      return listed ? { status: 'listed', posts } : unknown;
    });
  } catch { return signal.aborted ? { status: 'cancelled' } : unknown; }
}

export async function readCreatorPost(args, site) {
  const { reportPage, idKey, validId, metrics } = site;
  const { page, signal, [idKey]: id } = args;
  const choice = args.cardKey !== undefined;
  if (choice ? !site.readCard || id !== undefined : !validId(id)) return { status: 'unverified' };
  try {
    return await scoped(page, 'report', signal, site, async (discover, command) => {
      const frames = await discover();
      const selected = await site.readCard?.(args, frames.find(frame => frame.main), command);
      if (selected) return selected;
      if (choice) return { status: 'changed' };
      const found = [];
      for (const frame of frames) {
        const row = await frame.invoke(reportPage, id);
        if (row?.status === 'ambiguous') return { status: 'unverified' };
        if (row?.status === 'ok' && row[idKey] === id) found.push(row);
      }
      if (found.length !== 1) return { status: 'unverified' };
      const values = {};
      for (const key of metrics) {
        const value = found[0].values?.[key];
        if (Number.isSafeInteger(value) && value >= 0) values[key] = value;
      }
      return Object.keys(values).length ? { status: 'read', [idKey]: id, values, observedAt: Date.now() } : { status: 'unverified' };
    });
  } catch { return { status: signal.aborted ? 'cancelled' : 'unverified' }; }
}
