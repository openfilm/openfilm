// @ts-check
/**
 * The plan as Markdown, and Markdown as a plan: the export is the table (id / task / type /
 * status / upstream / owner), a section per task (its acceptance list and its ```prompt block) and a Mermaid
 * `flowchart LR` with the same ids; the import reads the same shape back, matching rows to tasks by their number
 * (`externalRef`, else the task id) and then by title. The numbers never change on the way through: a row without one
 * gets the task's id written back as `externalRef` by the caller, so the next import finds the same task again.
 *
 * Statuses and types are words in the person's language, so this module reads the plugin's i18n dictionaries
 * (zh-CN and en) to map both directions (the zh-CN and the English word for done both map to `done`, a type's
 * two-character abbreviation maps to its `cat.sub` key) and accepts the bare keys (`edit`, `plan.write`) too. A
 * prompt that holds a fence of its own goes out in a longer one (four backticks), and the reader takes fences of
 * any length, so nothing is cut off on the way back. An unknown status is an error, never guessed — the row
 * survives with its raw status, and the import dialog asks what to do about it.
 *
 * Pure and browser-safe: the dictionaries are plain JSON, read the way both Node (26) and Vite do.
 */

/** A row as `parseMarkdown` read it back, before `diffImport` lays it against the board. @typedef {{ ref?: string, title: string, cat?: string, sub?: string, status: string, deps: string[], owner?: import('./src/lib/types').Owner, prompt?: string, acceptance?: string[] }} ParsedTask */
/** One Markdown document read back. @typedef {{ plan: { title?: string, tasks: ParsedTask[] }, errors: string[] }} ParsedDoc */
import dictZh from './i18n/zh-CN.json' with { type: 'json' };
import dictEn from './i18n/en.json' with { type: 'json' };

/** The five statuses (lib/cats.ts STATUSES). */
const STATUS_KEYS = ['todo', 'doing', 'done', 'stuck', 'review'];

/** status word → key, from both dictionaries (zh-CN and en), keys lowercase for matching. */
const STATUS_BY_WORD = new Map();
for (const base of [dictZh, dictEn]) {
  const table = /** @type {Record<string, unknown>} */ (base.status);
  for (const key of STATUS_KEYS) {
    const word = table[key];
    if (typeof word === 'string') STATUS_BY_WORD.set(word.trim().toLowerCase(), key);
  }
}

/** Common spellings an outside tool writes. @type {Record<string, import('./src/lib/types').Status>} */
const STATUS_SYNONYMS = {
  pending: 'todo', 'not started': 'todo', unplanned: 'todo', open: 'todo', todo: 'todo',
  'in progress': 'doing', 'in-progress': 'doing', inprogress: 'doing', ongoing: 'doing', doing: 'doing', wip: 'doing',
  complete: 'done', completed: 'done', finished: 'done', done: 'done',
  blocked: 'stuck', stuck: 'stuck', failed: 'stuck',
  review: 'review', 'for review': 'review', 'in review': 'review', 'under review': 'review', 'needs review': 'review',
};

/** type word → key, both dictionaries: `cat.<key>` names and `sub.<cat>.<sub>` abbreviations. */
const CAT_BY_WORD = new Map();
const SUB_BY_WORD = new Map();
for (const base of [dictZh, dictEn]) {
  for (const [cat, word] of Object.entries(/** @type {Record<string, string>} */ (base.cat))) CAT_BY_WORD.set(String(word).trim().toLowerCase(), cat);
  for (const [cat, subs] of Object.entries(/** @type {Record<string, Record<string, string>>} */ (base.sub))) {
    for (const [sub, word] of Object.entries(subs)) SUB_BY_WORD.set(String(word).trim().toLowerCase(), `${cat}.${sub}`);
  }
}

/**
 * A status from a table cell: the key, or null when it is not known (an error, never guessed).
 * @param {string} raw
 * @returns {import('./src/lib/types').Status | null}
 */
const statusOf = (raw) => {
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (STATUS_KEYS.includes(s)) return /** @type {import('./src/lib/types').Status} */ (s);
  return (STATUS_BY_WORD.get(s) ?? STATUS_SYNONYMS[s] ?? null) || null;
};

/** The eight category keys, straight from the dictionary's `cat` table. */
const CAT_KEYS = new Set(Object.keys(/** @type {Record<string, string>} */ (dictZh.cat)));

