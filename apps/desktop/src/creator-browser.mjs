/**
 * A private creator page. The desktop adapter owns its WebContents, never the Browser plugin, its tool server or
 * the Studio renderer. The address strip is an independent, ephemeral view with no access to the site's session.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { CREATOR_WORDS, LEAVE_UPLOAD } from './i18n/creator-browser.mjs';
import { isLocalHost, navigation, request, shownAddress } from './browser-policy.mjs';

const require = createRequire(import.meta.url);
const topHosts = new Set(['member.bilibili.com', 'passport.bilibili.com']);
const stripHeight = 46;
const progressHeight = 42;
const prefs = {
  sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
  plugins: false, devTools: false, navigateOnDragDrop: false, spellcheck: false, safeDialogs: true,
  autoplayPolicy: 'document-user-activation-required',
};

export function creatorPartition(owner, accountId) {
  if (![owner, accountId].every(v => typeof v === 'string' && v.trim() && v.length <= 1024)) throw new Error('Invalid creator account');
  const key = createHash('sha256').update(JSON.stringify([owner, accountId])).digest('hex');
  return 'persist:openfilm-creator-bilibili-' + key;
}

export function creatorPage(address) {
  if (typeof address !== 'string' || navigation(address) !== 'load') return false;
  const url = new URL(address);
  return url.protocol === 'https:' && topHosts.has(url.hostname) && !url.username && !url.password && !url.port;
}

export function creatorRequest(address, type, own = []) {
  if (type === 'mainFrame') return creatorPage(address);
  if (request({ url: address, type, own }) !== 'allow') return false;
  const url = new URL(address);
  if (type === 'subFrame' && ['about:blank', 'about:srcdoc'].includes(address)) return true;
  if (type !== 'subFrame' && ['data:', 'blob:'].includes(url.protocol)) return true;
  if (url.protocol !== 'https:' && !(type !== 'subFrame' && url.protocol === 'wss:')) return false;
  if (url.username || url.password || isLocalHost(url.hostname)) return false;
  // The site's verification challenge may be embedded but cannot take over the window.
  return type !== 'subFrame' || (!url.port && /(^|\.)(bilibili\.com|geetest\.com|geevisit\.com)$/.test(url.hostname));
}

const secured = new WeakSet();
function lock(session) {
  if (secured.has(session)) return;
  secured.add(session);
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_wc, _name, reply) => reply(false));
  session.setDevicePermissionHandler(() => false);
  session.on('will-download', event => event.preventDefault());
}

const command = 'https://openfilm.invalid/';
function stripHTML(words) {
  const button = (id, label, text = label) => `<a id="${id}" href="${command + id}" title="${label}" aria-label="${label}">${text}</a>`;
  return `<!doctype html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;font:13px system-ui;user-select:none;color:CanvasText;background:Canvas}
nav,footer{display:flex;align-items:center;gap:4px;padding:7px 10px;height:${stripHeight}px;border-bottom:1px solid #8884}
footer{height:${progressHeight}px;background:#8881;padding:5px 14px;gap:12px}
[hidden]{display:none!important}#status{flex:1;min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
#action{font:inherit;background:CanvasText;color:Canvas;border:none;border-radius:7px;padding:6px 14px;cursor:pointer}
#action:hover{opacity:.82}
a{display:flex;align-items:center;justify-content:center;min-width:30px;height:30px;border-radius:6px;padding:0 7px;text-decoration:none;color:inherit;white-space:nowrap}
a:hover,a:focus-visible{background:#8882}a[aria-disabled=true]{opacity:.35;pointer-events:none}
#back,#reload,#close{font:19px system-ui}#address{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;
font-size:13px;line-height:30px;border-radius:7px;margin:0 6px;padding:0 10px;background:#8882;user-select:text}
#failed{color:light-dark(#ad3417,#ffa38d);font-size:12px}
</style>
<nav>${button('back', words[0], '←')}${button('reload', words[1], '↻')}<span id="address" dir="ltr"></span>
<span id="failed" hidden>${words[4]}</span>${button('center', words[2])}${button('close', words[3], '×')}</nav>
<footer hidden><span id="status" role="status"></span><button hidden id="action"></button></footer>`;
}

function focus(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export function createCreatorBrowser({ parent, owner, accountId, onClose, onFocusCenter, language = 'zh-CN', ownOrigins = () => [] }, electron = require('electron')) {
  const { session, BaseWindow, WebContentsView, screen, app, dialog } = electron;
  const partition = creatorPartition(owner, accountId);
  const ownerWindow = () => typeof parent === 'function' ? parent() : parent;
  const profile = () => session.fromPartition(partition);
  let current = null;
  let clearing = null;
  let progress = null;
  let closed = 0;
  const close = () => {
    closed++;
    if (current && !current.win.isDestroyed()) current.win.destroy();
  };

  function make() {
    const root = ownerWindow();
    if (root?.isDestroyed()) throw new Error('Studio window closed');
    const display = root ? screen.getDisplayMatching(root.getBounds()) : screen.getPrimaryDisplay();
    const area = display.workArea;
    const width = Math.min(area.width, Math.max(1060, Math.round(area.width * 0.62)));
    const height = Math.min(area.height, 940);
    // An independent window can sit behind Studio while the person returns there for their copy or cover.
    const win = new BaseWindow({
      width, height, x: area.x + area.width - width, y: area.y + Math.round((area.height - height) / 2),
      minWidth: Math.min(680, width), minHeight: Math.min(420, height), show: false, autoHideMenuBar: true,
      title: 'OpenFilm · Bilibili', backgroundColor: '#ffffff',
    });
    win.setMenuBarVisibility?.(false);
    const site = profile();
    const chrome = session.fromPartition('openfilm-creator-strip-' + randomUUID());
    lock(site);
    lock(chrome);
    site.webRequest.onBeforeRequest((d, reply) => reply({ cancel: !creatorRequest(d.url, d.resourceType, ownOrigins()) }));
    chrome.webRequest.onBeforeRequest((d, reply) => reply({ cancel: !d.url.startsWith('data:text/html') }));
    const body = new WebContentsView({ webPreferences: { ...prefs, session: site } });
    const bar = new WebContentsView({ webPreferences: { ...prefs, session: chrome } });
    const page = body.webContents;
    const controls = bar.webContents;
    for (const view of [body, bar]) {
      win.contentView.addChildView(view);
      view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      view.webContents.on('will-attach-webview', e => e.preventDefault());
    }
    const fit = () => {
      if (win.isDestroyed()) return;
      const { width, height } = win.getContentBounds();
      const top = stripHeight + (progress ? progressHeight : 0);
      bar.setBounds({ x: 0, y: 0, width, height: top });
      body.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
    };
    fit();
    win.on('resize', fit);
    win.contentView.on('bounds-changed', fit);
    const lang = typeof language === 'function' ? language() : language;
    const state = { win, page, url: '', loading: null, failed: false, protected: false, question: null, refresh: () => { fit(); update(); } };
    current = state;
    const dispose = () => { if (state === current) close(); };
    // Studio handles its own quit confirmation. If that was cancelled, keep the draft open.
    const quit = event => { if (!event.defaultPrevented) dispose(); };
    app?.on('before-quit', quit);
    root?.once('closed', dispose);
    page.once('destroyed', dispose);
    controls.once('destroyed', dispose);
    win.on('close', event => {
      if (!state.protected) return;
      event.preventDefault();
      void leave(dispose);
    });
    win.once('closed', () => {
      app?.removeListener('before-quit', quit);
      root?.removeListener('closed', dispose);
      if (current === state) { current = null; progress = null; }
      state.question?.abort();
      state.loading?.reject(new Error('Creator window closed'));
      for (const wc of [controls, page]) if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
      onClose?.();
    });

    // Native controls can discard an in-flight upload without the website seeing beforeunload.
    // The choice belongs to this window and this handoff, never to whichever page opens next.
    async function leave(action) {
      if (state !== current || state.question) return;
      if (state.protected) {
        const [message, detail, stay, leave] = LEAVE_UPLOAD[lang] ?? LEAVE_UPLOAD.en;
        const question = state.question = new AbortController();
        try {
          const { response } = await dialog.showMessageBox(win, {
            type: 'warning', message, detail, buttons: [stay, leave], defaultId: 0, cancelId: 0, signal: question.signal,
          });
          if (response !== 1 || question.signal.aborted || state !== current) return;
        } catch { return; }
        finally { if (state.question === question) state.question = null; }
      }
      if (!win.isDestroyed() && !page.isDestroyed()) action();
    }

    function update() {
      if (state !== current || controls.isDestroyed() || page.isDestroyed()) return;
      // Never put OAuth codes, QR keys or other query data on the address strip.
      const address = shownAddress(page.getURL() || state.url).text.split(/[?#]/)[0];
      void controls.executeJavaScript(`
        document.getElementById('address').textContent=${JSON.stringify(address)};
        document.getElementById('back').setAttribute('aria-disabled', '${!page.navigationHistory.canGoBack()}');
        document.getElementById('failed').hidden=${!state.failed};
        document.querySelector('footer').hidden=${!progress};
        document.getElementById('status').textContent=${JSON.stringify(progress?.text ?? '')};
        document.getElementById('action').hidden=${!progress?.action};
        document.getElementById('action').textContent=${JSON.stringify(progress?.action ?? '')};
        document.getElementById('action').onclick=event=>{
          if(event.isTrusted && navigator.userActivation.isActive)
            location.href=${JSON.stringify(command + 'action/' + progress?.token)};
        };
      `).catch(() => {});
    }
    controls.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (state !== current) return;
      if (progress?.onAction && url === command + 'action/' + progress.token) {
        const act = progress.onAction;
        progress = { text: progress.text };
        update();
        void Promise.resolve().then(() => { if (state === current) return act(); }).catch(() => {});
      }
      else if (url === command + 'close') void leave(dispose);
      else if (url === command + 'center') { focus(ownerWindow()); onFocusCenter?.(); }
      else if (url === command + 'back' && page.navigationHistory.canGoBack()) void leave(() => {
        if (page.navigationHistory.canGoBack()) page.navigationHistory.goBack();
      });
      else if (url === command + 'reload') void leave(() => page.reload());
    });
    controls.on('did-finish-load', update);
    void controls.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(stripHTML(CREATOR_WORDS[lang] ?? CREATOR_WORDS.en))).catch(dispose);

    page.setWebRTCIPHandlingPolicy('default_public_interface_only');
    page.on('certificate-error', (e, _url, _error, _cert, callback) => { e.preventDefault(); callback(false); });
    page.on('select-client-certificate', (e, _url, _list, callback) => { e.preventDefault(); callback(); });
    page.on('login', (e, _details, _auth, callback) => { e.preventDefault(); callback(); });
    page.on('select-bluetooth-device', (e, _list, callback) => { e.preventDefault(); callback(''); });
    page.on('will-navigate', (e, url) => { if (!creatorPage(url)) e.preventDefault(); });
    page.on('will-redirect', (e, url, _inPlace, main) => {
      if (!creatorRequest(url, main ? 'mainFrame' : 'subFrame')) e.preventDefault();
    });
    page.on('will-frame-navigate', e => {
      if (!creatorRequest(e.url, e.isMainFrame ? 'mainFrame' : 'subFrame')) e.preventDefault();
    });
    page.on('did-start-navigation', e => { if (e.isMainFrame) { state.failed = false; update(); } });
    page.on('did-navigate', () => { state.question?.abort(); update(); });
    page.on('did-navigate-in-page', update);
    page.on('did-fail-load', (_event, code, _error, _url, main) => { if (main && code !== -3) { state.failed = true; update(); } });
    page.on('render-process-gone', () => {
      state.failed = true;
      state.loading?.reject(new Error('Creator page unavailable'));
      update();
    });
    return state;
  }

  return {
    window: () => current?.win ?? null,
    protect(enabled) {
      if (!current) return;
      current.protected = Boolean(enabled);
      if (!enabled) current.question?.abort();
    },
    toolbar({ text = '', action, onAction } = {}) {
      const enabled = action && typeof onAction === 'function';
      progress = text || enabled ? {
        text: String(text).slice(0, 500),
        ...(enabled ? { action: String(action).slice(0, 64), token: randomUUID(), onAction } : {}),
      } : null;
      current?.refresh();
    },
    async open(url, { force = false } = {}) {
      if (!creatorPage(url)) throw new Error('Invalid Bilibili creator address');
      if (clearing) {
        const version = closed;
        await clearing;
        if (version !== closed) throw new Error('Creator window closed');
      }
      const state = current ?? make();
      focus(state.win);
      const address = new URL(url).href;
      if (!force && state.url === address && !state.failed && !state.page.isCrashed()) {
        if (state.loading) return state.loading.promise;
        return state.page;
      }
      // A login redirect can end on the dashboard. A user-requested retry must revisit the fixed
      // entry point even when our previous requested URL was identical. Never replay a file here.
      state.loading?.reject(new Error('Creator navigation replaced'));
      const loading = state.loading = Promise.withResolvers();
      state.url = address;
      state.failed = false;
      const timer = setTimeout(() => {
        if (state !== current || state.loading !== loading) return;
        loading.reject(new Error('Creator navigation timed out'));
        state.page.stop();
      }, 30_000);
      timer.unref?.();
      try {
        const page = state.page;
        page.loadURL(address).then(() => loading.resolve(page), loading.reject);
        await loading.promise;
      } catch (error) {
        if (state.loading === loading) { state.failed = true; state.refresh(); }
        throw error;
      } finally {
        clearTimeout(timer);
        if (state.loading === loading) state.loading = null;
      }
      if (state !== current || state.page.isDestroyed()) throw new Error('Creator window closed');
      return state.page;
    },
    close,
    isOpen: () => !!current && !current.win.isDestroyed(),
    clear() {
      if (clearing) return clearing;
      close();
      const ses = profile();
      clearing = (async () => {
        await ses.closeAllConnections();
        await ses.clearData();
        await ses.clearAuthCache();
      })().finally(() => { clearing = null; });
      return clearing;
    },
  };
}
