// @ts-check
/**
 * Driving a tab of the app's browser (browser.mjs) for an agent (browser-door.mjs): reading its page, and the mouse and
 * the keyboard on it, as a person's would be.
 *
 *   · reading       a script of the app's own, run in an isolated world of the page (`WORLD`): it shares the page's
 *                   document but none of its scripts, so a page cannot see it, change what it reads, or call it. It
 *                   gives each element it names a ref (`e12`), kept in that world, for the actions after.
 *   · acting        real input through the DevTools protocol (`webContents.debugger`): a click is a mouse pressed and
 *                   let go at a point, a key a key; never a script of the page's.
 *   · a form sent   a POST stays in the page while the door checks control of this tab. Only an unchanged form
 *                   in the same document can resume. No field values need to leave this isolated world.
 *
 * Reads no Electron module (the tab's WebContents is given), so the door's tests can stand a page in for it.
 */

import { signingIn } from './browser-signin.mjs';

/** The isolated world the app's script runs in: none of the page's, nor Electron's own (999). */
export const WORLD = 1077;
/** the longest side of a screenshot, in its pixels (the page's own pixels when it is smaller) */
const SHOT_MOST = 1280;
/** how long the page's script is waited for */
const PAGE_MS = 8000;
const sleep = (/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms));

/**
 * The script of the isolated world: put there once per document, and kept there (`globalThis.__openfilmDrive`). Its
 * functions return plain values only.
 */
