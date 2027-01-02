/**
 * The window's page: Studio's editor with the chat beside it, one page (shell/). What happens between them happens in
 * the page (shell/bridge.ts); this is only what the app itself does for it: the agents (its own and the person's),
 * a file on the disk, the window, updates. Every call goes through the main process, which checks it comes from this
 * page's own frame.
 */
const { contextBridge, ipcRenderer, webFrame, webUtils, sharedTexture } = require('electron');

// A VideoFrame cannot be transferred from Studio into a different agent
// cluster. Receive it in the Film frame's isolated world and transfer only
// within that document. No IPC object, texture handle or desktop API crosses.
function receivePictures() {
  if (window.parent !== window.top || location.protocol !== 'http:' ||
      !['localhost', '127.0.0.1'].includes(location.hostname) || !location.pathname.endsWith('/film.html')) return;
  const channel = 'desktop:hevc-preview';
  const origin = location.origin;
  const send = (msg) => ipcRenderer.invoke(channel, msg);
  const post = (type, data = {}) => window.postMessage({ source: 'openfilm-gpu', type, ...data }, origin, data.frame ? [data.frame] : []);
  let probe, ready = false, gpuEffects = false, standardDisplayOnly = false, pending;
  const supportedDisplay = () => !standardDisplayOnly || (typeof window.matchMedia === 'function' &&
    window.matchMedia('(dynamic-range: standard)').matches && !window.matchMedia('(dynamic-range: high)').matches &&
    window.matchMedia('(color-gamut: srgb)').matches && !window.matchMedia('(color-gamut: p3)').matches);
  // Sandbox preloads cannot import our main-process validator. Bound and
  // validate the layer uniforms here too, before they cross the IPC boundary.
  function validScene(scene, stream, count) {
    if (scene === undefined && stream === undefined) return true;
    if (stream !== undefined && (!Number.isInteger(stream) || stream < 1 || stream > 0x7fffffff)) return false;
    if (scene === undefined) return count >= 3;
    if (!gpuEffects || !supportedDisplay() || (standardDisplayOnly && scene?.[0]?.[63] !== 1) || !Array.isArray(scene) || count < 3 || scene.length !== count) return false;
    const seen = new Set();
    for (const row of scene) {
      if (!Array.isArray(row) || row.length !== 64) return false;
      for (const v of row) if (!Number.isFinite(v) || !Number.isFinite(Math.fround(v))) return false;
      const lane = row[60];
      if (!Number.isInteger(lane) || lane < 0 || lane >= count || seen.has(lane)) return false;
      seen.add(lane);
    }
    return true;
  }
  function fail(group) {
    if (!group || pending !== group) return;
    clearTimeout(group.timer);
    pending = null;
    post('failed', { id: group.id });
  }
  async function receive({ importedSharedTexture: texture }, meta) {
    const group = pending;
    let input, frame;
    try {
      if (!group || meta?.id !== group.id) return;
      const { id, lane, slot = 0, pts, rotation, early = false } = meta;
      if (!Number.isInteger(lane) || lane < 0 || lane >= 6 || !Number.isInteger(slot) || slot < 0 ||
          slot > (group.drag ? 7 : 2) || (group.composite && lane !== 0) ||
          (meta.composite ?? false) !== group.composite || (group.composite && rotation !== 0) ||
          typeof early !== 'boolean' || (early && (!group.early || meta.slot !== 0)) ||
          !group.left.has(lane * 3 + slot) || !Number.isSafeInteger(pts) || ![0, 90, 180, 270].includes(rotation)) return fail(group);
      input = texture.getVideoFrame();
      frame = new VideoFrame(input, { timestamp: pts, rotation });
      post('picture', { id, lane, slot, frame, ...(group.composite && { composite: true }), ...(early && { early }) });
      group.left.delete(lane * 3 + slot);
      if (!group.left.size) { clearTimeout(group.timer); pending = null; }
    } catch { fail(group); }
    finally {
      frame?.close();
      input?.close();
      texture.release();
    }
  }
  async function connect() {
    if (!sharedTexture?.setSharedTextureReceiver) return false;
    const result = await send({ type: 'probe' });
    if (!result) return false;
    gpuEffects = result.gpuEffects === true;
    standardDisplayOnly = result.standardDisplayOnly === true;
    sharedTexture.setSharedTextureReceiver(receive);
    return true;
  }
  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== origin || event.data?.source !== 'openfilm-film') return;
    const { type, id, tracks, scene, stream } = event.data;
    if (type === 'gpu-idle') {
      if (ready && !pending) void send({ type: 'idle' }).catch(() => {});
      return;
    }
    if (type === 'gpu-probe') {
      probe ??= connect().catch(() => false);
      ready = await probe;
      if (ready) post('ready', { gpuEffects: gpuEffects && supportedDisplay() });
      else post('failed');
      return;
    }
    if (!Number.isSafeInteger(id) || id < 0) return;
    if (type === 'gpu-cancel' && pending?.id === id) {
      clearTimeout(pending.timer);
      pending = null;
      void send({ type: 'cancel', id }).catch(() => {});
      return;
    }
    if (type !== 'gpu-decode') return;
    if (!ready || pending || !Array.isArray(tracks) || !tracks.length || tracks.length > 6 ||
        !validScene(scene, stream, tracks.length))
      return post('failed', { id });
    // Global MP4 ordinals. The host verifies and remaps each page
    // before sending smaller local ordinals to the decoder.
    const batch = [], left = new Set(), drag = !!scene && stream === undefined;
    const maxRefs = drag ? 7 : stream && !scene ? 1 : 2;
    for (const track of tracks) {
      const { of, identity, index, refs = [] } = track ?? {};
      if (typeof of !== 'string' || of.length > 4096 || typeof identity !== 'string' ||
          identity.length !== 64 || !Number.isInteger(index) || index < 0 || index >= 65536 ||
          !Array.isArray(refs) || refs.length > maxRefs || new Set(refs).size !== refs.length) return post('failed', { id });
      for (const ref of refs) {
        if (!Number.isInteger(ref) || ref < 0 || ref >= 65536 || ref === index) return post('failed', { id });
      }
      if ((scene || stream) && batch.length && refs.length !== batch[0].refs.length) return post('failed', { id });
      if (!scene || !batch.length) {
        for (let slot = 0; slot <= refs.length; slot++) left.add(batch.length * 3 + slot);
      }
      batch.push({ of, identity, index, refs });
    }
    const early = event.data.early === true && drag && batch[0].refs.length >= 3;
    const group = pending = { id, left, composite: !!scene, drag, early };
    // A lost IPC reply or missing lane must not wedge the next request.
    group.timer = setTimeout(() => {
      fail(group);
      void send({ type: 'cancel', id }).catch(() => {});
    }, 3000);
    try {
      const result = await send({ type: 'decode', id, tracks: batch, ...(scene && { scene }),
        ...(stream && { stream }), ...(early && { early }) });
      if (result === 'pressure' && pending === group && drag && left.size === batch[0].refs.length + 1) {
        clearTimeout(group.timer);
        pending = null;
        post('pressure', { id });
      } else if (!result || result === 'pressure') fail(group);
    }
    catch { fail(group); }
  });
  window.addEventListener('pagehide', () => {
    if (probe) void send({ type: 'close' }).catch(() => {});
    clearTimeout(pending?.timer);
    probe = pending = null;
    ready = gpuEffects = standardDisplayOnly = false;
  });
}