/**
 * A type from a table cell: the word in either language (a type's name, or its two-character abbreviation), a bare
 * key (`edit`), or a dotted key (`plan.write`).
 * @param {string} raw
 * @returns {{ cat: string, sub?: string } | null}
 */
const typeOf = (raw) => {
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (CAT_KEYS.has(s)) return { cat: s };
  if (/^[a-z]+\.[a-z]+$/.test(s)) {
    const [cat, sub] = s.split('.');
    if (CAT_KEYS.has(cat)) return { cat, sub };
  }
  if (CAT_BY_WORD.has(s)) return { cat: /** @type {string} */ (CAT_BY_WORD.get(s)) };
  const dotted = SUB_BY_WORD.get(s);
  if (dotted) { const [cat, sub] = dotted.split('.'); return { cat, sub }; }
  return null;
};

/** A cell's refs: split on commas, slashes, full-width CJK punctuation (escapes keep the source ASCII) and spaces; the dash placeholders dropped. @param {string} raw */
const refsOf = (raw) =>
  String(raw).split(/[,\uFF0C\u3001/;\uFF1B|\s]+/).map((s) => s.trim()).filter((s) => s && !/^[—–\-]+$/.test(s));

/** One table line's cells, escaped pipes respected. @param {string} line */
const cellsOf = (line) =>
  line.trim().replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|').trim());

/** The table's separator row (`| --- | --- |`). @param {string[]} cells */
const isSeparator = (cells) => cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));

/** An owner from a table cell: the word in either language (the dictionary's `common.me`, its `md.owner.*`, or the bare English key) or a bare key; undefined when nothing answers. @param {string} raw */
const ownerOf = (raw) => {
  const s = String(raw).trim().toLowerCase();
  if (!s) return undefined;
  const me = [String(dictZh.common.me), String(dictEn.common.me), 'me'];
  const agent = [String(dictZh.md.owner.agent), String(dictEn.md.owner.agent), 'agent'];
  const external = [String(dictZh.md.owner.external), String(dictEn.md.owner.external), 'external'];
  const outsource = [String(dictZh.md.owner.outsource), String(dictEn.md.owner.outsource), 'outsource'];
  if (me.some((w) => w.trim().toLowerCase() === s)) return 'me';
  if (agent.some((w) => w.trim().toLowerCase() === s)) return 'agent';
  if (external.some((w) => w.trim().toLowerCase() === s)) return 'external';
  if (outsource.some((w) => w.trim().toLowerCase() === s)) return 'outsource';
  return undefined;
};

/** A cell that survives a Markdown table. @param {string} s */
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();

/** An owner's label; an ownerless task leaves the cell empty, so the import reads no owner back in. @param {import('./src/lib/types').Task} t @param {(key: string, vars?: Record<string, string | number>) => string} words */
const ownerLabel = (t, words) => {
  switch (t.owner) {
    case 'me': return words('common.me');
    case 'agent': return t.ownerName || words('md.owner.agent');
    case 'external': return t.ownerName || words('md.owner.external');
    case 'outsource': return t.ownerName || words('md.owner.outsource');
    default: return t.ownerName ?? '';
  }
};

/**
 * The plan as Markdown. `md` is the whole document (table, a section per task, and the Mermaid block at the end);
 * `mermaid` is the flowchart alone, without its fence, for the export that wants it on its own.
 * @param {import('./src/lib/types').PlanFile} _file accepted for signature symmetry; the plan carries all of it
 * @param {import('./src/lib/types').Plan} plan
 * @param {{ words?: (key: string, vars?: Record<string, string | number>) => string, prompts?: boolean }} [opts] `words` required in fact; the parameter stays optional so a caller's mistake throws this module's own clear error
 * @returns {{ md: string, mermaid: string }}
 */
