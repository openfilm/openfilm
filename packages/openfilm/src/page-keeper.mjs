// @ts-check
/**
 * What is drawn over a page of the web while something of it is kept in the Library: the same in the app's own Browser
 * and in a browser's extension. One thing is shown at a time, by one call that answers with what the person did there:
 *
 *   menu      what there is to keep of this page, and where it goes
 *   pictures  the page's pictures, all of them ticked but those that are had already
 *   area      a part of the page: the one pressed, or a frame drawn
 *   said      a line at the foot: what was kept, another folder for it, the way to it
 *   watch     nothing, until the pointer rests on a picture: then a button on it (`marks`); or until one is carried:
 *             then the folders chosen last, beside it, to let go of it on. Also the keys (⌥1 to ⌥4)
 *   kept      whether the picture pressed there was kept, for its button to say
 *   at        the picture at a place of the page (a right click)
 *   shot      the page made ready for being captured from its top to its end, a screenful at a time
 *   away      whatever is shown is taken away
 *
 * It runs inside the page, in a world apart from the page's own scripts, and is handed there as text: it uses nothing
 * from outside itself. What it draws is in a closed shadow root in the browser's top layer, so neither the page's
 * styles nor its scripts reach it, and only a real press of the person counts.
 */

/**
 * @typedef {{ path: string, name: string, deep: number, kind?: 'library' | 'board' }} Place  a destination in the library
 * @typedef {{ url: string, thumb: string, w?: number, h?: number, name?: string, had?: boolean }} Choice
 * @typedef {import('./page-finds.mjs').SeenPicture} SeenPicture
 * @typedef {'pictures' | 'part' | 'seen' | 'whole' | 'video' | 'follow'} Way
 * @typedef {{ words: Record<string, string>, theme?: 'light' | 'dark', places?: Place[], into?: string }} Common
 *   `theme`: none is the computer's; `into`: the path of the folder things go to; `press`: a button at the end of a
 *   line, and what it says
 * @typedef {Common & (
 *   | { show: 'menu', count: number, video?: { title: string, cover?: string, length?: number, by?: string, had?: boolean, follow?: boolean }, marks: boolean, head?: string }
 *   | { show: 'pictures', pictures: Choice[], site: string }
 *   | { show: 'area' }
 *   | { show: 'said', text: string, note?: string, picture?: string, busy?: boolean, error?: boolean, kept?: boolean, press?: string }
 *   | { show: 'watch', marks: boolean, still?: boolean }
 *   | { show: 'kept', at: string, kept: boolean }
 *   | { show: 'at', x: number, y: number }
 *   | { show: 'shot', to: 'top' | 'back' | number }
 *   | { show: 'away', what?: 'watch' | 'said' }
 * )} Ask
 */