if (process.isMainFrame === false && process.platform === 'win32' && process.sandboxed && process.contextIsolated)
  receivePictures();

/** A listener for one of the main process's messages; returns how to stop listening. */
const on = (channel) => (listener) => {
  if (typeof listener !== 'function') return () => {};
  const handler = (_event, value) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};
const invoke = (channel) => (opts) => ipcRenderer.invoke(channel, opts);

// One subscription per editor page. Multiple mounted workbenches in the
// same page can share it. A legacy onState listener always gets complete
// snapshots. Each new listener starts with a full snapshot, even on remount.
const browserListeners = new Map();
const browserMode = () => !browserListeners.size ? null : [...browserListeners.values()].every(Boolean) ? 'changes' : 'full';
const watchBrowser = (listener, partial) => {
  if (typeof listener !== 'function') return () => {};
  let primed = false;
  const handler = (_event, value) => {
    if (value.partial && (!partial || !primed)) return;
    primed = true;
    listener(value);
  };
  browserListeners.set(handler, partial);
  ipcRenderer.on('desktop:browser', handler);
  ipcRenderer.send('desktop:browser:watch', browserMode());
  return () => {
    const mode = browserMode();
    if (!browserListeners.delete(handler)) return;
    ipcRenderer.removeListener('desktop:browser', handler);
    if (mode !== browserMode()) ipcRenderer.send('desktop:browser:watch', browserMode());
  };
};

/* this page's own window, when it shows one workbench of a project's alone (src/workbench-windows.mjs): told by the
   app as it made the page, so it is known before Studio's modules run */
