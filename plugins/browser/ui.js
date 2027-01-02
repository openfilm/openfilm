// The Browser workbench: the address field, the tabs, and the room a web page is shown in. The page itself is not in
// this page: the desktop app draws it in a process of its own, over the room this element leaves (`place`), so no site
// shares anything with Studio. Every address and title shown here is the app's own reading of the tab, never the
// site's word. In Studio in a browser there is no such app: the element says so.
//
// The app's page lies over this one, so whatever of Studio's opens over the room (a menu, a dialog) would be hidden
// behind it: while anything covers the room, the web page steps aside (`place(null)`) and comes back after.

const WORDS = {
  en: { openWith: 'Open in another browser', account: 'Open Google Account in another browser',
    menu: 'Browser menu', manualSignIn: 'Only you can use this Google Account page.',
    suggestions: 'Open tabs and bookmarks', switchTab: 'Switch to tab', saved: 'Bookmark',
    driving: '{agent} is using this tab', takeOver: 'Take Over', held: 'You took over this tab: agents leave it to you', handBack: 'Hand Back',
    field: 'Search or enter an address', back: 'Back', forward: 'Forward', reload: 'Reload', stop: 'Stop', newTab: 'New tab', close: 'Close tab', untitled: 'New Tab',
    secure: 'The connection is private', insecure: 'Not secure: others on the network can read this page', local: 'On this computer or its network',
    refused: 'OpenFilm doesn’t open this address', refusedHint: 'Web pages over http and https open here. Files, the app’s own pages and other apps’ links do not.',
    cert: 'The connection to {host} isn’t private', certHint: 'The site’s certificate doesn’t check, so the page was not opened. There is no way round this here.',
    unreachable: 'Can’t reach {host}', blocked: 'This page was not allowed to load', crashed: 'This page stopped', again: 'Try Again',
    done: 'Downloaded', failed: 'Not downloaded', showFile: 'Show', desktop: 'The browser comes with the OpenFilm desktop app.',
    bookmark: 'Bookmark this page', unbookmark: 'Remove bookmark', remove: 'Remove', keep: 'Save to the Library' },
  'zh-CN': { openWith: '用其他浏览器打开', account: '用其他浏览器打开 Google 账号',
    menu: '浏览器菜单', manualSignIn: 'Google 账号页仅限手动操作',
    suggestions: '已打开的标签页和收藏', switchTab: '切换到标签页', saved: '收藏',
    driving: '{agent} 正在使用这个标签页', takeOver: '接管', held: '你接管了这个标签页：智能体不会再操作它', handBack: '交还',
    field: '搜索或输入网址', back: '后退', forward: '前进', reload: '重新加载', stop: '停止', newTab: '新标签页', close: '关闭标签页', untitled: '新标签页',
    secure: '连接是私密的', insecure: '不安全：同一网络上的人能看到这个页面', local: '这台电脑或它所在的网络',
    refused: 'OpenFilm 不打开这个地址', refusedHint: '这里打开 http 和 https 的网页。文件、应用自己的页面和其他应用的链接不行。',
    cert: '与 {host} 的连接不是私密的', certHint: '网站的证书没有通过检查，所以没有打开这个页面。这里没有办法绕过。',
    unreachable: '无法访问 {host}', blocked: '这个页面不被允许加载', crashed: '这个页面停止了', again: '重试',
    done: '已下载', failed: '未下载', showFile: '显示', desktop: '浏览器随 OpenFilm 桌面应用提供。',
    bookmark: '收藏此网页', unbookmark: '取消收藏', remove: '移除', keep: '收进资源库' },
  ja: { openWith: '別のブラウザで開く', account: '別のブラウザで Google アカウントを開く',
    menu: 'ブラウザメニュー', manualSignIn: 'Google アカウントのページは手動操作のみです',
    suggestions: '開いているタブとブックマーク', switchTab: 'タブに切り替える', saved: 'ブックマーク',
    driving: '{agent} がこのタブを使っています', takeOver: '引き継ぐ', held: 'このタブを引き継ぎました：エージェントは操作しません', handBack: '返す',
    field: '検索またはアドレスを入力', back: '戻る', forward: '進む', reload: '再読み込み', stop: '中止', newTab: '新しいタブ', close: 'タブを閉じる', untitled: '新しいタブ',
    secure: '接続は保護されています', insecure: '保護されていません：同じネットワークの人がこのページを読めます', local: 'このコンピュータまたはそのネットワーク',
    refused: 'OpenFilm はこのアドレスを開きません', refusedHint: 'ここでは http と https のページを開きます。ファイル、アプリ自身のページ、ほかのアプリのリンクは開きません。',
    cert: '{host} への接続は保護されていません', certHint: 'サイトの証明書を確認できないため、ページを開きませんでした。ここでは回避できません。',
    unreachable: '{host} に接続できません', blocked: 'このページは読み込めませんでした', crashed: 'このページは停止しました', again: '再試行',
    done: 'ダウンロード済み', failed: 'ダウンロードできませんでした', showFile: '表示', desktop: 'ブラウザは OpenFilm デスクトップアプリに付属します。',
    bookmark: 'このページをブックマーク', unbookmark: 'ブックマークを削除', remove: '削除', keep: 'ライブラリに保存' },
  ko: { openWith: '다른 브라우저에서 열기', account: '다른 브라우저에서 Google 계정 열기',
    menu: '브라우저 메뉴', manualSignIn: 'Google 계정 페이지에서는 직접 조작만 가능합니다.',
    suggestions: '열려 있는 탭과 북마크', switchTab: '탭으로 전환', saved: '북마크',
    driving: '{agent}이(가) 이 탭을 사용하고 있습니다', takeOver: '넘겨받기', held: '이 탭을 넘겨받았습니다: 에이전트는 손대지 않습니다', handBack: '돌려주기',
    field: '검색하거나 주소 입력', back: '뒤로', forward: '앞으로', reload: '새로 고침', stop: '중지', newTab: '새 탭', close: '탭 닫기', untitled: '새 탭',
    secure: '연결이 비공개입니다', insecure: '안전하지 않음: 같은 네트워크의 다른 사람이 이 페이지를 읽을 수 있습니다', local: '이 컴퓨터 또는 그 네트워크',
    refused: 'OpenFilm은 이 주소를 열지 않습니다', refusedHint: '여기서는 http와 https 페이지를 엽니다. 파일, 앱 자체의 페이지, 다른 앱의 링크는 열지 않습니다.',
    cert: '{host}에 대한 연결이 비공개가 아닙니다', certHint: '사이트의 인증서가 확인되지 않아 페이지를 열지 않았습니다. 여기서는 우회할 수 없습니다.',
    unreachable: '{host}에 연결할 수 없습니다', blocked: '이 페이지는 불러올 수 없습니다', crashed: '이 페이지가 멈췄습니다', again: '다시 시도',
    done: '다운로드됨', failed: '다운로드되지 않음', showFile: '보기', desktop: '브라우저는 OpenFilm 데스크톱 앱에 포함되어 있습니다.',
    bookmark: '이 페이지 북마크', unbookmark: '북마크 삭제', remove: '삭제', keep: '라이브러리에 저장' },
  es: { openWith: 'Abrir en otro navegador', account: 'Abrir la cuenta de Google en otro navegador',
    menu: 'Menú del navegador', manualSignIn: 'Solo tú puedes usar esta página de Google.',
    suggestions: 'Pestañas abiertas y marcadores', switchTab: 'Cambiar de pestaña', saved: 'Marcador',
    driving: '{agent} está usando esta pestaña', takeOver: 'Tomar el control', held: 'Tomaste el control de esta pestaña: los agentes la dejan para ti', handBack: 'Devolver',
    field: 'Busca o escribe una dirección', back: 'Atrás', forward: 'Adelante', reload: 'Recargar', stop: 'Detener', newTab: 'Pestaña nueva', close: 'Cerrar pestaña', untitled: 'Pestaña nueva',
    secure: 'La conexión es privada', insecure: 'No es segura: otros en la red pueden leer esta página', local: 'En este ordenador o su red',
    refused: 'OpenFilm no abre esta dirección', refusedHint: 'Aquí se abren páginas web por http y https. Los archivos, las páginas de la app y los enlaces de otras apps, no.',
    cert: 'La conexión con {host} no es privada', certHint: 'El certificado del sitio no es válido, así que la página no se abrió. Aquí no hay forma de saltárselo.',
    unreachable: 'No se puede acceder a {host}', blocked: 'No se permitió cargar esta página', crashed: 'Esta página se detuvo', again: 'Reintentar',
    done: 'Descargado', failed: 'No descargado', showFile: 'Mostrar', desktop: 'El navegador viene con la app de escritorio de OpenFilm.',
    bookmark: 'Añadir a marcadores', unbookmark: 'Quitar de marcadores', remove: 'Quitar', keep: 'Guardar en la biblioteca' },
};