export const PAGE = String.raw`(() => {
if (globalThis.__openfilmDrive) return;
const refs = new Map(), ids = new WeakMap();
/* A new isolated world must never recycle the previous page's e1, e2, … */
const documentId = String(crypto.getRandomValues(new Uint32Array(1))[0]).padStart(10, '0');
let next = 1;
const refOf = (el) => { let r = ids.get(el); if (!r) { r = 'e' + documentId + next++; ids.set(el, r); refs.set(r, new WeakRef(el)); } return r; };
const byRef = (ref) => { const el = refs.get(String(ref))?.deref(); return el && el.isConnected ? el : null; };
const clean = (s, n = 100) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const INPUT = { button: 'button', submit: 'button', reset: 'button', image: 'button', file: 'button', color: 'button', checkbox: 'checkbox', radio: 'radio', range: 'slider', search: 'searchbox', number: 'spinbutton' };
const TAGS = { button: 'button', textarea: 'textbox', option: 'option', nav: 'navigation', main: 'main', aside: 'complementary', form: 'form', dialog: 'dialog', ul: 'list', ol: 'list', li: 'listitem', table: 'table', tr: 'row', th: 'columnheader', td: 'cell', p: 'paragraph', summary: 'button', details: 'group', fieldset: 'group', iframe: 'iframe', video: 'video', audio: 'audio', article: 'article', blockquote: 'blockquote', hr: 'separator', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', header: 'banner', footer: 'contentinfo' };
const ACTS = new Set(['link', 'button', 'checkbox', 'radio', 'slider', 'searchbox', 'textbox', 'spinbutton', 'combobox', 'listbox', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'switch', 'treeitem']);
/* their name is what they say: read whole, and only their elements looked in after */
const SAYS = new Set(['link', 'button', 'heading', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'cell', 'columnheader', 'listitem', 'paragraph', 'treeitem', 'blockquote', 'switch', 'checkbox', 'radio']);
const roleOf = (el) => {
  const own = el.getAttribute('role');
  if (own) return own.trim().split(/\s+/)[0];
  const tag = el.localName;
  if (tag === 'a' || tag === 'area') return el.hasAttribute('href') ? 'link' : null;
  if (tag === 'input') return el.type === 'hidden' ? null : INPUT[el.type] ?? 'textbox';
  if (tag === 'select') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
  if (tag === 'img') return el.getAttribute('alt') === '' ? null : 'img';
  if (tag === 'section') return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : null;
  if (el.isContentEditable && !el.parentElement?.isContentEditable) return 'textbox';
  return TAGS[tag] ?? null;
};
const acts = (el, role) => ACTS.has(role) || el.hasAttribute('onclick') || (el.hasAttribute('tabindex') && el.tabIndex >= 0);
const nameOf = (el, role) => {
  const label = el.getAttribute('aria-label');
  if (label && clean(label)) return clean(label);
  const by = el.getAttribute('aria-labelledby');
  if (by) { const t = clean(by.split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? '').join(' ')); if (t) return t; }
  if (el.localName === 'img' || (el.localName === 'input' && el.type === 'image')) return clean(el.getAttribute('alt') || el.title);
  if (el.localName === 'input' && ['submit', 'button', 'reset'].includes(el.type)) return clean(el.value || (el.type === 'submit' ? 'Submit' : el.type === 'reset' ? 'Reset' : ''));
  if (el.labels?.length) { const t = clean([...el.labels].map((l) => l.innerText).join(' ')); if (t) return t; }
  if (['textbox', 'searchbox', 'combobox', 'spinbutton', 'listbox'].includes(role)) return clean(el.getAttribute('placeholder') || el.title);
  if (role === 'iframe') return clean(el.title || el.name);
  if (SAYS.has(role) || acts(el, role)) return clean(el.innerText || el.textContent, role === 'paragraph' || role === 'listitem' || role === 'cell' || role === 'blockquote' ? 300 : 100);
  return clean(el.title);
};
const short = (href) => { try { const u = new URL(href, location.href); return clean(u.origin === location.origin ? u.pathname + u.search + u.hash : u.href, 90); } catch { return ''; } };
const extras = (el, role) => {
  const out = [];
  if (role === 'heading') out.push('[level=' + (Number(el.getAttribute('aria-level')) || Number(el.localName.slice(1)) || 2) + ']');
  if (role === 'link' && el.getAttribute('href')) out.push('→ ' + short(el.getAttribute('href')));
  if ('value' in el && ['textbox', 'searchbox', 'spinbutton', 'combobox', 'slider'].includes(role) && el.localName !== 'button') {
    const v = el.localName === 'select' ? [...el.selectedOptions].map((o) => o.label).join(', ') : el.value;
    if (v) out.push('value=' + (el.type === 'password' ? '"••••"' : JSON.stringify(clean(v, 80))));
  } else if (el.isContentEditable && role === 'textbox' && clean(el.innerText)) out.push('value=' + JSON.stringify(clean(el.innerText, 80)));
  if (el.checked === true || el.getAttribute('aria-checked') === 'true') out.push('[checked]');
  if (el.selected === true || el.getAttribute('aria-selected') === 'true') out.push('[selected]');
  if (el.getAttribute('aria-expanded') === 'true' || (el.localName === 'details' && el.open)) out.push('[expanded]');
  if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') out.push('[disabled]');
  if (el.required === true) out.push('[required]');
  if (role === 'iframe') out.push('(what it holds is not read)');
  return out;
};
const describe = (el) => { const role = roleOf(el) ?? el.localName; const name = nameOf(el, role); return role + (name ? ' "' + clean(name, 60) + '"' : ''); };
/* what is drawn of an element's children: its shadow tree's (with what its slots show) where it has one */
const kids = (node) => {
  const from = node.shadowRoot ?? node;
  const out = [];
  for (const child of from.childNodes) {
    if (child.localName === 'slot') out.push(...child.assignedNodes({ flatten: true }));
    else out.push(child);
  }
  return out;
};
const shown = (el) => {
  if (el.getAttribute('aria-hidden') === 'true' || el.localName === 'script' || el.localName === 'style' || el.localName === 'template' || el.localName === 'noscript') return 'none';
  if (el.checkVisibility({ visibilityProperty: true })) return 'yes';
  return getComputedStyle(el).display === 'none' ? 'none' : 'inside';
};
/* An action in a table belongs to its row. Keep the visible, non-interactive words once per row,
   so identically named controls can be told apart without reading every cell's ref. */
const rowContext = (scope = null) => {
  const labels = new Map(), printed = new Set();
  let previous;
  const within = (node) => node && (!scope || scope.contains(node));
  const words = (node) => {
    if (node.nodeType === 3) return node.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ? clean(node.textContent) : '';
    if (node.nodeType !== 1 || shown(node) === 'none' || acts(node, roleOf(node)) || node.localName === 'iframe') return '';
    return kids(node).map(words).filter(Boolean).join(' ');
  };
  const label = (row) => {
    if (!row) return '';
    if (!labels.has(row)) labels.set(row, clean(kids(row).map(words).filter(Boolean).join(' | '), 240));
    return labels.get(row);
  };
  const prefix = (row) => {
    const adjacent = row === previous;
    previous = row;
    if (!label(row)) return '';
    if (adjacent) return '  ';
    const table = row.closest('table,[role="table"],[role="grid"],[role="treegrid"]');
    let columns = '';
    if (within(table) && !printed.has(table)) {
      printed.add(table);
      const head = table.tHead?.rows[0] ?? table.querySelector('[role="columnheader"],th[scope="col"]')?.closest('tr,[role="row"]');
      if (head && head !== row && !head.closest('[aria-hidden="true"]')) columns = label(head);
    }
    return (columns ? '- columns ' + JSON.stringify(columns) + '\n' : '') + '- row ' + JSON.stringify(label(row)) + '\n  ';
  };
  const of = (node) => {
    const row = node.closest('tr,[role="row"]');
    return within(row) ? row : null;
  };
  return { of, label, prefix };
};
const lineOf = (node, role, name) => '- ' + role + (name ? ' ' + JSON.stringify(name) : '') + extras(node, role).map((x) => ' ' + x).join('') + ' [ref=' + refOf(node) + ']';
/* the page as an outline: each element that means something on a line of its own, with its ref; text between them */
const outline = ({ filter = 'all', ref = null, most = 30000 } = {}) => {
  const root = ref ? byRef(ref) : document.body ?? document.documentElement;
  if (!root) return { error: ref ? 'gone' : 'empty' };
  const lines = [], rows = rowContext(ref ? root : null);
  let size = 0, cut = false;
  const put = (line) => { if (size + line.length > most) { cut = true; return false; } lines.push(line); size += line.length + 1; return true; };
  const walk = (node, depth, inName) => {
    if (cut) return;
    if (node.nodeType === 3) {
      if (filter === 'interactive' || inName) return;
      // Action feedback includes nearby text (e.g. status and validation errors).
      // A row's words already appear beside its controls.
      if (filter === 'compact' && rows.of(node.parentElement)) return;
      const t = clean(node.textContent, 300);
      if (t && node.parentElement?.checkVisibility({ visibilityProperty: true }) !== false) put('  '.repeat(depth) + '- text ' + JSON.stringify(t));
      return;
    }
    if (node.nodeType !== 1) return;
    const seen = shown(node);
    if (seen === 'none') return;
    const own = seen === 'yes' ? roleOf(node) : null;
    const act = seen === 'yes' && acts(node, own ?? '');
    const role = own ?? (act ? 'clickable' : null);
    // Include static rows too. prefix() emits each row once, even with several controls.
    if (filter === 'compact' && !act && node.matches('tr,[role="row"]')) {
      const row = rows.prefix(node).trimEnd();
      if (row && !put(row)) return;
    }
    let deeper = depth, named = inName;
    if (role && (filter === 'all' || act)) {
      const prefix = filter === 'all' ? '  '.repeat(depth) : rows.prefix(rows.of(node));
      if (!put(prefix + lineOf(node, role, nameOf(node, role)))) return;
      if (filter === 'all') deeper = depth + 1;
      if (SAYS.has(role) || act) named = true;
    }
    if (role === 'iframe') return;
    for (const child of kids(node)) walk(child, deeper, named);
  };
  walk(root, 0, false);
  return { text: lines.join('\n'), cut, title: document.title, address: location.href };
};
const find = ({ query, most = 20 }) => {
  const words = clean(query, 200).toLowerCase().split(' ').filter(Boolean);
  /* what can be acted on first, then what holds the words (a paragraph round a link that says them comes after it) */
  const found = [], rows = rowContext();
  const walk = (node) => {
    if (found.length >= 400 || node.nodeType !== 1) return;
    const seen = shown(node);
    if (seen === 'none') return;
    const own = seen === 'yes' ? roleOf(node) : null;
    const act = seen === 'yes' && acts(node, own ?? '');
    const role = own ?? (act ? 'clickable' : null);
    if (role) {
      const name = nameOf(node, role);
      const row = act ? rows.of(node) : null;
      const hay = [role, name, node.getAttribute('placeholder'), node.getAttribute('href'), node.id, node.getAttribute('name')].join(' ').toLowerCase();
      /* Row words narrow a control search. A cell saying "Open" must not turn a "Close" button into a match. */
      if (words.some((w) => hay.includes(w)) && words.every((w) => hay.includes(w) || rows.label(row).toLowerCase().includes(w))) {
        // A matching cell needs the surrounding row to make its value meaningful.
        // Keep this separate from matching so siblings never become click targets.
        found.push({ act, row: row ?? rows.of(node), line: lineOf(node, role, name) });
      }
    }
    for (const child of kids(node)) walk(child);
  };
  walk(document.body ?? document.documentElement);
  const ranked = [...found.filter((f) => f.act), ...found.filter((f) => !f.act)].slice(0, most);
  return { text: ranked.map((f) => rows.prefix(f.row) + f.line).join('\n'), count: ranked.length };
};
const text = ({ most = 30000, query } = {}) => {
  const t = String((document.body ?? document.documentElement).innerText ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (query) {
    // Take turns across phrases that actually match. Only charge for new text:
    // an absent term, or two phrases in one paragraph, leave room for other hits.
    const phrases = Array.isArray(query) ? query : [query];
    const searches = phrases.map((term) => {
      const re = new RegExp(RegExp.escape(term), 'giu');
      return { re, hit: re.exec(t) };
    }).filter((s) => s.hit);
    const gap = '\n…\n';
    const ranges = [];
    let size = 0, cut = false;
    // A heading usually introduces the answer. Reserve at most half for the start
    // of that section, leaving room for other phrases and distant matches.
    if (t.length > most && searches.length) {
      const terms = phrases.map((q) => q.toLowerCase()).sort((a, b) => b.length - a.length);
      let best = 0;
      for (const heading of document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')) {
        if (shown(heading) !== 'yes') continue;
        const title = heading.innerText?.trim();
        const match = title && terms.find((q) => q.length > best && title.toLowerCase().includes(q));
        if (!match) continue;
        const start = t.indexOf(title);
        if (start < 0) continue;
        const reserve = searches.reduce((n, s) => n + s.hit[0].length + gap.length, 0);
        size = Math.max(0, Math.min(t.length - start, Math.floor(most / 2), most - reserve));
        if (!size) break;
        ranges[0] = [start, start + size];
        best = match.length;
        if (best === terms[0].length) break;
      }
    }
    const share = Math.floor((most - size + (size ? 0 : gap.length)) / Math.max(1, searches.length)) - gap.length;
    while (searches.some((s) => s.hit)) {
      for (const s of searches) {
        if (!s.hit) continue;
        const len = s.hit[0].length;
        const around = Math.min(180, Math.max(0, Math.floor((share - len) / 2)));
        let start = Math.max(0, s.hit.index - around);
        let end = Math.min(t.length, s.hit.index + len + around);
        let i = 0;
        while (i < ranges.length && ranges[i][1] < start) i++;
        let j = i, replaced = 0;
        while (j < ranges.length && ranges[j][0] <= end) {
          const [a, b] = ranges[j++];
          start = Math.min(start, a);
          end = Math.max(end, b);
          replaced += b - a + gap.length;
        }
        const next = size - replaced + end - start + (ranges.length ? gap.length : 0);
        if (next > most) {
          cut = true;
          s.hit = null;
          continue;
        }
        ranges.splice(i, j - i, [start, end]);
        size = next;
        s.re.lastIndex = Math.max(s.re.lastIndex, end - len + 1);
        s.hit = s.re.exec(t);
      }
    }
    const body = ranges.map(([a, b]) => t.slice(a, b)).join(gap);
    return { text: body.slice(0, most), cut: cut || body.length > most, title: document.title, address: location.href };
  }
  return { text: t.length > most ? t.slice(0, most) : t, cut: t.length > most, title: document.title, address: location.href };
};
/* where an element is, brought into view first: the middle of its first box, and what lies over it there */
const point = ({ ref, scroll = true }) => {
  const el = byRef(ref);
  if (!el) return { error: 'gone' };
  if (scroll) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const boxes = [...el.getClientRects()].filter((b) => b.width >= 1 && b.height >= 1);
  const b = boxes[0] ?? el.getBoundingClientRect();
  if (b.width < 1 || b.height < 1) return { error: 'unseen', what: describe(el) };
  const x = Math.round(Math.min(Math.max(b.left + b.width / 2, 0), innerWidth - 1)), y = Math.round(Math.min(Math.max(b.top + b.height / 2, 0), innerHeight - 1));
  let top = document.elementFromPoint(x, y);
  while (top?.shadowRoot) {
    const inner = top.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === top) break;
    top = inner;
  }
  let hit = false;
  for (let n = top; n; n = n.assignedSlot ?? n.parentNode ?? n.host) if (n === el) { hit = true; break; }
  return { x, y, what: describe(el), editable: editable(el), over: hit ? null : top ? describe(top) : 'outside the visible page' };
};
const at = ({ x, y }) => { const el = document.elementFromPoint(x, y); return el ? { what: describe(el), ref: refOf(el) } : { what: null }; };
/* what is typed replaces what a field holds */
const editable = (el) => !el.disabled && !el.readOnly && (el.isContentEditable || el.localName === 'textarea' ||
  (el.localName === 'input' && ['text', 'email', 'search', 'url', 'tel', 'number'].includes(el.type)));
const focused = ({ ref, clear }) => {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (!el || (ref && byRef(ref) !== el) || !editable(el)) return null;
  if (clear) {
    if (el.isContentEditable) getSelection()?.selectAllChildren(el);
    else el.select();
  }
  return describe(el);
};
/* Page load does not include a view updated in place. Give that update a short turn,
   then require a quiet DOM. An animated or busy page can never hold the queue. */
const settleView = () => new Promise((resolve) => {
  const visible = (el) => shown(el) === 'yes' && !el.closest('[aria-hidden="true"]');
  const busy = () => [...document.querySelectorAll('[aria-busy="true"],progress:not([value]),[role="progressbar"]:not([aria-valuenow])')].some(visible);
  const live = [...document.querySelectorAll('[role="status"],[aria-live="polite"],[aria-live="assertive"]')];
  if (!busy() && !live.some((el) => visible(el) && el.innerText?.trim())) return resolve(true);
  const finish = (stable) => {
    observer.disconnect();
    clearTimeout(deadline);
    clearTimeout(quiet);
    resolve(stable);
  };
  const check = () => {
    if (!busy()) finish(true);
  };
  let quiet = setTimeout(check, 500);
  const deadline = setTimeout(() => finish(false), 1500);
  const observer = new MutationObserver(() => {
    clearTimeout(quiet);
    quiet = setTimeout(check, 120);
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['aria-busy', 'aria-checked', 'aria-expanded', 'hidden', 'disabled'] });
});
const view = () => ({ width: innerWidth, height: innerHeight, documentId, scrollX, scrollY, address: location.href });

/* Keep a POST local until the door checks for cancellation and takeover. */
let until = 0, resuming = null, held = null;
addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (resuming === form) { resuming = null; return; }
  if (Date.now() > until) return;
  const submitter = event.submitter ?? null;
  const method = String(submitter?.getAttribute('formmethod') || form.getAttribute('method') || 'get').toLowerCase();
  if (method !== 'post') return;
  event.preventDefault();
  event.stopImmediatePropagation();
  held = { form, submitter, snapshot: snapshot(form, submitter) };
}, true);
const arm = ({ ms }) => { until = Date.now() + ms; held = null; return true; };
const disarm = () => { until = 0; return true; };
const snapshot = (form, submitter) => JSON.stringify([
  form.action, form.method, form.target, form.enctype,
  submitter?.formAction, submitter?.formMethod, submitter?.formTarget, submitter?.formEnctype,
  [...form.elements].map(e => [e.name, e.type, e.disabled, e.checked, e.value,
    e.selectedOptions && [...e.selectedOptions].map(o => o.value),
    e.files && [...e.files].map(f => [f.name, f.size, f.lastModified])])
]);
const heldForm = () => Boolean(held);
const send = () => {
  if (!held) return false;
  const { form, submitter, snapshot: original } = held;
  held = null;
  if (!form.isConnected || (submitter && submitter.form !== form) || original !== snapshot(form, submitter)) return false;
  resuming = form;
  try {
    if (submitter) form.requestSubmit(submitter); else form.requestSubmit();
    return resuming === null;
  } finally { resuming = null; }
};
const drop = () => { held = null; return true; };
globalThis.__openfilmDrive = { outline, find, text, point, at, focused, view, settleView, arm, disarm, heldForm, send, drop };
})()`;

