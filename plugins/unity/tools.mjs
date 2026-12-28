import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { localPath, readText } from 'openfilm/project-tools';
import { withProjectLock } from 'openfilm/project-studio';
import { editorError, editorFor, requireClosed, studioTools, unityEnv } from './studio.mjs';

const project = { type: 'string', description: 'Absolute local path to the Unity project directory.' };
const scene = { type: 'string', description: 'A .unity scene in this project, e.g. Assets/Scenes/SampleScene.unity, or its absolute local path.' };
const timeline = { type: 'string', description: 'Optional saved Timeline asset, e.g. Assets/Timelines/Sequence.playable, or its absolute local path.' };
const schema = (required, properties = { project, scene }) => ({ type: 'object', properties, required, additionalProperties: false });
const scriptPath = 'Assets/Editor/OpenFilmInspect.cs';

// Validate both the supplied path and its real destination, including parent junctions.
async function member(root, path) {
  const target = localPath(resolve(root, path));
  const inside = (file) => {
    const rel = relative(root, file);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('Expected a file inside the Unity project.');
  };
  inside(target);
  const actual = localPath(await realpath(target));
  inside(actual);
  return actual;
}

async function projectInfo(args, requireScene) {
  const root = localPath(await realpath(localPath(args.project)));
  const assets = await member(root, 'Assets');
  if (!(await stat(assets)).isDirectory()) throw new Error('Unity project must contain an Assets directory.');
  const version = await readText(await member(root, 'ProjectSettings/ProjectVersion.txt'), 64 * 1024);
  const unityVersion = /^m_EditorVersion:[ \t]*(\d+\.\d+\.\d+(?:[a-z]\d+)+)[ \t]*\r?$/mi.exec(version)?.[1];
  if (!unityVersion) throw new Error('Missing Unity editor version in ProjectSettings/ProjectVersion.txt.');
  const result = { connector: 'unity', project: root, unityVersion };
  if (requireScene || args.scene !== undefined) result.scene = await assetPath(root, assets, args.scene, 'scene', '.unity');
  return result;
}

async function assetPath(root, assets, value, kind, ext) {
  const error = 'Expected an Assets/*' + ext + ' ' + kind + ' path.';
  if (typeof value !== 'string' || !value.toLowerCase().endsWith(ext) || /[\0\r\n]/.test(value)) throw new Error(error);
  const path = value.replaceAll('\\', '/');
  const file = isAbsolute(path) ? localPath(path) : path;
  if (!isAbsolute(path) && !path.startsWith('Assets/')) throw new Error(error);
  const actual = await member(assets, resolve(root, file));
  if (!actual.toLowerCase().endsWith(ext) || !(await stat(actual)).isFile()) throw new Error(error);
  return 'Assets/' + relative(assets, actual).split(sep).join('/');
}

// Unity text serialization uses a small set of scalar fields for these components.
// Never try to expand scripts, nested prefabs or references to other files here.
function scalar(value) {
  if (value.startsWith('"')) {
    try { return JSON.parse(value); } catch { return value; }
  }
  return value.startsWith("'") && value.endsWith("'") ? value.slice(1, -1).replaceAll("''", "'") : value;
}

function scenesOf(text) {
  if (!/^EditorBuildSettings:/m.test(text)) throw new Error('Expected text-serialized Unity EditorBuildSettings.asset.');
  const scenes = [];
  let inScenes = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^  m_Scenes:/.test(line)) { inScenes = true; continue; }
    if (!inScenes) continue;
    if (/^  [^\s-]/.test(line)) break;
    const enabled = /^  - enabled: ([01])\s*$/.exec(line);
    if (enabled) scenes.push({ enabled: enabled[1] === '1', path: '', guid: '' });
    const field = /^    (path|guid):\s*(.*)$/.exec(line);
    if (field && scenes.length) scenes.at(-1)[field[1]] = scalar(field[2]);
  }
  return scenes;
}