const ownWindow = (() => {
  const arg = (process.argv ?? []).find((a) => a.startsWith('--openfilm-window='));
  try {
    const told = arg ? JSON.parse(decodeURIComponent(arg.slice('--openfilm-window='.length))) : null;
    return told && typeof told.projectId === 'string' && typeof told.workbench === 'string' ? { projectId: told.projectId, workbench: told.workbench } : null;
  } catch { return null; }
})();

// A trusted click on the existing account menu gives Settings a head start.
// No callable method or response is exposed to the page.
if (!ownWindow) globalThis.addEventListener?.('click', event => {
  if (event.isTrusted && event.target instanceof Element &&
      event.target.closest('button[data-account-trigger][aria-expanded="false"]')) {
    ipcRenderer.send('desktop:account-menu');
  }
}, true);

// Only a real OS drop on Creator Studio's picker can supply the file. Consume it once,
// in this event dispatch. The page cannot turn a path or a synthetic File into a grant.
let droppedVideo = null;
if (process.isMainFrame === true) globalThis.addEventListener?.('drop', event => {
  if (!event.isTrusted || !(event.target instanceof Element) || !event.target.closest('[data-social-picker]')) return;
  const files = event.dataTransfer?.files;
  droppedVideo = files?.length === 1 ? files[0] : null;
  setTimeout(() => { droppedVideo = null; }, 0);
}, true);

