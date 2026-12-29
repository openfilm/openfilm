/**
 * A private creator page. The desktop adapter owns its WebContents, never the Browser plugin, its tool server or
 * the Studio renderer. The address strip is an independent, ephemeral view with no access to the site's session.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { profileRoute, profileScript } from './creator-profile.mjs';
import { domesticBadge } from './creator-profile-cn.mjs';
import { networks } from './social-sites.mjs';
import { CREATOR_WORDS, LEAVE_UPLOAD } from './i18n/creator-browser.mjs';
import { isLocalHost, navigation, request, shownAddress } from './browser-policy.mjs';

const require = createRequire(import.meta.url);
const sites = new Map([
  ...[...networks].map(([platform, { name, hosts, frames = [] }]) => [platform, {
    name, hosts, frames: { test: host => hosts.includes(host) || frames.includes(host) },
  }]),
  ['bilibili', { name: 'Bilibili', hosts: ['member.bilibili.com', 'passport.bilibili.com'], frames: /(^|\.)(bilibili\.com|geetest\.com|geevisit\.com)$/ }],
  ['douyin', { name: 'Douyin', hosts: ['creator.douyin.com'], frames: /(^|\.)(douyin\.com|bytedance\.com|zijieapi\.com)$/ }],
  ['xiaohongshu', { name: '小红书', hosts: ['creator.xiaohongshu.com'], frames: /(^|\.)xiaohongshu\.com$/ }],
]);
const stripHeight = 46;
const progressHeight = 42;
const prefs = {
  sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
  plugins: false, devTools: false, navigateOnDragDrop: false, spellcheck: false, safeDialogs: true,
  autoplayPolicy: 'document-user-activation-required',
};

export function creatorPartition(owner, accountId, platform = 'bilibili') {
  if (!sites.has(platform)) throw new Error('Unknown platform');
  if (![owner, accountId].every(v => typeof v === 'string' && v.trim() && v.length <= 1024)) throw new Error('Invalid creator account');
  const key = createHash('sha256').update(JSON.stringify([owner, accountId])).digest('hex');
  return 'persist:openfilm-creator-' + platform + '-' + key;
}

export function creatorPage(address, platform = 'bilibili') {
  if (typeof address !== 'string' || navigation(address) !== 'load') return false;
  const url = new URL(address);
  return url.protocol === 'https:' && sites.get(platform)?.hosts.includes(url.hostname) === true && !url.username && !url.password && !url.port;
}

export function creatorRequest(address, type, own = [], platform = 'bilibili') {
  if (!sites.has(platform)) return false;
  if (type === 'mainFrame') return creatorPage(address, platform);
  if (request({ url: address, type, own }) !== 'allow') return false;
  const url = new URL(address);
  // An embedded session cannot be used to authenticate with Google.
  if (platform === 'youtube' && /(^|\.)accounts\.google\.com\.?$/.test(url.hostname)) return false;
  if (type === 'subFrame' && ['about:blank', 'about:srcdoc'].includes(address)) return true;
  if (type !== 'subFrame' && ['data:', 'blob:'].includes(url.protocol)) return true;
  if (url.protocol !== 'https:' && !(type !== 'subFrame' && url.protocol === 'wss:')) return false;
  if (url.username || url.password || isLocalHost(url.hostname)) return false;
  // The site's verification challenge may be embedded but cannot take over the window.
  return type !== 'subFrame' || (!url.port && sites.get(platform).frames.test(url.hostname));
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

function restrictPage(page, platform, allowSpace = () => false) {
  const allowed = (url, main) => (main && allowSpace(url)) || creatorRequest(url, main ? 'mainFrame' : 'subFrame', [], platform);
  page.setWebRTCIPHandlingPolicy('default_public_interface_only');
  page.on('certificate-error', (e, _url, _error, _cert, callback) => { e.preventDefault(); callback(false); });
  page.on('select-client-certificate', (e, _url, _list, callback) => { e.preventDefault(); callback(); });
  page.on('login', (e, _details, _auth, callback) => { e.preventDefault(); callback(); });
  page.on('select-bluetooth-device', (e, _list, callback) => { e.preventDefault(); callback(''); });
  page.on('will-navigate', (e, url) => { if (!allowed(url, true)) e.preventDefault(); });
  page.on('will-redirect', (e, url, _inPlace, main) => {
    if (!allowed(url, main)) e.preventDefault();
  });
  page.on('will-frame-navigate', e => {
    if (!allowed(e.url, e.isMainFrame)) e.preventDefault();
  });
}

const center = 'https://member.bilibili.com/';
const channels = 'https://channels.weixin.qq.com/';
const entries = new Set([center, center + 'platform/upload/video/frame', center + 'platform/upload-manager/article']);
const loginPage = page => !page.isDestroyed() && /^https:\/\/passport\.bilibili\.com\/login\/?(?:[?#]|$)/.test(page.getURL());

// This is the only value obtained from the login document. Run the fixed predicate in an
// isolated world. No page text, credentials, QR data or return URL leave the renderer.
function scanned() {
  if (location.origin !== 'https://passport.bilibili.com' || !/^\/login\/?$/.test(location.pathname)) return false;
  const messages = ['扫码成功', '扫码成功请在手机上确认', '扫码成功请在手机端确认', '扫码成功请在手机上确认登录', '登录成功'];
  const match = messages.map(text => 'translate(normalize-space(.), "，, 。！!", "")="' + text + '"').join(' or ');
  const nodes = document.evaluate('//*[text()[' + match + ']]', document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  for (let i = 0; i < nodes.snapshotLength; i++) {
    const el = nodes.snapshotItem(i);
    if (el.closest('[hidden], [aria-hidden="true"], [inert]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = el.getBoundingClientRect();
    if (box.width && box.height && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth) return true;
  }
  return false;
}

// A scanned QR code still requires the phone's confirmation. Don't replace the live login
// page to find out. Check only whether a fresh, sandboxed navigation stays on the fixed route.
async function reachedEntry(WebContentsView, site, target, signal) {
  const view = new WebContentsView({ webPreferences: { ...prefs, session: site, images: false } });
  const probe = view.webContents;
  const result = Promise.withResolvers();
  const cancel = () => result.resolve(false);
  const deadline = setTimeout(cancel, 10_000);
  const weixin = target === channels;
  // The dashboard reader checks actual hit targets even in an unattached view.
  if (weixin) view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
  const matches = url => weixin ? creatorPage(url, 'weixin') && profileRoute(url) === 'weixin' :
    url === target || (target === center && /^https:\/\/member\.bilibili\.com\/platform\/home\/?(?:\?(?:from|source)=login)?$/.test(url));
  const arrived = () => !signal.aborted && !probe.isDestroyed() && !probe.isLoadingMainFrame() && matches(probe.getURL());
  let stable;
  // A logged-out SPA can keep the dashboard URL while showing its login dialog. Only a boolean
  // leaves the probe, and the real page keeps the person's SMS/QR flow until the header appears.
  const settle = async () => {
    if (!arrived()) return cancel();
    if (!weixin && target !== center) return result.resolve(true);
    try {
      const code = weixin ? '!!' + profileScript(domesticBadge, 'weixin') + '?.name' :
        profileScript(null, 'bilibili') + '?.ownSpace === true';
      const ready = await probe.executeJavaScriptInIsolatedWorld(1249, [{ code }]);
      if (!arrived()) return cancel();
      if (ready === true) return result.resolve(true);
      stable = setTimeout(settle, 750);
    } catch { cancel(); }
  };
  try {
    signal.addEventListener('abort', cancel, { once: true });
    restrictPage(probe, weixin ? 'weixin' : 'bilibili');
    probe.setWindowOpenHandler(() => ({ action: 'deny' }));
    probe.on('will-attach-webview', e => e.preventDefault());
    probe.on('will-redirect', (e, url, _inPlace, main) => {
      if (main && !matches(url)) { e.preventDefault(); cancel(); }
    });
    probe.on('will-frame-navigate', e => {
      if (e.isMainFrame && !matches(e.url)) { e.preventDefault(); cancel(); }
    });
    probe.on('did-start-navigation', e => {
      if (e.isMainFrame && stable && !((weixin || target === center) && e.isSameDocument && matches(e.url))) cancel();
    });
    probe.once('destroyed', cancel);
    probe.once('render-process-gone', cancel);
    const loaded = () => {
      if (!arrived()) return cancel();
      stable = setTimeout(settle, 2_000);
    };
    void probe.loadURL(target).then(() => {
      // Electron resolves loadURL on did-finish-load, often before the main-frame flag clears.
      // Keep the same deadline while waiting for did-stop-loading instead of rejecting a valid return.
      if (signal.aborted || probe.isDestroyed()) return cancel();
      if (probe.isLoadingMainFrame()) probe.once('did-stop-loading', loaded);
      else loaded();
    }).catch(cancel);
    return await result.promise;
  } finally {
    clearTimeout(deadline);
    clearTimeout(stable);
    signal.removeEventListener('abort', cancel);
    if (!probe.isDestroyed()) probe.close({ waitForBeforeUnload: false });
  }
}

const command = 'https://openfilm.invalid/';
function stripHTML(words) {
  const button = (id, label, text = label) => `<a id="${id}" href="${command + id}" title="${label}" aria-label="${label}">${text}</a>`;
  return `<!doctype html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;font:13px system-ui;user-select:none;color:CanvasText;background:Canvas}
nav,footer{display:flex;align-items:center;gap:4px;padding:7px 10px;height:${stripHeight}px;border-bottom:1px solid #8884}
footer{height:${progressHeight}px;background:#8881;padding:5px 14px;gap:12px}
[hidden]{display:none!important}#status{flex:1;min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
#photo{width:28px;height:28px;object-fit:cover;border-radius:50%}
#pick{background:none;color:CanvasText;border:1px solid #8886;padding:5px 10px;border-radius:7px;font:inherit;cursor:pointer}
#action{font:inherit;background:CanvasText;color:Canvas;border:none;border-radius:7px;padding:6px 14px;cursor:pointer}
#action:hover,#pick:hover{opacity:.82}
a{display:flex;align-items:center;justify-content:center;min-width:30px;height:30px;border-radius:6px;padding:0 7px;text-decoration:none;color:inherit;white-space:nowrap}
a:hover,a:focus-visible{background:#8882}a[aria-disabled=true]{opacity:.35;pointer-events:none}
#back,#reload,#close{font:19px system-ui}#address{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;
font-size:13px;line-height:30px;border-radius:7px;margin:0 6px;padding:0 10px;background:#8882;user-select:text}
#failed{color:light-dark(#ad3417,#ffa38d);font-size:12px}
</style>
<nav>${button('back', words[0], '←')}${button('reload', words[1], '↻')}<span id="address" dir="ltr"></span>
<span id="failed" hidden>${words[4]}</span>${button('center', words[2])}${button('close', words[3], '×')}</nav>
<footer hidden><img id="photo" alt="" hidden><span id="status" role="status"></span><button hidden id="pick"></button><button hidden id="action"></button></footer>`;
}

function focus(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export function createCreatorBrowser({ parent, owner, accountId, platform = 'bilibili', onClose, onFocusCenter, language = 'zh-CN', ownOrigins = () => [] }, electron = require('electron')) {
  const { session, BaseWindow, WebContentsView, screen, app, dialog } = electron;
  const partition = creatorPartition(owner, accountId, platform);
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
    // Xiaohongshu's 1200px-wide cover editor places its confirmation at the far right.
    const width = Math.min(area.width, Math.max(platform === 'xiaohongshu' ? 1260 : 1060, Math.round(area.width * 0.62)));
    const height = Math.min(area.height, 940);
    // An independent window can sit behind Studio while the person returns there for their copy or cover.
    const win = new BaseWindow({
      width, height, x: area.x + area.width - width, y: area.y + Math.round((area.height - height) / 2),
      minWidth: Math.min(680, width), minHeight: Math.min(420, height), show: false, autoHideMenuBar: true,
      title: 'OpenFilm · ' + sites.get(platform).name,
      backgroundColor: '#ffffff',
    });
    win.setMenuBarVisibility?.(false);
    const site = profile();
    const chrome = session.fromPartition('openfilm-creator-strip-' + randomUUID());
    lock(site);
    lock(chrome);
    chrome.webRequest.onBeforeRequest((d, reply) => reply({ cancel: !d.url.startsWith('data:text/html') && !d.url.startsWith('data:image/png;base64,') }));
    const body = new WebContentsView({ webPreferences: { ...prefs, session: site } });
    const bar = new WebContentsView({ webPreferences: { ...prefs, session: chrome } });
    const page = body.webContents;
    const controls = bar.webContents;
    // The self-space redirect belongs only to this Bilibili account setup.
    // Upload, reporting, login probes and other windows keep the original policy.
    const allowSpace = url => current?.page === page && current.space &&
      /^https:\/\/space\.bilibili\.com\/(?:[1-9]\d{0,19}\/?)?$/.test(url);
    site.webRequest.onBeforeRequest((d, reply) => {
      const space = d.resourceType === 'mainFrame' && d.webContentsId === page.id && allowSpace(d.url);
      reply({ cancel: !space && !creatorRequest(d.url, d.resourceType, ownOrigins(), platform) });
    });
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
    let watching;
    state.stopReturn = () => { watching?.abort(); watching = null; };
    const mayCheck = () => platform === 'bilibili' && state === current && !state.protected && loginPage(page);
    const recheck = async (target, allowed) => {
      if (state.url !== target || !allowed() || page.isLoadingMainFrame()) return false;
      state.stopReturn();
      watching = new AbortController();
      const { signal } = watching;
      const ready = await reachedEntry(WebContentsView, site, target, signal);
      if (!ready || signal.aborted || !allowed() || page.isLoadingMainFrame()) return false;
      await page.loadURL(target);
      return true;
    };
    state.recheckBilibili = () => recheck(center, mayCheck);
    // Only a user action can probe a stranded login document. SPA overlays
    // and account selectors are handled in place, without a second page.
    state.recheckWeixin = () => recheck(channels, () => platform === 'weixin' && state === current &&
      !state.protected && !page.isDestroyed() && /^https:\/\/channels\.weixin\.qq\.com\/(?:platform\/)?login(?:\.html|\/)?(?:[?#]|$)/.test(page.getURL()));
    function watchLogin() {
      if (!state.canReturn || !mayCheck()) return;
      // At most one bounded check sequence per explicit opening, even when the site redirects
      // back to login. The person can still explicitly recheck account setup.
      state.canReturn = false;
      watching = new AbortController();
      const { signal } = watching;
      const target = state.url;
      const valid = () => !signal.aborted && mayCheck();
      let timer, polls = 0, attempt = 0;
      signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      const check = async () => valid() &&
        await page.executeJavaScriptInIsolatedWorld(1248, [{ code: '(' + scanned.toString() + ')()' }]) === true && valid();
      async function step() {
        try {
          if (!valid()) return;
          if (!await check()) {
            if (!attempt && ++polls < 80 && valid()) timer = setTimeout(step, 1500);
            return;
          }
          if (attempt && await reachedEntry(WebContentsView, site, target, signal)) {
            if (await check()) await page.loadURL(target);
            return;
          }
          if (attempt < 3 && valid()) timer = setTimeout(step, [3000, 6000, 12000][attempt++]);
        } catch { /* Stay on the login page. Manual navigation remains available. */ }
      }
      timer = setTimeout(step, 1500);
    }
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
      state.stopReturn();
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
        document.getElementById('photo').hidden=${!progress?.photo};
        document.getElementById('photo').src=${JSON.stringify(progress?.photo ?? '')};
        document.getElementById('pick').hidden=${!progress?.pick};
        document.getElementById('pick').textContent=${JSON.stringify(progress?.pick ?? '')};
        document.getElementById('pick').onclick=event=>{
          if(event.isTrusted && navigator.userActivation.isActive)
            location.href=${JSON.stringify(command + 'pick/' + progress?.token)};
        };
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
      const act = progress?.token && (url === command + 'action/' + progress.token ? progress.onAction :
        url === command + 'pick/' + progress.token ? progress.onPick : null);
      if (act) {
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

    restrictPage(page, platform, allowSpace);
    page.on('did-start-navigation', e => {
      // An attempted exit to the public site is blocked above, so it cannot replace this document.
      if (!e.isMainFrame || (!creatorPage(e.url, platform) && !allowSpace(e.url))) return;
      state.stopReturn();
      state.failed = false;
      update();
    });
    page.on('did-navigate', () => { state.stopReturn(); state.question?.abort(); update(); });
    page.on('did-finish-load', watchLogin);
    page.on('did-navigate-in-page', update);
    page.on('did-fail-load', (_event, code, _error, _url, main) => { if (main && code !== -3) { state.failed = true; update(); } });
    page.on('render-process-gone', () => {
      state.stopReturn();
      state.failed = true;
      state.loading?.reject(new Error('Creator page unavailable'));
      update();
    });
    return state;
  }

  return {
    window: () => current?.win ?? null,
    address: () => current && !current.page.isDestroyed() ? current.page.getURL() : null,
    protect(enabled) {
      if (!current) return;
      current.protected = Boolean(enabled);
      if (enabled) current.stopReturn();
      else current.question?.abort();
    },
    toolbar({ text = '', action, onAction, pick, onPick, photo } = {}) {
      const enabled = action && typeof onAction === 'function';
      progress = text || enabled ? {
        text: String(text).slice(0, 500),
        ...(enabled && pick && typeof onPick === 'function' ? { pick, onPick, photo } : {}),
        ...(enabled ? { action: String(action).slice(0, 64), token: randomUUID(), onAction } : {}),
      } : null;
      if (!progress) current?.stopReturn();
      current?.refresh();
    },
    async recheckBilibili() {
      return current?.recheckBilibili() ?? false;
    },
    async recheckWeixin() {
      return current?.recheckWeixin() ?? false;
    },
    async openOwnSpace() {
      const state = current;
      if (platform !== 'bilibili' || !state || state.protected || state.space ||
          profileRoute(state.page.getURL()) !== 'bilibili') throw new Error('Not on creator home');
      state.space = true;
      state.stopReturn();
      await state.page.loadURL('https://space.bilibili.com/');
    },
    async open(url, { force = false, background = false } = {}) {
      if (!creatorPage(url, platform)) throw new Error('Invalid creator address');
      if (clearing) {
        const version = closed;
        await clearing;
        if (version !== closed) throw new Error('Creator window closed');
      }
      const state = current ?? make();
      state.space = false;
      // Keep the multi-account queue visible. Prepared editors stay alive
      // in this partition and are shown only when their review card is opened.
      if (!background) focus(state.win);
      else {
        if (force && state.win.isVisible?.()) state.win.hide();
        state.page.setBackgroundThrottling?.(false);
      }
      const address = new URL(url).href;
      if (!force && state.url === address && !state.failed && !state.page.isCrashed()) {
        if (state.loading) return state.loading.promise;
        return state.page;
      }
      // A login redirect can end on the dashboard. A user-requested retry must revisit the fixed
      // entry point even when our previous requested URL was identical. Never replay a file here.
      state.loading?.reject(new Error('Creator navigation replaced'));
      state.stopReturn();
      state.canReturn = !background && entries.has(address);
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
    finishBackground() {
      const state = current;
      if (!state || state.page.isDestroyed()) return;
      state.page.setBackgroundThrottling?.(true);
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