export function toMarkdown(_file, plan, { words, prompts = true } = {}) {
  if (!words) throw new Error('toMarkdown needs words for the labels');
  /** @param {import('./src/lib/types').Task} t */
  const refOf = (t) => t.externalRef ?? t.id;
  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  /** @param {string} key */
  const label = (key) => words(key);
  const rows = [
    `| ${label('md.header.id')} | ${label('md.header.task')} | ${label('md.header.type')} | ${label('md.header.status')} | ${label('md.header.upstream')} | ${label('md.header.owner')} |`,
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const t of plan.tasks) {
    const type = t.sub ? label(`sub.${t.cat}.${t.sub}`) : label(`cat.${t.cat}`);
    const upstream = t.deps.map((d) => (byId.get(d) ? refOf(/** @type {import('./src/lib/types').Task} */ (byId.get(d))) : d)).join(', ');
    rows.push(
      `| ${cell(refOf(t))} | ${cell(t.title)} | ${cell(type)} | ${cell(label(`status.${t.status}`))} | ${cell(upstream || '—')} | ${cell(ownerLabel(t, words))} |`,
    );
  }
  const blocks = [rows.join('\n')];
  for (const t of plan.tasks) {
    const lines = [`## ${cell(refOf(t))} ${cell(t.title)}`];
    if ((t.acceptance ?? []).length) {
      lines.push(`${label('md.acceptance')}:`);
      for (const a of t.acceptance ?? []) lines.push(`- [${a.passed === true ? 'x' : ' '}] ${a.text}`);
    }
    /* a prompt that holds a fence of its own goes out in a longer fence (CommonMark: the longer one closes last) */
    if (prompts && t.prompt) {
      const fence = t.prompt.includes('```') ? '````' : '```';
      lines.push(`${fence}prompt`, t.prompt, fence);
    }
    blocks.push(lines.join('\n'));
  }
  const drawn = new Set();
  const mermaidLines = ['flowchart LR'];
  for (const t of plan.tasks) {
    for (const d of t.deps) {
      const from = byId.get(d);
      if (!from) continue;
      const key = `${refOf(from)}>${refOf(t)}`;
      if (drawn.has(key)) continue;
      drawn.add(key);
      mermaidLines.push(`  ${cell(refOf(from))} --> ${cell(refOf(t))}`);
    }
  }
  const mermaid = mermaidLines.join('\n');
  const md = blocks.join('\n\n') + '\n\n```mermaid\n' + mermaid + '\n```\n';
  return { md, mermaid };
}

/**
 * A Markdown document read back: the table's rows as tasks, the sections' acceptance lists and prompt blocks attached
 * by their number (else by their title). Unknown statuses and types come back as errors; the row keeps the raw word.
 * @param {string} text
 * @returns {ParsedDoc}
 */