const ICONS = {
  menu: '<g fill="currentColor" stroke="none"><circle cx="4" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="20" cy="12" r="2"/></g>',
  external: '<path d="M14 4h6v6M20 4 10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  forward: '<path d="m9 18 6-6-6-6"/>',
  reload: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  stop: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  secure: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  insecure: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  local: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/><path d="M12 16v4"/>',
  none: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  library: '<path d="M4 4.5v15M8.5 4.5v15M13.2 5.2l4.4-1.1 3.4 14.6-4.4 1.1z"/>',
  star: '<path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.6l-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
  apart: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
};
const icon = (name, size = 15) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const STYLE = `
/* Studio lays the element out itself (a block that takes the room there is): what it holds fills it */
:host { position: relative; background: var(--bg-panel, #1e1e1e); color: var(--text, #eee); font: 12px/1.4 var(--font-sans, system-ui, sans-serif);
  /* the tab in front and the bar under it, one piece, plainly lighter than the strip of the others (River, 2026-12-07:
     the tab in front hardly stood out from the others): the app's raised surface, as a browser's toolbar is */
  --front: var(--bg-overlay, #252525); }
.frame { position: absolute; inset: 0; display: flex; flex-direction: column; min-height: 0; }
button { all: unset; display: grid; place-items: center; box-sizing: border-box; cursor: default; color: var(--text-dim, #aaa); border-radius: 5px; }
button:hover:not(:disabled) { background: var(--bg-hover, rgba(128,128,128,.18)); color: var(--text, #eee); }
button:disabled { opacity: .35; }
button:focus-visible { outline: 1.5px solid var(--accent, #0a84ff); }
/* the tabs as a browser's: each its site's icon, its title and its ×; the one in front one piece with the bar under
   it, the strip behind them darker; a new tab's + right after the last one */
.tabs { display: flex; align-items: flex-end; padding: 6px 10px 0; min-height: 0; overflow: hidden; background: var(--bg-app, #141414); }
.tab { position: relative; display: flex; align-items: center; gap: 7px; min-width: 48px; max-width: 220px; flex: 0 1 220px; height: 30px; padding: 0 6px 0 10px; border-radius: 8px 8px 0 0; color: var(--text-faint, #888); }
.tab:not([aria-selected='true']) .icon { opacity: .75; }
.tab:hover:not([aria-selected='true']) { background: var(--bg-hover, rgba(128,128,128,.14)); color: var(--text-dim, #aaa); }
.tab[aria-selected='true'] { z-index: 1; background: var(--front); color: var(--text, #eee); font-weight: 500; }
/* its feet: the bar's color curving out into the strip at each side */
.tab[aria-selected='true']::after { content: ''; position: absolute; left: -8px; right: -8px; bottom: 0; height: 8px; pointer-events: none;
  background: radial-gradient(circle at 0 0, transparent 7.5px, var(--front) 8px) left bottom / 8px 8px no-repeat,
    radial-gradient(circle at 100% 0, transparent 7.5px, var(--front) 8px) right bottom / 8px 8px no-repeat; }
/* a line between two tabs, neither in front nor pointed at, and before the + */
.tab::before, .tabs .new::before { content: ''; position: absolute; top: 8px; bottom: 8px; left: -1px; width: 1px; background: var(--border, rgba(128,128,128,.3)); opacity: 0; }
.tabs .new::before { top: 6px; bottom: 6px; left: -5px; }
.tab:not([aria-selected='true']):not(:hover) + .tab:not([aria-selected='true']):not(:hover)::before,
.tab:not([aria-selected='true']):not(:hover) + .new::before { opacity: 1; }
.tab .icon { flex: none; display: grid; place-items: center; width: 16px; height: 16px; color: var(--text-faint, #888); }
.tab .icon img { width: 16px; height: 16px; object-fit: contain; }
.tab .spin { width: 10px; height: 10px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--accent, #0a84ff) 25%, transparent); border-top-color: var(--accent, #0a84ff); animation: spin .8s linear infinite; }
.tab .title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.tab button { flex: none; width: 18px; height: 18px; border-radius: 50%; }
.tabs .new { position: relative; flex: none; align-self: center; width: 28px; height: 28px; margin: 0 0 1px 8px; border-radius: 50%; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 50% { opacity: .25; } }
.bar { container: bar / inline-size; display: flex; align-items: center; gap: 2px; padding: 6px; background: var(--front); border-bottom: 1px solid var(--border, rgba(128,128,128,.25)); }
.bar > button { width: 26px; height: 26px; flex: none; }
/* something of the page kept in the Library: with its words where there is room for them */
.bar > .keep { position: relative; display: flex; justify-content: center; width: auto; gap: 6px; padding: 0 8px; font-weight: 500; white-space: nowrap; }
.bar > .keep[aria-expanded='true'] { background: var(--bg-hover, rgba(128,128,128,.18)); color: var(--text, #eee); }
.bar > .keep i { position: absolute; left: 9px; width: 11px; height: 11px; border-radius: 50%; border: 1.5px solid color-mix(in srgb, currentColor 28%, transparent); border-top-color: currentColor; animation: spin .8s linear infinite; }
.bar > .keep:has(i) svg { visibility: hidden; }
@container bar (max-width: 619px) { .bar > .keep { width: 26px; padding: 0; } .bar > .keep span { display: none; } .bar > .keep i { left: 6px; } }
.bar > button[hidden] { display: none; }
form { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; height: 26px; margin: 0 4px; padding: 0 9px; border-radius: 13px; background: var(--bg-field, rgba(128,128,128,.16)); box-shadow: inset 0 0 0 1px transparent; }
form:focus-within { background: var(--bg-panel, #1e1e1e); box-shadow: inset 0 0 0 1.5px var(--accent, #0a84ff); }
form .state { display: grid; place-items: center; flex: none; color: var(--text-faint, #888); }
form .state[data-state='insecure'] { color: var(--warn, #ff9f0a); }
input { all: unset; flex: 1; min-width: 0; color: var(--text, #eee); font: inherit; }
input::placeholder { color: var(--text-faint, #888); }
/* Reserve room above the native page, which would cover any floating list. */
#suggestions { overflow-y: auto; max-height: 40%; background: var(--front); padding: 4px 6px; border-bottom: 1px solid var(--border, rgba(128,128,128,.25)); }
#suggestions:empty { display: none; }
#suggestions [role=option] { display: flex; align-items: center; gap: 8px; height: 31px; padding: 0 9px; border-radius: 6px; cursor: default; }
#suggestions [role=option]:hover { background: var(--bg-hover, rgba(128,128,128,.18)); }
#suggestions [aria-selected=true] { background: color-mix(in srgb, var(--accent, #0a84ff) 22%, transparent); }
#suggestions span { flex: 1; min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
#suggestions .host, #suggestions small { color: var(--text-dim, #aaa); }
#suggestions small { font: inherit; font-size: 11px; }
.room { position: relative; flex: 1; min-height: 0; background: var(--bg-app, #141414); }
.note { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 8px; padding: 24px; text-align: center; }
.note h2 { margin: 0; font-size: 15px; font-weight: 600; color: var(--text, #eee); overflow-wrap: anywhere; }
.note p { margin: 0; max-width: 420px; color: var(--text-dim, #aaa); overflow-wrap: anywhere; }
.note code { font: 11px var(--font-mono, ui-monospace, monospace); color: var(--text-faint, #888); overflow-wrap: anywhere; }
.note button { margin-top: 6px; padding: 5px 14px; background: var(--bg-field, rgba(128,128,128,.16)); color: var(--text, #eee); }
.agent { display: flex; align-items: center; gap: 8px; padding: 4px 6px 4px 10px; border-bottom: 1px solid var(--border, rgba(128,128,128,.25)); background: color-mix(in srgb, var(--accent, #0a84ff) 13%, transparent); color: var(--text, #eee); }
.agent:empty { display: none; }
.agent span { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.agent .manual { white-space: normal; }
.agent .glow { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--accent, #0a84ff); animation: pulse 1.2s ease-in-out infinite; }
.agent button { flex: none; padding: 2px 10px; background: var(--bg-field, rgba(128,128,128,.16)); color: var(--text, #eee); }
.star { flex: none; width: 22px; height: 22px; margin-right: -5px; border-radius: 50%; }
.star[hidden] { display: none; }
.star[aria-pressed='true'] { color: var(--accent, #0a84ff); }
/* Center the bookmarks when they fit. A long list scrolls from the first row. */
.home { position: absolute; inset: 0; overflow: auto; display: flex; padding: 24px; text-align: center; }
.marks { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 6px; width: min(100%, 720px); margin: auto; }
.mark { position: relative; display: grid; justify-items: center; align-content: start; gap: 10px; width: 104px; padding: 16px 6px 12px; box-sizing: border-box; border-radius: 14px; cursor: default; transition: background-color .15s;
  /* Only lay out nearby tiles. Reserve the logo, gap and single line of text. */
  content-visibility: auto; contain-intrinsic-block-size: auto calc(56px + 10px + 1lh); }
.mark:hover, .mark:focus-visible { background: var(--bg-hover, rgba(128,128,128,.14)); outline: none; }
/* every site's icon one rounded square, of one size (River, 2026-12-07: one rounded square for all, else some are large and some small): an icon
   that is a whole square itself (a touch icon, as a phone's home screen shows) fills it; a mark on nothing (a favicon:
   Google's G, YouTube's, GitHub's dark cat) sits in the middle of a white one, as on a phone, so a dark mark shows on
   a dark page too; a site with no icon, its initial on a quiet one */
.mark .logo { position: relative; display: grid; place-items: center; width: 56px; height: 56px; border-radius: 14px; overflow: hidden; background: #fff; color: var(--text-faint, #888); }
.mark .logo::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text, #eee) 9%, transparent); pointer-events: none; }
.mark .logo img { width: 32px; height: 32px; object-fit: contain; }
.mark .logo img[data-look] { opacity: 0; }
.mark .logo[data-fill] img { width: 100%; height: 100%; object-fit: cover; }
.mark .logo[data-none] { background: var(--bg-field, rgba(128,128,128,.16)); color: var(--text-dim, #aaa); font-size: 23px; font-weight: 600; }
.mark .name { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; color: var(--text-dim, #aaa); }
.mark:hover .name, .mark:focus-visible .name { color: var(--text, #eee); }
.mark button { position: absolute; top: 6px; right: 6px; width: 20px; height: 20px; border-radius: 50%; opacity: 0; }
.mark button:hover { background: var(--bg-field, rgba(128,128,128,.16)); }
.mark:hover button, .mark:focus-within button { opacity: 1; }
.downloads { display: flex; gap: 14px; padding: 5px 10px; border-top: 1px solid var(--border, rgba(128,128,128,.25)); color: var(--text-dim, #aaa); overflow: hidden; white-space: nowrap; }
.downloads:empty { display: none; }
.downloads button { display: inline; padding: 0 5px; color: var(--accent, #0a84ff); }
`;