/** Keys by the names an agent writes them: what the protocol needs of each. */
const KEYS = /** @type {Record<string, { key: string, code: string, keyCode: number, text?: string }>} */ ({
  enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' }, return: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', keyCode: 9 }, escape: { key: 'Escape', code: 'Escape', keyCode: 27 }, esc: { key: 'Escape', code: 'Escape', keyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 }, delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 }, arrowdown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 }, arrowright: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 }, down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 }, right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  home: { key: 'Home', code: 'Home', keyCode: 36 }, end: { key: 'End', code: 'End', keyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', keyCode: 33 }, pagedown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, { key: `F${i + 1}`, code: `F${i + 1}`, keyCode: 112 + i }])),
});
const MODIFIERS = /** @type {Record<string, number>} */ ({ alt: 1, option: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, super: 4, shift: 8 });
/** macOS's editing commands, which a key with ⌘ reaches only through the menu: given to the protocol by name */
const MAC_COMMANDS = /** @type {Record<string, string>} */ ({ a: 'selectAll', c: 'copy', x: 'cut', z: 'undo', 'shift+z': 'redo' });

/**
 * A key as an agent names it (`Enter`, `ArrowDown`, `cmd+a`, `ctrl+shift+Tab`, `a`) → what is pressed, or an error.
 * Pasting is the person's: it would give the page what they copied.
 * @param {string} combo @param {{ mac?: boolean }} [o]
 * @returns {{ error: string } | { key: string, code: string, keyCode: number, text?: string, modifiers: number, commands: string[] }}
 */
