// @ts-check
/**
 * The extension's own page: whether it is connected to the app, the three ways to use it, and the switch for the button
 * on pictures, as a browser only asks the person for a page of the extension's own. Opened once when it was put in, and
 * from the browser's list of extensions. With `#unable` it is the few words under the toolbar's button on a page
 * where nothing can be done.
 */
import { extensionWords } from '../i18n/words.mjs';

const chrome = /** @type {any} */ (globalThis).chrome;
const ask = (/** @type {Record<string, unknown>} */ said) => chrome.runtime.sendMessage(said).catch(() => null);
const EVERYWHERE = { origins: ['http://*/*', 'https://*/*'] };

/** @param {string} tag @param {Record<string, any>} [has] @param {...(Node | string | null | undefined | false)} holds @returns {any} */
const el = (tag, has = {}, ...holds) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(has)) { if (typeof value === 'function') node.addEventListener(key, value); else if (value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : String(value)); }
  node.append(.../** @type {(Node | string)[]} */ (holds.filter(Boolean)));
  return node;
};
const icon = (/** @type {string} */ d) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true })) svg.setAttribute(key, String(value));
  svg.append(Object.assign(document.createElementNS('http://www.w3.org/2000/svg', 'path')));
  svg.firstElementChild?.setAttribute('d', d);
  return svg;
};
const ICONS = {
  press: 'M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5V11M4 6.5v11A1.5 1.5 0 0 0 5.5 19H10M4 9h16M13 13l7 2.8-3 1.2-1.2 3z',
  right: 'M12 3.5a5.5 5.5 0 0 1 5.5 5.5v6a5.5 5.5 0 0 1-11 0V9A5.5 5.5 0 0 1 12 3.5zM12 3.5V10M12 10h5.5',
  marks: 'M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM8 9.5h4M10 7.5v4M4 16l4-3 3.5 2.5L15 12l5 4',
};
const page = /** @type {HTMLElement} */ (document.querySelector('#page'));
const logo = () => el('img', { class: 'mark', src: 'icons/128.png', alt: '' });

async function small() {
  const w = extensionWords((await ask({ do: 'here' }))?.language ?? navigator.language);
  document.body.dataset.small = '';
  page.replaceChildren(logo(), el('div', {}, el('b', {}, w.unable), el('small', {}, w.unableNote)));
}

/** @type {string | undefined} */
let turn;
let asking = false;
async function draw() {
  const now = await ask({ do: 'hello' }) ?? {};
  const w = extensionWords(now.language ?? navigator.language);
  const may = await chrome.permissions.contains(EVERYWHERE) && now.settings?.marks === true;
  document.documentElement.lang = now.language ?? navigator.language;
  if (now.theme) document.documentElement.dataset.theme = now.theme;
  document.title = `${w.title} · OpenFilm`;
  const joined = now.state === 'known', closed = now.state !== 'known' && now.state !== 'new';
  const state = el('section', { class: 'state', 'data-state': joined ? 'known' : closed ? 'closed' : asking ? 'asking' : 'new', 'data-on': joined, role: 'status' }, el('i'),
    el('div', {}, el('b', {}, joined ? w.joined : asking ? w.allowIt : closed ? w.closed : w.notYet), closed && el('small', {}, w.closedLong)),
    closed && (now.scheme ? el('a', { class: 'quiet', href: `${now.scheme}://` }, w.start) : el('a', { class: 'quiet', href: 'https://openfilm.dev', target: '_blank', rel: 'noreferrer' }, w.get)),
    !joined && !closed && !asking && el('button', { class: 'go', 'data-connect': true, click: connect }, w.connect));
  const way = (/** @type {'press' | 'right' | 'marks'} */ which, /** @type {string} */ name, /** @type {string} */ note, /** @type {Node | null} */ act = null) => el('div', { class: 'way', 'data-meant': location.hash === `#${which}` }, icon(ICONS[which]), el('div', {}, el('b', {}, name), el('small', {}, note)), act);
  const turnTo = el('button', { class: 'switch', role: 'switch', 'aria-checked': String(may), 'aria-label': w.marks, 'data-marks': true, click: async () => {
    const on = !may && await chrome.permissions.request(EVERYWHERE);
    await ask({ do: 'marks', on });
    void draw();
  } });
  page.replaceChildren(logo(), el('h1', {}, w.title), el('p', {}, w.lead), state,
    el('section', { class: 'ways' }, way('press', w.press, w.pressNote), way('right', w.right, w.rightNote), way('marks', w.marks, w.marksNote, turnTo)),
    el('footer', {}, w.foot));
}
async function connect() {
  asking = true;
  void draw();
  for (turn = undefined; ;) {
    const said = await ask({ do: 'connect', turn });
    if (said?.state !== 'asked') break;
    ({ turn } = said);
    await new Promise((done) => { setTimeout(done, 700); });
  }
  asking = false;
  void draw();
}

if (location.hash === '#unable') void small();
else {
  void draw();
  /* the app opened meanwhile, or a browser's own page asked in its place */
  window.addEventListener('focus', () => { if (!asking) void draw(); });
}
