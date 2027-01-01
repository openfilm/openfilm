// Only this local, isolated document receives aggregates. Its parent learns the
// layout height and navigation requests, never a balance, credential or receipt.
import { strings } from './i18n/words.js';
import { drawHalo, EDGE, phaseOf } from './halo.js';

const params = new URLSearchParams(location.search);
const id = params.get('id');
const { language, labels: t } = strings(params.get('language'));
document.documentElement.lang = language;
document.documentElement.dataset.theme = params.get('theme') === 'light' ? 'light' : 'dark';
const main = document.querySelector('main');
const number = n => n.toLocaleString(language, { maximumFractionDigits: 4 });
const credits = n => number(n) + ' ' + t.credits;
const dayOf = (date, options = { month: 'short', day: 'numeric' }) => date.toLocaleDateString(language, options);
const svgNS = 'http://www.w3.org/2000/svg';
let capability;
let revision = 0;
let showing = false;
let checking = false;
let recoverable = false;
let retryAt = 0;
let returning = false;
// What each answer said: the plan and its credits, this month's use and the last month's.
let known = {};
// A hidden or occluded panel may check for revocation, but cannot renew a grant.
let onScreen = false;
new IntersectionObserver(entries => {
  const entry = entries.at(-1);
  onScreen = entry.isVisible && entry.intersectionRatio >= 0.1;
}, { threshold: 0.1, trackVisibility: true, delay: 100 }).observe(main);

function el(tag, className = '', ...children) {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
}
function svg(name, attrs) {
  const element = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}
const paths = {
  refresh: 'M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6',
  arrow: 'M7 17 17 7M8 7h9v9',
};
function icon(key) {
  const element = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true });
  element.append(svg('path', { d: paths[key] }));
  return element;
}
function button(label, click, style = '') {
  const b = el('button', style, label);
  b.addEventListener('click', event => {
    if (event.isTrusted && document.hasFocus()) click();
  });
  return b;
}
/* The top of the page. The person's picture and name are Studio's, which stand behind this transparent document; here is
   the light round the picture, which tells the plan, and the line under the name. */
