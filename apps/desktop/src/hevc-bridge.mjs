import { pagesToken } from 'openfilm/pages-token';
import { validScene } from './hevc-native.mjs';

const CHANNEL = 'desktop:hevc-preview';

/** The tab determines the project. Neither the frame nor its messages can
 * select another project's token, a disk path or a different server. */
export function studioFilmFolder(studio, page, contents) {
  if (!studio || !page?.projectId || contents.mainFrame.origin !== studio.origin) return null;
  return `${studio.pagesOrigin}/p/${pagesToken(studio.key, page.projectId)}/`;
}

function live(contents, frame, url) {
  return !contents.isDestroyed() && !frame.isDestroyed() && !frame.detached &&
    frame.parent === contents.mainFrame && frame.url === url;
}

function filmFrame(contents, frame, folder) {
  if (!folder || !frame || !live(contents, frame, frame.url)) return false;
  const root = new URL(folder);
  const url = new URL(frame.url);
  return root.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(root.hostname) && !!root.port &&
    !root.username && !root.password && !url.username && !url.password &&
    root.pathname.endsWith('/') && frame.origin === root.origin && url.origin === root.origin &&
    url.pathname.startsWith(root.pathname) &&
    /^(?:(?:timelines|parts)\/[^/]+\/)?film\.html$/.test(url.pathname.slice(root.pathname.length));
}

// IPC carries global source ordinals. Only hevc-native can map them to
// the verified page's 0..4095 ordinals for the Windows decoder.
function checkedTracks(tracks, folder, maxRefs) {
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > 6) return null;
  const root = new URL(folder);
  const result = [];
  for (const track of tracks) {
    const { of, identity, index, refs = [] } = track ?? {};
    if (typeof of !== 'string' || of.length > 4096 || !of.startsWith(root.pathname) ||
        !/\.(mov|mp4|m4v)$/i.test(of) || /%2f|%5c|%00/i.test(of) ||
        typeof identity !== 'string' || !/^[a-f0-9]{64}$/.test(identity) ||
        !Number.isInteger(index) || index < 0 || index >= 65536 ||
        !Array.isArray(refs) || refs.length > maxRefs || new Set(refs).size !== refs.length) return null;
    for (const ref of refs) if (!Number.isInteger(ref) || ref < 0 || ref >= 65536 || ref === index) return null;
    const media = new URL(of, root);
    if (media.origin !== root.origin || media.pathname !== of) return null;
    result.push({ of, identity, index, refs });
  }
  return result;
}

/** The renderer can only ask for indexed packets within its Film document.
 * Authorize again on every request so reusing a tab never reuses its grant. */
export function registerHevcBridge({ ipcMain, sharedTexture, createNativePreview, authorize }) {
  // Automatic composition is only for the verified desktop display curve.
  // 0 keeps P010, 1 also allows the original native HLG path on HDR displays.
  const choice = process.env.OPENFILM_GPU_EFFECTS;
  const automatic = choice == null;
  const gpuEffects = automatic || choice === '1';
  const sessions = new Map();
  let sweep;
  function drop(frame, session) {
    if (!session || sessions.get(frame) !== session) return;
    sessions.delete(frame);
    session.active?.controller.abort();
    if (!sessions.size) { clearInterval(sweep); sweep = null; }
    void session.engine.then(engine => engine?.close()).catch(() => {});
  }
  // A crashed/detached subframe may never send its pagehide notification.
  function prune() {
    for (const [frame, session] of sessions) {
      try { if (live(session.contents, frame, session.url)) continue; } catch { /* frame destroyed */ }
      drop(frame, session);
    }
  }
  ipcMain.handle(CHANNEL, async (event, msg) => {
    const contents = event.sender, frame = event.senderFrame;
    if (!frame) return false;
    let session = sessions.get(frame);
    try {
      if (msg?.type === 'close') { drop(frame, session); return true; }
      if (!sharedTexture?.sendSharedTexture || frame.parent !== contents.mainFrame) return false;
      const folder = authorize(event);
      if (!filmFrame(contents, frame, folder)) { drop(frame, session); return false; }
      if (session && (session.folder !== folder || session.url !== frame.url)) {
        drop(frame, session);
        session = null;
      }
      if (msg?.type === 'probe') {
        if (!session) {
          session = { contents, folder, url: frame.url, engine: Promise.resolve(createNativePreview({ sharedTexture })) };
          sessions.set(frame, session);
          const prepared = await session.engine;
          if (sessions.get(frame) !== session) return false;
          prepared?.warm?.();
          sweep ??= setInterval(prune, 1000).unref();
        }
        const engine = await session.engine;
        if (typeof engine?.request !== 'function') { drop(frame, session); return false; }
        if (sessions.get(frame) !== session || !live(contents, frame, session.url)) return false;
        if (automatic) return { gpuEffects: true, standardDisplayOnly: true };
        return gpuEffects ? { gpuEffects: true } : true;
      }
      if (msg?.type === 'idle' && session && !session.active) {
        const engine = await session.engine;
        if (session.active || sessions.get(frame) !== session || !live(contents, frame, session.url)) return false;
        return engine?.retire?.() === true;
      }
      if (!session || !Number.isSafeInteger(msg?.id) || msg.id < 0) return false;
      if (msg.type === 'cancel') {
        if (session.active?.id !== msg.id) return false;
        session.active.controller.abort();
        session.active = null;
        return true;
      }
      if (msg.type !== 'decode' || session.active) return false;
      if (msg.scene !== undefined && (!gpuEffects || (automatic && msg.scene?.[0]?.[63] !== 1))) return false;
      const maxRefs = msg.scene ? (msg.stream === undefined ? 7 : 2) : (msg.stream === undefined ? 2 : 1);
      const tracks = checkedTracks(msg.tracks, folder, maxRefs);
      if (!tracks || !validScene(tracks, msg.scene, msg.stream)) return false;
      const controller = new AbortController();
      session.active = { id: msg.id, controller };
      try {
        const engine = await session.engine;
        if (controller.signal.aborted || sessions.get(frame) !== session || !live(contents, frame, session.url)) return false;
        // An extra GPU fence is worthwhile only when the editor has an
        // immediate consumer for this drag target. Never split planar lanes.
        const progressive = msg.early === true && !!msg.scene &&
          msg.stream === undefined && tracks[0].refs.length >= 3;
        const result = await engine.request(frame, msg.id, tracks, folder, msg.scene, controller.signal, msg.stream, progressive);
        if (controller.signal.aborted || sessions.get(frame) !== session || !live(contents, frame, session.url)) return false;
        if (result === 'pressure') return msg.scene && !msg.stream && tracks[0].refs.length ? 'pressure' : false;
        return true;
      } catch {
        // The engine has stopped its helper. The page draws without it, and
        // decides when to ask this session again.
        return false;
      } finally {
        if (session.active?.controller === controller) session.active = null;
      }
    } catch {
      drop(frame, session);
      return false;
    }
  });
  return () => {
    ipcMain.removeHandler(CHANNEL);
    for (const [frame, session] of sessions) drop(frame, session);
  };
}