export function parseMarkdown(text) {
  const errors = [];
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  /** @type {string | undefined} */
  let title;
  /** @type {{ ref: string, title: string, type: string, status: string, upstream: string, owner: string }[]} */
  const rows = [];
  /** @type {Map<string, { ref?: string, title?: string, prompt?: string, acceptance: { text: string, checked: boolean | null }[] }>} */
  const sections = new Map();
  /** @type {{ ref?: string, title?: string, prompt?: string, acceptance: { text: string, checked: boolean | null }[] } | null} */
  let current = null;
  let inFence = false;
  let fenceLen = 0;
  let fencePrompt = false;
  /** @type {string[]} */
  let fenceBuf = [];
  let tableSeen = false;
  for (const line of lines) {
    const fence = /^(\s*)(`{3,})(.*)$/.exec(line);
    if (!inFence && fence) {
      inFence = true;
      fenceLen = fence[2]?.length ?? 3;
      const lang = fence[3]?.trim().toLowerCase() ?? '';
      fencePrompt = lang === 'prompt' && !!current;
      fenceBuf = [];
      continue;
    }
    if (inFence) {
      /* a fence closes on a line of backticks at least as long as it opened with, and nothing else on the line */
      const close = /^(`{3,})\s*$/.exec(line.trim());
      if (close && (close[1]?.length ?? 0) >= fenceLen) {
        inFence = false;
        if (fencePrompt && current) current.prompt = fenceBuf.join('\n').trim();
        fencePrompt = false;
        continue;
      }
      if (fencePrompt) fenceBuf.push(line);
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const cells = cellsOf(line);
      if (isSeparator(cells)) continue;
      if (!tableSeen) { tableSeen = true; continue; } // the header row: the columns' order is fixed, the words are not read
      if (!cells.some(Boolean)) continue;
      const c = (/** @type {number} */ n) => cells[n] ?? '';
      rows.push({ ref: c(0), title: c(1), type: c(2), status: c(3), upstream: c(4), owner: c(5) });
      continue;
    }
    const head = /^(\#{1,6})\s+(.*)$/.exec(line);
    if (head) {
      const level = head[1]?.length ?? 0;
      const text = head[2]?.trim() ?? '';
      if (level === 1) { if (!title) title = text; continue; }
      if (level === 2) {
        const m = /^(\S+)\s+(.+)$/.exec(text);
        current = m && !/^[—–\-]+$/.test(m[1]) && !m[2].startsWith('|')
          ? { ref: m[1], title: m[2], acceptance: [] }
          : { title: text, acceptance: [] };
        sections.set(current.ref ?? `#${sections.size}`, current);
        continue;
      }
      continue;
    }
    const box = /^\s*-\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    if (box) { (current ??= { acceptance: [] }).acceptance.push({ text: box[2]?.trim() ?? '', checked: box[1]?.toLowerCase() === 'x' }); continue; }
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && current) { current.acceptance.push({ text: item[1]?.trim() ?? '', checked: null }); continue; }
  }

  /** @type {Map<string, ParsedTask>} */
  const byRef = new Map();
  /** @type {Map<string, ParsedTask>} */
  const byTitle = new Map();
  /** @param {{ ref: string, title: string, type: string, status: string, upstream: string, owner: string }} row @returns {ParsedTask} */
  const buildTask = (row) => {
    const status = statusOf(row.status);
    if (!status && row.status) errors.push(`unknown status: "${row.status}" (${row.ref || row.title})`);
    else if (!status && !row.title) errors.push('a row without a status or a title');
    const type = typeOf(row.type);
    if (!type && row.type) errors.push(`unknown type: "${row.type}" (${row.ref || row.title})`);
    return {
      ref: row.ref || undefined,
      title: row.title,
      cat: type?.cat,
      sub: type?.sub,
      status: status ?? row.status,
      deps: refsOf(row.upstream),
      owner: ownerOf(row.owner),
      prompt: undefined,
      acceptance: undefined,
    };
  };
  const tasks = rows.map(buildTask);
  for (const t of tasks) {
    if (t.ref) byRef.set(t.ref, t);
    byTitle.set(t.title.trim(), t);
  }
  // the sections' prose and prompts attach by number, else by title
  for (const [key, section] of sections) {
    const task = (section.ref ? byRef.get(section.ref) : undefined) ?? byTitle.get((section.title ?? '').trim());
    if (!task) {
      errors.push(`a section without a row in the table: ${key}`);
      continue;
    }
    if (section.title) task.title = section.title;
    if (section.prompt) task.prompt = section.prompt;
    if (section.acceptance.length) task.acceptance = section.acceptance.map((a) => a.text);
  }
  return { plan: { ...(title ? { title } : {}), tasks }, errors };
}

/**
 * Acceptance lines as items a task keeps (unchecked; a person checks them).
 * @param {string[]} texts
 * @returns {import('./src/lib/types').AcceptanceItem[]}
 */
export const acceptanceOf = (texts) =>
  texts.map((text, n) => ({ id: `a${n + 1}`, text, by: /** @type {const} */ ('person'), passed: null }));

/**
 * A row's deps resolved against the board: the id each ref names (by `externalRef`, task id, then title), and the refs
 * nothing answers for (the caller drops them; `openfilm plan check` would flag them).
 * @param {string[]} refs
 * @param {import('./src/lib/types').Plan} plan
 * @returns {{ ids: string[], unresolved: string[] }}
 */
export function resolveDeps(refs, plan) {
  /** @type {Map<string, string>} */
  const byRef = new Map();
  /** @type {Map<string, string>} */
  const byTitle = new Map();
  for (const t of plan.tasks) {
    byRef.set(t.id, t.id);
    if (t.externalRef) byRef.set(t.externalRef, t.id);
    byTitle.set(t.title.trim(), t.id);
  }
  /** @type {string[]} */
  const ids = [];
  /** @type {string[]} */
  const unresolved = [];
  for (const ref of refs) {
    const id = byRef.get(ref) ?? byTitle.get(ref.trim());
    if (id && !ids.includes(id)) ids.push(id);
    else if (!id) unresolved.push(ref);
  }
  return { ids, unresolved };
}

