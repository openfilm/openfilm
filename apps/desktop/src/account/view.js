// Only this local, isolated document receives aggregates. Its parent learns the
// layout height and navigation requests, never a balance, credential or receipt.
import { strings } from './i18n/words.js';

const params = new URLSearchParams(location.search);
const id = params.get('id');
const { language, labels: t } = strings(params.get('language'));
document.documentElement.lang = language;
document.documentElement.dataset.theme = params.get('theme') === 'light' ? 'light' : 'dark';
const main = document.querySelector('main');
const number = n => n.toLocaleString(language, { maximumFractionDigits: 4 });
const credits = n => number(n) + ' ' + t.credits;
const svgNS = 'http://www.w3.org/2000/svg';
let capability;
let revision = 0;
let current = 'usage';
let showing = false;
let checking = false;
let recoverable = false;
let retryAt = 0;
let returning = false;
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
  annual: 'M12 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm-4 13-1 6 5-2 5 2-1-6M9 10l2 2 4-4',
  refresh: 'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
  arrow: 'M5 19 19 5M6 5h13v13',
  next: 'm9 6 6 6-6 6',
  prev: 'm15 6-6 6 6 6',
  profile: 'M6 4h12q3 0 3 3v12q0 2-2 2H5q-2 0-2-2V7q0-3 3-3Zm1 0V2m10 2V2m-2 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm-8 8c1-5 9-5 10 0',
  security: 'M12 2Q8 5 3 6v6q0 6 9 10 9-4 9-10V6q-5-1-9-4ZM8 12l3 3 5-6',
  usage: 'M4 21V11m8 10V3m8 18v-7',
  invoices: 'M5 22V2l3 2 4-2 4 2 3-2v20l-3-2-4 2-4-2-3 2ZM9 9h6m-6 4h6',
  video: 'M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm12 5 6-3v10l-6-3',
  image: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM6 21l10-10 5 5M10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  audio: 'M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4',
  agent: 'M6 7h12q2 0 2 2v9q0 2-2 2H6q-2 0-2-2V9q0-2 2-2Zm6 0V3H9m0 9v3m6-3v3M1 12v3m22-3v3',
  other: 'M4 12h1m6 0h1m6 0h1',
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
function row(key, title, hint, ...controls) {
  const left = el('div', 'left', el('h3', '', title), el('small', '', hint));
  return el('div', 'line', el('span', 'symbol', icon(key)), left, el('div', 'actions', ...controls));
}
// The artwork depends only on the confirmed tier and step. A locked view gets
// a quiet, neutral landscape, with no plan or membership badge.
function landscape(plan, step) {
  const art = document.querySelector('#landscape').content.cloneNode(true);
  const sky = art.querySelector('#sky');
  const hills = art.querySelector('#hills');
  const studio = plan === 'Studio';
  const creator = plan === 'Creator';
  const simple = !plan || plan === 'Free';
  const radius = simple ? 16 : studio ? 26 + step * 2 : creator ? 21 + step * 2 : 23;
  const stars = simple ? 11 : studio ? 45 + 11 * step : 23 + 7 * step;
  for (let i = 1; i <= stars; i++) {
    const x = 104 + i * 131.6 % 276;
    const y = (i * i * 1.89 + 8) % 78;
    if (Math.hypot(x - 267, y - 58) < radius + 3) continue;
    sky.append(svg('circle', { cx: x, cy: y, r: i % 9 === 0 ? .9 : .55, opacity: i % 4 === 0 ? .8 : .45 }));
    if (!simple && i % 13 === 0) sky.append(svg('path', {
      transform: 'translate(' + x + ' ' + y + ')', d: 'M0 -4Q.5 0 3.1 0Q.5 0 0 4Q-.5 0 -3.1 0Q-.5 0 0 -4',
    }));
  }
  const body = svg('g', { transform: 'translate(267 58)', fill: 'none', stroke: 'var(--grain)' });
  sky.append(body);
  if (studio) {
    // An engraved solar crown, with finer rays and additional rings at each step.
    const count = 48 + 24 * step;
    for (let i = 0; i < count; i++) {
      body.append(svg('line', { x1: 0, y1: radius + 7, x2: 0, y2: radius + 13 + (i % 4 === 0 ? 6 + step * 2 : i % 3),
        transform: 'rotate(' + i * 360 / count + ')', 'stroke-width': .65, opacity: i % 4 === 0 ? .74 : .38 }));
    }
    for (let i = 0; i < step; i++) body.append(svg('circle', { r: radius + 4 + i * 12, opacity: i ? .24 : .75, 'stroke-width': .6 }));
  }
  if (creator) body.setAttribute('transform', 'translate(267 58) rotate(-16)');
  if (creator || plan === 'Starter') {
    for (let i = 0; i < step; i++) {
      body.append(svg('ellipse', { rx: creator ? 66 + i * 17 : 32, ry: creator ? 13 + i * 5 : 32,
        opacity: i ? .38 : .7, 'stroke-width': .8 }));
    }
  }
  if (plan) body.append(svg('circle', { r: radius, fill: 'url(#sun)', stroke: 'none' }));
  if (creator) {
    body.append(svg('path', { d: 'M-66 0A66 13 0 0 0 66 0', 'stroke-width': 1.6, stroke: 'var(--honey)' }));
    body.append(svg('circle', { cx: 51, cy: 8.3, r: 2.7, fill: 'var(--honey)', stroke: 'none' }));
  }
  const ridges = [
    t => `M0 ${85+24*t} Q64 ${91+30*t} 115 ${70+31*t} T216 ${66+40*t} Q265 ${91+26*t} 312 ${56+27*t} T395 ${27+42*t}`,
    t => `M0 ${95+25*t} C80 ${127+25*t} 121 ${44+67*t} 181 ${72+32*t} S270 ${100+26*t} 311 ${74+20*t} S363 ${55+42*t} 394 ${57+17*t}`,
    t => `M-8 ${95+38*t} C103 ${44+96*t} 182 ${137+9*t} 245 ${93+32*t} S308 ${57+40*t} 389 ${87+38*t}`,
  ];
  const lines = simple ? 8 : studio ? 18 + step : 14 + step;
  for (const [index, path] of ridges.entries()) {
    if (simple && !index) continue;
    hills.append(svg('path', { d: path(0) + ' L395 150 L-8 150 Z', fill: 'var(--ridge)', stroke: 'none' }));
    for (let i = 0; i < lines; i++) hills.append(svg('path', { d: path(i / (lines - 1)), opacity: [.5, .73, 1][index] }));
  }
  return art;
}
function planPanel(plan, step, annual) {
  const sparkle = svg('svg', { viewBox: '0 0 22 22', 'aria-hidden': true });
  sparkle.append(svg('path', { fill: 'currentColor', d: 'M9 2Q10.5 10 18 11.5Q10.5 13 9 21Q7.5 13 0 11.5Q7.5 10 9 2ZM18 0Q19 3 22 4Q19 5 18 8Q17 5 14 4Q17 3 18 0Z' }));
  const title = el('div', 'brand', sparkle, plan ? 'OpenFilm' : t.plan);
  const panel = el('section', 'plan', landscape(plan, step), title);
  if (plan) {
    panel.dataset.plan = plan;
    panel.dataset.step = step;
    const badge = el('span', 'badge', plan);
    if (plan === 'Creator' || plan === 'Studio') {
      const label = t.level.replace('{n}', number(step));
      const diamonds = el('span', 'diamonds');
      diamonds.setAttribute('role', 'img');
      diamonds.setAttribute('aria-label', label);
      badge.title = label;
      for (let i = 0; i < step; i++) diamonds.append(el('i'));
      badge.append(diamonds);
    }
    title.append(badge);
    if (annual) title.append(el('span', 'annual', icon('annual'), t.annual));
  }
  title.append(website(t.manage, 'billing'));
  return panel;
}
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
      const alert = el('p', '', t.openFailed);
      alert.setAttribute('role', 'alert');
      b.after(alert);
      setTimeout(() => alert.remove(), 4000);
    }
  }, style);
  b.append(icon('arrow'));
  b.title = t.browser;
  return b;
}
function management() {
  const group = el('section', '', el('h2', '', t.settings),
    row('profile', t.profile, t.profileHint, website(t.edit, 'account')),
    row('security', t.security, t.securityHint, website(t.manageWeb, 'account')));
  return group;
}
function billing() {
  return row('invoices', t.invoices, t.invoicesHint, website(t.view, 'invoices'));
}
const planSlot = el('div');
const usageSlot = el('div');
const heading = el('div', 'between usage-heading', el('h2', '', t.usageBilling));
const usageGroup = el('section', 'usage', heading, usageSlot, billing());
const footer = el('p', 'browser', t.browser);
const manage = management();
// Mount the panel even if the very first load happens without a network.
main.replaceChildren(planSlot, usageGroup, manage, footer);
function skeleton() {
  const panel = planPanel();
  panel.classList.add('notice-box');
  panel.append(el('p', 'notice', t.checking), el('div', 'actions', website(t.openCredits, 'overview')));
  return panel;
}
function usageLink() {
  return row('usage', t.breakdown, t.calendar, website(t.openUsage, 'usage'));
}
function placeholder(reason) {
  const message = el('p', 'notice', t[reason] || t.unavailable);
  message.setAttribute('role', 'status');
  const panel = planPanel();
  panel.classList.add('notice-box');
  if (reason === 'offline') {
    panel.append(message);
    return panel;
  }
  const actions = el('div', 'actions', website(t.openCredits, 'overview', 'primary'));
  if (reason !== 'reconnect') actions.append(button(reason === 'websiteOnly' || reason === 'storage' ? t.checkAgain : t.retry, () => load(false)));
  panel.append(message, actions);
  return panel;
}
function clear() {
  revision++;
  recoverable = showing = returning = false;
  planSlot.replaceChildren();
  usageSlot.replaceChildren();
  heading.replaceChildren(el('h2', '', t.usageBilling));
  planSlot.removeAttribute('aria-busy');
  usageSlot.removeAttribute('aria-busy');
}
function locked(reason = 'unavailable') {
  clear();
  if (reason === 'unavailable' || reason === 'offline') retryLater();
  if (reason === 'reconnect') parent.postMessage({ action: 'showSignIn' }, '*');
  planSlot.append(placeholder(reason));
  usageSlot.append(usageLink());
}
function refreshed(updatedAt) {
  const stamp = new Date(updatedAt ?? Date.now()).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  const refresh = button(icon('refresh'), () => load(false), 'link');
  refresh.setAttribute('aria-label', t.refresh);
  refresh.title = t.refresh;
  return el('span', 'actions preview', t.updated.replace('{time}', stamp), refresh);
}
function summary({ plan, step, annual, balance, allowance, renewsAt }, updatedAt) {
  const available = balance === null
    ? el('div', 'notice', t.unsettled, website(t.visit, 'overview'))
    : el('div', 'figure', el('strong', '', number(balance)), t.available);
  const panel = planPanel(plan, step, annual);
  panel.append(available);
  const bottom = el('div');
  if (allowance > 0 && allowance >= balance && balance >= 0) {
    const fill = el('span');
    fill.style.width = balance / allowance * 100 + '%';
    const meter = el('div', 'track', fill);
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-label', t.available);
    meter.setAttribute('aria-valuenow', balance);
    meter.setAttribute('aria-valuemin', 0);
    meter.setAttribute('aria-valuemax', allowance);
    bottom.append(meter);
  }
  const detail = [
    allowance > 0 && t.total.replace('{n}', number(allowance)),
    renewsAt && t.renew.replace('{date}', new Date(renewsAt).toLocaleDateString(language, { month: 'short', day: 'numeric' })),
  ].filter(Boolean).join(' · ');
  bottom.append(el('div', 'between footer', el('span', '', detail), refreshed(updatedAt)));
  panel.append(bottom);
  return panel;
}
function usage({ month, daily, breakdown }) {
  const previous = current === 'previous';
  const format = (day, opts) => new Date(month + '-' + String(day).padStart(2, '0') + 'T12:00:00').toLocaleDateString(language, opts);
  const change = (prev) => {
    const b = button(icon(prev ? 'prev' : 'next'), () => {
      current = prev ? 'previous' : 'usage';
      void loadUsage(true);
    }, 'link');
    b.setAttribute('aria-label', prev ? t.prev : t.next);
    b.disabled = prev === previous;
    return b;
  };
  const period = el('div', 'period', change(true), el('time', '', format(1, { year: 'numeric', month: 'long' })), change(false), el('span', 'preview', 'UTC'));
  const total = daily.reduce((sum, value) => sum + value, 0);
  const figure = el('div', 'figure', el('strong', '', number(total)), t.credits);
  const top = el('div', 'between', el('div', 'used', el('span', 'preview', previous ? t.previous : t.month), figure), website(t.buy, 'billing'));
  const bars = el('div', 'bars');
  const ticks = el('div', 'dates');
  const max = Math.max(2, Math.ceil(Math.max(...daily) / 2) * 2);
  const axis = el('div', 'axis', number(max), el('span', '', number(max / 2)), '0');
  const output = el('output', 'preview');
  let selected = daily.length - 1;
  function label(i) { return format(i + 1, { month: 'short', day: 'numeric' }) + ' · ' + credits(daily[i]); }
  function select(i) {
    selected = i;
    output.textContent = label(i);
    Array.from(bars.children).forEach((b, k) => b.setAttribute('aria-pressed', String(i === k)));
  }
  daily.forEach((value, i) => {
    const bar = el('span');
    bar.style.height = value / max * 100 + '%';
    const cell = button(bar, () => select(i));
    cell.setAttribute('aria-label', label(i));
    cell.onpointerenter = () => { output.textContent = label(i); };
    cell.onpointerleave = () => { output.textContent = label(selected); };
    bars.append(cell);
  });
  select(selected);
  const count = Math.min(daily.length, innerWidth < 460 ? 3 : 5);
  for (let n = 0; n < count; n++) {
    const day = 1 + Math.round(n * (daily.length - 1) / Math.max(1, count - 1));
    ticks.append(el('span', '', format(day, { month: 'numeric', day: 'numeric' })));
  }
  const chart = el('section', 'plot', top, el('div', 'graph', axis, el('div', '', bars, ticks)),
    el('div', 'between', output, website(t.details, 'usage')));
  const list = el('section', 'breakdown', el('h3', '', t.breakdown));
  for (const key of ['video', 'image', 'audio', 'agent', 'other']) {
    list.append(el('div', 'line', icon(key), el('div', 'left', t[key]), credits(breakdown[key])));
  }
  heading.replaceChildren(el('h2', '', t.usageBilling), period);
  usageSlot.replaceChildren(el('div', 'panel reports', chart, list), el('small', 'calendar', t.calendar));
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
async function loadUsage(preferCache) {
  const stamp = revision;
  const period = current;
  usageSlot.setAttribute('aria-busy', 'true');
  for (const b of heading.querySelectorAll('button')) b.disabled = true;
  const result = await request(period, undefined, preferCache);
  if (stamp !== revision || period !== current || denied(result)) return;
  usageSlot.removeAttribute('aria-busy');
  if (result.data) {
    try { usage(result.data); showing = true; return; } catch { /* Leave the plan and website actions available. */ }
  }
  heading.replaceChildren(el('h2', '', t.usageBilling));
  retryLater();
  usageSlot.replaceChildren(row('usage', t.usageUnavailable, t.calendar,
    button(t.retry, () => loadUsage(false)), website(t.openUsage, 'usage')));
}
async function load(preferCache) {
  if (sleeping || !capability) return;
  if (!navigator.onLine) { locked('offline'); return; }
  clear();
  const stamp = revision;
  planSlot.setAttribute('aria-busy', 'true');
  planSlot.append(skeleton());
  usageSlot.append(usageLink());
  // Both reads can complete independently. A slow chart never delays the balance or website actions.
  void loadUsage(preferCache);
  const result = await request('summary', undefined, preferCache);
  if (stamp !== revision || denied(result)) return;
  planSlot.removeAttribute('aria-busy');
  if (result.data) {
    try {
      planSlot.replaceChildren(summary(result.data, result.updatedAt));
      showing = true;
      return;
    } catch { /* Keep billing and management available. */ }
  }
  retryLater();
  planSlot.replaceChildren(placeholder('unavailable'));
}
// Connectivity is not an authentication signal. Never retry a revoked grant or
// extend the lifetime of cached billing information while offline.
window.addEventListener('offline', () => {
  if (!sleeping && capability && (showing || recoverable || planSlot.hasAttribute('aria-busy'))) locked('offline');
});
window.addEventListener('online', () => {
  if (recoverable) void load(false);
});
window.addEventListener('focus', () => {
  if (returning && showing) void load(false);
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
  if (!showing || checking) return;
  checking = true;
  const stamp = revision;
  const check = await request('check');
  checking = false;
  if (stamp === revision && !check.ok) locked(check.error);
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
window.startAccount = key => {
  delete window.startAccount;
  capability = key;
  new ResizeObserver(() => {
    // Quantise layout, so the parent gets no fine-grained text measurements.
    parent.postMessage({ height: Math.ceil(main.offsetHeight / 32) * 32 }, '*');
  }).observe(main);
  void load(true);
};
