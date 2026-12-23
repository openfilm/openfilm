/**
 * A private creator page. The desktop adapter owns its WebContents, never the Browser plugin, its tool server or
 * the Studio renderer. The address strip is an independent, ephemeral view with no access to the site's session.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { CREATOR_WORDS } from './i18n/creator-browser.mjs';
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
  const { session, BaseWindow, WebContentsView, screen } = electron;
  const partition = creatorPartition(owner, accountId);
  const ownerWindow = () => typeof parent === 'function' ? parent() : parent;
  const profile = () => session.fromPartition(partition);
  let current = null;
  let clearing = null;
  let progress = null;
  const close = () => { if (current && !current.win.isDestroyed()) current.win.destroy(); };

  function make() {
    const root = ownerWindow();
    const display = root && !root.isDestroyed() ? screen.getDisplayMatching(root.getBounds()) : screen.getPrimaryDisplay();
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
    const state = { win, page, url: '', loading: null, failed: false, refresh: () => { fit(); update(); } };
    current = state;
    root?.once('closed', close);
    win.once('closed', () => {
      root?.removeListener('closed', close);
      if (current === state) { current = null; progress = null; }
      for (const wc of [controls, page]) if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
      onClose?.();
    });

    function update() {
      if (controls.isDestroyed() || page.isDestroyed()) return;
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
        void Promise.resolve().then(act).catch(() => {});
      }
      else if (url === command + 'close') close();
      else if (url === command + 'center') { focus(ownerWindow()); onFocusCenter?.(); }
      else if (url === command + 'back' && page.navigationHistory.canGoBack()) page.navigationHistory.goBack();
      else if (url === command + 'reload') page.reload();
    });
    controls.on('did-finish-load', update);
    const lang = typeof language === 'function' ? language() : language;
    void controls.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(stripHTML(CREATOR_WORDS[lang] ?? CREATOR_WORDS.en))).catch(() => {});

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
    page.on('did-navigate', update);
    page.on('did-navigate-in-page', update);
    page.on('did-fail-load', (_event, code, _error, _url, main) => { if (main && code !== -3) { state.failed = true; update(); } });
    page.on('render-process-gone', () => { state.failed = true; update(); });
    return state;
  }

  return {
    window: () => current?.win ?? null,
    toolbar({ text = '', action, onAction } = {}) {
      const enabled = action && typeof onAction === 'function';
      progress = text || enabled ? {
        text: String(text).slice(0, 500),
        ...(enabled ? { action: String(action).slice(0, 64), token: randomUUID(), onAction } : {}),
      } : null;
      current?.refresh();
    },
    async open(url) {
      if (!creatorPage(url)) throw new Error('Invalid Bilibili creator address');
      if (clearing) await clearing;
      const state = current ?? make();
      focus(state.win);
      const address = new URL(url).href;
      if (state.url !== address || state.failed || state.page.isCrashed()) {
        state.url = address;
        state.failed = false;
        state.loading = state.page.loadURL(address);
      }
      const loading = state.loading;
      try { await loading; }
      catch (error) {
        if (state.loading === loading) state.failed = true;
        throw error;
      } finally {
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
