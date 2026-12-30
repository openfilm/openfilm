import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { batchWords } from './i18n/batch-confirm.mjs';

const require = createRequire(import.meta.url);

// Keep filenames, copy, account labels and the single-use command out of the
// window URL, navigation history and title. This document never loads a site.
const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fafafb,#1c1c1d);--card:light-dark(white,#262627);
--line:light-dark(#e1e2e5,#39393b);--ink:light-dark(#191b20,#f4f4f5);--muted:light-dark(#61656d,#b5b5ba);
--teal:light-dark(#006866,#57d8d1);--wash:light-dark(#dbf3ef,#173936)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:13px/1.55 system-ui,sans-serif;
display:grid;height:100vh;grid-template-rows:auto minmax(0,1fr) auto}
header,footer{padding:18px 24px}
header{padding-bottom:14px;border-bottom:1px solid var(--line)}
h1,p{margin:0}
h1{font-size:19px;letter-spacing:-.02em;font-weight:650;margin-inline-end:auto}
p{color:var(--muted);margin-top:8px}
main{overflow:auto;padding:14px 24px;outline-offset:-4px}
article{border:1px solid var(--line);border-radius:13px;background:var(--card);padding:12px 15px;overflow-wrap:anywhere}
article+article{margin-top:10px}
.row,footer{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px}
.site{font-size:14px;font-weight:650}
.alias{flex:1;color:var(--muted);min-width:120px}
.domain{color:var(--muted);font-size:12px}
.kind{font-size:12px;color:var(--teal);background:var(--wash);padding:2px 9px;border-radius:12px}
.manual{color:var(--muted);background:#8882}
.file{margin:8px 0 6px;font-weight:500}
.info{color:var(--muted);font-variant-numeric:tabular-nums;font-size:12px}
details{border-top:1px solid var(--line);margin-top:9px;padding-top:7px}
summary{cursor:pointer;display:flex;align-items:center;gap:10px}
summary::before{content:"";height:6px;width:6px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(-45deg)}
details[open] summary::before{transform:rotate(45deg)}
summary bdi{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
summary span{font-size:12px;color:var(--teal)}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin-bottom:2px}
dt{font-size:12px;color:var(--muted)}
dd{white-space:pre-wrap;margin:0;min-width:0}
footer{border-top:1px solid var(--line);justify-content:flex-end;padding-top:14px;padding-bottom:14px}
footer p{flex:1;min-width:180px;margin:0;font-size:12px}
button{font:inherit;font-weight:550;cursor:pointer;border:1px solid var(--line);color:inherit;
padding:8px 16px;border-radius:30px;background:var(--card)}
#confirm{color:var(--bg);background:var(--ink)}
button:hover{opacity:.83}
:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
[hidden]{display:none!important}
@media(max-height:540px),(max-width:530px){
header,main,footer{padding:10px 14px}
footer p{flex-basis:100%}
h1{font-size:16px}
}
</style>
<body><header><div class="row"><h1></h1><span class="kind" id="uploads"></span><span class="kind manual" id="local"></span></div>
<p id="account"></p><p id="youtube"></p></header>
<main tabindex="0"></main>
<footer><p id="notice"></p><button id="cancel"></button><button id="confirm"></button></footer>
<template><article>
<div class="row"><strong class="site"></strong><bdi class="alias"></bdi><span class="kind"></span></div>
<div class="domain"></div>
<div class="file row"><bdi dir="ltr"></bdi><span class="info"></span></div>
<details><summary><bdi></bdi><span></span></summary><dl></dl></details>
</article></template></body>`;
const documentUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);

// Installed in a private JS world. Even a copy of the confirmation view
// cannot mint a valid command, and synthetic clicks are deliberately inert.
function mount(data) {
  const { rows, w, action } = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data), c => c.charCodeAt(0))));
  const put = (node, value) => { node.textContent = value; node.hidden = !value; };
  const local = rows.filter(row => row.platform === 'youtube').length;
  const uploads = rows.length - local;
  document.documentElement.lang = w.lang;
  document.title = 'OpenFilm · ' + w.title;
  put(document.querySelector('h1'), w.title);
  put(document.querySelector('#uploads'), uploads && w.uploads + ' · ' + uploads);
  put(document.querySelector('#local'), local && w.handoffs + ' · ' + local);
  put(document.querySelector('#account'), uploads && w.account);
  put(document.querySelector('#youtube'), local && w.youtube);
  put(document.querySelector('#notice'), uploads && w.sends);
  const main = document.querySelector('main');
  main.setAttribute('aria-label', w.title);
  const template = document.querySelector('template');
  for (const row of rows) {
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.socialBatchRow = row.accountId;
    put(card.querySelector('.site'), row.name);
    put(card.querySelector('.alias'), row.label || w.default);
    put(card.querySelector('.domain'), row.destination);
    const manual = row.platform === 'youtube';
    const kind = card.querySelector('.kind');
    if (manual) kind.classList.add('manual');
    put(kind, manual ? w.local : w.auto);
    put(card.querySelector('.file bdi'), row.file);
    put(card.querySelector('.info'), row.size + ' · ' + (row.cover ? w.cover : w.noCover) + (row.dualCover ? ' · 4:3 + 3:4' : row.coverRatio ? ' · ' + row.coverRatio : ''));
    put(card.querySelector('summary bdi'), row.title || row.body || row.tags);
    put(card.querySelector('summary span'), w.caption);
    for (const [label, text] of [[w.heading, row.title], [w.body, row.body], [w.tags, row.tags], [w.time, row.time]]) {
      if (!text) continue;
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dd.dir = 'auto';
      put(dt, label);
      put(dd, text);
      card.querySelector('dl').append(dt, dd);
    }
    main.append(card);
  }
  for (const [id, label] of [['cancel', w.cancel], ['confirm', uploads ? w.confirm : w.prepare]]) {
    const button = document.getElementById(id);
    put(button, label);
    button.setAttribute('data-social-batch-' + id, '');
    button.addEventListener('click', event => {
      if (event.isTrusted && navigator.userActivation.isActive) location.href = action + id;
    });
  }
  document.body.setAttribute('data-social-batch-dialog', '');
  return true;
}

const plain = value => (value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
function display(row, w) {
  const { accountId, platform, placement, bytes, cover } = row;
  if (!Object.hasOwn(w.platforms, platform) || !accountId || !row.file || !row.destination ||
      !Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('Invalid destination');
  const name = platform === 'youtube' && placement === 'shorts' ? 'YouTube Shorts' :
    platform === 'instagram' && placement === 'feed' ? w.feed : w.platforms[platform];
  const unit = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024)));
  const size = (bytes / 1024 ** unit).toLocaleString(w.lang, { maximumFractionDigits: 1 }) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit];
  return { accountId, platform, name, size, cover: cover === true, coverRatio: row.coverRatio, dualCover: row.dualCover === true, file: plain(row.file), destination: plain(row.destination),
    label: plain(row.label), title: plain(row.title), body: plain(row.body), tags: plain(row.tags), time: plain(row.time) };
}

export async function confirmBatch({ parent, rows, language, signal }, electron = require('electron')) {
  if (!parent || parent.isDestroyed() || !rows?.length || signal?.aborted) return false;
  const { BrowserWindow, session, screen, nativeTheme } = electron;
  const result = Promise.withResolvers();
  const cancel = () => result.resolve(false);
  const timer = setTimeout(cancel, 300_000);
  let win;
  try {
    const w = batchWords(typeof language === 'function' ? language() : language);
    const action = 'https://openfilm.invalid/batch/' + randomUUID() + '/';
    const data = Buffer.from(JSON.stringify({ rows: rows.map(row => display(row, w)), w, action })).toString('base64');
    const isolated = session.fromPartition('openfilm-batch-' + randomUUID(), { cache: false });
    isolated.setPermissionCheckHandler(() => false);
    isolated.setPermissionRequestHandler((_page, _name, reply) => reply(false));
    isolated.setDevicePermissionHandler(() => false);
    isolated.on('will-download', event => event.preventDefault());
    isolated.webRequest.onBeforeRequest((details, reply) => reply({ cancel: details.url !== documentUrl }));
    const area = screen.getDisplayMatching(parent.getBounds()).workArea;
    win = new BrowserWindow({
      parent, modal: true, show: false, autoHideMenuBar: true, title: 'OpenFilm · ' + w.title,
      width: Math.min(730, area.width), height: Math.min(710, 350 + rows.length * 146, area.height - 48),
      minWidth: Math.min(450, area.width), minHeight: Math.min(420, area.height - 48),
      minimizable: false, maximizable: false, fullscreenable: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1d' : '#fafafb',
      webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
        nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true, webviewTag: false,
        devTools: false, plugins: false, navigateOnDragDrop: false, spellcheck: false, allowRunningInsecureContent: false },
    });
    win.setMenuBarVisibility(false);
    const page = win.webContents;
    let ready = false;
    signal?.addEventListener('abort', cancel, { once: true });
    parent.once('closed', cancel);
    win.once('closed', cancel);
    page.once('destroyed', cancel);
    page.once('render-process-gone', cancel);
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-attach-webview', event => event.preventDefault());
    page.on('will-redirect', event => event.preventDefault());
    page.on('will-frame-navigate', event => { if (!event.isMainFrame) event.preventDefault(); });
    page.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); cancel(); }
    });
    page.on('will-navigate', (event, url) => {
      event.preventDefault();
      if (!ready || page.isDestroyed() || page.getURL() !== documentUrl || signal?.aborted ||
          parent.isDestroyed() || win.isDestroyed() || !win.isVisible() || event.isMainFrame === false) return cancel();
      result.resolve(url === action + 'confirm');
    });
    // A slow renderer must not prevent cancellation or leave a late modal open.
    void page.loadURL(documentUrl).then(async () => {
      if (win.isDestroyed() || page.isDestroyed() || signal?.aborted) return cancel();
      const shown = await page.executeJavaScriptInIsolatedWorld(1283, [{ code: '(' + mount.toString() + ')("' + data + '")' }]);
      if (!shown || win.isDestroyed() || page.isDestroyed() || signal?.aborted || parent.isDestroyed()) return cancel();
      ready = true;
      win.show();
    }).catch(cancel);
    const accepted = await result.promise;
    return accepted && !signal?.aborted && !parent.isDestroyed() && !win.isDestroyed() && !page.isDestroyed();
  } catch { return false; }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    parent.removeListener('closed', cancel);
    if (win && !win.isDestroyed()) win.destroy();
  }
}
