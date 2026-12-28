// Saved Godot 4 text files only. No engine, project scripts, imports or expression evaluation.
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { localPath, readText } from 'openfilm/project-tools';

function inside(root, file) {
  const part = relative(root, file);
  if (!part || part === '..' || part.startsWith('..' + sep) || isAbsolute(part)) {
    throw new Error('Expected a path inside the Godot project.');
  }
  return part.split(sep).join('/');
}

function target(root, value, base = root) {
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value)) throw new Error('Invalid Godot file path.');
  let path = value.replaceAll('\\', '/');
  if (path.startsWith('res://')) {
    base = root;
    path = path.slice(6);
    if (path.startsWith('/') || path.includes(':')) throw new Error('Invalid res:// path.');
  }
  if (isAbsolute(path)) localPath(path);
  else if (path.includes(':')) throw new Error('Expected a local Godot resource path.');
  const file = localPath(resolve(base, path));
  const rel = inside(root, file);
  if (rel.includes(':') || rel.split('/').some(p => /[. ]$/.test(p))) throw new Error('Invalid Godot resource path.');
  return { file, path: 'res://' + rel };
}

// Refuse links and junctions before descending, even for missing references.
async function regular(root, file) {
  let path = root;
  const parts = inside(root, file).split('/');
  for (const [index, part] of parts.entries()) {
    path = join(path, part);
    let info;
    try { info = await lstat(path); } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
      throw error;
    }
    if (info.isSymbolicLink()) throw new Error('Godot project files must not use symbolic links or junctions.');
    // Windows accepts different drive and parent-directory casing in absolute paths.
    if (index === parts.length - 1 ? !info.isFile() : !info.isDirectory()) return false;
  }
  inside(root, localPath(await realpath(file)));
  return true;
}

// Delimit only top-level assignments. Dictionaries, packed arrays and strings can
// span lines and contain comments, brackets and text resembling a node header.
function* statements(text) {
  if (text.includes('\0')) throw new Error('Expected a Godot text file.');
  const stack = [], pairs = { '[': ']', '(': ')', '{': '}' };
  let quoted = false, start = 0, head = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ';' || c === '#') {
      head += text.slice(start, i);
      const end = text.indexOf('\n', i);
      start = end < 0 ? text.length : end;
      i = start - 1;
    } else if (pairs[c]) {
      if (stack.length >= 128) throw new Error('Godot value nested too deeply.');
      stack.push(pairs[c]);
    } else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) throw new Error('Unbalanced Godot value.');
    } else if (!stack.length && c === '\n') {
      const line = (head + text.slice(start, i)).trim();
      if (line) yield line;
      start = i + 1;
      head = '';
    }
  }
  if (quoted || stack.length) throw new Error('Incomplete Godot text file.');
  const last = (head + text.slice(start)).trim();
  if (last) yield last;
}

function string(raw) {
  if (raw == null) return null;
  const value = raw.replace(/^&"/, '"');
  if (!value.startsWith('"')) return value;
  try { return JSON.parse(value); } catch {
    // Godot also permits C escapes and six-digit Unicode escapes.
    return value.slice(1, -1).replace(/\\(U[0-9a-fA-F]{6}|u[0-9a-fA-F]{4}|.)/g, (_, s) =>
      s.length > 1 ? String.fromCodePoint(parseInt(s.slice(1), 16)) :
        ({ n: '\n', r: '\r', t: '\t', b: '\b', v: '\v', f: '\f', a: '\x07' })[s] ?? s);
  }
}

function* sections(text) {
  let section = { kind: '', attrs: {}, fields: new Map() };
  let entries = 0;
  for (const line of statements(text)) {
    if (++entries > 100_000) throw new Error('Too many Godot entries.');
    if (line.startsWith('[')) {
      yield section;
      if (line.length > 65536) throw new Error('Godot section header too large.');
      const match = /^\[([^\s\]]+)(?:\s+([\s\S]*))?\]$/.exec(line);
      if (!match) throw new Error('Invalid Godot section header.');
      const attrs = Object.create(null);
      // Skip quoted strings in unneeded attributes such as node groups.
      for (const [, key, value] of (match[2] ?? '').matchAll(/"(?:\\.|[^"\\])*"|\b(\w+)\s*=\s*("(?:\\.|[^"\\])*"|(?:Ext|Sub)Resource\(\s*"[^"]*"\s*\)|[^\s"]+)/g)) {
        if (key) attrs[key] = string(value);
      }
      section = { kind: match[1], attrs, fields: new Map() };
    } else {
      const i = line.indexOf('=');
      if (i < 1) throw new Error('Invalid Godot property.');
      section.fields.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
    }
  }
  yield section;
}

