/**
 * Unsent messages belong to this installation. The main process supplies a directory
 * under userData and the same seal/unseal functions it uses for other private state.
 * No project path or conversation title is used as a filename.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_PROJECT_BYTES = 4 * 1024 * 1024;
const MAX_DRAFTS = 256;
const MAX_CACHED_PROJECTS = 8;
const validId = (id) => typeof id === 'string' && id.length <= 256 && id.trim().length > 0;
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const items = (value) => Array.isArray(value) ? value.filter(record) : [];

// Pills in the composer have markers in text. Leftover lookup tables alone don't make a draft.
function normalize(data) {
  const quotes = items(data.quotes);
  if (!data.text.trim() && !quotes.length) return null;
  return {
    text: data.text,
    quotes,
    references: items(data.references),
    attachments: items(data.attachments),
  };
}

// Keep a detached copy of each row. Typing serializes only the changing conversation.
function update(project, id, data) {
  const before = project.rows.get(id);
  const after = data ? JSON.stringify({ id, data }) : undefined;
  if (before === after) return true;
  const size = project.size - Buffer.byteLength(before ?? '') + Buffer.byteLength(after ?? '');
  if (size > MAX_PROJECT_BYTES || (!before && project.rows.size >= MAX_DRAFTS)) return false;
  if (after) project.rows.set(id, after);
  else project.rows.delete(id);
  project.size = size;
  project.dirty = true;
  return true;
}

const last = (project) => project.rows.has(project.selected) ? project.selected : null;

export function createChatDrafts(directory, {
  seal = (text) => Buffer.from(text),
  unseal = (bytes) => bytes.toString(),
  onError = () => {},
} = {}) {
  const cache = new Map();
  let timer;
  let deadline;

  function load(path, projectId) {
    const project = { projectId, selected: null, rows: new Map(), size: 0, dirty: false };
    try {
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info) return project;
      if (!info.isFile() || info.size > MAX_PROJECT_BYTES * 2) throw new Error();
      const saved = JSON.parse(unseal(readFileSync(path)));
      if ((saved.version !== undefined && saved.version !== 1) || !Array.isArray(saved.drafts)) throw new Error();
      for (const row of saved.drafts) {
        if (!validId(row?.id) || typeof row.data?.text !== 'string') continue;
        if (!update(project, row.id, normalize(row.data))) throw new Error();
      }
      project.selected = project.rows.has(saved.last) ? saved.last : null;
      project.dirty = false;
      return project;
    } catch {
      // A temporarily locked keychain or a newer file format must not lose existing drafts.
      onError('unreadable', projectId);
      return null;
    }
  }

  function save(path, project) {
    if (!project.dirty) return true;
    const tmp = path + '.' + randomUUID() + '.tmp';
    try {
      if (!project.rows.size) rmSync(path, { force: true });
      else {
        const json = `{"version":1,"last":${JSON.stringify(last(project))},"drafts":[${[...project.rows.values()].join(',')}]}`;
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(tmp, seal(json), { flag: 'wx', mode: 0o600, flush: true });
        renameSync(tmp, path);
      }
      project.dirty = false;
      return true;
    } catch {
      try { rmSync(tmp, { force: true }); } catch { /* best effort */ }
      onError('write-failed', project.projectId);
      return false;
    }
  }

  function get(projectId, remember = true) {
    if (typeof projectId !== 'string' || !projectId) return null;
    const path = join(directory, createHash('sha256').update(projectId).digest('hex') + '.drafts');
    const project = cache.get(path) ?? load(path, projectId);
    if (!project || !remember) return project;
    cache.delete(path);
    if (cache.size >= MAX_CACHED_PROJECTS) {
      // A failed save keeps that project's changes in memory. Try another eviction.
      for (const [oldPath, old] of cache) {
        if (!save(oldPath, old)) continue;
        cache.delete(oldPath);
        break;
      }
      if (cache.size >= MAX_CACHED_PROJECTS) return null;
    }
    cache.set(path, project);
    return project;
  }

  function flush() {
    clearTimeout(timer);
    clearTimeout(deadline);
    timer = undefined;
    deadline = undefined;
    let ok = true;
    for (const [path, project] of cache) if (!save(path, project)) ok = false;
    return ok;
  }

  // Coalesce rapid edits, with a bounded delay even while typing continuously.
  function schedule(project) {
    if (!project.dirty) return true;
    clearTimeout(timer);
    timer = setTimeout(flush, 350);
    timer.unref?.();
    if (!deadline) {
      deadline = setTimeout(flush, 2000);
      deadline.unref?.();
    }
    return true;
  }

  return {
    read(projectId) {
      const project = get(projectId);
      if (!project) return { last: null, drafts: [], failed: true };
      return { last: last(project), drafts: [...project.rows.values()].map((row) => JSON.parse(row)) };
    },
    // Rendering the sidebar should neither expose unsent contents nor evict active editors.
    list(projectId) {
      const project = get(projectId, false);
      return project ? { last: last(project), ids: [...project.rows.keys()] } : { last: null, ids: [] };
    },
    write(projectId, id, data) {
      if (!validId(id) || (data !== null && typeof data?.text !== 'string')) return false;
      const project = get(projectId);
      if (!project) return false;
      try {
        if (!update(project, id, data && normalize(data))) {
          onError('too-large', projectId);
          return false;
        }
      } catch {
        onError('invalid', projectId);
        return false;
      }
      return schedule(project);
    },
    select(projectId, id) {
      if (id !== null && !validId(id)) return false;
      const project = get(projectId);
      if (!project) return false;
      const previous = last(project);
      project.selected = id;
      if (last(project) !== previous) project.dirty = true;
      return schedule(project);
    },
    flush,
  };
}