if (process.isMainFrame === true) contextBridge.exposeInMainWorld('openfilmNative', {
  platform: process.platform,
  /* the app: its flavour and version, the layout it kept and ffmpeg */
  hello: () => ipcRenderer.invoke('desktop:hello'),
  festivalStatus: () => ipcRenderer.invoke('desktop:festival-status'),
  onPausePreview: on('desktop:pause-preview'),
  previewResumed: () => ipcRenderer.send('desktop:preview-resumed'),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  chatFile: (path, action) => ipcRenderer.invoke('desktop:chat-file', { path, action }),
  revealPath: (path) => ipcRenderer.invoke('desktop:reveal', String(path)),
  /* a folder the person picks (Studio's "Open…" on its Projects list, the export's "Save to"): its path, or null */
  pickFolder: (options) => ipcRenderer.invoke('desktop:pick-folder', options ?? null),
  /* files the person picks (the media pane's Import): their paths, none when cancelled */
  pickFiles: (options) => ipcRenderer.invoke('desktop:pick-files', options ?? null),
  social: {
    bilibili: invoke('desktop:social:bilibili'),
    identity: invoke('desktop:social:identity'),
    load: invoke('desktop:social:load'),
    save: (owner, key, previous, json) => ipcRenderer.invoke('desktop:social:save', { owner, key, previous, json }),
    open: invoke('desktop:social:open'),
    authorizeExport: invoke('desktop:social:authorize-export'),
    recent: invoke('desktop:social:recent'),
    pickVideo: () => ipcRenderer.invoke('desktop:social:pick-video'),
    takeDroppedVideo: async () => {
      const file = droppedVideo;
      droppedVideo = null;
      if (!file) return null;
      const path = webUtils.getPathForFile(file);
      return path ? ipcRenderer.invoke('desktop:social:drop-video', path) : null;
    },
    inspect: invoke('desktop:social:inspect'),
    derive: invoke('desktop:social:derive'),
    cancelDerive: invoke('desktop:social:cancel-derive'),
    frame: (path, seconds) => ipcRenderer.invoke('desktop:social:frame', { path, seconds }),
    dragVideo: (source) => ipcRenderer.send('desktop:social:drag-video', source),
    dragCover: (dataURL) => ipcRenderer.send('desktop:social:drag-cover', dataURL),
  },
  /* part of the window as a JPEG (base64), for a reference's picture: null when it could not be taken */
  capture: (rect, how) => ipcRenderer.invoke('desktop:capture', rect, how),
  /* one of the app's windows has the focus: the page blurred for the app's Browser or another window, not another app */
  appFocused: () => ipcRenderer.invoke('desktop:app-focused'),

  /* the window's tabs (tabs.mjs), drawn by the page in Studio's top bar */
  conversations: {
    list: (projectId) => ipcRenderer.invoke('desktop:conversations:list', { projectId }),
    listMany: (projectIds) => ipcRenderer.invoke('desktop:conversations:list-many', { projectIds }),
    /* `message`: a new conversation's first message, sent by its chat as it opens (one begun where no project was open) */
    open: (projectId, sessionId, message) => ipcRenderer.invoke('desktop:conversations:open', { projectId, sessionId, ...(message ? { message } : {}) }),
    switching: () => ipcRenderer.send('desktop:conversations:switching'),
    onSelect: on('desktop:conversations:select'),
    edit: (projectId, sessionId, edit) => ipcRenderer.invoke('desktop:conversations:edit', { projectId, sessionId, edit }),
    onEdit: on('desktop:conversations:edit'),
    /* the project's conversations as its chat has them now (null: its chat is gone), for the other tabs' sidebars */
    publish: (projectId, list) => ipcRenderer.send('desktop:conversations:publish', { projectId, list }),
    onChanged: on('desktop:conversations:changed'),
  },
  tabs: {
    list: () => ipcRenderer.invoke('desktop:tabs:list'),
    onChange: (listener) => on('desktop:tabs')(({ tabs, offSidebar }) => listener(tabs, offSidebar)),
    show: (id) => ipcRenderer.invoke('desktop:tabs:show', { id }),
    close: (id) => ipcRenderer.invoke('desktop:tabs:close', { id }),
    removeFromSidebar: (projectId) => ipcRenderer.invoke('desktop:tabs:remove-from-sidebar', { projectId }),
    open: (projectId) => ipcRenderer.invoke('desktop:tabs:new', { projectId }),
    openWithoutPreview: (projectId) => ipcRenderer.invoke('desktop:tabs:new', { projectId, withoutPreview: true }),
    move: (id, index) => ipcRenderer.invoke('desktop:tabs:move', { id, index }),
    report: (state) => ipcRenderer.invoke('desktop:tabs:report', state ?? {}),
    gone: (projectIds) => ipcRenderer.invoke('desktop:tabs:gone', { projectIds }),
    retitle: (id, title) => ipcRenderer.invoke('desktop:tabs:retitle', { id, title }),
    openRequest: (to) => ipcRenderer.invoke('desktop:tabs:open', { to }),
    onPick: on('desktop:tabs:pick'),
    onCovered: on('desktop:tabs:covered'),
    /* projects deleted (in any page, or their folders gone): every page's Projects list leaves them out at once */
    onGone: on('desktop:projects:gone'),
  },

  /* the editors in windows of their own (workbench-windows.mjs): this page's own (null: the main window's page), those
     open, one taken out of the main window (`at`: where its tab was dropped, in the screen's px) or brought to the
     front, and what goes between an editor's window and its project's chat in the main window */
  window: ownWindow,
  windows: {
    list: () => ipcRenderer.invoke('desktop:windows:list'),
    onChange: on('desktop:windows'),
    tabMenu: (request) => ipcRenderer.invoke('desktop:windows:tab-menu', request),
    open: (request) => ipcRenderer.invoke('desktop:windows:open', request ?? {}),
    show: (projectId, workbench) => ipcRenderer.invoke('desktop:windows:show', { projectId, workbench }),
    dock: () => ipcRenderer.invoke('desktop:windows:dock'),
    raise: () => ipcRenderer.invoke('desktop:windows:raise'),
    title: (text) => ipcRenderer.send('desktop:windows:title', String(text)),
    /* an editor's window: what it points at, to the chat; a link another workbench shows, to the main window */
    toChat: (kind, value) => ipcRenderer.send('desktop:windows:to-chat', { kind, value }),
    toMain: (command) => ipcRenderer.send('desktop:windows:to-main', { command }),
    /* the main window's page: what its editors' windows point at; what the chat points at, to them */
    onFromWindow: on('desktop:windows:from'),
    toWindows: (kind, value) => ipcRenderer.send('desktop:windows:to-studio', { kind, value }),
    /* either: what is for its Studio (the chat's, through the app; a command) */
    onToStudio: on('desktop:windows:studio'),
  },

  /* the roster (agent-roster.mjs): Settings → Agents and the chat's menu */
  agents: {
    list: () => ipcRenderer.invoke('desktop:agents:list'),
    refresh: () => ipcRenderer.invoke('desktop:agents:refresh'),
    connect: (id) => ipcRenderer.invoke('desktop:agents:connect', { id }),
    cancelSignIn: (id) => ipcRenderer.invoke('desktop:agents:cancel-sign-in', { id }),
    disconnect: (id) => ipcRenderer.invoke('desktop:agents:disconnect', { id }),
    /* signed out with its own command, then its sign-in opened (agent-roster.mjs switchAccount) */
    switchAccount: (id) => ipcRenderer.invoke('desktop:agents:switch-account', { id }),
    usage: (id, fresh) => ipcRenderer.invoke('desktop:agents:usage', { id, fresh: fresh === true }),
    setShown: (id, shown) => ipcRenderer.invoke('desktop:agents:shown', { id, shown: shown === true }),
    saveOpenFilmModels: (config) => ipcRenderer.invoke('desktop:agents:openfilm-models', { config }),
    saveAgentModels: (id, config) => ipcRenderer.invoke('desktop:agents:model-menu', { id, config }),
    refreshModels: (id, options) => ipcRenderer.invoke('desktop:agents:model-refresh', { id, ...options }),
    locate: (id, words) => ipcRenderer.invoke('desktop:agents:locate', { id, words }),
    useAutomatic: (id) => ipcRenderer.invoke('desktop:agents:automatic', { id }),
    stopInstallCheck: (id) => ipcRenderer.invoke('desktop:agents:stop-install-check', { id }),
    install: (id) => ipcRenderer.invoke('desktop:agents:install', { id }),
    diagnose: (id) => ipcRenderer.invoke('desktop:agents:diagnose', { id }),
    checkUpdates: (id) => ipcRenderer.invoke('desktop:agents:update-check', { id }),
    update: (id) => ipcRenderer.invoke('desktop:agents:update', { id }),
    openSetup: (id) => ipcRenderer.invoke('desktop:agents:setup', { id }),
    report: () => ipcRenderer.invoke('desktop:agents:report'),
    /* the whole diagnostic report on the clipboard (main.mjs): the chat's, by a turn that failed */
    copyReport: (options) => ipcRenderer.invoke('desktop:diagnostics:copy', options),
    saveOwnModel: (config) => ipcRenderer.invoke('desktop:agents:own-model', { config }),
    removeOwnModel: (id) => ipcRenderer.invoke('desktop:agents:own-model-remove', { id }),
    localServices: () => ipcRenderer.invoke('desktop:agents:own-services'),
    modelsAt: (format, baseUrl) => ipcRenderer.invoke('desktop:agents:own-models-at', { format, baseUrl }),
    /* the MCP servers the person added to it themselves, each let into OpenFilm or not (skills-ipc.mjs) */
    mcp: (id) => ipcRenderer.invoke('desktop:agents:mcp', { id }),
    /* the skills the person installed in it themselves, each let into OpenFilm or not */
    skills: (id) => ipcRenderer.invoke('desktop:agents:skills', { id }),
    allowSkill: (id, name, allowed) => ipcRenderer.invoke('desktop:skills:allow', { agent: id, name, allowed: allowed === true }),
    allowMcp: (id, name, allowed) => ipcRenderer.invoke('desktop:agents:mcp-allow', { id, name, allowed: allowed === true }),
    onChange: on('desktop:agents'),
  },
  /* the connectors: signed in here once for every agent (connectors.mjs) */
  connectors: {
    list: () => ipcRenderer.invoke('desktop:connectors:list'),
    connect: (id, values) => ipcRenderer.invoke('desktop:connectors:connect', { id, ...(values ? { values } : {}) }),
    cancel: (id) => ipcRenderer.invoke('desktop:connectors:cancel', { id }),
    disconnect: (id) => ipcRenderer.invoke('desktop:connectors:disconnect', { id }),
    add: (url, title, key) => ipcRenderer.invoke('desktop:connectors:add', { url, ...(title ? { title } : {}), ...(key ? { key: true } : {}) }),
    onChange: on('desktop:connectors'),
  },
  /* the agents' turns (local-agents-ipc.mjs) */
  localAgents: {
    list: () => ipcRenderer.invoke('desktop:local-agents:list'),
    signIn: (agent) => invoke('desktop:local-agents:sign-in')({ agent }),
    disconnect: (agent) => invoke('desktop:local-agents:disconnect')({ agent }),
    probe: (agent, model) => invoke('desktop:local-agents:probe')({ agent, model }),
    start: (agent, cwd, resume, meta) => invoke('desktop:local-agents:start')({ agent, cwd, resume, meta }),
    prompt: (key, text, meta, images) => invoke('desktop:local-agents:prompt')({ key, text, meta, images }),
    running: () => ipcRenderer.invoke('desktop:local-agents:running'),
    ack: (key, turnId) => invoke('desktop:local-agents:ack')({ key, turnId }),
    keepWaiting: (key, waitId) => invoke('desktop:local-agents:wait')({ key, waitId }),
    steer: (key, input) => invoke('desktop:local-agents:steer')({ ...input, key }),
    recall: (key, turnId, messageId) => invoke('desktop:local-agents:recall')({ key, turnId, messageId }),
    adopt: (key, turnId, meta) => invoke('desktop:local-agents:adopt')({ key, turnId, meta }),
    cancel: (key, turnId) => invoke('desktop:local-agents:cancel')({ key, turnId }),
    setOption: (key, configId, value) => invoke('desktop:local-agents:set-option')({ key, configId, value }),
    targets: () => ipcRenderer.invoke('desktop:local-agents:targets'),
    controlTarget: (handle, action) => invoke('desktop:local-agents:control')({ handle, action }),
    onTargetsChanged: on('desktop:local-agents:targets-changed'),
    answerQuestion: (key, requestId, answers) => invoke('desktop:local-agents:answer')({ key, requestId, answers }),
    close: (key) => invoke('desktop:local-agents:close')({ key }),
    onEvent: on('desktop:local-agents:event'),
  },

  /* the chat's record of a project (chat-store.mjs): conversations, finished turns (.openfilm/chat), each turn's log (.openfilm/logs) */
  chat: {
    loadDrafts: (projectId) => ipcRenderer.invoke('desktop:chat:drafts', { projectId }),
    saveDraft: (projectId, sessionId, data, current) => ipcRenderer.invoke('desktop:chat:draft', { projectId, sessionId, data, current }),
    onDraftError: on('desktop:chat:draft-error'),
    load: (project) => ipcRenderer.invoke('desktop:chat:load', { project }),
    saveSessions: (project, sessions, last) => ipcRenderer.invoke('desktop:chat:sessions', { project, sessions, last }),
    deleteSession: (project, sessionId) => ipcRenderer.invoke('desktop:chat:delete', { project, sessionId }),
    saveTurn: (project, turn, items) => ipcRenderer.invoke('desktop:chat:turn', { project, turn, items }),
    log: (project, turnId, since) => ipcRenderer.invoke('desktop:chat:log', { project, turnId, since }),
    reveal: (project, turnId) => ipcRenderer.invoke('desktop:chat:reveal', { project, turnId }),
    saveRefImage: (project, turnId, n, bytes) => ipcRenderer.invoke('desktop:chat:ref-image', { project, turnId, n, bytes }),
    saveAttachment: (project, name, bytes) => ipcRenderer.invoke('desktop:chat:attachment', { project, name, bytes }),
    describePaths: (paths) => ipcRenderer.invoke('desktop:chat:paths', { paths }),
    unsaved: (project, except) => ipcRenderer.invoke('desktop:chat:unsaved', { project, except }),
    snapshot: (project, turnId, recover, session) => ipcRenderer.invoke('desktop:chat:snapshot', { project, turnId, recover, session }),
    handoffDigest: (project, turnId, fresh) => ipcRenderer.invoke('desktop:chat:handoff-digest', { project, turnId, fresh }),
    cancelHandoffDigest: (project, turnId) => ipcRenderer.invoke('desktop:chat:cancel-handoff-digest', { project, turnId }),
    changes: (project, turnId, by) => ipcRenderer.invoke('desktop:chat:changes', { project, turnId, agent: by?.agent, session: by?.session, expectedDigest: by?.expectedDigest }),
    undo: (project, turnId) => ipcRenderer.invoke('desktop:chat:undo', { project, turnId }),
  },
  /* the composer's Skills button (skills-ipc.mjs) */
  skills: {
    list: (project, agent) => ipcRenderer.invoke('desktop:skills:list', { project, agent }),
    texts: (project, agent, names) => ipcRenderer.invoke('desktop:skills:texts', { project, agent, names }),
    allow: (agent, name, allowed) => ipcRenderer.invoke('desktop:skills:allow', { agent, name, allowed }),
    /* one of OpenFilm's skills turned on or off: the agents' sessions take it up */
    changed: () => ipcRenderer.invoke('desktop:skills:changed'),
    preview: (url) => ipcRenderer.invoke('desktop:skills:preview', { url }),
    /* a folder dropped (its path), or null: one picked in the system's dialog, with the page's words { title, button } */
    previewFolder: (path, words) => ipcRenderer.invoke('desktop:skills:preview', { folder: typeof path === 'string' ? path : null, words }),
    commit: (id, covers) => ipcRenderer.invoke('desktop:skills:commit', { id, covers }),
    discard: (id) => ipcRenderer.invoke('desktop:skills:discard', { id }),
    elsewhere: () => ipcRenderer.invoke('desktop:skills:elsewhere'),
    reveal: () => ipcRenderer.invoke('desktop:skills:reveal'),
  },
  /* the app's own preferences (Settings → Developer) */
  prefs: {
    get: () => ipcRenderer.invoke('desktop:prefs'),
    set: (next) => ipcRenderer.invoke('desktop:prefs:set', next),
    onChange: on('desktop:prefs'),
  },
  /* the browser (browser.mjs): the tabs of this page's project, drawn by its Browser workbench, which says where in
     the window the tab in front goes (`place`: null, nowhere). Every address and title comes from the app's own
     reading of the tab. */
  browser: {
    state: () => ipcRenderer.invoke('desktop:browser:state'),
    onState: (listener) => watchBrowser(listener, false),
    onUpdates: (listener) => watchBrowser(listener, true),
    onFocusAddress: on('desktop:browser:focus-address'),
    open: (text) => ipcRenderer.invoke('desktop:browser:open', { text: typeof text === 'string' ? text : null }),
    go: (id, text) => ipcRenderer.invoke('desktop:browser:go', { id, text: String(text) }),
    openWith: (id, destination) => ipcRenderer.invoke('desktop:browser:open-with', { id, destination }),
    menu: (id) => ipcRenderer.invoke('desktop:browser:menu', { id }),
    close: (id) => ipcRenderer.invoke('desktop:browser:close', { id }),
    closeTabs: () => ipcRenderer.invoke('desktop:browser:close-tabs'),
    select: (id) => ipcRenderer.invoke('desktop:browser:select', { id }),
    back: (id) => ipcRenderer.invoke('desktop:browser:back', { id }),
    forward: (id) => ipcRenderer.invoke('desktop:browser:forward', { id }),
    reload: (id) => ipcRenderer.invoke('desktop:browser:reload', { id }),
    stop: (id) => ipcRenderer.invoke('desktop:browser:stop', { id }),
    focus: () => ipcRenderer.invoke('desktop:browser:focus'),
    place: (bounds) => ipcRenderer.invoke('desktop:browser:place', { bounds: bounds ?? null }),
    /* the page a tab shows bookmarked, or no longer (`on` false); a bookmark taken out by its address */
    bookmark: (id, on = true) => ipcRenderer.invoke('desktop:browser:bookmark', { id, on: on !== false }),
    unbookmark: (url) => ipcRenderer.invoke('desktop:browser:unbookmark', { url: String(url) }),
    /* what of the page a tab shows there is to keep in the Library, asked over the page itself; asked again, put away */
    keep: (id) => ipcRenderer.invoke('desktop:browser:keep', { id }),
    /* the person takes a tab an agent drives over (`held` false: hands it back) */
    takeOver: (id, held = true) => ipcRenderer.invoke('desktop:browser:take-over', { id, held: held !== false }),
    /* an agent drives a tab of this page's project: the Browser workbench is to be shown ({ projectId }) */
    onShow: on('desktop:browser:show'),
  },
  /* the websites of the Library, on the Library's own page (library-sites.mjs): `place`, where in the page it goes (null:
     something lies over it); `away`, gone on to another page of the app */
  sites: {
    open: (address, behind = false) => ipcRenderer.invoke('desktop:sites:open', { address: String(address), behind: behind === true }),
    go: (text) => ipcRenderer.invoke('desktop:sites:go', String(text)),
    state: () => ipcRenderer.invoke('desktop:sites:state'),
    onState: on('desktop:sites'),
    onAddress: on('desktop:sites:address'),
    act: (what, id) => ipcRenderer.invoke('desktop:sites:do', { what: String(what), id: id ?? null }),
    marks: (addresses) => ipcRenderer.invoke('desktop:sites:marks', addresses),
    onMarks: on('desktop:sites:marks'),
    place: (bounds) => ipcRenderer.invoke('desktop:sites:place', bounds ?? null),
    away: () => ipcRenderer.invoke('desktop:sites:away'),
    about: (address) => ipcRenderer.invoke('desktop:sites:about', String(address)),
  },
  /* something kept of a page in the app's browser: the Library has more in it; these files of it are to be shown */
  library: { onChanged: on('desktop:library:changed'), onShow: on('desktop:library:show'), onFollow: on('desktop:library:follow') },
  /* the person's own browsers whose extension keeps things in the Library (extension-door.mjs) */
  extension: {
    list: () => ipcRenderer.invoke('desktop:extension:list'),
    part: (id) => ipcRenderer.invoke('desktop:extension:part', { id: String(id) }),
    onChange: on('desktop:extension'),
  },
  /* a page of the web as it draws itself, looked at out of sight (one at a time: `lookAway` gives it up), and a picture
     of one as its site gives it to who is signed in there (browser.mjs) */
  web: {
    look: (address) => ipcRenderer.invoke('desktop:web:look', String(address)),
    lookAway: () => ipcRenderer.send('desktop:web:look-away'),
    picture: (address, page) => ipcRenderer.invoke('desktop:web:picture', String(address), String(page ?? '')),
    /* its video played through once for an agent, by a name of the page's own; `onWatching` hears how far each is */
    watch: (address, name) => ipcRenderer.invoke('desktop:web:watch', String(address), String(name)),
    watchAway: (name) => ipcRenderer.send('desktop:web:watch-away', String(name)),
    onWatching: on('desktop:web:watching'),
  },
  /* the plan workbench's runner (plan-ipc.mjs): the board's run, started, answered and told from the page */
  plan: {
    state: () => ipcRenderer.invoke('plan:state'),
    start: (opts) => ipcRenderer.invoke('plan:start', opts ?? {}),
    pause: () => ipcRenderer.invoke('plan:pause'),
    resume: () => ipcRenderer.invoke('plan:resume'),
    stop: () => ipcRenderer.invoke('plan:stop'),
    setParallel: (n) => ipcRenderer.invoke('plan:set-parallel', { n: Number(n) }),
    setLimits: (limits) => ipcRenderer.invoke('plan:set-limits', { limits }),
    answer: (task, ok, reason) => ipcRenderer.invoke('plan:answer', { task: String(task), ok: ok === true, reason }),
    reclaim: (task) => ipcRenderer.invoke('plan:reclaim', { task: String(task) }),
    /* the mode switch under the composer writes the plan file's mode and autonomy (plan-prefs.mjs) */
    setMode: (opts) => ipcRenderer.invoke('plan:set-mode', opts ?? {}),
    /* the capsule's counts (plan-prefs.mjs summary) */
    summary: (projectId) => ipcRenderer.invoke('plan:summary', { project: String(projectId ?? '') }),
    /* what Studio asked about spending, forwarded for the runner to answer within the run's limits */
    askSeen: (ask) => ipcRenderer.invoke('plan:ask', ask ?? {}),
    onState: on('plan:state'),
  },
  /* the chat's column as the person left it, kept for the next launch */
  saveLayout: (layout) => ipcRenderer.send('desktop:layout', { chatOpen: layout?.chatOpen === true, chatWidth: Number(layout?.chatWidth) }),
  /* the page's theme, for the window behind it and the system's menus and dialogs */
  setTheme: (theme) => ipcRenderer.send('desktop:theme', theme === 'system' || theme === 'dark' ? theme : 'light'),
  /* the page's language, for what the app shows before a page is up */
  setLanguage: (language) => ipcRenderer.send('desktop:language', String(language)),
  onFullScreen: on('desktop:full-screen'),
  /* someone new is being shown round: the window is as small as that */
  firstWindow: (small, animate) => ipcRenderer.invoke('desktop:first-window', small === true, animate === true),
  /* the version of the welcome that was gone through, for the app to keep */
  guideSeen: (version) => ipcRenderer.send('desktop:guide', Number(version)),
  /* the page's zoom (View → Zoom In / Out); told to the window when it changes, whose buttons follow the top bar */
  zoomFactor: () => webFrame.getZoomFactor(),
  zoomed: () => ipcRenderer.send('desktop:zoom'),
  /* View → Chat in the app's menu */
  onToggleChat: on('desktop:toggle-chat'),
  /* Native Settings menu and Cmd/Ctrl+,; no renderer can invoke a privileged action here. */
  onOpenSettings: on('desktop:open-settings'),
  /* an openfilm:// link (deep-links.mjs): the one that opened the app, taken once; those that come while it runs */
  takeLink: () => ipcRenderer.invoke('desktop:take-link'),
  onOpenLink: on('desktop:open-link'),
  onStudioBrowser: on('desktop:studio-browser'),
  onFfmpeg: on('desktop:ffmpeg'),
  onUpdate: on('desktop:update'),
  /* → { ok } | { ok: false, error }: refused while an agent works or Studio exports (the update stays ready) */
  restartToUpdate: () => ipcRenderer.invoke('desktop:update-restart'),
  /* → the update's state (update-controller.mjs), now / after a check made now */
  updateState: () => ipcRenderer.invoke('desktop:update-state'),
  checkForUpdate: () => ipcRenderer.invoke('desktop:update-check'),
});