// UID references survive a rename. Look only at bounded file prefixes, never
// walk links or the editor's hidden import/cache folders, and reject ambiguity.
async function uidIndex(root, warnings) {
  const ids = new Map(), dirs = [root];
  let entries = 0, files = 0;
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir !== root) {
      const ignore = await lstat(join(dir, '.gdignore')).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (ignore) continue;
    }
    for await (const entry of await opendir(dir)) {
      if (++entries > 20_000 || files >= 4096) {
        warnings.push('UID scan limit reached. Specify a scene path.');
        return new Map();
      }
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const file = join(dir, entry.name);
      if (entry.isDirectory()) { dirs.push(file); continue; }
      if (!entry.isFile() || !/\.(tscn|tres|uid|import)$/i.test(file)) continue;
      files++;
      const fd = await open(file, 'r');
      let head;
      try {
        const data = Buffer.alloc(4096);
        const { bytesRead } = await fd.read(data, 0, data.length, 0);
        head = data.toString('utf8', 0, bytesRead).trimStart();
      } finally { await fd.close(); }
      const sidecar = /\.(uid|import)$/i.test(file);
      const uid = sidecar ? /^(?:uid\s*=\s*")?(uid:\/\/[a-z0-9]+)"?\s*$/mi.exec(head)?.[1]
        : /^(?:[;#][^\n]*\n\s*)*\[gd_(?:scene|resource)\s+[^\]]*?\buid\s*=\s*"(uid:\/\/[a-z0-9]+)"/i.exec(head)?.[1];
      if (!uid) continue;
      const source = sidecar ? file.replace(/\.(uid|import)$/i, '') : file;
      // A leftover sidecar cannot establish that a moved or deleted asset still exists.
      if (sidecar && !(await lstat(source).catch(() => null))?.isFile()) continue;
      const path = 'res://' + inside(root, source);
      if (ids.has(uid) && ids.get(uid) !== path) {
        warnings.push('Ambiguous resource UID ' + uid);
        ids.set(uid, null);
      } else ids.set(uid, path);
    }
  }
  return ids;
}

async function projectInfo(project) {
  project = localPath(project);
  if (!(await lstat(project)).isDirectory()) throw new Error('Expected a Godot project directory.');
  const root = localPath(await realpath(project));
  const file = join(root, 'project.godot');
  if (!await regular(root, file)) throw new Error('Missing project.godot in this directory.');
  const settings = new Map();
  for (const { kind, fields } of sections(await readText(file, 1024 * 1024))) {
    for (const [key, value] of fields) settings.set(kind ? kind + '/' + key : key, value);
  }
  if (settings.get('config_version') !== '5') throw new Error('Expected Godot 4 project.godot with config_version=5.');
  const warnings = [];
  let index;
  const byUID = async uid => (await (index ??= uidIndex(root, warnings))).get(uid) ?? null;
  const main = string(settings.get('application/run/main_scene'));
  const mainSceneUid = main?.startsWith('uid://') ? main : null;
  const path = mainSceneUid ? await byUID(mainSceneUid) : main;
  const mainScene = path ? target(root, path).path : null;
  if (mainSceneUid && !path) warnings.push('Unresolved main scene ' + mainSceneUid + '. Specify a scene path.');
  const size = (key, fallback) => Number(settings.get('display/window/size/viewport_' + key) ?? fallback) || null;
  return {
    byUID, result: {
      connector: 'godot', project: root, name: string(settings.get('application/config/name')),
      mainScene, mainSceneUid, resolution: { width: size('width', 1152), height: size('height', 648) }, warnings,
    },
  };
}

async function sceneFile({ result: info, byUID }, scene, native) {
  const { project, mainScene, warnings } = info;
  let value = scene === undefined ? mainScene : scene;
  if (typeof value === 'string' && value.startsWith('uid://')) {
    value = await byUID(value);
    if (!value) throw new Error('Unresolved scene UID. Specify a scene path.');
  }
  if (!value && !native && scene === undefined) return null;
  if (!value) throw new Error('Specify a scene path. No resolvable main scene was found.');
  const entry = target(project, value);
  if (!/\.(tscn|scn)$/i.test(entry.path)) throw new Error('Expected a Godot .tscn or .scn scene.');
  if (!await regular(project, entry.file)) {
    if (native || scene !== undefined) throw new Error('Missing scene file: ' + entry.path);
    warnings.push('Missing main scene: ' + entry.path);
    info.missing.push(entry.path);
    return null;
  }
  if (!native && /\.scn$/i.test(entry.path)) {
    if (scene !== undefined) throw new Error('Offline scene inspection requires .tscn. Use the editor for .scn.');
    warnings.push('Binary main scene. Use the editor for .scn.');
    return null;
  }
  return entry;
}

export async function resolveScene({ project, scene }) {
  const info = await projectInfo(project);
  const entry = await sceneFile(info, scene, true);
  return { project: info.result.project, scene: entry.path };
}

function animation({ attrs, fields }) {
  const tracks = new Map();
  for (const [key, value] of fields) {
    const m = /^tracks\/(\d+)\/(type|path|enabled)$/.exec(key);
    if (!m) continue;
    const index = Number(m[1]);
    const track = tracks.get(index) ?? { index, type: null, path: null, enabled: true };
    track[m[2]] = m[2] === 'enabled' ? value !== 'false' : string(value.replace(/^NodePath\((.*)\)$/, '$1').trim());
    tracks.set(index, track);
  }
  const length = Number(fields.get('length') ?? 1);
  return { id: attrs.id, name: string(fields.get('resource_name')), length: Number.isFinite(length) ? length : null, trackCount: tracks.size,
    tracks: [...tracks.values()].sort((a, b) => a.index - b.index) };
}

function parseScene(text, result) {
  const names = new Map();
  let header = false;
  for (const section of sections(text)) {
    const { kind, fields, attrs: a } = section;
    if (!kind && !fields.size) continue;
    if (!header) {
      if (kind !== 'gd_scene' || !['3','4'].includes(a.format ?? a.version)) throw new Error('Expected a Godot 4 text scene header.');
      result.format = Number(a.format ?? a.version);
      result.sceneUid = a.uid ?? null;
      header = true;
    } else if (kind === 'node') {
      if (!a.name || result.nodes.length >= 10_000) throw new Error('Invalid node or too many Godot nodes.');
      const path = !a.parent ? '.' : a.parent === '.' ? a.name : a.parent + '/' + a.name;
      const instance = /^ExtResource\(\s*"([^"]+)"\s*\)$/.exec(a.instance ?? '')?.[1] ?? null;
      const node = { name: a.name, path, type: a.type ?? null, parent: a.parent ?? null, instance };
      result.nodes.push(node);
      if (a.type === 'Camera3D') result.cameras.push({
        ...node, current: fields.get('current') === 'true', fov: Number(fields.get('fov') ?? 75),
      });
      if (a.type === 'Camera2D') result.cameras.push({
        ...node, current: null, enabled: fields.get('enabled') !== 'false',
      });
      if (a.type === 'AnimationPlayer') result.animationPlayers.push({
        ...node, rootNode: string(fields.get('root_node')?.replace(/^NodePath\((.*)\)$/, '$1')) ?? '..',
        autoplay: string(fields.get('autoplay')),
      });
    } else if (kind === 'sub_resource' && a.type === 'Animation') {
      result.animations.push(animation(section));
    } else if (kind === 'sub_resource' && a.type === 'AnimationLibrary') {
      for (const [, name, id] of (fields.get('_data') ?? '').matchAll(/("(?:\\.|[^"\\])*")\s*:\s*SubResource\(\s*"([^"]+)"\s*\)/g)) {
        names.set(id, string(name));
      }
    } else if (kind === 'gd_scene') throw new Error('Multiple Godot scene headers.');
    else if (kind === 'ext_resource') {
      if (result.resources.length >= 2048) throw new Error('Too many external Godot resources.');
      result.resources.push({ id: a.id, type: a.type, path: a.path ?? null, uid: a.uid ?? null });
    }
  }
  if (!header || !result.nodes.length) throw new Error('Missing Godot scene header or nodes.');
  for (const item of result.animations) item.name ??= names.get(item.id) ?? item.id;
}