/**
 * The import diff, three-way in effect: a row the board has no answer for is `new`; one that matches and
 * differs only in what the Markdown owns (title, type, owner, prompt, acceptance) is `update`, with `task` holding the
 * board task as the import would leave it; a status difference is `conflict` — the board and the file each moved since
 * the last sync, and the person decides, never the importer. Everything equal is `same`.
 * @param {ParsedDoc} parsed `parseMarkdown`'s answer
 * @param {import('./src/lib/types').Plan} plan the board's plan
 * @returns {{ kind: 'new' | 'update' | 'same' | 'conflict', ref: string, task?: import('./src/lib/types').Task, incoming: unknown, reasons?: string[] }[]}
 */
export function diffImport(parsed, plan) {
  /** @type {Map<string, import('./src/lib/types').Task>} */
  const boardByRef = new Map();
  /** @type {Map<string, import('./src/lib/types').Task>} */
  const boardByTitle = new Map();
  for (const t of plan.tasks) {
    boardByRef.set(t.id, t);
    if (t.externalRef) boardByRef.set(t.externalRef, t);
    boardByTitle.set(t.title.trim(), t);
  }
  /** @param {import('./src/lib/types').Task} t */
  const depsAsRefs = (t) =>
    t.deps.map((d) => plan.tasks.find((x) => x.id === d)?.externalRef ?? d).slice().sort();
  /** @type {{ kind: 'new' | 'update' | 'same' | 'conflict', ref: string, task?: import('./src/lib/types').Task, incoming: unknown, reasons?: string[] }[]} */
  const out = [];
  for (const inc of parsed.plan.tasks) {
    const task = (inc.ref ? boardByRef.get(inc.ref) : undefined) ?? boardByTitle.get(inc.title.trim());
    const ref = inc.ref ?? '';
    if (!task) {
      const deps = resolveDeps(inc.deps, plan).ids;
      out.push({
        kind: 'new',
        ref,
        incoming: inc,
        task: {
          id: '',
          title: inc.title || ref || '(no title)',
          cat: /** @type {import('./src/lib/types').CategoryKey} */ (inc.cat ?? 'plan'),
          sub: inc.sub ?? 'write',
          stage: 0,
          status: /** @type {import('./src/lib/types').Status} */ (STATUS_KEYS.includes(inc.status) ? inc.status : 'todo'),
          deps,
          owner: inc.owner ?? 'agent',
          ...(inc.prompt ? { prompt: inc.prompt } : {}),
          ...(inc.acceptance?.length ? { acceptance: acceptanceOf(inc.acceptance) } : {}),
          ...(inc.ref ? { externalRef: inc.ref } : {}),
        },
      });
      continue;
    }
    const reasons = [];
    const known = STATUS_KEYS.includes(inc.status);
    if (!known) reasons.push(`unknown status: "${inc.status}"`);
    else if (inc.status !== task.status) reasons.push(`status: ${task.status} on the board, ${inc.status} in the file`);
    if (!known || reasons.length) {
      out.push({ kind: 'conflict', ref, incoming: inc, reasons });
      continue;
    }
    const fields = [];
    if (inc.title.trim() && inc.title.trim() !== task.title) fields.push('title');
    if (inc.cat && inc.cat !== task.cat) fields.push('cat');
    if (inc.sub && inc.sub !== task.sub) fields.push('sub');
    if (inc.owner && inc.owner !== task.owner) fields.push('owner');
    if (inc.prompt != null && inc.prompt !== (task.prompt ?? '')) fields.push('prompt');
    if (inc.acceptance?.length && inc.acceptance.join('\n') !== (task.acceptance ?? []).map((a) => a.text).join('\n')) fields.push('acceptance');
    if (inc.deps.length && JSON.stringify(inc.deps.slice().sort()) !== JSON.stringify(depsAsRefs(task))) fields.push('deps');
    if (!fields.length) {
      out.push({ kind: 'same', ref, incoming: inc });
      continue;
    }
    out.push({
      kind: 'update',
      ref,
      incoming: inc,
      reasons: fields,
      task: {
        ...task,
        title: inc.title.trim() || task.title,
        ...(inc.cat ? { cat: /** @type {import('./src/lib/types').CategoryKey} */ (inc.cat) } : {}),
        ...(inc.sub ? { sub: inc.sub } : {}),
        ...(inc.owner ? { owner: inc.owner } : {}),
        ...(inc.prompt != null && inc.prompt !== task.prompt ? { prompt: inc.prompt } : {}),
        ...(inc.acceptance?.length ? { acceptance: acceptanceOf(inc.acceptance) } : {}),
      },
    });
  }
  return out;
}