/**
 * Whether an icon is a whole square itself, as a phone's home screen icon is (a coloured square, its corners maybe
 * rounded), rather than a mark on nothing: solid near each corner and at each side's middle. Read once per icon.
 * @param {HTMLImageElement} img
 */
const fillsSquare = (img) => {
  try {
    const n = 40;
    const canvas = document.createElement('canvas');
    canvas.width = n; canvas.height = n;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, n, n);
    const { data } = ctx.getImageData(0, 0, n, n);
    /* 10% in from each corner (inside a phone icon's rounding, outside a circle's) and 4% in from each side's middle */
    const near = Math.round(n * 0.1), side = Math.round(n * 0.04), mid = n / 2, far = (v) => n - 1 - v;
    const points = [[near, near], [far(near), near], [near, far(near)], [far(near), far(near)], [mid, side], [mid, far(side)], [side, mid], [far(side), mid]];
    return points.every(([x, y]) => data[(y * n + x) * 4 + 3] >= 230);
  } catch { return false; }
};
/** each icon (its data: address) and whether it fills its square: read once, as the page is drawn again often */
const fills = new Map();

/* Avoid replacing the focused tab, bookmark images and other unchanged
   controls on every download progress or title event. */
const markup = new WeakMap();
function paint(node, html) {
  if (markup.get(node) === html) return;
  node.innerHTML = html;
  markup.set(node, html);
}