export async function inspectProject({ project, scene }) {
  const { result, byUID } = await projectInfo(project);
  Object.assign(result, { scene: null, nodes: [], cameras: [], animationPlayers: [], animations: [], resources: [], missing: [] });
  const entry = await sceneFile({ result, byUID }, scene, false);
  if (!entry) return result;
  result.scene = entry.path;
  parseScene(await readText(entry.file, 8 * 1024 * 1024), result);
  for (const res of result.resources) {
    if (res.path?.startsWith('uid://')) { res.uid ??= res.path; res.path = null; }
    let item = res.path && target(result.project, res.path, dirname(entry.file));
    res.exists = !!item && await regular(result.project, item.file);
    // A renamed resource can leave a *different* file at its old path.
    // Godot prefers a resolvable UID over the serialized fallback path.
    const resolved = res.uid && await byUID(res.uid);
    if (resolved && resolved !== item?.path) {
      item = target(result.project, resolved);
      res.exists = await regular(result.project, item.file);
      if (res.exists) result.warnings.push('Resolved ' + res.uid + ' to ' + item.path);
    }
    res.path = item?.path ?? null;
    if (!res.exists) {
      if (!res.path && !res.uid) throw new Error('Missing Godot resource path and UID.');
      result.missing.push(res.path ?? res.uid);
    }
  }
  result.missing = [...new Set(result.missing)];
  return result;
}
