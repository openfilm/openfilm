// @ts-check
/**
 * The plan out of the project, as a file: a web page that opens anywhere (click a card for its prompt), a Markdown
 * table with a section per task, an SVG of the board, or the JSON — the Node wrapper the `export` action runs. The
 * renders are the plugin's own pure modules (markdown.mjs, render-html.mjs, render-svg.mjs); the words come from
 * the plugin's English i18n, so an export reads the person's task types even outside Studio.
 */
import { dirname, resolve, sep } from 'node:path';
import { writeAtomic } from 'openfilm/plugin-server';
import { planOf, readFile, stringify } from './plan-core.mjs';

/** Where this plugin sits (its i18n read beside it). */
const HERE = new URL('.', import.meta.url);

/**
 * The plugin's words for an export: its English i18n when it is there (the merged `i18n/en.json`), else the key's
 * last part, `{n}` filled either way.
 * @returns {Promise<(key: string, vars?: Record<string, string | number>) => string>}
 */
async function wordsOf() {
  /** @type {Record<string, string> | null} */
  let table = null;
  try { table = /** @type {Record<string, string>} */ ((await import(new URL('./i18n/en.json', HERE).href)).default); } catch { /* none yet */ }
  const lookup = (/** @type {string} */ key) => {
    if (table) {
      const path = key.startsWith('plugin.plan.') ? key.slice('plugin.plan.'.length) : key;
      const found = path.split('.').reduce((/** @type {any} */ at, part) => (at && typeof at === 'object' ? at[part] : undefined), table);
      if (typeof found === 'string') return found;
    }
    return key.split('.').pop() ?? key;
  };
  return (key, vars) => {
    let said = lookup(key);
    for (const [n, v] of Object.entries(vars ?? {})) said = said.replaceAll(`{${n}}`, String(v));
    return said;
  };
}

/**
 * The plan exported: `text` (and `path`, `bytes` when written to a file). `plan`: which plan, by its id or title;
 * `format`: html (the default), md, svg or json; `out`: a file to write, relative to the folder; `prompts`: whether
 * the prompts go in (the default: yes).
 * @param {string} root
 * @param {{ plan?: string, format?: string, out?: string, prompts?: boolean, theme?: 'light' | 'dark' }} [o]
 * @returns {Promise<{ ok: boolean, text?: string, path?: string, bytes?: number, lines?: string[], planId?: string }>}
 */
export async function runExport(root, o = {}) {
  const file = await readFile(root);
  if (!file) return { ok: false, lines: ['no plan here yet: nothing to export. Make one on the Plan workbench, or `openfilm plan import` a Markdown list.'] };
  const plan = planOf(file, o.plan);
  if (!plan) return { ok: false, lines: [`no plan ${JSON.stringify(o.plan ?? '')} in this file; it has ${file.plans.map((p) => p.id).join(', ') || 'none'}`] };
  const format = typeof o.format === 'string' && o.format ? o.format.toLowerCase() : 'html';
  if (!['html', 'md', 'svg', 'json'].includes(format)) return { ok: false, lines: [`export: format is html, md, svg or json (got ${format})`] };
  const prompts = o.prompts !== false;
  const words = await wordsOf();
  const theme = o.theme === 'dark' ? 'dark' : 'light';

  /** @type {string} */
  let text;
  /** @type {string | undefined} */
  let mermaid;
  if (format === 'json') {
    text = stringify(file);
  } else if (format === 'md') {
    const md = await import('./markdown.mjs');
    const made = md.toMarkdown(file, plan, { words, prompts });
    text = made.md;
    mermaid = made.mermaid;
  } else {
    let layout;
    try { layout = (await import('./layout.mjs')).layout; } catch { layout = undefined; }
    if (typeof layout !== 'function') {
      return { ok: false, lines: ['export: the board\'s layout module (layout.mjs) is not here yet, so there is nothing to draw; take md or json'] };
    }
    const laid = layout(plan, { collapsed: false });
    if (format === 'svg') text = (await import('./render-svg.mjs')).renderSvg(file, plan, { layout: laid, theme, words });
    else text = (await import('./render-html.mjs')).renderHtml(file, plan, { layout: laid, words, theme });
  }

  const home = resolve(root);
  if (typeof o.out === 'string' && o.out.trim()) {
    const wanted = o.out.trim();
    const at = resolve(home, ...wanted.split('/'));
    if (!at.startsWith(home + sep) && at !== home) return { ok: false, lines: [`export: out is a file in the folder (got ${wanted})`] };
    await mkdir2(dirname(at));
    await writeAtomic(at, text);
    return { ok: true, path: wanted, bytes: Buffer.byteLength(text), text, planId: plan.id };
  }
  return { ok: true, text, mermaid, planId: plan.id };
}

/** The folder of `at` made. @param {string} at */
async function mkdir2(at) {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(at, { recursive: true });
}

/** Where an export lands when the person named none: beside the plan file. @param {string} format */
export const defaultName = (format) => `plan.${format === 'md' ? 'md' : format}`;