// A director may retain bindings for older assets, even with identical track IDs.
// Only return entries belonging to the currently referenced Timeline.
function sceneBindings(doc, assetGuid) {
  const bindings = [];
  if (!assetGuid) return bindings;
  let active = false, trackId;
  for (const line of doc.split(/\r?\n/)) {
    if (/^  m_SceneBindings:/.test(line)) { active = true; continue; }
    if (!active) continue;
    if (/^  [^\s-]/.test(line)) break;
    if (line.startsWith('  - ')) {
      const key = /^  - key: \{fileID: (-?\d+), guid: ([0-9a-f]{32}),/i.exec(line);
      trackId = key && key[2].toLowerCase() === assetGuid.toLowerCase() ? key[1] : null;
    } else if (trackId) {
      const value = /^    value: \{fileID: (-?\d+)(?:, guid: ([0-9a-f]{32}), type: \d+)?\}/i.exec(line);
      if (value) bindings.push({ trackId, targetId: value[1] === '0' ? null : value[1], targetGuid: value[2] ?? null });
      trackId = null;
    }
  }
  return bindings;
}

// Unity can replace an unrecognized .unity file with a default empty scene
// during import, before our C# method runs. Check the serialization envelope
// before granting the editor access. This is not a full YAML parser.
function textSceneHeader(text) {
  return /^\uFEFF?%YAML 1\.1\r?\n%TAG !u! tag:unity3d\.com,2011:\r?\n--- !u!\d+ &-?\d+(?: stripped)?\r?\n\w+:\r?\n  (?:m_\w+|serializedVersion):/.test(text);
}

function binarySceneHeader(bytes, size) {
  if (bytes.length < 20) return false;
  const version = bytes.readUInt32BE(8);
  if (version < 9 || version > 0xffff || bytes[16] > 1) return false;
  // SerializedFile v22 widened the file size and data offset to 64 bits.
  const wide = version >= 22;
  const header = wide ? 48 : 20;
  if (bytes.length < header) return false;
  const length = wide ? bytes.readBigUInt64BE(24) : BigInt(bytes.readUInt32BE(4));
  const offset = wide ? bytes.readBigUInt64BE(32) : BigInt(bytes.readUInt32BE(12));
  const metadata = bytes.readUInt32BE(wide ? 20 : 0);
  return length === BigInt(size) && metadata > 0 && offset >= header + metadata && offset < length;
}

async function sceneDigest(file, signal, preflight = false) {
  const hash = createHash('sha256');
  let head = Buffer.alloc(0), size = 0, binary = false;
  for await (const bytes of createReadStream(file, { signal })) {
    if (!size) head = bytes.subarray(0, 1024);
    size += bytes.length;
    binary ||= bytes.includes(0);
    hash.update(bytes);
  }
  if (preflight && !(binary ? binarySceneHeader(head, size) : textSceneHeader(head.toString('utf8')))) {
    throw new Error('Invalid or unsupported Unity scene header. Unity was not started. Check the saved .unity file or export an editor report.');
  }
  return hash.digest('hex');
}

function sceneOf(text) {
  if (!textSceneHeader(text) || text.includes('\0')) {
    throw new Error('Expected a text-serialized Unity scene. For binary scenes use an editor report.');
  }
  const cameras = [], directors = [], animators = [], names = new Map();
  let prefabInstances = 0;
  const number = (value) => Number.isFinite(Number(value)) ? Number(value) : null;
  const docs = text.split(/^--- !u!/m);
  for (const doc of docs) {
    const head = /^(\d+) &(-?\d+)/.exec(doc);
    if (!head) continue;
    const [, kind, id] = head;
    if (kind === '1001') { prefabInstances++; continue; }
    if (!['1', '20', '320', '95'].includes(kind)) continue;
    const fields = Object.create(null);
    for (const field of doc.matchAll(/^  ([\w ]+):[ \t]*(.*)$/gm)) fields[field[1]] = field[2];
    if (kind === '1') { names.set(id, scalar(fields.m_Name ?? '')); continue; }
    const gameObjectId = /fileID:\s*(-?\d+)/.exec(fields.m_GameObject)?.[1] ?? '';
    const component = { gameObjectId, enabled: fields.m_Enabled === '1' };
    const guid = (value) => /\bguid:\s*([0-9a-f]{32})\b/i.exec(value)?.[1] ?? null;
    if (kind === '20') cameras.push({ ...component, depth: number(fields.m_Depth),
      fieldOfView: number(fields['field of view']), orthographic: fields.orthographic === '1' });
    if (kind === '320') {
      const assetGuid = guid(fields.m_PlayableAsset);
      directors.push({ ...component, assetGuid, bindings: sceneBindings(doc, assetGuid) });
    }
    if (kind === '95') animators.push({ ...component, controllerGuid: guid(fields.m_Controller) });
  }
  for (const list of [cameras, directors, animators]) {
    for (const item of list) item.name = names.get(item.gameObjectId) ?? '';
  }
  const targets = new Map();
  for (const { bindings } of directors) {
    for (const binding of bindings) {
      if (!binding.targetId || binding.targetGuid) continue;
      const matches = targets.get(binding.targetId) ?? [];
      matches.push(binding);
      targets.set(binding.targetId, matches);
    }
  }
  if (targets.size) for (const doc of docs) {
    const head = /^(\d+) &(-?\d+)\r?\n(\w+):/.exec(doc);
    if (!head || !targets.has(head[2])) continue;
    const gameObject = head[1] === '1' ? head[2] : /^  m_GameObject: \{fileID: (-?\d+)\}/m.exec(doc)?.[1];
    for (const target of targets.get(head[2])) {
      target.targetType = head[3];
      target.targetName = names.get(gameObject) ?? null;
    }
  }
  return { cameras, directors, animators, prefabInstances };
}

// A serialized Timeline stores its root tracks, nested tracks and clips in separate documents.
// Keep IDs as strings because they often exceed the precision of a JS number.
function timelineOf(text) {
  const tracks = new Map();
  let asset;
  for (const doc of text.split(/^--- !u!/m)) {
    const id = /^114 &(-?\d+)/.exec(doc)?.[1];
    if (!id || !/^  m_(Tracks|Clips):/m.test(doc)) continue;
    const name = scalar(/^  m_Name:[ \t]*(.*)$/m.exec(doc)?.[1] ?? '');
    const children = [], clips = [];
    let section = '';
    for (const line of doc.split(/\r?\n/)) {
      const field = /^  (\w+):/.exec(line);
      if (field) { section = field[1]; continue; }
      if (section === 'm_Tracks' || section === 'm_Children') {
        const ref = /^  - \{fileID: (-?\d+)/.exec(line);
        if (ref && ref[1] !== '0') children.push(ref[1]);
      } else if (section === 'm_Clips') {
        if (line.startsWith('  - ')) clips.push({ name: '', start: null, duration: null });
        const value = /^  (?:- |  )m_(Start|Duration|DisplayName):[ \t]*(.*)$/.exec(line);
        if (!value || !clips.length) continue;
        if (value[1] === 'DisplayName') clips.at(-1).name = scalar(value[2]);
        else if (Number.isFinite(Number(value[2]))) clips.at(-1)[value[1].toLowerCase()] = Number(value[2]);
      }
    }
    if (/^  m_Tracks:/m.test(doc)) {
      asset = { name, frameRate: Number(/^    m_Framerate: ([\d.]+)/m.exec(doc)?.[1]) || null, children };
    } else tracks.set(id, { name, muted: /^  m_Muted: 1/m.test(doc), clips, children });
  }
  if (!asset || !/^%YAML /m.test(text) || text.includes('\0')) throw new Error('Expected a text-serialized Timeline asset.');
  const pending = asset.children.map((id) => ({ id, parentId: null })).reverse();
  const ordered = [];
  let clipCount = 0;
  while (pending.length) {
    const ref = pending.pop();
    const track = tracks.get(ref.id);
    if (!track) throw new Error('Unresolved or repeated track reference in Timeline.');
    tracks.delete(ref.id);
    const { children, ...fields } = track;
    ordered.push({ ...ref, ...fields });
    clipCount += fields.clips.length;
    for (const id of children.reverse()) pending.push({ id, parentId: ref.id });
  }
  return { name: asset.name, frameRate: asset.frameRate, tracks: ordered, clipCount };
}

export const tools = [
  {
    name: 'inspect_project', title: 'Inspect Unity project files', readOnly: true, inputSchema: schema(['project'], { project, scene, timeline }),
    description: 'Read the saved Unity version and build scenes without starting Unity. Optionally inspect cameras, directors, bindings and animators in one text scene or tracks and clips in one text Timeline asset. Does not expand prefabs.',
    async run(args) {
      const info = await projectInfo(args, false);
      const settings = await member(info.project, 'ProjectSettings/EditorBuildSettings.asset')
        .catch((error) => { if (error.code !== 'ENOENT') throw error; return null; });
      const buildScenes = settings ? scenesOf(await readText(settings)) : [];
      const data = info.scene ? sceneOf(await readText(join(info.project, info.scene), 32 * 1024 * 1024)) : {};
      if (args.timeline !== undefined) {
        const assets = await member(info.project, 'Assets');
        const path = await assetPath(info.project, assets, args.timeline, 'timeline', '.playable');
        const meta = await member(assets, join(info.project, path + '.meta')).then((file) => readText(file))
          .catch((error) => { if (error.code !== 'ENOENT') throw error; return ''; });
        const guid = /^guid: ([0-9a-f]{32})[ \t]*\r?$/im.exec(meta)?.[1] ?? null;
        data.timeline = { path, guid, ...timelineOf(await readText(join(info.project, path), 32 * 1024 * 1024)) };
        const tracks = new Map(data.timeline.tracks.map(({ id, name }) => [id, name]));
        for (const director of data.directors ?? []) {
          if (!guid || guid.toLowerCase() !== director.assetGuid?.toLowerCase()) continue;
          for (const binding of director.bindings) binding.trackName = tracks.get(binding.trackId) ?? null;
        }
      }
      return { ...info, hasBuildSettings: Boolean(settings), buildScenes, ...data };
    },
  },
  {
    name: 'inspect_scene', title: 'Inspect a scene with Unity Editor', readOnly: false, inputSchema: schema(['project', 'scene']),
    description: 'Open a trusted project copy with a licensed matching Unity Editor in batch mode to inspect cameras, animators and Timeline tracks and clips. Requires the supplied Assets/Editor/OpenFilmInspect.cs. Unity can run project scripts and modify files on import.',
    async run(args, ctx) {
      if (!ctx.app) throw new Error('A licensed Unity Editor is required.');
      const info = await projectInfo(args, true);
      const app = editorFor(ctx, info.unityVersion);
      const message = 'Use a trusted project copy. Place the supplied OpenFilmInspect.cs at ' + scriptPath + ' in that copy.';
      const script = await member(info.project, scriptPath).catch((error) => {
        if (error.code === 'ENOENT') throw new Error(message);
        throw error;
      });
      const source = async (file) => (await readText(file, 256 * 1024)).replaceAll('\r\n', '\n');
      if (await source(script) !== await source(ctx.script)) throw new Error(message);
      return withProjectLock(info.project, async () => {
        await requireClosed(info.project, ctx.signal);
        const file = join(info.project, info.scene);
        const before = await sceneDigest(file, ctx.signal, true);
        const report = await ctx.runEditor({
          app, cwd: info.project, exitMessage: editorError,
          args: ['-batchmode', '-nographics', '-quit', '-projectPath', info.project, '-executeMethod', 'OpenFilmInspect.Run', '-logFile', '-'],
          env: unityEnv({ OPENFILM_SCENE: info.scene }),
        });
        if (report.scene !== info.scene || (report.unityVersion && report.unityVersion !== info.unityVersion)) {
          throw new Error('Unity returned a different scene or editor version. Discarding the report.');
        }
        if (await sceneDigest(file, ctx.signal) !== before) {
          throw new Error('The saved Unity scene changed during inspection. Discarding the report. Review the project copy before retrying.');
        }
        return report;
      });
    },
  },
  ...studioTools(projectInfo, sceneDigest),
];
