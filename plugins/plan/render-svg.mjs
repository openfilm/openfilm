// @ts-check
/**
 * The board as a standalone SVG string: the workbench's own drawing (column = layer, row = type) with the mock's card
 * — radius 8, one flat fill in the type's palest tone, a 1px border in its deep tone, no shadow — the stage bands with
 * their done/total, and the rounded-orthogonal wires running right-out left-in with an arrow. Colours come from
 * lib/palette.ts (the export has no page to hold CSS variables), Studio's semantic colours from the mock's table of
 * globals.css. Geometry comes from layout.mjs's `layout` result, passed in by the caller (the export action or the dialog);
 * the ports pair with edges the same way the layout laid them out (out-ports by target y, in-ports by source y), and
 * an even spread is computed when the ports are missing.
 *
 * Pure strings, no I/O: the same drawing the HTML export embeds and the PNG export rasterises.
 */
import { pal, EDGE, PAL } from './src/lib/palette.ts';

/** Studio's own colours the export needs (globals.css, through the mock's THEMES table): surfaces, text, status colours. */
const UI = {
  light: { bg: '#ededed', raised: '#ffffff', text: '#1c1c1c', muted: '#525252', faint: '#666666', border: 'rgba(0,0,0,0.085)', accent: '#006b73', ok: '#176a3b', warn: '#914d05', err: '#b92d28', onAccent: '#ffffff' },
  dark: { bg: '#141414', raised: '#202020', text: '#f0f0f0', muted: '#a3a3a3', faint: '#717177', border: 'rgba(240,240,255,0.075)', accent: '#00bec8', ok: '#4cc27a', warn: '#f0b03c', err: '#f2665f', onAccent: '#00262a' },
};

const FONT = `Inter, 'Shanghai', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif`;

/** XML-escaped text. @param {string} s */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Rough text width at a given px size (CJK characters are square, Latin about half). @param {string} s @param {number} px */
const widthOf = (s, px) => [...String(s)].reduce((w, ch) => w + (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? px : px * 0.55), 0);

/** Cut a text to a pixel width with an ellipsis. @param {string} s @param {number} px @param {number} max */
const fit = (s, px, max) => {
  const text = String(s);
  if (widthOf(text, px) <= max) return text;
  let out = text;
  while (out.length > 1 && widthOf(out + '…', px) > max) out = out.slice(0, -1);
  return out + '…';
};

/** The status colour on a card (the card CSS's state rules). @param {string} status @param {{ accent: string, ok: string, warn: string, err: string, muted: string }} ui */
const statusColor = (status, ui) => (status === 'doing' ? ui.accent : status === 'done' ? ui.ok : status === 'stuck' ? ui.err : status === 'review' ? ui.warn : ui.muted);

/** A rounded-orthogonal wire from (x1,y1) out to (x2,y2) in, 7px corners — the mock's pathXY. @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 */
const pathXY = (x1, y1, x2, y2) => {
  const R = 7;
  if (Math.abs(y1 - y2) < 1) return `M${x1},${y1}L${x2},${y2}`;
  const mx = (x1 + x2) / 2;
  const s = y2 > y1 ? 1 : -1;
  return `M${x1},${y1}L${mx - R},${y1}Q${mx},${y1} ${mx},${y1 + s * R}L${mx},${y2 - s * R}Q${mx},${y2} ${mx + R},${y2}L${x2},${y2}`;
};

/** A card's title cut to what 140px holds, room for the flag and the owner kept. @param {string} title */
const titleFit = (title) => fit(title, 13, 96);

/**
 * The board as SVG. `layout` is required in fact (layout.mjs's `layout(plan)` answer) — optional in the type only so the
 * missing-argument mistake throws this module's own clear error. `words` is optional: given, card status lines, the
 * bands and the ready pill read the person's language; without it the raw keys are written.
 * @param {import('./src/lib/types').PlanFile} _file accepted for signature symmetry
 * @param {import('./src/lib/types').Plan} plan
 * @param {{ layout?: { nodes: Record<string, { x: number, y: number, w: number, h: number, col: number, row: number }>, cols?: number, width: number, height: number, stages?: { name: string, x0: number, x1: number, done: number, total: number }[], ports?: Record<string, { out: { x: number, y: number }[], in: { x: number, y: number }[] }> }, theme?: 'light' | 'dark', words?: (key: string, vars?: Record<string, string | number>) => string }} [opts]
 * @returns {string}
 */
