// @ts-check
/**
 * The self-contained export page: the workbench's own drawing as inline SVG, the tasks' details as
 * embedded JSON, and about sixty lines of vanilla JS — wheel zoom, drag pan, a card click opens a 320px side panel
 * (the type's box, the name, the id, type and status, the acceptance list as dots, the prompt in a monospace block
 * with copy, and the `openfilm plan prompt <id>` line), a minimap with the view rectangle and the zoom percentage.
 * Zero outside references: no fonts, no scripts, no pictures fetched; it opens offline from a file. The header says
 * the project and the plan's name, the grey export line, and on the right the progress ring and the next step.
 *
 * The board is drawn by render-svg.mjs from layout.mjs's `layout` result, which the caller passes in.
 *
 * Pure strings, no I/O.
 */
import { renderSvg } from './render-svg.mjs';
import { pal } from './src/lib/palette.ts';

/** XML-escaped text. @param {string} s */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The status colour classes the page CSS holds. */
const STATUS_CLASS = { todo: 'todo', doing: 'doing', done: 'done', stuck: 'stuck', review: 'review' };

/** A string safe inside the page's inline script (a `</` can never close the tag early). @param {string} s */
const jsStr = (s) => JSON.stringify(String(s)).replace(/</g, '\\u003c');

/**
 * The plan as one HTML file. `layout` and `words` are required in fact — optional in the type only so a missing
 * argument throws this module's own clear error.
 * @param {import('./src/lib/types').PlanFile} file
 * @param {import('./src/lib/types').Plan} plan
 * @param {{ layout?: { nodes: Record<string, { x: number, y: number, w: number, h: number, col: number, row: number }>, cols?: number, width: number, height: number, stages?: { name: string, x0: number, x1: number, done: number, total: number }[], ports?: Record<string, { out: { x: number, y: number }[], in: { x: number, y: number }[] }> }, words?: (key: string, vars?: Record<string, string | number>) => string, theme?: 'light' | 'dark', project?: string }} [opts]
 * @returns {string}
 */