// The host keeps the order in each changed list. Reuse rows that did
// not change and keep an existing icon unless the new row sets or clears it.
function patchRows(rows, updates, key) {
  if (!updates) return rows;
  const previous = new Map(rows.map((row) => [row[key], row]));
  return updates.map((item) => typeof item === 'string' ? previous.get(item) : { ...previous.get(item[key]), ...item });
}

/** A bookmark's name on its tile: its title's first part (the site's name, before " | ", " - " or ": "), else its host. */
const shortName = (mark) => {
  const first = String(mark.title ?? '').split(/\s+[|\-–—·]\s+|:\s+/)[0].trim();
  if (first && !/^https?:\/\//i.test(first)) return first;
  try { return new URL(mark.url).hostname.replace(/^www\./, ''); } catch { return String(mark.url); }
};

/** Search only the current snapshot. Prefer an existing tab to a bookmark for the same page. */
function addressChoices({ tabs, active, bookmarks }, text) {
  const query = text.trim().toLowerCase();
  const choices = [];
  if (!query) return choices;
  const seen = new Set();
  const add = (url, title, id = null) => {
    if (!url || seen.has(url) || !`${title || ''} ${url}`.toLowerCase().includes(query)) return;
    const page = URL.parse(url);
    if (!page || !/^https?:$/.test(page.protocol) || page.username || page.password) return;
    const host = page.hostname.replace(/\.$/, '');
    // Bookmarks can predate the tab's sign-in and public-address checks.
    if (!host.includes('.') || /\.(?:localhost|local|internal|lan|home|home\.arpa|localdomain|intranet|corp|\d+)$/.test(host)
      || /^accounts\.(google|youtube)\.com$/.test(host) || /\/(?:oauth2?|callback|saml|signin)(?:\/|$)/i.test(page.pathname)) return;
    const fragment = page.hash.slice(1);
    for (const params of [page.searchParams, new URLSearchParams(fragment), new URLSearchParams(fragment.slice(fragment.indexOf('?') + 1))]) {
      for (const key of params.keys()) if (/^(?:code|access_token|id_token|refresh_token|assertion|oauth_token|state|token|samlresponse)$/i.test(key)) return;
    }
    seen.add(url);
    choices.push({ id, url, title: title || host, host: page.host });
  };
  for (const tab of tabs) {
    if (tab.id !== active && tab.canOpenWith && !tab.signingIn && !tab.accountPage && !tab.failed && !tab.crashed
      && ['secure', 'insecure'].includes(tab.address.state)) add(tab.address.text, tab.title, tab.id);
    else seen.add(tab.address.text);
    if (choices.length === 5) return choices;
  }
  for (const mark of bookmarks ?? []) {
    add(mark.url, mark.title);
    if (choices.length === 5) break;
  }
  return choices;
}
const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Chromium's certificate errors (net::ERR_CERT_*) */
const certError = (code) => typeof code === 'number' && code <= -200 && code >= -219;
/** The place this page last told the app, and the element that told it (`place`). */
let placing = { by: null, as: '' };
/**
 * How far in from the room's edges what lies over it is looked for: the layout's own handles lie over its sides by a
 * few pixels (the chat's divider, 9 wide, half over the room), and something opened over the page is larger.
 */
const EDGE = 12;

export default class OpenFilmBrowser extends HTMLElement {
  constructor() {
    super();
    this.native = globalThis.openfilmNative?.browser ?? null;
    this.shown = { active: null, tabs: [], downloads: [], bookmarks: [] };
    this.placedAs = '';
    this.attachShadow({ mode: 'open' }).innerHTML = `<style>${STYLE}</style><div class="frame"><div class="tabs" role="tablist"></div><div class="bar"></div><div id="suggestions" role="listbox"></div><div class="agent" role="status"></div><div class="room"></div><div class="downloads"></div></div>`;
  }

  get words() { return WORDS[document.documentElement.lang] ?? WORDS.en; }
  get tab() { return this.shown.tabs.find((t) => t.id === this.shown.active) ?? null; }

  connectedCallback() {
    const root = this.shadowRoot;
    const w = this.words;
    if (!this.native) { root.querySelector('.room').innerHTML = `<div class="note"><p>${escape(w.desktop)}</p></div>`; return; }
    root.querySelector('.bar').innerHTML = `
      <button data-do="back" title="${escape(w.back)}" aria-label="${escape(w.back)}">${icon('back', 17)}</button>
      <button data-do="forward" title="${escape(w.forward)}" aria-label="${escape(w.forward)}">${icon('forward', 17)}</button>
      <button data-do="reload"></button>
      <form><span class="state"></span><input type="text" inputmode="url" role="combobox" aria-autocomplete="list" aria-controls="suggestions" aria-expanded="false" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="${escape(w.field)}" aria-label="${escape(w.field)}"><button type="button" class="star" data-do="bookmark" hidden></button></form>
      <button class="profile" data-do="open-with" data-site="page" hidden>${icon('external', 16)}</button>
      <button class="keep" data-do="keep" aria-haspopup="menu" title="${escape(w.keep)}" aria-label="${escape(w.keep)}" hidden></button>
      ${this.native.menu ? `<button data-do="menu" aria-haspopup="menu" title="${escape(w.menu)}" aria-label="${escape(w.menu)}">${icon('menu', 17)}</button>` : ''}`;
    this.field = root.querySelector('input');
    this.list = root.getElementById('suggestions');
    this.list.setAttribute('aria-label', w.suggestions);
    this.list.onmousedown = (event) => event.preventDefault(); // keep the field focused through the click
    this.composing = false;
    this.showChoices([]);
    root.addEventListener('click', this.onClick);
    root.addEventListener('keydown', this.onKey);
    root.querySelector('form').addEventListener('submit', this.onSubmit);
    this.field.addEventListener('input', (event) => {
      if (!event.isComposing && !this.composing) this.showChoices(addressChoices(this.shown, this.field.value));
    });
    this.field.addEventListener('compositionstart', () => { this.composing = true; this.showChoices([]); });
    this.field.addEventListener('compositionend', () => {
      this.composing = false;
      if (root.activeElement === this.field) this.showChoices(addressChoices(this.shown, this.field.value));
    });
    this.field.addEventListener('focus', () => this.field.select());
    this.field.addEventListener('blur', () => { this.composing = false; this.showChoices([]); this.drawAddress(); });
    /* Studio's own keys (Space plays, Delete removes) stay out of what is typed here */
    this.addEventListener('keydown', this.keepKeys);
    /* the app tells a page only of its own project's tabs (src/main.mjs `tell`): a timeline's page, kept in the
       project's (lib/page-front) with an id of its own, shows the project's tabs as they change too */
    const connection = this.connection = {};
    this.drawnWords = null;
    let received = false;
    const receive = (next) => {
      if (connection !== this.connection) return;
      received = true;
      this.queueState(next);
    };
    this.stops = [
      this.native.onUpdates ? this.native.onUpdates(receive) : this.native.onState(receive),
      this.native.onFocusAddress(this.focusAddress),
    ];
    if (!this.native.onUpdates) void this.native.state().then((next) => {
      if (!received && connection === this.connection) this.take(next);
    }, () => {});
    this.watching = true;
    const room = root.querySelector('.room');
    this.resize = new ResizeObserver(this.requestCheck);
    this.resize.observe(room);
    this.layers = new MutationObserver((mutations) => {
      // Updating a timecode or progress count replaces text nodes on each frame.
      // Only element changes can add or remove an overlapping menu or dialog.
      if (mutations.some((m) => m.type === 'attributes'
        || [...m.addedNodes, ...m.removedNodes].some((node) => node.nodeType === 1))) this.requestCheck();
    });
    this.layers.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-expanded', 'data-state'] });
    // Studio keeps other pages and workbenches mounted. Release their native view
    // before the next paint, even if their layout (and the room's size) stays put.
    this.ancestors = new MutationObserver(() => {
      if (this.canShow()) this.requestCheck();
      else this.place(null);
    });
    for (let node = this; node; node = node.parentElement) {
      this.ancestors.observe(node, { attributes: true, attributeFilter: ['inert', 'aria-hidden', 'hidden'] });
    }
    window.addEventListener('scroll', this.requestCheck, true);
    document.addEventListener('visibilitychange', this.requestCheck);
    document.addEventListener('toggle', this.requestCheck, true);
    document.addEventListener('transitionrun', this.requestCheck, true);
    document.addEventListener('transitionend', this.requestCheck, true);
    this.watch();
  }

  disconnectedCallback() {
    this.watching = false;
    this.connection = null;
    cancelAnimationFrame(this.stateFrame);
    this.pendingState = this.stateFrame = undefined;
    this.layers?.disconnect();
    this.ancestors?.disconnect();
    this.resize?.disconnect();
    cancelAnimationFrame(this.nextFrame);
    clearTimeout(this.safety);
    clearTimeout(this.focusTimer);
    this.nextFrame = undefined;
    window.removeEventListener('scroll', this.requestCheck, true);
    document.removeEventListener('visibilitychange', this.requestCheck);
    document.removeEventListener('toggle', this.requestCheck, true);
    document.removeEventListener('transitionrun', this.requestCheck, true);
    document.removeEventListener('transitionend', this.requestCheck, true);
    for (const stop of this.stops ?? []) stop();
    this.stops = [];
    this.shadowRoot.removeEventListener('click', this.onClick);
    this.shadowRoot.removeEventListener('keydown', this.onKey);
    this.removeEventListener('keydown', this.keepKeys);
    this.place(null);
  }

  keepKeys = (event) => { if (!event.metaKey && !event.ctrlKey) event.stopPropagation(); };
  focusAddress = () => {
    if (!this.canShow() || this.checkVisibility?.({ visibilityProperty: true }) === false) return;
    this.showChoices([]);
    this.field.focus();
    this.field.select();
  };

  onKey = (event) => {
    if (event.defaultPrevented || event.isComposing || this.composing || event.keyCode === 229 || event.altKey) return;
    if (event.key === 'Enter' && event.target?.dataset?.do === 'visit') event.target.click();
    const inField = event.target === this.field;
    if (!inField && !event.target.closest?.('.tabs')) return;
    const { tabs, active } = this.shown;
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      const cycle = event.ctrlKey && !event.metaKey && key === 'tab';
      if (!cycle && (event.shiftKey || !['t', 'w', 'l', 'r'].includes(key))) return;
      event.stopPropagation();
      event.preventDefault();
      if (event.repeat && !cycle) return;
      if (cycle && tabs.length > 1) {
        const index = tabs.findIndex((tab) => tab.id === active);
        void this.native.select(tabs[(index + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id);
      } else if (key === 'l') this.focusAddress();
      else if (key === 't') void this.native.open(null);
      else if (key === 'w' && active) void this.native.close(active);
      else if (key === 'r' && active) void this.native.reload(active);
      return;
    }
    if (!inField) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (this.choices.length) this.showChoices([]);
      else this.field.blur();
    } else if (this.choices.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const n = this.choices.length;
      this.highlight(event.key === 'ArrowDown' ? (this.choice + 1) % n : this.choice <= 0 ? n - 1 : this.choice - 1);
    }
  };

  showChoices(choices, selected) {
    this.choices = choices;
    const w = this.words;
    this.field.setAttribute('aria-expanded', String(choices.length > 0));
    paint(this.list, choices.map(({ id, title, host }, i) =>
      `<div id="choice-${i}" role="option" data-do="choose" data-index="${i}">
        ${icon(id ? 'globe' : 'star', 14)}<span>${escape(title)}</span><span class="host">${escape(host)}</span>
        <small>${escape(id ? w.switchTab : w.saved)}</small></div>`).join(''));
    this.highlight(selected ? choices.findIndex((c) => c.id === selected.id && c.url === selected.url) : -1);
    this.requestCheck();
  }

  highlight(index) {
    this.choice = index;
    for (const row of this.list.children) row.setAttribute('aria-selected', String(Number(row.dataset.index) === index));
    const current = this.list.children[index];
    if (current) {
      this.field.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest', container: 'nearest' });
    } else {
      this.field.removeAttribute('aria-activedescendant');
      this.list.scrollTop = 0;
    }
  }

  onClick = (event) => {
    const button = event.target.closest?.('[data-do]');
    if (!button || button.disabled) return;
    const id = button.dataset.tab ?? this.shown.active;
    const act = button.dataset.do;
    if (act === 'new') { void this.native.open(null); this.field.value = ''; this.field.focus(); }
    else if (act === 'choose' && this.choices[button.dataset.index]) this.visit(this.choices[button.dataset.index]);
    else if (act === 'select') void this.native.select(id);
    else if (act === 'menu' && event.isTrusted) void this.native.menu?.(id);
    else if (act === 'open-with' && event.isTrusted) void this.native.openWith?.(id, button.dataset.site);
    else if (act === 'close') { event.stopPropagation(); void this.native.close(id); }
    else if (act === 'reload') void (this.tab?.loading ? this.native.stop(id) : this.native.reload(id));
    else if (act === 'bookmark') void this.native.bookmark?.(id, !this.tab?.bookmarked);
    /* asked over the page itself, by the app: nothing of Studio's is drawn over a page */
    else if (act === 'keep') void this.native.keep?.(id);
    else if (act === 'visit') { void this.native.go(this.shown.active, button.dataset.url); this.field.blur(); }
    else if (act === 'unmark') { event.stopPropagation(); void this.native.unbookmark?.(button.dataset.url); }
    else if (act === 'reveal') void globalThis.openfilmNative?.revealPath?.(button.dataset.path);
    else if (act === 'take-over' || act === 'hand-back') void this.native.takeOver?.(id, act === 'take-over');
    else if (act === 'back' || act === 'forward') void this.native[act](id);
  };

  onSubmit = (event) => {
    event.preventDefault();
    if (!this.composing) this.visit(this.choices[this.choice]);
  };

  visit(choice) {
    if (choice?.id) {
      this.field.blur();
      void this.native.select(choice.id);
      return;
    }
    const text = choice?.url ?? this.field.value.trim();
    if (!text) return;
    void this.native.go(this.shown.active, text);
    this.field.blur();
    /* the keyboard goes to the page once it is there */
    const id = this.shown.active;
    clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => {
      if (placing.by === this && this.shown.active === id && this.shadowRoot.activeElement !== this.field) void this.native.focus();
    }, 400);
  }

  /** Merge against the last message, including changes waiting for the next paint.
      Switching tabs, including the address field of a new tab, stays synchronous. */
  queueState(next) {
    if (next?.partial) {
      const base = this.pendingState ?? this.shown;
      if (base.projectId !== next.projectId) return;
      next = {
        projectId: next.projectId, active: next.active,
        tabs: patchRows(base.tabs, next.tabs, 'id'),
        bookmarks: patchRows(base.bookmarks, next.bookmarks, 'url'),
        downloads: next.downloads ?? base.downloads,
      };
    }
    if (!next || !Array.isArray(next.tabs)) return;
    if (next.active !== this.shown.active || !this.shown.tabs.length) {
      cancelAnimationFrame(this.stateFrame);
      this.pendingState = this.stateFrame = undefined;
      this.take(next);
      return;
    }
    this.pendingState = next;
    if (this.stateFrame !== undefined) return;
    this.stateFrame = requestAnimationFrame(() => {
      const snapshot = this.pendingState;
      this.pendingState = this.stateFrame = undefined;
      if (this.isConnected) this.take(snapshot);
    });
  }

  /** The tabs as the app tells them. */
  take(next) {
    if (!next || !Array.isArray(next.tabs)) return;
    const previous = this.shown;
    this.shown = next;
    if (next.active !== previous.active) {
      this.composing = false;
      this.showChoices([]);
      if (this.shadowRoot.activeElement === this.field) {
        const tab = this.tab;
        this.field.value = tab?.failed?.address ?? tab?.address.text ?? '';
        this.field.select();
      }
    } else if (this.choices.length && (previous.tabs !== next.tabs || previous.bookmarks !== next.bookmarks)) {
      this.showChoices(addressChoices(next, this.field.value), this.choices[this.choice]);
    }
    this.draw(previous);
    /* a new tab in front, one shown here: the keyboard to its address field, as a browser's new tab has it */
    const tab = this.tab;
    if (tab && tab.id !== previous.active && tab.address.state === 'none' && !tab.loading && !tab.failed && this.canShow()
      && this.checkVisibility?.({ visibilityProperty: true }) !== false) this.field.focus();
  }

  drawAddress() {
    const address = this.tab?.address ?? { text: '', state: 'none' };
    const state = this.shadowRoot.querySelector('.state');
    const w = this.words;
    state.dataset.state = address.state;
    state.title = { secure: w.secure, insecure: w.insecure, local: w.local }[address.state] ?? '';
    paint(state, icon(address.state in ICONS ? address.state : 'none', 13));
    if (this.shadowRoot.activeElement !== this.field) this.field.value = this.tab?.failed?.address ?? address.text;
  }

  drawTabs(strip, words, previous) {
    const remaining = new Map([...strip.querySelectorAll('.tab')].map((el) => [el.dataset.tab, el]));
    let position = strip.firstElementChild;
    for (const tab of this.shown.tabs) {
      let el = remaining.get(tab.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'tab';
        el.setAttribute('role', 'tab');
        el.dataset.do = 'select';
        el.dataset.tab = tab.id;
        el.innerHTML = `<span class="icon"></span><span class="title"></span><button data-do="close">${icon('stop', 11)}</button>`;
        el.lastElementChild.dataset.tab = tab.id;
      } else remaining.delete(tab.id);
      if (position !== el) {
        if (el.isConnected && strip.moveBefore) strip.moveBefore(el, position);
        else strip.insertBefore(el, position);
      }
      position = el.nextElementSibling;
      const active = String(tab.id === this.shown.active);
      if (el.getAttribute('aria-selected') !== active) el.setAttribute('aria-selected', active);
      if (previous?.tabs.includes(tab)) continue;
      if (el.title !== tab.address.text) el.title = tab.address.text;
      const title = el.children[1], text = tab.title || tab.address.host || words.untitled;
      if (title.textContent !== text) title.textContent = text;
      const close = el.lastElementChild;
      if (close.title !== words.close) { close.title = words.close; close.setAttribute('aria-label', words.close); }
      paint(el.firstElementChild, tab.loading ? '<i class="spin"></i>' : typeof tab.icon === 'string' && tab.icon.startsWith('data:image/')
        ? `<img src="${escape(tab.icon)}" alt="">` : icon('globe', 14));
    }
    for (const el of remaining.values()) el.remove();
    let add = strip.querySelector('.new');
    if (!add) {
      add = strip.appendChild(document.createElement('button'));
      add.className = 'new';
      add.dataset.do = 'new';
      add.innerHTML = icon('plus', 16);
    }
    if (add.title !== words.newTab) { add.title = words.newTab; add.setAttribute('aria-label', words.newTab); }
  }

  draw(previous) {
    const root = this.shadowRoot;
    const w = this.words;
    if (w !== this.drawnWords) previous = null;
    this.drawnWords = w;
    if (previous?.downloads !== this.shown.downloads) this.drawDownloads(w);
    const tab = this.tab;
    /* the tabs, one alone too: each closes there (a page an agent opened is the person's to close, 2026-12-04); the
       last one closed leaves the room's start, where an address typed opens another */
    if (previous?.tabs !== this.shown.tabs || previous.active !== this.shown.active) {
      this.drawTabs(root.querySelector('.tabs'), w, previous);
    }
    // A background title or a download tick cannot change the active
    // controls. In particular avoid building the entire bookmark HTML.
    if (previous && previous.active === this.shown.active && previous.bookmarks === this.shown.bookmarks
      && previous.tabs.find((t) => t.id === previous.active) === tab) return;
    const [back, forward, reload] = root.querySelectorAll('.bar > button');
    back.disabled = !tab?.back;
    forward.disabled = !tab?.forward;
    reload.disabled = !tab || (tab.address.state === 'none' && !tab.failed);
    reload.title = tab?.loading ? w.stop : w.reload;
    reload.setAttribute('aria-label', reload.title);
    paint(reload, icon(tab?.loading ? 'stop' : 'reload', 15));
    const profile = root.querySelector('.profile');
    profile.hidden = !this.native.openWith || !tab?.canOpenWith;
    profile.title = tab?.accountPage ? w.account : w.openWith;
    profile.setAttribute('aria-label', profile.title);
    /* ☆ bookmarks the page shown, ★ takes it out */
    const star = root.querySelector('.star');
    star.hidden = !tab?.bookmarkable;
    star.setAttribute('aria-pressed', String(Boolean(tab?.bookmarked)));
    star.title = tab?.bookmarked ? w.unbookmark : w.bookmark;
    star.setAttribute('aria-label', star.title);
    paint(star, tab?.bookmarked ? icon('star', 15).replace('fill="none"', 'fill="currentColor"') : icon('star', 15));
    /* something of the page kept in the Library: what, is asked over the page; it turns while the page is read or gone through */
    const keep = root.querySelector('.keep');
    keep.hidden = !this.native.keep || !tab?.keepable;
    keep.setAttribute('aria-expanded', String(tab?.keeping === 'asking'));
    paint(keep, `${tab?.keeping === 'reading' || tab?.keeping === 'taking' ? '<i></i>' : ''}${icon('library', 15)}<span>${escape(w.keep)}</span>`);
    this.drawAddress();
    /* an agent drives the tab (src/browser-door.mjs), or the person took it over from one */
    paint(root.querySelector('.agent'), tab?.accountPage ? `${icon('apart', 14)}<span class="manual">${escape(w.manualSignIn)}</span>`
      : tab?.signingIn ? ''
      : tab?.held ? `<span>${escape(w.held)}</span><button data-do="hand-back">${escape(w.handBack)}</button>`
      : tab?.driver ? `<i class="glow"></i><span>${escape(w.driving.replace('{agent}', tab.driver))}</span><button data-do="take-over">${escape(w.takeOver)}</button>` : '');

    /* what the room says while it holds no page: nothing opened yet, a page that did not open, one that stopped */
    const host = escape(tab?.failed ? (() => { try { return new URL(tab.failed.address).hostname; } catch { return tab.failed.address; } })() : '');
    const marks = Array.isArray(this.shown.bookmarks) ? this.shown.bookmarks : [];
    const home = !tab || (tab.address.state === 'none' && !tab.failed && !tab.loading);
    /* a new tab's page */
    const start = !home || !marks.length ? '' : `<div class="marks">${marks.map((b) => {
      const name = shortName(b);
      const initial = escape((name.match(/[\p{L}\p{N}]/u)?.[0] ?? shortName({ url: b.url })[0] ?? '•').toUpperCase());
      return `
        <div class="mark" role="link" tabindex="0" data-do="visit" data-url="${escape(b.url)}" title="${escape(b.title ? `${b.title}\n${b.url}` : b.url)}">
          ${typeof b.icon === 'string' && b.icon.startsWith('data:image/')
            ? `<span class="logo"${fills.get(b.icon) ? ' data-fill' : ''}><img src="${escape(b.icon)}" alt=""${fills.has(b.icon) ? '' : ` data-look data-initial="${initial}"`}></span>`
            : `<span class="logo" data-none aria-hidden="true">${initial}</span>`}
          <span class="name">${escape(name)}</span>
          <button data-do="unmark" data-url="${escape(b.url)}" title="${escape(w.remove)}" aria-label="${escape(w.remove)}">${icon('stop', 11)}</button>
        </div>`;
    }).join('')}</div>`;
    const note = home ? ''
      : tab.crashed ? `<h2>${escape(w.crashed)}</h2><button data-do="reload">${escape(w.again)}</button>`
        : !tab.failed ? ''
          : tab.failed.code === 'refused' ? `<h2>${escape(w.refused)}</h2><p>${escape(w.refusedHint)}</p>`
            : certError(tab.failed.code) ? `<h2>${escape(w.cert).replace('{host}', host)}</h2><p>${escape(w.certHint)}</p><code>${escape(tab.failed.text)}</code>`
              : tab.failed.code === -20 ? `<h2>${escape(w.blocked)}</h2><code>${escape(tab.failed.text)}</code>`
                : `<h2>${escape(w.unreachable).replace('{host}', host)}</h2><code>${escape(tab.failed.text)}</code><button data-do="reload">${escape(w.again)}</button>`;
    const room = root.querySelector('.room');
    paint(room, home ? `<div class="home">${start}</div>` : note ? `<div class="note">${note}</div>` : '');
    /* an icon not seen yet: whether it fills its square, once it is loaded (till then it is not drawn) */
    for (const img of room.querySelectorAll('.mark img[data-look]')) {
      if (img.dataset.look === 'pending') continue;
      img.dataset.look = 'pending';
      const look = () => {
        img.removeAttribute('data-look');
        if (!img.naturalWidth) {
          img.parentElement?.setAttribute('data-none', '');
          img.parentElement?.setAttribute('aria-hidden', 'true');
          img.replaceWith(img.dataset.initial);
          return;
        }
        const src = img.getAttribute('src');
        if (!fills.has(src)) {
          if (fills.size >= 256) fills.delete(fills.keys().next().value);
          fills.set(src, fillsSquare(img));
        }
        img.parentElement?.toggleAttribute('data-fill', fills.get(src));
      };
      if (img.complete) look(); else { img.addEventListener('load', look, { once: true }); img.addEventListener('error', look, { once: true }); }
    }
  }

  drawDownloads(w) {
    paint(this.shadowRoot.querySelector('.downloads'), this.shown.downloads.slice(-3).map((d) => {
      const said = d.state === 'completed' ? `${escape(w.done)}${d.path ? `<button data-do="reveal" data-path="${escape(d.path)}">${escape(w.showFile)}</button>` : ''}`
        : d.state === 'progressing' ? (d.total > 0 ? `${Math.round((100 * d.received) / d.total)}%` : '…') : escape(w.failed);
      return `<span>${escape(d.name)} · ${said}</span>`;
    }).join(''));
  }

  /**
   * Where the web page goes: this room, in the window (null: nowhere). Told only when it changes. The app keeps one
   * place for a page (src/main.mjs), and a project's page holds its timelines' pages too (lib/page-front), each with
   * an element of its own: the one shown says where, and one hidden says "nowhere" only while the place is its own,
   * so it never takes the page away from the one shown.
   */
  place(bounds) {
    if (!bounds) clearTimeout(this.focusTimer);
    const as = bounds ? `${bounds.x},${bounds.y},${bounds.width},${bounds.height}` : '';
    this.placedAs = as;
    if (bounds ? placing.by === this && placing.as === as : placing.by !== this || placing.as === '') return;
    placing = { by: bounds ? this : null, as };
    void this.native?.place(bounds);
  }

  canShow() {
    return this.isConnected && !this.closest('[inert], [hidden], [aria-hidden="true"]');
  }

  /** Events share one layout read per frame. Keep a slow check for a position
      change without resize, e.g. a pane moved by CSS outside the workbench. */
  requestCheck = () => {
    if (!this.watching || this.nextFrame !== undefined) return;
    this.nextFrame = requestAnimationFrame(this.watch);
  };

  watch = () => {
    this.nextFrame = undefined;
    clearTimeout(this.safety);
    if (!this.watching) return;
    if (!this.canShow()) { this.place(null); return; }
    const room = this.shadowRoot.querySelector('.room');
    const r = room.getBoundingClientRect();
    const visible = r.width >= 40 && r.height >= 40 && getComputedStyle(this).visibility !== 'hidden';
    // Round shared edges, including at fractional display scales. Rounding
    // the origin and size separately can put a pixel over the next pane.
    const x = Math.round(r.left), y = Math.round(r.top);
    this.place(visible && !this.covered(r) ? { x, y, width: Math.round(r.right) - x, height: Math.round(r.bottom) - y } : null);
    this.safety = setTimeout(this.requestCheck, visible ? 400 : 900);
  };

  /**
   * Whether something else of the page is in front of the room anywhere. Something large is found on a grid of the
   * room's points; something small (a menu, a list) by looking at what floats over the page: the layers put beside the
   * page's own tree, and menus, dialogs and lists wherever they are. Each is checked where it meets the room, and
   * counts only where it is itself what is in front, and can be seen: one that lies under the room, beside it, or out
   * of sight (a place the page keeps hidden, as Studio's blocks wait in: studio/blocks.ts) does not count. A strip
   * along the room's edges (`EDGE`) is not looked at: what lies there is the layout's own (the chat's divider), and
   * taken for something over the page it kept the page from ever showing (2026-12-04: a user with the chat on the
   * right saw every site blank).
   */
  covered(r) {
    const left = r.left + EDGE, top = r.top + EDGE, right = r.right - EDGE, bottom = r.bottom - EDGE;
    if (right - left < 2 || bottom - top < 2) return false;
    /* what is in front at a point, when it is something else of the page that can be seen there */
    const other = (x, y) => {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
      const front = document.elementFromPoint(x, y);
      if (!front || front === this || this.contains(front)) return null;
      return front.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false ? null : front;
    };
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      if (other(left + ((right - left) * i) / 5, top + ((bottom - top) * j) / 5)) return true;
    }
    const floating = [...document.querySelectorAll('[role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"], [popover]')];
    for (const layer of document.body.children) {
      /* the page's own tree holds this element; the chat's column is a block of the layout, never over the room */
      if (layer.contains(this) || layer.id === 'of-chat' || layer.hidden || layer.tagName === 'SCRIPT' || layer.tagName === 'STYLE') continue;
      floating.push(layer);
      const inside = layer.querySelectorAll('*');
      for (let k = 0; k < inside.length && k < 400; k++) floating.push(inside[k]);
    }
    for (const el of floating) {
      const b = el.getBoundingClientRect();
      const l = Math.max(b.left, left), rt = Math.min(b.right, right), t = Math.max(b.top, top), bt = Math.min(b.bottom, bottom);
      if (rt - l < 2 || bt - t < 2) continue;
      const itself = (x, y) => { const front = other(x, y); return Boolean(front && el.contains(front)); };
      if (itself((l + rt) / 2, (t + bt) / 2) || itself(l + 1, t + 1) || itself(rt - 1, bt - 1)) return true;
    }
    return false;
  }
}