/** @param {Ask} ask @returns {Promise<any>} */
export function pageKeeper(ask) {
  const here = /** @type {any} */ (globalThis);
  /** What is shown now, by its name, each with how it ends; the pictures kept from here and those on their way. @type {{ layers: Map<string, { end: (answer: any) => void, again?: (ask: any) => Promise<any> | null }>, had: Set<string>, busy: Set<string>, watch?: { stop: () => void, hide: () => void, show: () => void }, shot?: any, x: number, y: number }} */
  const self = here.openfilmKeeper ??= { layers: new Map(), had: new Set(), busy: new Set(), x: -1, y: -1 };
  const w = ask.words;
  const fill = (/** @type {string | undefined} */ text, /** @type {Record<string, string | number>} */ values) => Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, () => String(value)), text ?? '');

  /* ── drawing ── */

  /** @type {Record<string, string>} */
  const ICONS = {
    library: 'M4.4 3.8h15.2a1.6 1.6 0 0 1 1.6 1.6v1.8a1.6 1.6 0 0 1-1.6 1.6H4.4a1.6 1.6 0 0 1-1.6-1.6V5.4a1.6 1.6 0 0 1 1.6-1.6ZM4.4 10.6h15.2v7a2.6 2.6 0 0 1-2.6 2.6H7a2.6 2.6 0 0 1-2.6-2.6ZM10 14h4',
    pictures: 'M8 3h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM6 15l3-3a1.5 1.5 0 0 1 2 0l1 1 4-4a1.5 1.5 0 0 1 2 0l3 3M2.5 7.5V18a3.5 3.5 0 0 0 3.5 3.5h10.5M11 7.5a.7.7 0 1 0-1.4 0 .7.7 0 1 0 1.4 0',
    part: 'M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M9 12h6M12 9v6',
    seen: 'M5 4.5h14a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 17V7A2.5 2.5 0 0 1 5 4.5ZM2.5 9h19',
    whole: 'M7 2.5h10a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2ZM12 6.5v11M9.5 9 12 6.5 14.5 9M9.5 15l2.5 2.5 2.5-2.5',
    // Same 16-unit paths as ColumnMark. The function runs on its own in the page.
    board: 'M3.4 2.3h3.9c.6 0 1.1.5 1.1 1.1v3.4c0 .6-.5 1.1-1.1 1.1H3.4c-.6 0-1.1-.5-1.1-1.1V3.4c0-.6.5-1.1 1.1-1.1ZM11.6 2.3h1c.6 0 1.1.5 1.1 1.1v5.4c0 .6-.5 1.1-1.1 1.1h-1c-.6 0-1.1-.5-1.1-1.1V3.4c0-.6.5-1.1 1.1-1.1ZM3.4 10h1.2c.6 0 1.1.5 1.1 1.1v1.5c0 .6-.5 1.1-1.1 1.1H3.4c-.6 0-1.1-.5-1.1-1.1v-1.5c0-.6.5-1.1 1.1-1.1ZM8.9 12h3.7c.6 0 1.1.4 1.1.9s-.5.9-1.1.9H8.9c-.6 0-1.1-.4-1.1-.9s.5-.9 1.1-.9Z',
    folder: 'M3.7 13.3a1.8 1.8 0 0 1-1.8-1.8V4.5a1.8 1.8 0 0 1 1.8-1.8h2.2c.5 0 1 .2 1.3.6l.7.8c.2.3.6.5 1 .5h3.4a1.8 1.8 0 0 1 1.8 1.8v5.1a1.8 1.8 0 0 1-1.8 1.8ZM2 7.1h12',
    down: 'm7 10 5 5 5-5', check: 'm5 12.5 4.5 4.5L19 7.5', close: 'M6 6l12 12M18 6 6 18', wait: 'M12 3a9 9 0 1 0 9 9', play: 'M8 5.5v13l11-6.5z', alert: 'M12 8v5M12 16.5h.01M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z',
  };
  /** @param {string} name @param {number} [size] @param {number} [width] */
  const icon = (name, size = 16, width = 1.75) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const column = name === 'board' || name === 'folder';
    for (const [key, value] of Object.entries({ viewBox: column ? '0 0 16 16' : '0 0 24 24', width: size, height: size, fill: name === 'play' ? 'currentColor' : 'none', stroke: name === 'play' ? 'none' : 'currentColor', 'stroke-width': column ? 1.2 : width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, String(value));
    const path = svg.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
    path.setAttribute('d', ICONS[name] ?? '');
    return svg;
  };
  /**
   * An element with what it says and holds. A press on it counts only when it is a person's; nothing is written as HTML.
   * @param {string} tag @param {Record<string, any>} [has] @param {...(Node | string | null | undefined | false)} holds @returns {any}
   */
  const el = (tag, has = {}, ...holds) => {
    const made = document.createElement(tag);
    for (const [key, value] of Object.entries(has)) {
      if (value === undefined || value === null || value === false) continue;
      if (typeof value === 'function') made.addEventListener(key, (event) => { if (event.isTrusted) value(event); });
      else if (key === 'text') made.textContent = String(value);
      else made.setAttribute(key, value === true ? '' : String(value));
    }
    made.append(.../** @type {(Node | string)[]} */ (holds.filter(Boolean)));
    return made;
  };
  /** A picture of the page's, or the sign for one when it does not show. @param {string | undefined} at @param {string} [instead] */
  const face = (at, instead = 'pictures') => {
    if (!at) return icon(instead, 18);
    if (at.startsWith('data:')) {
      /* one of ours: drawn, as a page may allow no pictures but its own */
      const drawn = document.createElement('canvas');
      createImageBitmap(new Blob([Uint8Array.from(atob(at.slice(at.indexOf(',') + 1)), (one) => one.charCodeAt(0))])).then((map) => { drawn.width = map.width; drawn.height = map.height; drawn.getContext('2d')?.drawImage(map, 0, 0); }, () => drawn.replaceWith(icon(instead, 18)));
      return drawn;
    }
    const img = el('img', { src: at, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
    img.addEventListener('error', () => img.replaceWith(icon(instead, 18)), { once: true });
    return img;
  };

  const STYLE = `
:host { all: initial !important; position: fixed !important; inset: 0 !important; display: block !important; overflow: visible !important; pointer-events: none !important; z-index: 2147483647 !important; }
.frame { --bg: #fff; --text: #1c1c1c; --muted: #575757; --faint: #6f6f6f; --line: rgba(0, 0, 0, .09); --hover: rgba(0, 0, 0, .055); --field: rgba(0, 0, 0, .06); --go: #1c1c1c; --on-go: #fff; --on: #00a7b0; --shade: 0 0 0 1px rgba(0, 0, 0, .08), 0 16px 48px rgba(0, 0, 0, .24);
  position: absolute; inset: 0; color: var(--text); font: 400 13px/20px -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', 'Hiragino Sans', 'Yu Gothic UI', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; text-align: start; user-select: none; -webkit-user-select: none; -webkit-font-smoothing: antialiased; }
.frame[data-theme='dark'] { --bg: #252527; --text: #f0f0f0; --muted: #a9a9ad; --faint: #8c8c92; --line: rgba(255, 255, 255, .1); --hover: rgba(255, 255, 255, .075); --field: rgba(255, 255, 255, .08); --go: #ebebed; --on-go: #0a0a0c; --on: #00bec8; --shade: 0 0 0 1px rgba(255, 255, 255, .1), 0 16px 48px rgba(0, 0, 0, .5); color-scheme: dark; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
button { all: unset; box-sizing: border-box; cursor: default; }
button:focus-visible { outline: 2px solid var(--on); outline-offset: 1px; }
b { font-weight: 600; }
svg { flex: none; display: block; }
.veil { position: absolute; inset: 0; pointer-events: auto; }
.veil[data-dim] { background: rgba(0, 0, 0, .42); animation: come .12s ease-out; }
@keyframes come { from { opacity: 0; } }
@keyframes drop { from { opacity: 0; transform: translateY(-6px) scale(.98); } }
@keyframes rise { from { opacity: 0; transform: translate(-50%, 12px); } }
@keyframes turn { to { transform: rotate(1turn); } }
.card { position: absolute; border-radius: 14px; background: var(--bg); box-shadow: var(--shade); outline: none; pointer-events: auto; }

.menu { top: 8px; right: 10px; width: min(306px, 100% - 20px); max-height: calc(100% - 16px); overflow-y: auto; overscroll-behavior: contain; padding: 12px; scrollbar-width: thin; border-radius: 12px; transform-origin: 100% 0; animation: drop .14s cubic-bezier(.2, .8, .2, 1); }
.head { display: flex; align-items: center; gap: 8px; height: 24px; margin: 0 2px 10px; font-weight: 600; }
.head small { display: flex; align-items: center; gap: 6px; margin-inline-start: auto; color: var(--muted); font-size: 12px; font-weight: 400; }
.head small::before { width: 6px; height: 6px; border-radius: 50%; background: var(--on); content: ''; }
.row { display: flex; align-items: center; gap: 12px; width: 100%; height: 36px; padding: 0 10px; border-radius: 8px; }
.row > svg { color: var(--muted); }
.row > span { overflow: hidden; flex: 1; min-width: 0; text-overflow: ellipsis; white-space: nowrap; }
.menu kbd { flex: none; color: var(--faint); font: inherit; font-size: 11px; line-height: 14px; font-variant-numeric: tabular-nums; }
.row:hover:not(:disabled), .row:focus-visible { background: var(--hover); }
.row:disabled { opacity: .45; }
.menu .images, .shots button { background: color-mix(in srgb, var(--text) 6%, transparent); transition: background-color .12s; }
.menu .images { height: 38px; gap: 9px; margin-top: 12px; padding: 0 11px; font-weight: 500; }
.menu .images > svg { color: inherit; }
.menu .images small { flex: none; font-size: 12px; font-weight: 400; color: var(--muted); }
.menu .images kbd { margin-left: 4px; font-weight: 400; }
.menu .images:disabled { color: var(--muted); opacity: 1; }
.capture { margin: 14px 0 0; }
.capture > span { display: block; margin: 0 2px 6px; color: var(--muted); font-size: 12px; line-height: 16px; }
.shots { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.shots button { display: flex; flex-direction: column; gap: 3px; align-items: center; justify-content: center; min-width: 0; padding: 9px 2px 7px; border-radius: 8px; font-size: 12px; line-height: 16px; text-align: center; }
.shots svg { margin-bottom: 2px; }
.menu .images:hover:not(:disabled), .shots button:hover { background: color-mix(in srgb, var(--text) 11%, transparent); }
.menu .images:active:not(:disabled), .shots button:active { background: color-mix(in srgb, var(--text) 15%, transparent); }
.marks { display: flex; align-items: center; gap: 8px; justify-content: space-between; margin-top: 13px; width: 100%; padding: 11px 2px 0; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 18px; }
.marks:hover { color: var(--text); }
.switch { position: relative; flex: none; width: 28px; height: 16px; border-radius: 8px; background: color-mix(in srgb, var(--text) 24%, transparent); transition: background .12s; }
.switch::after { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; transition: transform .12s; content: ''; }
[aria-checked='true'] > .switch { background: var(--on); }
[aria-checked='true'] > .switch::after { transform: translateX(12px); }
.video { display: flex; gap: 10px; padding-top: 12px; }
.cover { position: relative; display: grid; flex: none; overflow: hidden; place-items: center; width: 112px; aspect-ratio: 16 / 9; border-radius: 8px; background: #101114; color: #fff; }
.cover img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.cover small { position: absolute; right: 4px; bottom: 4px; padding: 0 4px; border-radius: 4px; background: rgba(16, 17, 20, .76); font-size: 11px; font-variant-numeric: tabular-nums; line-height: 16px; }
.video div { min-width: 0; }
.video b { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
.video span { display: block; overflow: hidden; color: var(--muted); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.do { display: flex; align-items: center; justify-content: center; gap: 8px; flex: none; height: 32px; padding: 0 16px; border-radius: 8px; background: var(--go); color: var(--on-go); font-weight: 500; white-space: nowrap; }
.do:hover:not(:disabled) { opacity: .88; }
.do:disabled { background: var(--field); color: var(--faint); }
.both { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 6px; }
.both .do { flex: 1 1 auto; padding: 0 8px; }
.do.soft { background: var(--field); color: var(--text); }
.do.soft:hover { background: var(--hover); opacity: 1; }
.menu p { margin: 0 2px 4px; color: var(--muted); font-size: 12px; line-height: 18px; text-wrap: pretty; }

.picker { position: relative; min-width: 0; }
.menu .destination { position: relative; display: flex; align-items: center; gap: 12px; padding-left: 2px; color: var(--muted); font-size: 12px; }
.menu .picker { position: static; flex: 1; }
.menu .picker .into { width: 100%; height: 30px; padding: 0 9px; border-radius: 6px; color: var(--text); background: color-mix(in srgb, var(--text) 3%, transparent); box-shadow: inset 0 0 0 1px var(--line); }
.menu .picker .into:is(:hover, [aria-expanded='true']) { background: var(--hover); }
.menu .into b { flex: 1; font-weight: 400; }
.menu .places { top: calc(100% + 5px); bottom: auto; width: 100%; max-height: min(202px, 100vh - 94px); border-radius: 9px; color: var(--text); }
.menu .places .row { height: 30px; gap: 8px; border-radius: 5px; }
.menu .places .row[aria-selected='true'] { background: var(--hover); }
.menu .places .row[aria-selected='true'] > svg:last-child { color: var(--text); }
.into { display: flex; align-items: center; gap: 8px; min-width: 0; height: 36px; padding: 0 10px; border-radius: 8px; }
.into:hover, .into[aria-expanded='true'] { background: var(--hover); }
.into span { flex: none; color: var(--muted); }
.into b { overflow: hidden; max-width: 200px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.into svg { color: var(--muted); }
.places { position: absolute; z-index: 1; bottom: calc(100% + 4px); left: 0; display: flex; flex-direction: column; overflow: hidden; width: 264px; max-height: 248px; padding: 6px; border-radius: 12px; background: var(--bg); box-shadow: var(--shade); overscroll-behavior: contain; animation: come .1s ease-out; }
.places button:focus-visible { outline-width: 1px; outline-offset: -1px; }
.places [role='listbox'] { overflow-y: auto; overscroll-behavior: contain; }
.targets { flex: none; display: flex; padding: 2px; margin-bottom: 5px; border-radius: 7px; background: color-mix(in srgb, var(--text) 5%, transparent); }
.targets button { flex: 1; min-width: 0; height: 25px; text-align: center; border-radius: 5px; color: var(--muted); font-size: 12px; }
.targets button:hover { color: var(--text); }
.targets button[aria-pressed='true'] { color: var(--text); background: color-mix(in srgb, var(--bg) 94%, white); box-shadow: 0 1px 3px rgb(0 0 0 / .15); font-weight: 500; }
.places .row { height: 32px; padding-inline-start: calc(10px + var(--deep, 0) * 16px); }
.places .row[aria-selected='true'] > svg:last-child { color: var(--on); }

.box { display: flex; flex-direction: column; overflow: visible; inset: 0; width: min(820px, calc(100% - 48px)); height: fit-content; max-height: min(760px, calc(100% - 48px)); margin: auto; animation: drop .16s cubic-bezier(.2, .8, .2, 1); }
.top { display: flex; flex: none; align-items: center; gap: 12px; padding: 14px 12px 12px 20px; }
.top > div { flex: 1; min-width: 0; }
.top b { display: block; font-size: 15px; line-height: 22px; }
.top small { display: block; overflow: hidden; color: var(--muted); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.least { display: flex; flex: none; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; }
.least input { width: 92px; margin: 0; accent-color: var(--text); }
.least em { min-width: 76px; font-style: normal; font-variant-numeric: tabular-nums; }
.quiet { flex: none; height: 28px; padding: 0 10px; border-radius: 8px; color: var(--muted); font-size: 12px; font-weight: 500; line-height: 28px; white-space: nowrap; }
.quiet:hover { background: var(--hover); color: var(--text); }
.shut { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 8px; color: var(--muted); }
.shut:hover { background: var(--hover); color: var(--text); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); flex: 0 1 auto; gap: 8px; overflow-y: auto; min-height: 0; padding: 4px 20px 16px; overscroll-behavior: contain; }
.grid > p { grid-column: 1 / -1; margin: 0; padding: 48px 0; color: var(--muted); text-align: center; }
.grid > button { position: relative; display: grid; overflow: hidden; place-items: center; aspect-ratio: 4 / 3; border-radius: 8px; background: var(--field); color: var(--faint); }
.grid img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transition: opacity .1s; }
.grid > button::after { position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 9%, transparent); content: ''; pointer-events: none; }
.grid > button[aria-pressed='false'] img { opacity: .4; }
.grid > button[aria-pressed='false']:hover img { opacity: .72; }
.grid i { position: absolute; top: 6px; right: 6px; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: rgba(16, 17, 20, .5); box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, .85); color: transparent; }
.grid > button[aria-pressed='true'] i { background: #00bec8; box-shadow: none; color: #06282b; }
.grid small { position: absolute; bottom: 6px; left: 6px; padding: 0 6px; border-radius: 4px; background: rgba(16, 17, 20, .74); color: #fff; font-size: 11px; font-variant-numeric: tabular-nums; line-height: 18px; }
.grid > button small[data-size] { opacity: 0; transition: opacity .1s; }
.grid > button:is(:hover, :focus-visible) small[data-size] { opacity: 1; }
.foot { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 20px 10px 10px; border-top: 1px solid var(--line); }

.area { cursor: crosshair; }
.area::before { position: absolute; inset: 0; background: rgba(0, 0, 0, .42); content: ''; }
.area[data-framed]::before { content: none; }
.hole { position: absolute; border-radius: 2px; box-shadow: 0 0 0 1.5px #fff, 0 0 0 100vmax rgba(0, 0, 0, .42); }
.area:not([data-drawn]) .hole { transition: left .09s ease-out, top .09s ease-out, width .09s ease-out, height .09s ease-out; }
.hole small { position: absolute; right: 0; bottom: -28px; padding: 0 8px; border-radius: 6px; background: rgba(16, 17, 20, .9); color: #fff; font-size: 12px; font-variant-numeric: tabular-nums; line-height: 22px; white-space: nowrap; }
.hole small[data-in] { right: 6px; bottom: 6px; }
.hint { position: absolute; top: 20px; left: 50%; display: flex; align-items: center; gap: 12px; height: 36px; padding: 0 16px; border-radius: 18px; background: rgba(16, 17, 20, .92); box-shadow: 0 6px 24px rgba(0, 0, 0, .3); color: #fff; white-space: nowrap; transform: translateX(-50%); pointer-events: none; transition: opacity .12s; }
.hint kbd { color: rgba(255, 255, 255, .64); font: inherit; font-size: 12px; }
.area[data-drawn] .hint { opacity: 0; }

.said { bottom: 24px; left: 50%; display: flex; align-items: center; gap: 12px; max-width: calc(100% - 48px); min-height: 56px; padding: 8px 8px 8px 10px; border-radius: 16px; transform: translateX(-50%); }
.said[data-come] { animation: rise .2s cubic-bezier(.2, .8, .2, 1); }
.said > i { position: relative; display: grid; flex: none; overflow: hidden; place-items: center; width: 40px; height: 40px; border-radius: 8px; background: var(--field); color: var(--muted); }
.said > i :is(img, canvas) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.said > div:first-of-type { min-width: 0; padding-inline-end: 8px; }
.said b { display: block; overflow: hidden; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.said small { display: block; overflow: hidden; color: var(--muted); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.said button.press { flex: none; height: 32px; padding: 0 12px; border-radius: 8px; background: var(--field); font-weight: 500; white-space: nowrap; }
.said button.press:hover { background: color-mix(in srgb, var(--text) 13%, transparent); }
.said .places { right: 0; bottom: calc(100% + 14px); left: auto; }
.turns svg { animation: turn .9s linear infinite; }

.mark { position: absolute; display: flex; align-items: center; height: 32px; padding: 0 8px; border-radius: 16px; background: rgba(16, 17, 20, .9); box-shadow: 0 0 0 1px rgba(255, 255, 255, .16), 0 2px 10px rgba(0, 0, 0, .32); color: #fff; font-size: 12px; font-weight: 500; pointer-events: auto; }
.mark[data-come] { animation: come .12s ease-out; }
.mark span { overflow: hidden; max-width: 0; white-space: nowrap; transition: max-width .16s ease-out, padding .16s ease-out; }
.mark:hover span, .mark:focus-visible span { max-width: 220px; padding-inline: 8px 4px; }
.mark[data-kept] { color: #4fe3ea; }

.lay { width: 220px; padding: 6px; animation: come .12s ease-out; }
.lay p { margin: 0; padding: 6px 10px 4px; color: var(--muted); font-size: 12px; line-height: 18px; }
.lay .row { height: 44px; }
.lay .row[data-over] { background: var(--go); color: var(--on-go); }
.lay .row[data-over] > svg { color: inherit; }
@media (prefers-reduced-motion: reduce) { * { animation-duration: .01ms !important; transition-duration: .01ms !important; } .turns svg { animation-duration: 2s !important; } }
`;

  /**
   * Something of ours over the page, in the browser's top layer; what of its name was there before ends. `keys` hears
   * every key while it is there, wherever the page has put the keyboard, and answers whether it was for it. `later`: it
   * is put over the page only when there is something in it (`put`), so a page is not touched by what only waits.
   * @param {string} name @param {(event: KeyboardEvent) => boolean} [keys] @param {{ later?: boolean }} [o]
   * @returns {{ frame: HTMLElement, root: ShadowRoot, host: HTMLElement, done: Promise<any>, end: (answer: any) => void, put: () => void, was: boolean, mine: { again?: (ask: any) => Promise<any> | null } }}
   */
  function layer(name, keys, { later = false } = {}) {
    const was = self.layers.has(name);
    self.layers.get(name)?.end(null);
    if (name === 'card') self.watch?.hide();
    const host = document.createElement('div');
    host.setAttribute('popover', 'manual');
    host.setAttribute('data-openfilm', name);
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    root.adoptedStyleSheets = [sheet];
    const theme = ask.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const frame = root.appendChild(el('div', { class: 'frame', 'data-theme': theme }));
    /* a press or a key here is not the page's */
    for (const type of ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchend', 'dragenter', 'dragover', 'dragleave', 'drop']) host.addEventListener(type, (event) => event.stopPropagation());
    const put = () => {
      if (host.isConnected) return;
      /* what a page's own dialog leaves outside itself can not be pressed: in it, then */
      const dialog = [...document.querySelectorAll('dialog:modal')].at(-1);
      (dialog ?? document.documentElement).append(host);
      host.showPopover?.();
    };
    if (!later) put();
    /** @type {(answer: any) => void} */ let answer = () => {};
    const done = new Promise((resolve) => { answer = resolve; });
    const hear = (/** @type {KeyboardEvent} */ event) => { if (event.isTrusted && !event.isComposing && keys?.(event)) { event.preventDefault(); event.stopImmediatePropagation(); } };
    if (keys) window.addEventListener('keydown', hear, true);
    /** @type {{ end: (answer: any) => void, again?: (ask: any) => Promise<any> | null }} */
    const mine = {
      end: (said) => {
        if (self.layers.get(name) === mine) self.layers.delete(name);
        window.removeEventListener('keydown', hear, true);
        host.remove();
        answer(said);
      },
    };
    self.layers.set(name, mine);
    return { frame, root, host, done, end: mine.end, put, was, mine };
  }
  /** Tab stays within what is shown. @param {ShadowRoot} root @param {KeyboardEvent} event */
  const around = (root, event) => {
    const all = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('button:not(:disabled), input')]).filter((one) => one.checkVisibility());
    if (!all.length) return false;
    const now = all.indexOf(/** @type {HTMLElement} */ (root.activeElement));
    all[(now + (event.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    return true;
  };
  /** The one before or after in a list of rows, by the arrows. @param {ShadowRoot} root @param {string} rows @param {KeyboardEvent} event */
  const along = (root, rows, event, horizontal = false) => {
    const forward = event.key === (horizontal ? 'ArrowRight' : 'ArrowDown');
    if (!forward && event.key !== (horizontal ? 'ArrowLeft' : 'ArrowUp')) return false;
    const all = /** @type {HTMLElement[]} */ ([...root.querySelectorAll(rows)]).filter((one) => one.checkVisibility());
    const now = all.indexOf(/** @type {HTMLElement} */ (root.activeElement));
    all[forward ? (now + 1) % all.length : (now <= 0 ? all.length : now) - 1]?.focus();
    return all.length > 0;
  };

  const placeIcon = (/** @type {Place | undefined} */ place) => icon(place?.kind ?? 'folder');
  /** Folders and boards share the destination picker in the menu and picture grid. @param {{ button: (now: Place | undefined) => HTMLElement, onPick: (path: string) => void }} o */
  const picker = ({ button, onPick }) => {
    const places = ask.places ?? [];
    let into = places.some((place) => place.path === ask.into) ? ask.into : places[0]?.path;
    const choices = el('div', { role: 'listbox', 'aria-label': w.into });
    const groups = places.some(place => place.kind === 'board') ? el('div', { class: 'targets', role: 'group', 'aria-label': w.into }) : null;
    const list = el('div', { class: 'places', hidden: true }, groups, choices);
    const holder = el('div', { class: 'picker' });
    const board = () => places.find(place => place.path === into)?.kind === 'board';
    const rows = (boards = board()) => {
      for (const tab of groups?.children ?? []) tab.setAttribute('aria-pressed', String(boards === (tab.dataset.target === 'boards')));
      choices.replaceChildren(...places.filter(place => (place.kind === 'board') === boards).map(place => {
        const row = el('button', { class: 'row', role: 'option', title: place.name, 'aria-selected': String(place.path === into), 'data-place': place.path, click: () => { into = place.path; draw(); open(false); onPick(place.path); } }, placeIcon(place), el('span', { text: place.name }), place.path === into && icon('check', 14, 2.4));
        row.style.setProperty('--deep', String(place.deep));
        return row;
      }));
      choices.scrollTop = 0;
      const current = choices.querySelector('[aria-selected="true"]') ?? choices.firstElementChild;
      current?.focus({ preventScroll: true });
      current?.scrollIntoView({ block: 'nearest' });
    };
    if (groups) for (const key of ['folders', 'boards']) {
      groups.append(el('button', { 'data-target': key, text: w[key], click: () => rows(key === 'boards') }));
    }
    /** @param {boolean} on */
    const open = (on) => {
      list.hidden = !on;
      holder.firstElementChild?.setAttribute('aria-expanded', String(on));
      if (on) rows();
      else holder.firstElementChild?.focus({ preventScroll: true });
    };
    const draw = () => {
      const made = button(places.find((place) => place.path === into));
      made.setAttribute('aria-haspopup', 'listbox');
      made.setAttribute('aria-expanded', 'false');
      made.setAttribute('data-into', into ?? '');
      made.addEventListener('click', (event) => { if (event.isTrusted) open(list.hidden); });
      holder.replaceChildren(made, list);
    };
    draw();
    const navigate = (/** @type {ShadowRoot} */ root, /** @type {KeyboardEvent} */ event) => {
      if (groups && ['ArrowLeft', 'ArrowRight'].includes(event.key)) { rows(event.key === 'ArrowRight'); return true; }
      return along(root, '.places .row', event);
    };
    return { node: /** @type {HTMLElement} */ (holder), into: () => into, board, navigate, shown: () => !list.hidden, shut: () => open(false) };
  };
  const intoButton = (/** @type {Place | undefined} */ now) => el('button', { class: 'into' }, placeIcon(now), el('span', { text: w.into }), el('b', { text: now?.name ?? '' }), icon('down', 12, 2.2));

  const mac = /mac/i.test(navigator.platform);
  /** @type {readonly Way[]} */
  const WAYS = ['pictures', 'part', 'seen', 'whole'];
  /** Which of them a key asks for. @param {KeyboardEvent} event */
  const wayOf = (event) => (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey ? WAYS[Number(/^Digit([1-4])$/.exec(event.code)?.[1] ?? 0) - 1] : undefined);
  const time = (/** @type {number} */ ms) => { const s = Math.round(ms / 1000), two = (/** @type {number} */ n) => String(n).padStart(2, '0'); return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`; };

  /* ── what there is to keep ── */

  function menu(/** @type {Extract<Ask, { show: 'menu' }>} */ { count, video, marks, head }) {
    let shown = marks;
    const away = () => end({ do: 'away', into: into.into(), marks: shown });
    const go = (/** @type {string} */ way) => end({ do: way, into: into.into(), marks: shown });
    const { frame, root, done, end } = layer('card', (event) => {
      if (event.key === 'Escape') { if (into.shown()) into.shut(); else away(); return true; }
      if (event.key === 'Tab') return around(root, event);
      const way = wayOf(event);
      if (way && (way !== 'pictures' || count)) { go(way); return true; }
      if (into.shown()) return into.navigate(root, event);
      if (root.activeElement?.closest('.shots') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return along(root, '.shots button', event, true);
      return along(root, '[data-way]:not(:disabled), [data-marks], .into', event);
    });
    const into = picker({ button: (now) => el('button', { class: 'into', title: now?.name, 'aria-label': [w.into, now?.kind === 'board' && w.boards, now?.name].filter(Boolean).join(' ') },
      placeIcon(now), el('b', { text: now?.name }), icon('down', 13, 2)), onPick: () => {} });
    const key = (/** @type {number} */ n) => el('kbd', { text: mac ? `⌥${n}` : `Alt ${n}` });
    const card = el('div', { class: 'card menu', role: 'dialog', 'aria-label': w.keep, tabindex: '-1' },
      head && el('div', { class: 'head' }, 'OpenFilm', el('small', { text: head })),
      el('div', { class: 'destination' }, el('span', { text: w.into }), into.node),
      video && el('div', { class: 'video' }, el('div', { class: 'cover' }, face(video.cover, 'play'), video.length && el('small', { text: time(video.length) })), el('div', {}, el('b', { text: video.title }), video.by && el('span', { text: video.by }))),
      video && el('div', { class: 'both' },
        el('button', { class: 'do', disabled: !video.cover && !video.had, 'data-way': video.had ? 'open' : 'video', click: () => go(video.had ? 'open' : 'video') }, video.had ? w.open : w.video),
        video.follow && el('button', { class: 'do soft', 'data-way': 'follow', click: () => go('follow') }, w.follow)),
      video && el('p', { text: video.had ? w.hadLong : video.cover ? w.videoNote : w.noCover }),
      !video && el('button', { class: 'row images', disabled: !count, 'data-way': 'pictures', click: () => go('pictures') },
        icon('pictures', 17), el('span', { text: count ? w.pictures : w.none }),
        count > 0 && el('small', { text: fill(w.count, { n: count }) }), count > 0 && key(1)),
      el('div', { class: 'capture', role: 'group', 'aria-label': w.capture }, el('span', { text: w.capture }),
        el('div', { class: 'shots' }, ...WAYS.slice(1).map((way, i) =>
          el('button', { 'data-way': way, click: () => go(way) }, icon(way, 19, 1.65), el('span', { text: w[way] }), key(i + 2))))),
      el('button', { class: 'marks', role: 'switch', 'aria-checked': String(shown), 'data-marks': true, click: (/** @type {Event} */ event) => { shown = !shown; /** @type {HTMLElement} */ (event.currentTarget).setAttribute('aria-checked', String(shown)); } }, el('span', { text: w.marks }), el('div', { class: 'switch' })),
    );
    card.addEventListener('pointerdown', (/** @type {PointerEvent} */ event) => {
      if (into.shown() && !into.node.contains(/** @type {Node} */ (event.target))) into.shut();
    });
    frame.append(el('div', { class: 'veil', pointerdown: away }), card);
    card.focus({ preventScroll: true });
    /* pressed elsewhere in the window, a menu goes */
    window.addEventListener('blur', away, { once: true });
    return done.then((/** @type {any} */ said) => { window.removeEventListener('blur', away); return said; });
  }

  /* ── the page's pictures ── */

  function pictures(/** @type {Extract<Ask, { show: 'pictures' }>} */ { pictures: all, site }) {
    const STEP = 100, MOST = 2000, LARGE = 600;
    const large = (/** @type {Choice} */ one) => (one.w ? Math.min(one.w, one.h ?? one.w) : MOST);
    const mixed = all.some((one) => large(one) < LARGE) && all.some((one) => large(one) >= LARGE);
    const saved = all.flatMap((one, i) => (one.had ? [i] : []));
    const off = new Set(saved);
    let touched = false;
    let least = 0;
    const shown = () => all.flatMap((one, i) => (large(one) >= least ? [i] : []));
    const picked = () => shown().filter((i) => !off.has(i));
    const take = () => { const now = picked(); if (now.length) end({ do: 'keep', picked: now, into: into.into() }); };
    const away = () => end({ do: 'away', into: into.into() });
    const { frame, root, done, end } = layer('card', (event) => {
      if (event.key === 'Escape') { if (into.shown()) into.shut(); else away(); return true; }
      if (event.key === 'Tab') return around(root, event);
      /* on a picture too, which the space bar ticks; the other buttons are pressed by it */
      if (event.key === 'Enter' && !root.activeElement?.closest('.picker, .shut, .quiet')) { take(); return true; }
      return into.shown() && into.navigate(root, event);
    });
    const defaults = () => {
      if (touched) return;
      const board = into.board();
      for (const i of saved) { if (board) off.delete(i); else off.add(i); }
    };
    const into = picker({ button: intoButton, onPick: () => { defaults(); draw(); keep.focus({ preventScroll: true }); } });
    defaults();
    const tiles = all.map((one, i) => el('button', { 'aria-label': one.name || w.picture, title: one.name, 'data-picture': one.url, click: () => { touched = true; if (!off.delete(i)) off.add(i); draw(); } }, face(one.thumb), el('i', {}, icon('check', 13, 2.8)), one.had ? el('small', { text: w.had }) : one.w && one.h ? el('small', { 'data-size': true, text: `${one.w} × ${one.h}` }) : null));
    const grid = el('div', { class: 'grid' }), none = el('p', { text: w.allSmall });
    const every = el('button', { class: 'quiet', 'data-every': true, click: () => { touched = true; const now = shown(); if (now.every((i) => !off.has(i))) for (const i of now) off.add(i); else for (const i of now) off.delete(i); draw(); } });
    const says = el('em');
    const slide = el('input', { type: 'range', min: 0, max: MOST, step: STEP, value: 0, 'aria-label': w.noSmall, input: () => { least = Number(slide.value); draw(true); } });
    const keep = el('button', { class: 'do', 'data-keep': true, click: take });
    /** @param {boolean} [anew] which of them are there has changed */
    const draw = (anew = false) => {
      const now = shown(), n = picked().length;
      if (anew) grid.replaceChildren(...(now.length ? now.map((i) => tiles[i]) : [none]));
      for (const i of now) tiles[i].setAttribute('aria-pressed', String(!off.has(i)));
      every.textContent = (n === now.length ? w.nothing : w.all) ?? '';
      every.hidden = now.length < 2;
      says.textContent = (least ? fill(w.least, { n: least }) : w.anySize) ?? '';
      keep.disabled = !n;
      keep.textContent = n > 1 ? fill(w.keepMany, { n }) : (n ? w.keepOne : w.nonePicked) ?? '';
    };
    const card = el('div', { class: 'card box', role: 'dialog', 'aria-label': w.pictures, tabindex: '-1' },
      el('div', { class: 'top' },
        el('div', {}, el('b', { text: all.length > 1 ? fill(w.title, { n: all.length }) : w.titleOne }), el('small', { text: site })),
        mixed && el('label', { class: 'least' }, w.noSmall, slide, says), every,
        el('button', { class: 'shut', title: w.close, 'aria-label': w.close, click: away }, icon('close', 16))),
      grid, el('div', { class: 'foot' }, into.node, keep));
    draw(true);
    frame.append(el('div', { class: 'veil', 'data-dim': true, pointerdown: away }), card);
    card.focus({ preventScroll: true });
    return done;
  }

  /* ── a part of the page ── */

  function area() {
    const { frame, host, done, end } = layer('card', (event) => { if (event.key !== 'Escape') return false; end(null); return true; });
    const size = el('small'), hole = el('div', { class: 'hole', hidden: true }, size);
    const veil = el('div', { class: 'veil area' }, hole, el('div', { class: 'hint' }, w.area ?? '', el('kbd', { text: w.stopArea })));
    /** @type {{ x: number, y: number, w: number, h: number } | null} */ let box = null;
    /** @type {{ x: number, y: number } | null} */ let from = null;
    let drawn = false;
    const draw = () => {
      hole.hidden = !box;
      veil.toggleAttribute('data-framed', Boolean(box));
      veil.toggleAttribute('data-drawn', drawn);
      if (!box) return;
      for (const [key, value] of Object.entries({ left: box.x, top: box.y, width: box.w, height: box.h })) hole.style.setProperty(key, `${value}px`);
      size.textContent = `${Math.round(box.w * devicePixelRatio)} × ${Math.round(box.h * devicePixelRatio)}`;
      size.toggleAttribute('data-in', box.y + box.h > innerHeight - 32);
    };
    /** What a press at a place would take: a picture there, else the smallest part of the page that is worth it. @param {number} x @param {number} y */
    const partAt = (x, y) => {
      const there = document.elementsFromPoint(x, y).filter((one) => one !== host);
      const boxOf = (/** @type {Element} */ one) => { const r = one.getBoundingClientRect(), l = Math.max(0, r.left), t = Math.max(0, r.top); return { x: l, y: t, w: Math.min(innerWidth, r.right) - l, h: Math.min(innerHeight, r.bottom) - t }; };
      const picture = there.find((one) => /^(?:img|video|canvas|svg|picture)$/.test(one.localName) && boxOf(one).w >= 64 && boxOf(one).h >= 48);
      if (picture) return boxOf(picture);
      for (let one = /** @type {Element | null} */ (there[0] ?? null); one && one !== document.body && one !== document.documentElement; one = one.parentElement) {
        const b = boxOf(one);
        if (b.w >= 160 && b.h >= 72) return b.w * b.h < innerWidth * innerHeight * 0.96 ? b : null;
      }
      return null;
    };
    let last = { x: -1, y: -1 };
    const point = () => { if (!from && last.x >= 0) { box = partAt(last.x, last.y); draw(); } };
    veil.addEventListener('pointermove', (/** @type {PointerEvent} */ event) => {
      if (!event.isTrusted) return;
      last = { x: event.clientX, y: event.clientY };
      if (!from) { point(); return; }
      if (!drawn && Math.hypot(last.x - from.x, last.y - from.y) < 6) return;
      drawn = true;
      const x = Math.max(0, Math.min(from.x, last.x)), y = Math.max(0, Math.min(from.y, last.y));
      box = { x, y, w: Math.min(innerWidth, Math.max(from.x, last.x)) - x, h: Math.min(innerHeight, Math.max(from.y, last.y)) - y };
      draw();
    });
    veil.addEventListener('pointerdown', (/** @type {PointerEvent} */ event) => { if (!event.isTrusted || event.button) return; event.preventDefault(); last = { x: event.clientX, y: event.clientY }; point(); from = last; veil.setPointerCapture(event.pointerId); });
    veil.addEventListener('pointerup', (/** @type {PointerEvent} */ event) => {
      if (!event.isTrusted || !from) return;
      from = null;
      /* too small to have been meant */
      if (!box || box.w < 8 || box.h < 8) { drawn = false; box = null; point(); return; }
      end(box);
    });
    veil.addEventListener('pointercancel', () => { from = null; drawn = false; point(); });
    window.addEventListener('scroll', point, { capture: true, passive: true });
    frame.append(veil);
    host.tabIndex = -1;
    host.focus({ preventScroll: true });
    /* answered once the page is drawn without any of this over it */
    return done.then((/** @type {any} */ said) => { window.removeEventListener('scroll', point, true); return said ? settled().then(() => said) : said; });
  }
  const frames = (/** @type {number} */ n) => new Promise((resolve) => { let left = n; const next = () => { if (left-- > 0) requestAnimationFrame(next); else resolve(null); }; setTimeout(resolve, 60 * n); next(); });
  const settled = async () => { await frames(2); await new Promise((resolve) => { setTimeout(resolve, 40); }); };

  /* ── what was kept ── */

  function said(/** @type {Extract<Ask, { show: 'said' }>} */ { text, note, picture, busy, error, kept, press }) {
    const STAYS = kept || press ? 7000 : 4000;
    /* how far it is by now: the same line goes on */
    const same = busy ? self.layers.get('said')?.again?.(text) : null;
    if (same) return same;
    const { frame, done, end, was, mine } = layer('said', (event) => { if (event.key !== 'Escape' || !into?.shown()) return false; into.shut(); return true; });
    /** @type {ReturnType<typeof setTimeout> | undefined} */ let timer;
    /** It goes by itself, but not from under the pointer nor with its folders open. */
    const later = () => { clearTimeout(timer); if (!busy) timer = setTimeout(() => { if (line.matches(':hover') || into?.shown()) later(); else end(null); }, STAYS); };
    const into = kept && (ask.places?.length ?? 0) > 1 ? picker({ button: () => el('button', { class: 'press', 'data-move': true, text: w.move }), onPick: (path) => { if (path !== ask.into) end({ do: 'move', into: path }); } }) : null;
    const says = el('b', { text });
    const line = el('div', { class: 'card said', role: 'status', 'data-come': !was },
      el('i', { class: busy ? 'turns' : undefined }, busy ? icon('wait', 18, 2) : error ? icon('alert', 18) : face(picture, 'check')),
      el('div', {}, says, note && el('small', { text: note })),
      into?.node,
      kept && el('button', { class: 'press', 'data-open': true, click: () => end({ do: 'open' }) }, w.open ?? ''),
      busy && el('button', { class: 'press', 'data-stop': true, click: () => end({ do: 'stop' }) }, w.stop ?? ''),
      press && el('button', { class: 'press', 'data-press': true, click: () => end({ do: 'press' }) }, press),
      !busy && el('button', { class: 'shut', title: w.close, 'aria-label': w.close, click: () => end(null) }, icon('close', 14)));
    line.addEventListener('pointerleave', later);
    if (busy) mine.again = (now) => { says.textContent = now; return done; };
    frame.append(line);
    later();
    return done.then((/** @type {any} */ answer) => { clearTimeout(timer); return answer; });
  }

  /* ── the picture under the pointer ── */

  /** Whether something can be seen through where it has nothing. @param {Element} one */
  const clear = (one) => { const color = getComputedStyle(one).backgroundColor, alpha = /[,/]\s*([\d.]+%?)\s*\)$/.exec(color); return color === 'transparent' || (/rgba|\//.test(color) && alpha !== null && Number.parseFloat(alpha[1] ?? '1') < 0.6); };
  /** The picture at a place, through what lies over it and shows it: a link, a shade. @param {number} x @param {number} y @returns {{ seen: SeenPicture, box: DOMRect } | null} */
  function pictureAt(x, y) {
    /** @type {Element[]} */
    const there = [];
    const look = (/** @type {Document | ShadowRoot} */ root) => { for (const one of root.elementsFromPoint(x, y)) { if (there.includes(one) || one.hasAttribute('data-openfilm')) continue; if (one.shadowRoot) look(one.shadowRoot); there.push(one); } };
    look(document);
    const whole = (/** @type {string} */ at) => { try { return new URL(at, document.baseURI).href; } catch { return ''; } };
    for (const one of there.slice(0, 40)) {
      const box = one.getBoundingClientRect();
      if (one instanceof HTMLImageElement) {
        const at = one.currentSrc || one.src;
        if (!/^https?:/.test(at)) return null;
        const beside = one.parentElement?.localName === 'picture' ? [...one.parentElement.querySelectorAll('source')].map((source) => source.srcset) : [];
        const set = [one.srcset, ...beside].filter(Boolean).join(', ').slice(0, 8000);
        const name = (one.alt || one.title || '').replace(/\s+/g, ' ').trim().slice(0, 160), link = one.closest('a')?.href;
        return { seen: { at, ...(set ? { set } : {}), ...(one.naturalWidth ? { w: one.naturalWidth, h: one.naturalHeight } : {}), box: Math.round(box.width), ...(name ? { name } : {}), ...(link ? { link } : {}) }, box };
      }
      const back = /url\("([^"]+)"\)/.exec(getComputedStyle(one).backgroundImage)?.[1];
      if (back && /^https?:/.test(whole(back)) && box.width < innerWidth * 0.98) return { seen: { at: whole(back), box: Math.round(box.width) }, box };
      if (!clear(one)) return null;
    }
    return null;
  }

  function watch(/** @type {Extract<Ask, { show: 'watch' }>} */ { marks, still }) {
    const LEAST = { shown: 110, own: 200 }, RESTS = 110;
    self.watch?.stop();
    const typing = () => { const now = document.activeElement; return now instanceof HTMLElement && (now.isContentEditable || /^(?:input|textarea|select)$/.test(now.localName)); };
    const { frame, host, done, end, put } = layer('watch', (event) => { const way = wayOf(event); if (!way || typing() || self.layers.has('card')) return false; end({ do: way }); return true; }, { later: true });
    /** @type {{ seen: SeenPicture, box: DOMRect, is: string } | null} */ let on = null;
    /** @type {any} */ let mark = null;
    /** @type {ReturnType<typeof setTimeout> | undefined} */ let timer;
    /** Where one that is carried can be let go. @type {any} */ let lay = null;
    const hide = () => { clearTimeout(timer); mark?.remove(); mark = null; on = null; if (!lay) host.remove(); };
    const letGo = () => { lay?.remove(); lay = null; hide(); };
    /** @param {DragEvent} event */
    const carry = (event) => {
      const what = /** @type {Element | null} */ (event.target instanceof Element ? event.target : null);
      /* what a page has made to be carried goes to places of its own */
      if (!event.isTrusted || self.layers.has('card') || !what || what.closest('[draggable="true"]')) return;
      const found = pictureAt(event.clientX, event.clientY), { clientX: x, clientY: y } = event;
      if (!found || found.box.width < LEAST.shown || Math.max(found.seen.w ?? LEAST.own, found.seen.h ?? 0) < LEAST.own) return;
      letGo();
      const { seen } = found, places = ask.places ?? [], high = 40 + places.length * 44;
      lay = el('div', { class: 'card lay' }, el('p', { text: w.drop }), ...places.map((place) => {
        const over = (/** @type {DragEvent} */ on) => {
          const may = on.dataTransfer?.effectAllowed ?? '';
          on.preventDefault();
          if (on.dataTransfer) on.dataTransfer.dropEffect = /copy|all|unin/i.test(may) ? 'copy' : /link/i.test(may) ? 'link' : 'move';
          row.setAttribute('data-over', '');
        };
        const row = el('div', { class: 'row', 'data-lay': place.path, dragenter: over, dragover: over, dragleave: () => row.removeAttribute('data-over'), drop: (/** @type {DragEvent} */ on) => { on.preventDefault(); self.busy.add(seen.at); letGo(); end({ do: 'one', picture: seen, into: place.path }); } }, placeIcon(place), el('span', { text: place.name }));
        return row;
      }));
      /* beside the hand, on the side with room for it */
      const right = x + 56 + 220 + 16 <= innerWidth;
      lay.style.setProperty('left', `${Math.max(16, right ? x + 56 : x - 56 - 220)}px`);
      lay.style.setProperty('top', `${Math.max(16, Math.min(innerHeight - high - 16, y - high / 2))}px`);
      frame.append(lay);
      /* the browser takes its picture of what is carried first */
      setTimeout(() => { if (event.defaultPrevented) letGo(); else if (lay) put(); }, 0);
    };
    const show = () => {
      if (lay) return;
      if (self.layers.has('card') || self.x < 0) { hide(); return; }
      const found = pictureAt(self.x, self.y);
      const box = found?.box, own = found?.seen.w ?? LEAST.own;
      if (!found || !box || box.width < LEAST.shown || box.height < LEAST.shown * 0.7 || Math.max(own, found.seen.h ?? own) < LEAST.own || Math.min(box.bottom, innerHeight) - Math.max(box.top, 0) < 56) { hide(); return; }
      const { seen } = found, is = self.busy.has(seen.at) ? 'busy' : self.had.has(`${ask.into}|${seen.at}`) ? 'kept' : '';
      if (mark && on?.seen.at === seen.at && on.is === is && on.box.top === box.top && on.box.left === box.left) return;
      const came = !mark || on?.seen.at !== seen.at;
      hide();
      on = { ...found, is };
      const target = ask.places?.find((place) => place.path === ask.into);
      const into = target?.name ?? w.library ?? '';
      const says = is === 'kept' ? w.hadLong : fill(w.mark, { name: into });
      mark = el('button', { class: is === 'busy' ? 'mark turns' : 'mark', 'data-kept': is === 'kept', 'data-come': came, disabled: is === 'busy', 'aria-label': says, click: () => { self.busy.add(seen.at); end({ do: 'one', picture: seen, into: ask.into, mark: true }); } }, icon(is === 'busy' ? 'wait' : is ? 'check' : target?.kind === 'board' ? 'board' : 'library', 16, is ? 2.2 : 1.75), is !== 'busy' && el('span', { text: says }));
      mark.style.setProperty('left', `${Math.max(0, box.left) + 8}px`);
      mark.style.setProperty('top', `${Math.max(0, box.top) + 8}px`);
      frame.append(mark);
      put();
    };
    const later = (/** @type {number} */ ms) => { clearTimeout(timer); timer = setTimeout(show, ms); };
    const move = (/** @type {PointerEvent} */ event) => {
      if (!event.isTrusted || event.pointerType === 'touch') return;
      self.x = event.clientX; self.y = event.clientY;
      /* nothing moves so while something is carried: it ended without a word, as when the picture was taken off the page */
      if (lay) letGo();
      if (event.buttons) { hide(); return; }
      if (mark && event.composedPath().includes(host)) { clearTimeout(timer); return; }
      later(mark ? 40 : RESTS);
    };
    const left = () => { self.x = -1; later(80); };
    const rolled = () => { hide(); later(160); };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('scroll', rolled, true);
      document.documentElement.removeEventListener('pointerleave', left);
      window.removeEventListener('dragstart', carry, true);
      window.removeEventListener('dragend', letGo, true);
      if (self.watch === mine) self.watch = undefined;
    };
    const mine = { stop, hide, show };
    if (marks) {
      self.watch = mine;
      window.addEventListener('pointermove', move, { capture: true, passive: true });
      window.addEventListener('scroll', rolled, { capture: true, passive: true });
      document.documentElement.addEventListener('pointerleave', left);
      window.addEventListener('dragstart', carry, true);
      window.addEventListener('dragend', letGo, true);
      if (still) show();
    }
    return done.then((/** @type {any} */ answer) => { stop(); return answer; });
  }

  /* ── the whole page, a screenful at a time ── */

  async function shot(/** @type {Extract<Ask, { show: 'shot' }>} */ { to }) {
    if (to === 'top') {
      /* a page that scrolls inside itself is captured in there */
      const page = document.scrollingElement ?? document.documentElement;
      const inner = page.scrollHeight > innerHeight + 4 ? null : [...document.querySelectorAll('*')].filter((one) => one.scrollHeight > one.clientHeight + 40 && one.clientHeight * one.clientWidth > innerWidth * innerHeight * 0.5 && /auto|scroll|overlay/.test(getComputedStyle(one).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0] ?? null;
      const roller = inner ?? page;
      self.shot = { roller, at: roller.scrollTop, still: [] };
      roller.scrollTo({ top: 0, behavior: 'instant' });
      await settled();
      const r = inner?.getBoundingClientRect();
      return { x: Math.max(0, r?.left ?? 0), y: Math.max(0, r?.top ?? 0), w: inner ? inner.clientWidth : document.documentElement.clientWidth, h: inner ? inner.clientHeight : innerHeight, long: roller.scrollHeight, wide: innerWidth };
    }
    const now = self.shot;
    if (!now) return null;
    if (to === 'back') {
      for (const [one, key, value, important] of now.still) { if (value) one.style.setProperty(key, value, important); else one.style.removeProperty(key); }
      now.roller.scrollTo({ top: now.at, behavior: 'instant' });
      self.shot = undefined;
      return null;
    }
    /* what stands still as the page goes by is in the first picture only */
    if (!now.still.length) {
      const set = (/** @type {HTMLElement} */ one, /** @type {string} */ key, /** @type {string} */ value) => { now.still.push([one, key, one.style.getPropertyValue(key), one.style.getPropertyPriority(key)]); one.style.setProperty(key, value, 'important'); };
      for (const one of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('body *'))) {
        const { position } = getComputedStyle(one);
        if (position === 'fixed' && !one.contains(now.roller)) set(one, 'visibility', 'hidden');
        else if (position === 'sticky') { set(one, 'position', 'relative'); set(one, 'inset', 'auto'); }
      }
      now.still.push([document.documentElement, 'scroll-behavior', document.documentElement.style.scrollBehavior, '']);
    }
    now.roller.scrollTo({ top: to, behavior: 'instant' });
    await frames(2);
    /* the pictures that are only got as one comes to them */
    const late = [...document.images].filter((one) => { const b = one.getBoundingClientRect(); return !one.complete && b.bottom > 0 && b.top < innerHeight; });
    await Promise.race([Promise.all(late.map((one) => one.decode().catch(() => {}))), new Promise((resolve) => { setTimeout(resolve, 1500); })]);
    await settled();
    return { at: now.roller.scrollTop, long: now.roller.scrollHeight };
  }

  switch (ask.show) {
    case 'menu': return menu(ask);
    case 'pictures': return pictures(ask);
    case 'area': return area();
    case 'said': return said(ask);
    case 'watch': return watch(ask);
    case 'at': return Promise.resolve(pictureAt(ask.x, ask.y)?.seen ?? null);
    case 'kept': self.busy.delete(ask.at); if (ask.kept) self.had.add(`${ask.into}|${ask.at}`); self.watch?.show(); return Promise.resolve(null);
    case 'shot': return shot(ask);
    default:
      for (const [name, one] of [...self.layers]) if (!('what' in ask) || !ask.what || ask.what === name) one.end(null);
      return Promise.resolve(null);
  }
}
