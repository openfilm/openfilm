import { lstat, opendir, realpath } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { localPath, readText, versions } from 'openfilm/project-tools';
import { schemas, validate } from './shot.mjs';
import { createProject, packagesFor, backupShot } from './project.mjs';
import { requireClosed, openEditor, requestShot } from './session.mjs';
import { checkSession, withProjectLock, renderMovie } from 'openfilm/project-studio';

const bin = ['Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe'];

// Epic's user-level launcher writes a JSON Lines inventory, including in-progress installs.
// Derive the executable from a fixed relative path, never from a manifest launch command.
export async function editorPaths({ ProgramFiles, ProgramData, LOCALAPPDATA, UE_ROOT } = process.env) {
  const roots = new Map();
  function record(dir, ready) {
    try {
      const root = localPath(dir);
      roots.set(root.toLowerCase(), { root, ready });
    } catch { /* Ignore non-local and invalid installation paths. */ }
  }
  if (ProgramFiles) {
    for (const root of await versions(join(ProgramFiles, 'Epic Games'), 'UE_5.')) record(root, true);
  }
  if (ProgramData) {
    try {
      const file = join(ProgramData, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat');
      const { InstallationList } = JSON.parse(await readText(file));
      for (const item of InstallationList) {
        if (/^UE_5\./.test(item?.AppName)) record(item.InstallLocation, true);
      }
    } catch { /* Legacy manifest is optional. */ }
  }
  if (LOCALAPPDATA) {
    const file = join(LOCALAPPDATA, 'com.epicgames.eglv2', 'installations.jsonl');
    const inventory = await readText(file).catch(() => '');
    for (const line of inventory.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let item;
      try { item = JSON.parse(line); } catch { continue; }
      if (item?.namespace === 'ue' && item.platform === 'Windows' && /^UE_5\.\d+$/.test(item.artifactId)) {
        record(item.dir, item.complete === true);
      }
    }
  }
  const paths = [...roots.values()].filter(({ ready }) => ready).map(({ root }) => root)
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  if (UE_ROOT) paths.unshift(UE_ROOT);
  return paths.map((dir) => join(dir, ...bin));
}

const projectField = { type: 'string', description: 'Absolute local path to a .uproject file.' };
const schema = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

async function descriptor(value) {
  const project = localPath(value);
  if (extname(project).toLowerCase() !== '.uproject' || project.includes('"')) throw new Error('Choose a local .uproject file.');
  if (!(await lstat(project)).isFile()) throw new Error('Expected a regular .uproject file.');
  const text = await readText(project);
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Invalid .uproject JSON.'); }
  if (!Number.isInteger(data?.FileVersion) || data.FileVersion < 1 ||
      (data.EngineAssociation !== undefined && typeof data.EngineAssociation !== 'string')) {
    throw new Error('Invalid Unreal project descriptor. Check FileVersion and EngineAssociation.');
  }
  for (const key of ['Modules', 'Plugins']) {
    if (data[key] !== undefined && (!Array.isArray(data[key]) || data[key].some((e) => !e?.Name || typeof e.Name !== 'string'))) {
      throw new Error('Invalid ' + key + ' in the project descriptor.');
    }
  }
  return { project, data };
}

const mapKeys = ['GameDefaultMap', 'EditorStartupMap', 'ServerDefaultMap', 'TransitionMap'];
async function mapSettings(root) {
  let ini;
  try { ini = await readText(join(root, 'Config', 'DefaultEngine.ini')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  const maps = {};
  let active = false;
  for (const line of ini.split(/\r?\n/)) {
    const text = line.trim();
    if (text.startsWith('[')) active = text.toLowerCase() === '[/script/enginesettings.gamemapssettings]';
    if (!active || !text.includes('=')) continue;
    const i = text.indexOf('=');
    const name = text.slice(0, i).trim().toLowerCase();
    const key = mapKeys.find((k) => k.toLowerCase() === name);
    if (key) maps[key] = text.slice(i + 1).trim().replace(/^"(.*)"$/, '$1');
  }
  return maps;
}

// List map filenames only. A project's Content tree can contain millions of other assets.
async function mapFiles(root, signal) {
  const content = join(root, 'Content');
  const assets = [];
  const queue = [''];
  let remaining = 50_000;
  while (queue.length) {
    signal?.throwIfAborted();
    const relative = queue.pop();
    const folder = join(content, relative);
    try {
      if (!(await lstat(folder)).isDirectory()) continue;
      localPath(await realpath(folder));
      for await (const item of await opendir(folder)) {
        if (--remaining < 0 || assets.length >= 1000) return { map_assets: assets.sort(), truncated: true };
        if (item.isDirectory()) queue.push(relative + item.name + '/');
        else if (item.isFile() && /\.umap$/i.test(item.name)) assets.push('/Game/' + relative + item.name.slice(0, -5));
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return { map_assets: assets.sort(), truncated: false };
}

async function inspectProject(args, ctx) {
  const { project, data } = await descriptor(args.project);
  const root = dirname(project);
  return {
    connector: 'unreal-engine', project, engine_association: data.EngineAssociation || null,
    modules: (data.Modules ?? []).map((m) => m.Name),
    plugins: (data.Plugins ?? []).map((p) => ({ name: p.Name, enabled: typeof p.Enabled === 'boolean' ? p.Enabled : null })),
    maps: await mapSettings(root), ...await mapFiles(root, ctx?.signal),
  };
}

const release = (name) => /^(?:UE_)?(\d+\.\d+)(?:\.\d+)?$/i.exec(name)?.[1];

async function editorRelease(app) {
  // Engine/Binaries/Win64/UnrealEditor-Cmd.exe. Trust the build over a renamed installation folder.
  const engine = dirname(dirname(dirname(app)));
  const build = join(engine, 'Build', 'Build.version');
  let text;
  try { text = await readText(build, 64 * 1024); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return release(basename(dirname(engine)));
  }
  let version;
  try { version = JSON.parse(text); } catch { /* malformed metadata cannot confirm a match */ }
  if (!Number.isInteger(version?.MajorVersion) || !Number.isInteger(version?.MinorVersion)) {
    throw new Error('Invalid engine build metadata in ' + build);
  }
  return version.MajorVersion + '.' + version.MinorVersion;
}

async function editorFor(data, ctx) {
  if (!ctx.app) throw new Error('UnrealEditor-Cmd.exe was not found. Install Unreal Engine or use inspect_project for offline metadata.');
  const requested = release(data.EngineAssociation?.trim());
  const candidates = ctx.candidates ?? [ctx.app];
  // Discovery limits an explicit override to that single approved executable.
  const explicit = candidates.length === 1 && Boolean(process.env.UNREAL_EDITOR_CMD);
  if (!requested) {
    if (explicit) return ctx.app;
    throw new Error('No numeric EngineAssociation. Set UNREAL_EDITOR_CMD to the matching UnrealEditor-Cmd.exe for this source build.');
  }
  for (const app of candidates) {
    const found = await editorRelease(app);
    if (found === requested || (!found && explicit)) return app;
  }
  throw new Error('This project needs Unreal Engine ' + requested + '. Select a matching UnrealEditor-Cmd.exe with UNREAL_EDITOR_CMD.');
}

async function inspectSequence({ project, sequence }, ctx) {
  const file = await descriptor(project);
  if (typeof sequence !== 'string' || sequence.length > 1024 ||
      !/^\/Game\/(?:[\p{L}\p{N}\p{M}_-]+\/)*([\p{L}\p{N}\p{M}_-]+)(?:\.\1)?$/u.test(sequence)) {
    throw new Error('Use a Level Sequence asset path such as /Game/Cinematics/Shot01 or /Game/Cinematics/Shot01.Shot01.');
  }
  const app = await editorFor(file.data, ctx);
  // UE parses -script itself. Keep code fixed and pass even paths with spaces as environment values.
  const script = "__import__('runpy').run_path(__import__('os').environ['OPENFILM_UE_SCRIPT'])";
  const run = () => ctx.runEditor({
    app,
    exitMessage(stdout, stderr) {
      const missing = 'Expected a Level Sequence at ' + sequence;
      if (stdout.includes(missing) || stderr.includes(missing)) {
        return missing + '. Check the saved asset path in the Content Browser.';
      }
    },
    args: [file.project, '-run=pythonscript', '-script=' + script, '-unattended', '-nop4', '-nosplash', '-nosound', '-nullrhi', '-stdout'],
    env: { OPENFILM_UE_SCRIPT: ctx.script, OPENFILM_UE_SEQUENCE: sequence },
    cwd: dirname(file.project),
  });
  const canonical = localPath(await realpath(file.project));
  return withProjectLock(canonical, async () => {
    await (ctx.requireClosed ?? requireClosed)(canonical, ctx.signal);
    return run();
  });
}

const commands = {
  create_project: ['Create a blank Unreal film project', 'Create a new content-only project with Python, Sequencer and Movie Render Queue enabled. The parent of the new project folder must exist.'],
  open_editor: ['Open an interactive Unreal Editor session', 'Open the trusted project in a visible Unreal Editor window. Pass the returned session to shot commands to work in that window.'],
  close_editor: ['End an Unreal Editor session', 'End the specified bridge session. Only an editor started by open_editor will quit. Save or discard any unsaved changes first.'],
  create_shot: ['Build an Unreal scene and camera cuts', 'Save a new map and Level Sequence. Place cameras, lights, shapes or meshes and key their transforms. Defaults to 48 frames at 24 fps.'],
  edit_shot: ['Edit an Unreal scene and animation', 'Save changes to the specified map and sequence. Match actors by label. Supply kind for new actors. Explicit keys or cuts replace that track. Back up both packages first.'],
  inspect_shot: ['Read the Unreal scene and animation', 'Load the shot and inspect its actors, transforms, keys and camera cuts.'],
  render_shot: ['Render an Unreal shot for OpenFilm', 'Render the saved camera cuts with Movie Render Queue on the GPU. Encode and check a new silent H.264 MP4 in the OpenFilm assets directory.'],
};

async function execute(action, args, ctx) {
  validate(action, args);
  if (action === 'create_project') {
    const app = args.engine ? await editorFor({ EngineAssociation: args.engine }, ctx) : ctx.app;
    return createProject(args.project, await editorRelease(app));
  }
  const file = await descriptor(args.project);
  const project = localPath(await realpath(file.project));
  const app = await editorFor(file.data, ctx);
  return withProjectLock(project, () => operate(action, { ...args, project }, app, ctx));
}

async function operate(action, args, app, ctx) {
  const { project } = args;
  const request = { ...args, project };
  if (args.session) await checkSession(args.session, project);
  else await requireClosed(project, ctx.signal);
  if (action === 'open_editor') return openEditor(project, app, ctx.signal);
  if (action === 'close_editor') return requestShot(action, request, app, ctx);
  const packages = await packagesFor(action, request);
  if (action === 'render_shot') {
    const { output, ...fields } = request;
    return renderMovie(request, ctx.signal, output_dir => requestShot(action, { ...fields, output_dir }, app, ctx));
  }
  const backup = action === 'edit_shot' ? await backupShot(project, packages) : undefined;
  try {
    const result = await requestShot(action, request, app, ctx);
    for (const key of ['map', 'sequence']) {
      if (result[key]?.split('.')[0] !== args[key]) throw new Error('Unreal reported the wrong ' + key + '.');
    }
    if (!Array.isArray(result.actors) || !Array.isArray(result.cuts) || !Array.isArray(result.bindings)) {
      throw new Error('Incomplete Unreal shot response.');
    }
    if (action === 'create_shot') await packagesFor('inspect_shot', request);
    return { ...result, backup };
  } catch (error) {
    if (backup) throw new Error(error.message + ' Original map and sequence backup: ' + backup);
    if (action === 'create_shot') throw new Error(error.message + ' Check for partially created assets before retrying.');
    throw error;
  }
}

export const tools = [
  {
    name: 'inspect_project', title: 'Inspect an Unreal project', readOnly: true,
    description: 'Read the declared engine, modules, plugins and map defaults without launching Unreal. List up to 1,000 map filenames in 50,000 Content entries. Plugin declarations do not prove installation.',
    inputSchema: schema({ project: projectField }), run: inspectProject,
  },
  {
    name: 'inspect_sequence', title: 'Inspect an Unreal Level Sequence', readOnly: false,
    description: 'Start UnrealEditor-Cmd for a trusted project only. Project code and plugins may run. Read the saved sequence, camera cuts, bindings and display frames without saving assets. Requires Python Editor Script Plugin and Sequencer Scripting.',
    inputSchema: schema({ project: projectField, sequence: { type: 'string', description: 'Level Sequence asset under /Game, for example /Game/Cinematics/Shot01.' } }),
    run: inspectSequence,
  },
  ...Object.entries(commands).map(([name, [title, description]]) => ({
    name, title, description: description + ' Use only trusted projects. Unreal can run project plugins and scripts.',
    readOnly: false, inputSchema: schemas[name], run: (args, ctx) => execute(name, args, ctx),
  })),
];