export function renderSvg(_file, plan, { layout, theme = 'light', words } = {}) {
  if (!layout || !layout.nodes) throw new Error('renderSvg needs a layout (layout.mjs) with nodes');
  const ui = UI[theme === 'dark' ? 'dark' : 'light'];
  const say = words ?? ((/** @type {string} */ key) => key);
  /** @type {Map<string, import('./src/lib/types').Task>} */
  const tasks = new Map(plan.tasks.map((t) => [t.id, t]));
  const nodes = layout.nodes;
  /** @param {import('./src/lib/types').Task} t */
  const depsDone = (t) => t.deps.every((d) => tasks.get(d)?.status === 'done');
  /** @param {import('./src/lib/types').Task} t */
  const isReady = (t) => t.status === 'todo' && depsDone(t);

  // which edge each port belongs to: out-ports pair with the targets sorted by y, in-ports with the sources sorted by y
  /** @type {Map<string, string[]>} */
  const outs = new Map();
  /** @type {Map<string, string[]>} */
  const ins = new Map();
  for (const t of plan.tasks) {
    for (const d of t.deps) {
      if (!nodes[d] || !nodes[t.id]) continue;
      if (!outs.has(d)) outs.set(d, []);
      if (!ins.has(t.id)) ins.set(t.id, []);
      const outList = outs.get(d);
      const inList = ins.get(t.id);
      if (outList) outList.push(t.id);
      if (inList) inList.push(d);
    }
  }
  for (const list of outs.values()) list.sort((a, b) => (nodes[a]?.y ?? 0) - (nodes[b]?.y ?? 0));
  for (const list of ins.values()) list.sort((a, b) => (nodes[a]?.y ?? 0) - (nodes[b]?.y ?? 0));
  /** A port position: the layout's when it has one, else spread evenly down the card's side. @param {string} id @param {string} other @param {'out' | 'in'} kind @returns {{ x: number, y: number } | null} */
  const portOf = (id, other, kind) => {
    const given = layout.ports?.[id]?.[kind];
    const list = kind === 'out' ? outs.get(id) : ins.get(id);
    const idx = list ? list.indexOf(other) : 0;
    if (given && given[idx]) return given[idx];
    const n = nodes[id];
    if (!n) return null;
    const count = list ? Math.max(1, list.length) : 1;
    return { x: kind === 'out' ? n.x + n.w : n.x, y: n.y + (n.h * (idx + 1)) / (count + 1) };
  };

  /** @type {string[]} */
  const body = [];

  // the stage bands: every other one tinted, a dashed edge, the name and its done/total at the top
  const stages = layout.stages ?? [];
  stages.forEach((st, i) => {
    if (i % 2 === 1) {
      body.push(`<rect x="${st.x0}" y="0" width="${Math.max(0, st.x1 - st.x0)}" height="${layout.height}" fill="${ui.raised}" fill-opacity="0.55"/>`);
    }
    body.push(`<line x1="${st.x1}" y1="0" x2="${st.x1}" y2="${layout.height}" stroke="${ui.border}" stroke-dasharray="3 4"/>`);
    const name = fit(say(String(st.name)), 13, Math.max(60, st.x1 - st.x0 - 56));
    body.push(
      `<text x="${st.x0 + 12}" y="26" font-family="${FONT}" font-size="13" font-weight="600" fill="${ui.muted}">${esc(name)} ` +
        `<tspan font-weight="500" fill="${ui.faint}">${st.done}/${st.total}</tspan></text>`,
    );
  });

  // the wires: a background-coloured underlay first, then the line and its arrow; a stuck source draws dashed in red
  let defs = '';
  let wires = '';
  for (const t of plan.tasks) {
    for (const d of t.deps) {
      const p = portOf(d, t.id, 'out');
      const q = portOf(t.id, d, 'in');
      if (!p || !q) continue;
      const src = tasks.get(d);
      const blocked = src?.status === 'stuck';
      const color = blocked ? ui.err : EDGE[theme === 'dark' ? 'dark' : 'light'];
      const mid = `arw-${d}-${t.id}`.replace(/[^a-zA-Z0-9-]/g, '');
      defs += `<marker id="${mid}" markerWidth="8" markerHeight="8" refX="7.2" refY="4" orient="auto"><path d="M0,0.8L7.2,4L0,7.2z" fill="${color}"/></marker>`;
      const path = pathXY(p.x, p.y, q.x, q.y);
      wires += `<path d="${path}" fill="none" stroke="${ui.bg}" stroke-width="2.8"/>`;
      wires += `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.4"${blocked ? ` stroke-dasharray="5 4"` : ''} marker-end="url(#${mid})"/>`;
    }
  }
  body.push(`<defs>${defs}</defs>${wires}`);

  // the cards
  for (const [id, n] of Object.entries(nodes)) {
    const t = tasks.get(id);
    if (!t) {
      // the brief card: purple (the writing type's family), straight from PAL, since it is no task
      const p = PAL[theme === 'dark' ? 'dark' : 'light'].purple;
      const card = [
        `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="8" fill="${p[0]}" stroke="${p[3]}" stroke-opacity="0.9"/>`,
        `<text x="${n.x + 10}" y="${n.y + 25}" font-family="${FONT}" font-size="13" font-weight="600" fill="${ui.text}">${esc(say('common.brief'))}</text>`,
        `<text x="${n.x + 10}" y="${n.y + 44}" font-family="${FONT}" font-size="11" font-weight="400" fill="${ui.muted}">${esc(fit(say('common.briefNote'), 11, 78))}</text>`,
        `<text x="${n.x + n.w - 10}" y="${n.y + 44}" text-anchor="end" font-family="${FONT}" font-size="11" font-weight="600" fill="${p[4]}">${esc(fit('', 11, 52))}</text>`,
      ];
      body.push(`<g data-id="${esc(id)}">${card.join('')}</g>`);
      continue;
    }
    const p = pal(t.cat, theme === 'dark' ? 'dark' : 'light');
    const title = titleFit(t.title);
    const statusLine = say(`status.${t.status}`);
    const subLine = t.sub ? say(`sub.${t.cat}.${t.sub}`) : say(`cat.${t.cat}`);
    const stColor = statusColor(t.status, ui);
    const doneFade = t.status === 'done';
    const card = [
      `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="8" fill="${p[0]}" stroke="${p[3]}" stroke-opacity="0.9"/>`,
      `<text x="${n.x + 10}" y="${n.y + 25}" font-family="${FONT}" font-size="13" font-weight="600" fill="${ui.text}"${doneFade ? ` fill-opacity="0.75"` : ''}>${esc(title)}</text>`,
      `<text x="${n.x + 10}" y="${n.y + 44}" font-family="${FONT}" font-size="11" font-weight="${t.status === 'doing' ? 600 : 400}" fill="${stColor}"${doneFade ? ` fill-opacity="0.75"` : ''}>${esc(fit(statusLine, 11, 78))}</text>`,
      `<text x="${n.x + n.w - 10}" y="${n.y + 44}" text-anchor="end" font-family="${FONT}" font-size="11" font-weight="600" fill="${p[4]}"${doneFade ? ` fill-opacity="0.6"` : ''}>${esc(fit(subLine, 11, 52))}</text>`,
    ];
    // the ready pill on a card that can start, the flag on a milestone, the owner badge (mock's card details)
    if (isReady(t)) {
      const label = say('common.ready');
      const w = Math.ceil(widthOf(label, 10.5)) + 14;
      card.push(`<rect x="${n.x + n.w - w - 6}" y="${n.y - 9}" width="${w}" height="17" rx="8.5" fill="${ui.accent}"/>`);
      card.push(`<text x="${n.x + n.w - w / 2 - 6}" y="${n.y + 3}" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="600" fill="${ui.onAccent}">${esc(label)}</text>`);
    }
    if (t.milestone) {
      card.push(`<path d="M${n.x + n.w - 16},${n.y + 10} v11 M${n.x + n.w - 16},${n.y + 10} l7,2.5 l-7,2.5" fill="none" stroke="${p[3]}" stroke-width="1.6" stroke-linejoin="round"/>`);
    }
    if (t.owner === 'me' || t.owner === 'external' || t.owner === 'outsource') {
      const badge = t.owner === 'me' ? say('common.me') : say('common.external');
      card.push(`<circle cx="${n.x + n.w - 14}" cy="${n.y + 17}" r="9" fill="${ui.raised}" stroke="${ui.border}"/>`);
      card.push(`<text x="${n.x + n.w - 14}" y="${n.y + 20.5}" text-anchor="middle" font-family="${FONT}" font-size="9" font-weight="600" fill="${ui.muted}">${esc(fit(badge, 9, 15))}</text>`);
    }
    body.push(`<g data-id="${esc(id)}">${card.join('')}</g>`);
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="${FONT}">` +
    `<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="${ui.bg}"/>` +
    body.join('') +
    `</svg>`
  );
}