export function renderHtml(file, plan, { layout, words, theme = 'light', project } = {}) {
  if (!layout || !layout.nodes) throw new Error('renderHtml needs a layout (layout.mjs) with nodes');
  if (!words) throw new Error('renderHtml needs words for the labels');
  const dark = theme === 'dark';
  const svg = renderSvg(file, plan, { layout, theme, words });

  // what the side panel reads, per task
  /** @type {Map<string, import('./src/lib/types').Task>} */
  const tasks = new Map(plan.tasks.map((t) => [t.id, t]));
  /** @param {import('./src/lib/types').Task} t */
  const depDone = (t) => t.deps.every((d) => tasks.get(d)?.status === 'done');
  /** @type {Record<string, Record<string, unknown>>} */
  const data = {};
  for (const t of plan.tasks) {
    const p = pal(t.cat, dark ? 'dark' : 'light');
    data[t.id] = {
      id: t.id,
      ref: t.externalRef ?? t.id,
      title: t.title,
      catName: words(`cat.${t.cat}`),
      subName: t.sub ? words(`sub.${t.cat}.${t.sub}`) : '',
      status: t.status,
      statusName: words(`status.${t.status}`),
      ready: t.status === 'todo' && depDone(t),
      blocked: t.status === 'todo' && !depDone(t) && t.deps.some((d) => {
        const dep = tasks.get(d);
        return dep != null && dep.status !== 'done';
      }),
      acceptance: (t.acceptance ?? []).map((a) => ({ text: a.text, passed: a.passed === true })),
      prompt: t.prompt ?? '',
      pal1: p[0],
      pal4: p[3],
      pal5: p[4],
    };
  }
  const done = plan.tasks.filter((t) => t.status === 'done').length;
  const total = plan.tasks.length;
  // the next step: the first task that can start, plan order (the export has no ready.mjs; the rule is small and local)
  const next = plan.tasks.find((t) => t.status === 'todo' && depDone(t)) ?? null;
  const headerTitle = `${project ? project + ' · ' : ''}${plan.title}`;
  const time = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const ring = 2 * Math.PI * 9;
  const json = JSON.stringify({ width: layout.width, height: layout.height, tasks: data }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(headerTitle)}</title>
<style>
  body.light { --bg:#ededed; --raised:#ffffff; --text:#1c1c1c; --muted:#525252; --faint:#666666; --line:rgba(0,0,0,0.085); --accent:#006b73; --on-accent:#ffffff; --ok:#176a3b; --warn:#914d05; --err:#b92d28; --field:rgba(0,0,0,0.055); }
  body.dark { --bg:#141414; --raised:#202020; --text:#f0f0f0; --muted:#a3a3a3; --faint:#717177; --line:rgba(240,240,255,0.09); --accent:#00bec8; --on-accent:#00262a; --ok:#4cc27a; --warn:#f0b03c; --err:#f2665f; --field:rgba(255,255,255,0.08); }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 Inter, 'Shanghai', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif; }
  .x-head { display: flex; align-items: center; gap: 10px; padding: 14px 20px; }
  .x-head b { font-size: 16px; font-weight: 650; letter-spacing: -0.01em; }
  .x-meta { font-size: 12px; color: var(--faint); }
  .spacer { flex: 1; }
  .x-count { font-size: 13px; font-weight: 600; }
  .ring { width: 22px; height: 22px; }
  .ring .rail { fill: none; stroke: var(--field); stroke-width: 3; }
  .ring .fillc { fill: none; stroke: var(--accent); stroke-width: 3; stroke-linecap: round; transform: rotate(-90deg); transform-origin: center; }
  .chip { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px; border-radius: 13px; background: var(--accent); color: var(--on-accent); font-size: 12px; font-weight: 600; }
  .x-body { display: flex; height: calc(100% - 51px); }
  .x-flow { position: relative; flex: 1; overflow: hidden; cursor: grab; touch-action: none; }
  .x-flow:active { cursor: grabbing; }
  .x-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
  .x-mini { position: absolute; right: 12px; bottom: 12px; width: 170px; height: 96px; background: var(--raised); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .xm-band { position: absolute; background: var(--field); border-radius: 3px; }
  .xm-view { position: absolute; border: 1.5px solid var(--accent); border-radius: 3px; }
  .x-zoom { position: absolute; left: 12px; bottom: 12px; padding: 3px 9px; border-radius: 7px; background: var(--raised); border: 1px solid var(--line); font-size: 12px; color: var(--muted); }
  .x-hint { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); font-size: 12px; color: var(--faint); background: var(--raised); border: 1px solid var(--line); border-radius: 7px; padding: 3px 10px; }
  .x-side { width: 320px; flex: none; border-left: 1px solid var(--line); background: var(--raised); overflow-y: auto; padding: 16px; display: none; }
  .x-side.open { display: block; }
  .xs-head { display: flex; align-items: center; gap: 9px; }
  .xs-ico { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; font-size: 11px; font-weight: 700; flex: none; }
  .xs-name { font-size: 16px; font-weight: 650; }
  .xs-id { font-size: 12px; color: var(--faint); font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; }
  .xs-tags { display: flex; gap: 6px; margin: 10px 0 2px; flex-wrap: wrap; }
  .tagchip { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px; border-radius: 12px; font-size: 11.5px; font-weight: 600; }
  .tagchip.cat { background: var(--tag-bg); color: var(--tag-fg); border: 1px solid var(--tag-line); }
  .tagchip.todo { background: var(--field); color: var(--muted); }
  .tagchip.doing { background: var(--accent); color: var(--on-accent); }
  .tagchip.done { background: transparent; color: var(--ok); border: 1px solid var(--ok); }
  .tagchip.stuck { background: var(--err); color: #fff; }
  .tagchip.review { background: var(--warn); color: #fff; }
  .x-side h4 { margin: 16px 0 8px; font-size: 13px; font-weight: 650; }
  .xs-list { list-style: none; margin: 0; padding: 0; }
  .xs-list li { position: relative; padding: 3px 0 3px 20px; font-size: 13px; }
  .xs-list li::before { content: ''; position: absolute; left: 4px; top: 10px; width: 8px; height: 8px; border-radius: 99px; }
  .xs-list li.ok::before { background: var(--ok); }
  .xs-list li.wait::before { background: transparent; border: 1.5px solid var(--warn); }
  .xs-pre { position: relative; margin: 0; padding: 12px; border-radius: 9px; background: var(--field); font: 12px/1.6 ui-monospace, 'Cascadia Mono', Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
  .xs-copybar { display: flex; align-items: center; justify-content: space-between; }
  .xs-copy { border: 1px solid var(--line); background: var(--raised); color: var(--muted); border-radius: 7px; height: 24px; padding: 0 9px; font-size: 11.5px; cursor: pointer; }
  .xs-copy:hover { color: var(--text); }
  .xs-foot { margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 12px; color: var(--muted); }
  .xs-foot code { font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; font-size: 11.5px; background: var(--field); padding: 1px 6px; border-radius: 5px; }
  .xs-empty { font-size: 12.5px; color: var(--faint); }
</style>
</head>
<body class="${dark ? 'dark' : 'light'}">
<header class="x-head">
  <b>${esc(headerTitle)}</b>
  <span class="x-meta">${esc(words('export.page.meta', { time }))}</span>
  <span class="spacer"></span>
  <span class="ring"><svg viewBox="0 0 22 22"><circle class="rail" cx="11" cy="11" r="9"/><circle class="fillc" cx="11" cy="11" r="9" stroke-dasharray="${(ring * done) / Math.max(1, total)} ${ring}"/></svg></span>
  <span class="x-count">${done}/${total}</span>
  ${next ? `<span class="chip">${esc(words('common.next'))} ${esc(next.title)}</span>` : ''}
</header>
<div class="x-body">
  <div class="x-flow" id="flow">
    <div class="x-world" id="world">${svg}</div>
    <div class="x-mini" id="mini">${(layout.stages ?? [])
      .map(
        (st) =>
          `<span class="xm-band" style="left:${(st.x0 / layout.width) * 100}%;width:${Math.max(0, ((st.x1 - st.x0) / layout.width) * 100)}%"></span>`,
      )
      .join('')}<span class="xm-view" id="mmview"></span></div>
    <span class="x-zoom" id="zoom">100%</span>
    <span class="x-hint">${esc(words('export.page.hint'))}</span>
  </div>
  <aside class="x-side" id="side"></aside>
</div>
<script type="application/json" id="plan-data">${json}</script>
<script>
'use strict';
var PROMPT_TITLE = ${jsStr(words('export.page.promptTitle'))};
var DONE_TITLE = ${jsStr(words('export.page.doneTitle'))};
var NO_PROMPT = ${jsStr(words('export.page.noPrompt'))};
var COPY = ${jsStr(words('common.copy'))};
var COPIED = ${jsStr(words('common.copied'))};
var READY = ${jsStr(words('common.ready'))};
var BLOCKED = ${jsStr(words('export.page.blocked'))};
var FOOTER = ${jsStr(words('export.page.footer'))};
var STATUS_CLASS = ${JSON.stringify(STATUS_CLASS)};
var DATA = JSON.parse(document.getElementById('plan-data').textContent);
var W = DATA.width, H = DATA.height;
var world = document.getElementById('world'), flow = document.getElementById('flow');
var zoomEl = document.getElementById('zoom'), miniView = document.getElementById('mmview'), mini = document.getElementById('mini');
var side = document.getElementById('side');
var k = 1, tx = 0, ty = 0;
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function apply() {
  world.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + k + ')';
  zoomEl.textContent = Math.round(k * 100) + '%';
  var r = flow.getBoundingClientRect();
  miniView.style.left = (-tx / k) / W * 100 + '%';
  miniView.style.top = (-ty / k) / H * 100 + '%';
  miniView.style.width = (r.width / k) / W * 100 + '%';
  miniView.style.height = (r.height / k) / H * 100 + '%';
}
function fit() {
  var r = flow.getBoundingClientRect();
  k = Math.min(r.width / W, r.height / H, 1.5);
  tx = (r.width - W * k) / 2; ty = (r.height - H * k) / 2; apply();
}
flow.addEventListener('wheel', function (e) {
  e.preventDefault();
  var f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
  var nk = Math.min(3, Math.max(0.15, k * f));
  var r = flow.getBoundingClientRect();
  var mx = e.clientX - r.left, my = e.clientY - r.top;
  tx = mx - (mx - tx) * (nk / k); ty = my - (my - ty) * (nk / k); k = nk; apply();
}, { passive: false });
var drag = null;
flow.addEventListener('pointerdown', function (e) {
  if (e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, tx: tx, ty: ty, moved: false };
  flow.setPointerCapture(e.pointerId);
});
flow.addEventListener('pointermove', function (e) {
  if (!drag) return;
  var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
  tx = drag.tx + dx; ty = drag.ty + dy; apply();
});
flow.addEventListener('pointerup', function (e) { var d = drag; drag = null; if (d && !d.moved) pick(e); });
function pick(e) {
  var g = e.target.closest ? e.target.closest('[data-id]') : null;
  var t = g && DATA.tasks[g.getAttribute('data-id')];
  if (t) open(t);
}
function open(t) {
  side.classList.add('open');
  side.innerHTML = panel(t);
  var btn = side.querySelector('.xs-copy');
  if (btn) btn.addEventListener('click', function () {
    var btn = this;
    var done = function () { btn.textContent = COPIED; setTimeout(function () { btn.textContent = btn.getAttribute('data-label'); }, 1200); };
    var fallback = function () {
      var ta = document.createElement('textarea'); ta.value = t.prompt; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { /* nothing to copy with */ }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t.prompt).then(done, fallback);
    else fallback();
  });
}
function panel(t) {
  var dots = t.acceptance.map(function (a) {
    return '<li class="' + (a.passed ? 'ok' : 'wait') + '">' + esc(a.text) + '</li>';
  }).join('');
  var prompt = t.prompt
    ? '<div class="xs-copybar"><h4 style="margin:16px 0 8px">' + esc(PROMPT_TITLE) + '</h4><button class="xs-copy" data-label="' + esc(COPY) + '">' + esc(COPY) + '</button></div><pre class="xs-pre">' + esc(t.prompt) + '</pre>'
    : '<h4 style="margin:16px 0 8px">' + esc(PROMPT_TITLE) + '</h4><div class="xs-empty">' + esc(NO_PROMPT) + '</div>';
  var state = t.ready
    ? '<span class="tagchip doing">' + esc(READY) + '</span>'
    : (t.blocked ? '<span class="tagchip todo">' + esc(BLOCKED) + '</span>' : '<span class="tagchip ' + STATUS_CLASS[t.status] + '">' + esc(t.statusName) + '</span>');
  return '<div class="xs-head"><span class="xs-ico" style="background:' + t.pal1 + ';border:1px solid ' + t.pal4 + ';color:' + t.pal5 + '">' + esc(t.subName || t.catName) + '</span>' +
    '<div><div class="xs-name">' + esc(t.title) + '</div><div class="xs-id">' + esc(t.id) + '</div></div></div>' +
    '<div class="xs-tags"><span class="tagchip cat" style="--tag-bg:' + t.pal1 + ';--tag-fg:' + t.pal5 + ';--tag-line:' + t.pal4 + '">' + esc(t.catName) + (t.subName ? ' · ' + esc(t.subName) : '') + '</span>' + state + '</div>' +
    (dots ? '<h4>' + esc(DONE_TITLE) + '</h4><ul class="xs-list">' + dots + '</ul>' : '') +
    prompt +
    '<div class="xs-foot">' + esc(FOOTER) + ' <code>openfilm plan prompt ' + esc(t.ref) + '</code></div>';
}
window.addEventListener('resize', apply);
fit();
</script>
</body>
</html>
`;
}