const numerals = ['I', 'II', 'III', 'IV'];
const halo = el('canvas', 'halo');
halo.setAttribute('aria-hidden', 'true');
const goesBy = el('p', 'by');
const head = el('header', '', halo, goesBy);
const still = matchMedia('(prefers-reduced-motion: reduce)');
let person = { handle: '', edge: null };
let lit;
let opened = 1;
let drawing = 0;
function light() {
  drawHalo(halo, lit, { size: 156, light: document.documentElement.dataset.theme === 'light', edge: person.edge, open: opened });
}
/** The plan's light: it comes out once, as the plan is first known or is another. */
function shine(phase) {
  if (phase === lit) return;
  lit = phase;
  cancelAnimationFrame(drawing);
  opened = !phase || still.matches ? 1 : 0;
  light();
  let from;
  const open = now => {
    from ??= now;
    const t = Math.min(1, (now - from) / 1300);
    opened = 1 - (1 - t) ** 3;
    light();
    if (t < 1) drawing = requestAnimationFrame(open);
  };
  if (!opened) drawing = requestAnimationFrame(open);
}
/** Who it is: the @name, and the plan they are on with its level. */
function identify() {
  const { plan, step } = known.summary ?? {};
  const parts = [];
  if (person.handle) parts.push('@' + person.handle);
  if (plan) {
    const levels = plan === 'Creator' || plan === 'Studio';
    const name = el('span', '', levels ? plan + ' ' + numerals[step - 1] : plan);
    if (levels) name.setAttribute('aria-label', plan + ' · ' + t.level.replace('{n}', number(step)));
    parts.push(name);
  }
  goesBy.replaceChildren(...parts.flatMap((part, i) => (i ? [' · ', part] : [part])));
  shine(plan ? phaseOf(plan, step) : null);
}
// Studio says only what is public of the person: the @name, and the colours at their picture's edge.
window.addEventListener('message', ({ source, data }) => {
  if (source !== parent || !data || typeof data !== 'object') return;
  const edge = Array.isArray(data.edge) && data.edge.length === EDGE * 3 && data.edge.every(v => Number.isInteger(v) && v >= 0 && v <= 255) ? data.edge : null;
  person = { handle: typeof data.handle === 'string' && /^\w{1,40}$/.test(data.handle) ? data.handle : '', edge };
  identify();
  light();
});
async function request(action, destination, preferCache = false) {
  try {
    const res = await fetch('/action', {
      method: 'POST', headers: { 'x-account-view': capability, 'content-type': 'application/json' },
      body: JSON.stringify({ action, destination, id, preferCache,
        visible: onScreen && document.visibilityState === 'visible' }),
      redirect: 'error', cache: 'no-store', credentials: 'omit',
    });
    if (res.ok) return await res.json();
  } catch { /* Never expose transport details. */ }
  return { error: 'unavailable' };
}
function website(text, page, style = 'link') {
  const b = button(text, async () => {
    if (!navigator.userActivation.isActive) return;
    const result = await request('website', page);
    if (!b.isConnected) return;
    if (result.ok) returning = true;
    else {
      const alert = el('p', 'failed', t.openFailed);
      alert.setAttribute('role', 'alert');
      b.after(alert);
      setTimeout(() => alert.remove(), 4000);
    }
  }, style);
  if (style === 'link' || style === 'row') b.append(icon('arrow'));
  b.title = t.browser;
  return b;
}
/** A page of the website as one row, pressed anywhere. */
const place = (title, page) => website(el('span', 'title', title), page, 'row');
const planSlot = el('div');
const usageSlot = el('section', 'activity');
const manage = el('section', 'places', el('h2', '', t.account), place(t.invoices, 'invoices'), place(t.profileSecurity, 'account'));
// Mount the panel even if the very first load happens without a network.
main.replaceChildren(head, planSlot, usageSlot, manage);
// In view once there is something to say (load): never its lower half first.
main.classList.add('opening');
/** The plan's place while nothing is known of it: what is the matter, and the ways on. */
function placeholder(reason) {
  const message = el('p', 'notice', t[reason] || t.unavailable);
  message.setAttribute('role', 'status');
  const actions = reason === 'offline' ? [] : [website(t.openCredits, 'overview', 'primary')];
  if (actions.length && reason !== 'reconnect') actions.push(button(reason === 'websiteOnly' || reason === 'storage' ? t.checkAgain : t.retry, () => load(false)));
  return el('section', 'unknown', message, el('div', 'actions', ...actions));
}
function clear() {
  revision++;
  recoverable = showing = returning = false;
  known = {};
  planSlot.replaceChildren();
  usageSlot.replaceChildren();
  main.removeAttribute('aria-busy');
  identify();
}
function locked(reason = 'unavailable') {
  clear();
  if (reason === 'unavailable' || reason === 'offline') retryLater();
  if (reason === 'reconnect') parent.postMessage({ action: 'showSignIn' }, '*');
  planSlot.append(placeholder(reason));
}
/** Asks again; what it shows says when it is from by itself only once that is a while ago, or in its hint. */
function refreshed(updatedAt) {
  const at = new Date(updatedAt ?? Date.now());
  const stamp = at.toLocaleString(language, { ...(at.toDateString() === new Date().toDateString() ? {} : { month: 'short', day: 'numeric' }), hour: '2-digit', minute: '2-digit' });
  const said = t.updated.replace('{time}', stamp);
  const refresh = button(icon('refresh'), async () => {
    refresh.classList.add('turning');
    await load(false);
    refresh.classList.remove('turning');
  }, 'icon');
  refresh.setAttribute('aria-label', t.refresh);
  refresh.title = t.refresh + ' · ' + said;
  return el('span', 'stamp', refresh, Date.now() - at > 10 * 60_000 ? el('span', '', said) : '');
}
/** The days known, one after another: last month's, then this month's up to today. */
function days() {
  return [known.previous, known.usage].filter(Boolean).flatMap(({ month, daily }) => daily.map((value, i) => ({ value, date: new Date(month + '-' + String(i + 1).padStart(2, '0') + 'T12:00:00') })));
}
/** When the credits run out. All of them at once: only when, the figure above says how many. Otherwise a line each,
    in the order they are spent. Those of one kind and day are one line, and packs past the fourth are one together. */