export function parseKey(combo, { mac = process.platform === 'darwin' } = {}) {
  const parts = String(combo ?? '').trim().split(/\+(?!$)/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { error: 'No key named.' };
  const last = /** @type {string} */ (parts.pop());
  let modifiers = 0;
  for (const m of parts) {
    const bit = MODIFIERS[m.toLowerCase()];
    if (!bit) return { error: `"${m}" is no modifier (cmd, ctrl, alt, shift).` };
    modifiers |= bit;
  }
  const named = KEYS[last.toLowerCase()];
  let def;
  if (named) def = { ...named };
  else if ([...last].length === 1) {
    const ch = last;
    const upper = ch.toUpperCase();
    const code = /[a-z]/i.test(ch) ? `Key${upper}` : /\d/.test(ch) ? `Digit${ch}` : '';
    def = { key: modifiers & 8 && /[a-z]/i.test(ch) ? upper : ch, code, keyCode: /[a-z0-9]/i.test(ch) ? upper.charCodeAt(0) : 0, text: modifiers & 8 && /[a-z]/i.test(ch) ? upper : ch };
  } else return { error: `"${last}" is no key this knows (Enter, Tab, Escape, Backspace, Delete, arrows, Home, End, PageUp, PageDown, Space, F1–F12, or one character).` };
  const lower = last.toLowerCase();
  if ((modifiers & 6) && lower === 'v') return { error: 'Pasting is the person’s to do (it would give the page what they copied). Type the text instead.' };
  /* a key with ⌘ or Ctrl types nothing */
  if (modifiers & 6) delete def.text;
  const commands = mac && (modifiers & 4) ? [MAC_COMMANDS[`${modifiers & 8 ? 'shift+' : ''}${lower}`]].filter(Boolean) : [];
  return { ...def, modifiers, commands };
}

/** Only the driver's own failures may supply a reason for the chat. */
export class DriverError extends Error {
  /** @param {'tabGone' | 'timeout' | 'covered' | 'moved' | 'notReady'} reason @param {string} message */
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

/**
 * The driver of one tab's page. `contents`: its WebContents (or what stands in for it in a test).
 * @param {any} contents
 */
export function driverOf(contents) {
  /** @type {Promise<void> | null} */
  let attaching = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let idle = null;
  const dbg = contents.debugger;
  function checkPage() {
    if (contents.isDestroyed()) throw new DriverError('tabGone', 'The tab is gone.');
    if (signingIn.has(contents)) throw new DriverError('notReady', 'Leave sign-in to the person.');
  }

  /** The DevTools protocol on the page, attached the first time and let go once the agent leaves it a while. */
  async function cdp(/** @type {string} */ method, /** @type {any} */ params = {}) {
    checkPage();
    if (!dbg.isAttached()) {
      attaching ??= (async () => {
        try { dbg.attach('1.3'); } catch (error) { if (!dbg.isAttached()) throw error; }
        /* the page behaves as one in front, whatever has the keyboard (the person may be writing in the chat) */
        await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
      })().finally(() => { attaching = null; });
      await attaching;
      checkPage();
    }
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => { try { if (dbg.isAttached()) dbg.detach(); } catch { /* gone */ } }, 120_000);
    idle.unref?.();
    return dbg.sendCommand(method, params);
  }

  /** One of the isolated world's functions, with its arguments. */
  async function page(/** @type {string} */ fn, /** @type {any} */ args = {}) {
    checkPage();
    /* a page that goes somewhere else meanwhile may never answer */
    let timer;
    const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new DriverError('timeout', 'The page did not answer (it may be loading). Wait for it, then try again.')), PAGE_MS); });
    try {
      return await Promise.race([contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `${PAGE};globalThis.__openfilmDrive.${fn}(${JSON.stringify(args)})` }], false), late]);
    } finally { clearTimeout(timer); }
  }

  const mouse = (/** @type {any} */ e) => cdp('Input.dispatchMouseEvent', e);

  const api = {
    page,
    /** The page as an outline with refs. */
    outline: (/** @type {{ filter?: string, ref?: string | null, most?: number }} */ o) => page('outline', o),
    find: (/** @type {{ query: string, most?: number }} */ o) => page('find', o),
    text: (/** @type {{ most?: number, query?: string | string[] }} */ o) => page('text', o),
    point: (/** @type {string} */ ref) => page('point', { ref }),
    at: (/** @type {number} */ x, /** @type {number} */ y) => page('at', { x, y }),
    view: () => page('view'),
    settleView: () => page('settleView'),
    focused: (/** @type {string | null} */ ref, clear = false) => page('focused', { ref, clear }),

    /**
     * Capture POST submissions during this action and report only whether one is pending.
     * @param {() => Promise<void>} run
     */
    async act(run) {
      await page('arm', { ms: 2500 });
      try {
        await run();
        await sleep(150);
        return { held: await page('heldForm').catch(() => null) };
      } catch (error) {
        await page('drop').catch(() => {});
        throw error;
      } finally { await page('disarm').catch(() => {}); }
    },
    /** Resume the same form or discard it if the action stopped. */
    send: () => page('send'),
    drop: () => page('drop'),

    async click(/** @type {number} */ x, /** @type {number} */ y, { button = 'left', count = 1, modifiers = 0, ref = '', check = () => {} } = {}) {
      await mouse({ type: 'mouseMoved', x, y, modifiers });
      for (let n = 1; n <= count; n++) {
        if (ref) {
          const p = await page('point', { ref, scroll: false });
          if (p.over || p.x !== x || p.y !== y) throw new DriverError(p.over ? 'covered' : 'moved', 'The target moved or was covered. Read the page again before clicking.');
        }
        check();
        await mouse({ type: 'mousePressed', x, y, button, clickCount: n, buttons: button === 'left' ? 1 : button === 'right' ? 2 : 4, modifiers });
        await mouse({ type: 'mouseReleased', x, y, button, clickCount: n, buttons: 0, modifiers });
      }
    },
    /** A left-button drag. Always let go, including on cancellation or takeover. */
    async drag(/** @type {{ x: number, y: number }} */ from, /** @type {{ x: number, y: number }} */ to, check = () => {}) {
      let { x, y } = from;
      await mouse({ type: 'mouseMoved', x, y });
      check();
      await mouse({ type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      try {
        for (let i = 1; i <= 12; i++) {
          check();
          x = from.x + (to.x - from.x) * i / 12;
          y = from.y + (to.y - from.y) * i / 12;
          await mouse({ type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
        }
      } finally { await mouse({ type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }); }
    },
    hover: (/** @type {number} */ x, /** @type {number} */ y) => mouse({ type: 'mouseMoved', x, y }),
    wheel: (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ deltaX, /** @type {number} */ deltaY) => mouse({ type: 'mouseWheel', x, y, deltaX, deltaY }),
    insertText: (/** @type {string} */ text) => cdp('Input.insertText', { text }),
    /** A key pressed and let go (parseKey's). */
    async key(/** @type {Exclude<ReturnType<typeof parseKey>, { error: string }>} */ k) {
      const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers: k.modifiers };
      await cdp('Input.dispatchKeyEvent', { ...base, type: k.text ? 'keyDown' : 'rawKeyDown', ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}), ...(k.commands.length ? { commands: k.commands } : {}) });
      await cdp('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
    },

    /**
     * The page as it is drawn, at its own size in CSS pixels (at most SHOT_MOST on its longest side): coordinates in
     * it are where `click` presses, times `scale`. A tab out of sight is drawn for it all the same.
     * @param {{ hidden?: boolean }} [o]
     */
    async screenshot({ hidden = false } = {}) {
      const size = await page('view');
      checkPage();
      const image = await contents.capturePage(undefined, { stayHidden: hidden, stayAwake: true });
      if (!image || image.isEmpty()) throw new DriverError('notReady', 'The page has not been drawn yet. Wait for it to load, then try again.');
      const width = Math.max(1, Number(size?.width) || image.getSize().width);
      const height = Math.max(1, Number(size?.height) || image.getSize().height);
      const fit = Math.min(1, SHOT_MOST / Math.max(width, height));
      const w = Math.max(1, Math.round(width * fit)), h = Math.max(1, Math.round(height * fit));
      const out = image.resize({ width: w, height: h, quality: 'good' });
      return { data: out.toJPEG(82).toString('base64'), mimeType: 'image/jpeg', width: w, height: h, scale: 1 / fit, view: size };
    },

    /** Done with the page: the protocol let go. */
    release() {
      if (idle) clearTimeout(idle);
      try { if (!contents.isDestroyed() && dbg.isAttached()) dbg.detach(); } catch { /* gone */ }
    },
  };
  return api;
}