function validity(lots) {
  const lines = [];
  for (const { kind, credits, expiresAt } of lots) {
    const date = expiresAt && new Date(expiresAt);
    const day = date && dayOf(date, { month: 'short', day: 'numeric', ...(date - Date.now() < 330 * 86_400_000 ? {} : { year: 'numeric' }) });
    const last = lines.at(-1);
    const same = last?.kind === kind && last.day === day;
    if (same || (kind === 'pack' && lines.filter(line => line.kind === kind).length > 4)) {
      last.credits += credits;
      last.more ||= !same;
    } else lines.push({ kind, credits, day });
  }
  const until = ({ day, more }) => (day ? t[more ? 'expireFrom' : 'expires'].replace('{date}', day) : t.noExpiry);
  if (lines.length === 1) return el('span', 'tip lots', until(lines[0]));
  return el('span', 'tip lots many', ...lines.flatMap(line => [el('span', '', t[line.kind]), el('b', '', number(line.credits)), el('span', '', until(line))]));
}
/** Five figures side by side; one not known yet is a dash, in its place from the start. */
function figures() {
  const { summary, usage } = known;
  const all = known.previous === undefined || !usage ? [] : days();
  const most = all.reduce((best, day) => (day.value > (best?.value ?? 0) ? day : best), null);
  let run = 0, longest = 0;
  for (const { value } of all) longest = Math.max(longest, run = value > 0 ? run + 1 : 0);
  const spent = usage && Object.entries(usage.breakdown).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1])
    .map(([key, value]) => t[key] + ' ' + number(value)).join(' · ');
  const cells = [
    [t.left, summary && (summary.balance === null ? t.pending : number(summary.balance)), summary?.allowance > 0 && t.total.replace('{n}', number(summary.allowance)), summary?.lots?.length && validity(summary.lots)],
    [t.used, usage && number(usage.daily.reduce((sum, value) => sum + value, 0)), spent],
    [t.most, all.length ? number(most?.value ?? 0) : null, most && dayOf(most.date)],
    [t.run, all.length ? new Intl.NumberFormat(language, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(longest) : null],
    [t.renews, summary?.renewsAt && dayOf(new Date(summary.renewsAt))],
  ];
  return el('dl', 'figures', ...cells.map(([label, value, hint, more]) => {
    const cell = el('div', '', el('dt', '', label), el('dd', '', value || '–', more || ''));
    if (more) cell.tabIndex = 0;
    else if (hint) cell.title = hint;
    return cell;
  }));
}
function plan() {
  const { summary } = known;
  const settled = summary?.balance !== null;
  planSlot.replaceChildren(
    el('div', 'actions', website(t.buy, 'billing', 'primary'), settled ? website(t.manage, 'billing', '') : website(t.visit, 'overview', '')),
    settled ? '' : el('p', 'notice', t.unsettled), figures());
}
/** Each day of the last two months a square, the brighter the more it used. */
function activity(updatedAt) {
  const heading = el('h2', '', t.activity);
  heading.title = t.calendar;
  if (known.usage === null) {
    usageSlot.replaceChildren(heading, el('div', 'between line', el('p', '', t.usageUnavailable), el('div', 'actions',
      button(t.retry, () => { delete known.usage; void loadUsage('usage', false); }), website(t.openUsage, 'usage', ''))));
    return;
  }
  const now = new Date();
  const monthOf = back => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
  const max = Math.max(1, ...days().map(({ value }) => value));
  const tip = el('output', 'tip');
  const quiet = () => tip.classList.remove('on');
  const row = (data, month) => {
    const [year, ordinal] = month.split('-').map(Number);
    const cells = el('div', 'days');
    for (let i = 0; i < new Date(Date.UTC(year, ordinal, 0)).getUTCDate(); i++) {
      const value = data?.daily[i];
      // still to come, or not known yet
      if (value === undefined) { cells.append(el('i')); continue; }
      const cell = el('button', value > 0 ? 'l' + Math.ceil(4 * Math.sqrt(value / max)) : '');
      const day = dayOf(new Date(year, ordinal - 1, i + 1, 12));
      cell.setAttribute('aria-label', day + ' · ' + credits(value));
      cell.tabIndex = -1;
      cell.onpointerenter = cell.onfocus = () => {
        tip.replaceChildren(el('span', '', day), credits(value));
        const across = (cell.offsetLeft + cell.offsetWidth / 2) / grid.offsetWidth;
        tip.style.left = across * 100 + '%';
        tip.style.bottom = grid.offsetHeight - cell.offsetTop + 7 + 'px';
        tip.style.transform = 'translateX(' + -across * 100 + '%)';
        tip.classList.add('on');
      };
      cell.onpointerleave = cell.onblur = quiet;
      cells.append(cell);
    }
    return el('div', 'month', el('time', '', dayOf(new Date(year, ordinal - 1, 1, 12), { month: 'short' })), cells);
  };
  const grid = el('div', 'grid', row(known.previous, known.previous?.month ?? monthOf(1)), row(known.usage, known.usage?.month ?? monthOf(0)), tip);
  // One stop for Tab, today; the arrows go from day to day.
  const cells = [...grid.querySelectorAll('.days button')];
  if (cells.length) cells.at(-1).tabIndex = 0;
  grid.addEventListener('keydown', e => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const next = by && cells[cells.indexOf(document.activeElement) + by];
    if (!next) return;
    e.preventDefault();
    document.activeElement.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });
  usageSlot.replaceChildren(el('div', 'between', heading, el('span', 'ways', known.usage ? refreshed(updatedAt) : '', website(t.details, 'usage'))), grid);
}
function denied(result) {
  if (!['reconnect', 'storage', 'changed', 'websiteOnly', 'locked'].includes(result.error)) return false;
  locked(result.error);
  return true;
}
function retryLater() {
  recoverable = true;
  retryAt = Date.now() + 30_000;
}
// Whether `part` has just been given something else than it said. Only then is it drawn again.
function differs(part, data) {
  if (part in known && JSON.stringify(known[part]) === JSON.stringify(data)) return false;
  known[part] = data;
  return true;
}
let countedAt;
// `quiet`: what is on the page stays there while it is asked again, and when that fails.
async function loadUsage(part, preferCache, quiet = false) {
  const stamp = revision;
  const result = await request(part, undefined, preferCache);
  if (stamp !== revision || denied(result)) return;
  if (result.data) {
    if (part === 'usage') countedAt = result.updatedAt;
    if (differs(part, result.data)) { figuresAnew(); activity(countedAt); }
    else if (part === 'usage') usageSlot.querySelector('.stamp')?.replaceWith(refreshed(countedAt));
    showing = true;
    if (result.stale) void loadUsage(part, false, true);
    return;
  }
  retryLater();
  if (quiet) return;
  // Without the last month this one still counts.
  if (differs(part, null)) { figuresAnew(); activity(); }
}
function figuresAnew() {
  planSlot.querySelector('.figures')?.replaceWith(figures());
}
async function loadPlan(preferCache, quiet = false) {
  const stamp = revision;
  const result = await request('summary', undefined, preferCache);
  if (stamp !== revision || denied(result)) return;
  if (result.data) {
    if (differs('summary', result.data)) { identify(); plan(); }
    showing = true;
    if (result.stale) void loadPlan(false, true);
    return;
  }
  retryLater();
  if (quiet) return;
  if (navigator.onLine) planSlot.replaceChildren(placeholder('unavailable'));
  else locked('offline');
}
async function load(preferCache) {
  if (sleeping || !capability) return;
  // A page that shows something keeps it while it asks again: new figures take the old ones' places.
  const quiet = 'summary' in known;
  if (!quiet) {
    clear();
    // everything has its place from the start, and only its figures come
    plan();
    activity();
    main.setAttribute('aria-busy', 'true');
    main.classList.add('opening');
  }
  recoverable = false;
  // Each read completes by itself. A slow month never delays the balance or website actions.
  const asked = [loadUsage('usage', preferCache, quiet && Boolean(known.usage)), loadUsage('previous', preferCache, quiet && Boolean(known.previous)), loadPlan(preferCache, quiet)];
  // What is known already comes at once and is drawn at once; what has to come from afar is waited for in view.
  await Promise.race([Promise.all(asked), new Promise(resolve => setTimeout(resolve, 150))]);
  main.classList.remove('opening');
  tell();
  await Promise.all(asked);
  main.removeAttribute('aria-busy');
}
// Connectivity is not an authentication signal: what is shown stays, with the time it is from.
window.addEventListener('offline', () => {
  if (sleeping || !capability) return;
  if (showing) retryLater();
  else if (recoverable || main.hasAttribute('aria-busy')) locked('offline');
});
window.addEventListener('online', () => {
  if (recoverable) void load(false);
});
window.addEventListener('focus', () => {
  if (returning && showing) void load(false);
  returning = false;
});
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && e.isTrusted) parent.postMessage({ action: 'close' }, '*');
});
window.addEventListener('pagehide', () => {
  clear();
});
setInterval(async () => {
  if (recoverable && navigator.onLine && onScreen && Date.now() >= retryAt) {
    void load(false);
    return;
  }
  if (!showing || checking || recoverable) return;
  checking = true;
  const stamp = revision;
  const check = await request('check');
  checking = false;
  if (stamp === revision && !check.ok && !denied(check)) retryLater();
}, 2500);
let sleeping = false;
window.lockAccount = (reason = 'changed') => {
  sleeping = reason === 'sleep';
  if (sleeping) clear();
  else locked(reason);
};
window.resumeAccount = () => {
  if (!sleeping || !capability) return;
  sleeping = false;
  void load(true);
};
let rest = 0;
function tell() {
  if (main.classList.contains('opening')) return;
  // Quantise layout, so the parent gets no fine-grained text measurements. What is left over goes above the last part:
  // Studio's own rows go on right under it.
  const natural = main.offsetHeight - rest;
  const height = Math.ceil(natural / 32) * 32;
  if (rest !== height - natural) manage.style.paddingTop = (rest = height - natural) + 'px';
  parent.postMessage({ height }, '*');
}
window.startAccount = key => {
  delete window.startAccount;
  capability = key;
  new ResizeObserver(tell).observe(main);
  parent.postMessage({ action: 'who' }, '*');
  void load(true);
};
