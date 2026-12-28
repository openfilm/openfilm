import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { localPath, readText } from 'openfilm/project-tools';
import { checkSession, editorOpen, exists, openSession, renderMovie, sessionRequest, withProjectLock } from 'openfilm/project-studio';
import { shotTools } from 'openfilm/shot-schema';

const scripts = ['OpenFilmInspect.cs', 'OpenFilmSession.cs', 'OpenFilmShot.cs'];
export const editorScript = join(import.meta.dirname, 'OpenFilmSession.cs');
const version = /^\d+\.\d+\.\d+(?:[a-z]\d+)+$/;
const release = file => basename(dirname(dirname(file)));
const modules = ['animation', 'audio', 'director', 'imageconversion', 'imgui', 'jsonserialize',
  'particlesystem', 'physics', 'ui', 'uielements', 'video'];

export function editorFor(ctx, expected) {
  if (!ctx.app) throw new Error('A licensed Unity Editor is required.');
  const app = (ctx.candidates ?? [ctx.app]).find(file =>
    basename(file).toLowerCase() === 'unity.exe' && basename(dirname(file)).toLowerCase() === 'editor' &&
    version.test(release(file)) && (!expected || release(file) === expected));
  if (!app) throw new Error('No verified match for Unity ' + (expected ?? 'Editor') +
    '. Install the matching editor in Unity Hub or set UNITY_EDITOR_PATH to .../' +
    (expected ?? '<version>') + '/Editor/Unity.exe. For a custom installation, export a report from the editor menu.');
  return app;
}

// A restricted CLI environment may omit the Windows alias that Unity Package
// Manager expects. Preserve explicitly supplied paths and only alter this child.
export function unityEnv(values) {
  if (process.platform !== 'win32' || process.env.ALLUSERSPROFILE || !process.env.ProgramData) return values;
  try {
    return { ...values, ALLUSERSPROFILE: localPath(process.env.ProgramData) };
  } catch { return values; } // Do not substitute a network or relative path.
}

export function editorError(stdout, stderr) {
  // Never return arbitrary console lines. They can include license client
  // identifiers, paths, command arguments and output from project scripts.
  const log = stdout + '\n' + stderr;
  if (/No valid Unity Editor license found/i.test(log)) {
    return 'No valid Unity Editor license found. Sign in to the Unity Hub desktop app and open Preferences > Licenses. ' +
      'If eligible for Unity Personal, choose Add license > Get a free personal license. Personal needs no serial number. ' +
      'Use inspect_project for saved text scenes and Timeline assets without activation.';
  }
  if (/Failed to resolve packages: The "path" argument must be of type string\. Received undefined/i.test(log)) {
    return 'Unity Package Manager is missing a system path. Check ALLUSERSPROFILE, ProgramData and the Windows user profile.';
  }
  const errors = new Set();
  for (const line of log.split(/\r?\n/)) {
    const code = /\berror (CS\d{4,5})\b/i.exec(line)?.[1];
    if (!code) continue;
    const location = /\b(OpenFilm(?:Inspect|Session|Shot)\.cs)\((\d{1,7}),(\d{1,7})\)/i.exec(line);
    errors.add(location ? code + ' in ' + location[1] + ' at ' + location[2] + ',' + location[3] : code);
    if (errors.size >= 3) break;
  }
  if (errors.size || /scripts have compiler errors|script compilation failed/i.test(log)) {
    const detail = errors.size ? ' (' + [...errors].join(', ') + ')' : '';
    return 'Unity script compilation failed' + detail + '. Check the Console and verify the Timeline package and editor scripts.';
  }
  if (/another Unity instance|project is already open|project is locked/i.test(log)) {
    return 'The Unity project is already open. Use its OpenFilm session or close the project before retrying.';
  }
  if (/error occurred while resolving packages|failed to resolve packages|failed to start.*Package Manager|invalid dependencies|Package Manager.*not running/i.test(log)) {
    return 'Unity Package Manager could not resolve project dependencies. Check the package registry and com.unity.timeline in Packages/manifest.json.';
  }
  if (/UnauthorizedAccessException|access to the path .* denied|permission denied/i.test(log)) {
    return 'Unity could not access a file. Check permissions on the project and temporary folders.';
  }
  if (/failed to initialize graphics|failed to create graphics device|failed to initialize D3D/i.test(log)) {
    return 'Unity could not initialize graphics. Check the GPU driver and run in a desktop session.';
  }
  if (/executeMethod[^\n]*(?:not found|could not be found|failed|exception)|MissingMethodException/i.test(log)) {
    return 'Unity could not execute the OpenFilm editor method. Verify the scripts in Assets/Editor and check the Unity Console.';
  }
  return 'Check the Unity Editor log for project compilation, package or licensing errors.';
}

async function createProject(args, ctx) {
  const project = localPath(args.project);
  const unityVersion = release(editorFor(ctx, args.engine));
  if (await exists(project)) throw new Error('Choose a new Unity project directory. Existing folders are never overwritten.');
  const sources = await Promise.all(scripts.map(name => readText(join(import.meta.dirname, name))));
  const dependencies = Object.fromEntries(modules.map(name => ['com.unity.modules.' + name, '1.0.0']));
  dependencies['com.unity.timeline'] = '1.7.7';
  await mkdir(project);
  for (const name of ['Assets', 'Assets/Editor', 'ProjectSettings', 'Packages']) await mkdir(join(project, name));
  const put = (name, data) => writeFile(join(project, name), data, { flag: 'wx' });
  await put('ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: ' + unityVersion + '\n');
  await put('Packages/manifest.json', JSON.stringify({ dependencies }, null, 2) + '\n');
  for (const [i, name] of scripts.entries()) await put('Assets/Editor/' + name, sources[i]);
  return { connector: 'unity', project, unityVersion, scripts: scripts.map(name => 'Assets/Editor/' + name), dependencies };
}

async function direct(path, directory) {
  const info = await lstat(path);
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink > 1) {
    throw new Error('Expected a local Unity project without linked files or junctions at ' + path);
  }
}

// On Windows an open project holds this file so that no other program can open it. One left by a Unity that was
// ended opens, and Unity itself takes it over.
async function left(lock) {
  try { await (await open(lock, 'r+')).close(); return true; } catch { return false; }
}

export async function requireClosed(project, signal, { windows = process.platform === 'win32',
  running = () => editorOpen({ names: ['Unity.exe'], option: '-projectPath' }, project, signal) } = {}) {
  const temp = join(project, 'Temp');
  if (await exists(temp)) await direct(temp, true);
  const lock = join(temp, 'UnityLockfile');
  if (await exists(lock) && !(windows && await left(lock) && !await running())) {
    throw new Error('Unity has locked this project. Use its OpenFilm editor session or close the project before retrying.');
  }
}

async function verifyScripts(project) {
  for (const dir of ['Assets', 'Assets/Editor', 'ProjectSettings', 'Packages']) await direct(join(project, dir), true);
  const source = async file => (await readText(file)).replaceAll('\r\n', '\n');
  for (const name of scripts) {
    const file = join(project, 'Assets/Editor', name);
    if (await exists(file)) {
      await direct(file, false);
      if (await source(file) === await source(join(import.meta.dirname, name))) continue;
    }
    throw new Error('Missing or changed ' + name + '. Use create_project or put the supplied scripts in Assets/Editor of a trusted copy.');
  }
}

function shotPath(scene) {
  const parts = scene.split('/');
  if (!scene.startsWith('Assets/Shots/') || !scene.endsWith('.unity') || basename(scene) === '.unity' ||
      parts.some(s => !s || s.trim() !== s || s.startsWith('.') || s.endsWith('.') || /[\x00-\x1f\\:*?"<>|]/.test(s) ||
        /^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(s))) {
    throw new Error('Use a project-relative scene such as Assets/Shots/Scene.unity.');
  }
  return scene.slice(0, -6) + '_OpenFilm';
}

// Check the folder tree on reads too. Unity imports assets and can update their metadata on startup.
async function tree(source, dest) {
  const info = await lstat(source);
  if (info.isDirectory()) {
    if (dest) await mkdir(dest);
    for (const name of await readdir(source)) await tree(join(source, name), dest && join(dest, name));
  } else {
    await direct(source, false);
    if (dest) await copyFile(source, dest, constants.COPYFILE_EXCL);
  }
}

async function shotFiles(project, scene, assets, action) {
  let folder = project;
  for (const part of scene.split('/').slice(0, -1)) {
    folder = join(folder, part);
    if (await exists(folder)) await direct(folder, true);
    if (await exists(folder + '.meta')) await direct(folder + '.meta', false);
  }
  const files = [scene, scene + '.meta', assets, assets + '.meta'].map(name => join(project, name));
  if (action === 'create_shot') {
    for (const file of files) if (await exists(file)) throw new Error('Scene, shot assets or metadata already exist. Choose a new scene.');
    return;
  }
  for (const [i, file] of files.entries()) {
    if (!await exists(file)) throw new Error('Missing Unity shot file or metadata: ' + file);
    await direct(file, i === 2);
  }
  await direct(join(project, assets, 'Shot.playable'), false);
  if (action !== 'edit_shot') return tree(join(project, assets));
  const root = join(project, 'OpenFilmBackups');
  if (!await exists(root)) await mkdir(root);
  await direct(root, true);
  const backup = await mkdtemp(join(root, 'take-'));
  for (const file of files) await tree(file, join(backup, basename(file)));
  return backup;
}

async function batch(request, app, ctx) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-unity-'));
  const input = join(dir, 'request.json');
  try {
    await writeFile(input, JSON.stringify(request), { flag: 'wx' });
    const graphics = request.action === 'render_shot' ? [] : ['-nographics'];
    return await ctx.runEditor({
      app, cwd: request.project, exitMessage: editorError, env: unityEnv({ OPENFILM_UNITY_INPUT: input }),
      args: ['-batchmode', ...graphics, '-quit', '-projectPath', request.project,
        '-executeMethod', 'OpenFilmSession.Run', '-logFile', '-'],
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function dispatch(action, { session, ...args }, app, ctx, unityVersion) {
  const request = { ...args, action, job_id: randomBytes(16).toString('hex') };
  const report = session ? await sessionRequest(session, request, ctx.signal, { stops: true }) : await batch(request, app, ctx);
  if (report.connector !== 'unity' || report.job_id !== request.job_id || report.action !== action ||
      report.source !== (session ? 'editor' : 'batch') || relative(args.project, localPath(report.project))) {
    throw new Error('Unexpected Unity response. Verify the project before retrying.');
  }
  if (report.error) throw new Error(String(report.error).slice(0, 1500));
  if (action === 'close_editor') {
    if (report.closed !== true) throw new Error('Unity did not confirm the session closed.');
  } else if (report.scene !== args.scene || report.unityVersion !== unityVersion ||
      report.timeline !== shotPath(args.scene) + '/Shot.playable' ||
      !Array.isArray(report.actors) || !Array.isArray(report.bindings) || !Array.isArray(report.cuts)) {
    throw new Error('Incomplete or mismatched Unity shot report.');
  }
  return report;
}

export function studioTools(projectInfo, sceneDigest) {
  return shotTools({
    editor: 'Unity', engine: 'Unity Editor version, e.g. 2022.3.62f3c1.', versionPattern: version.source,
    kinds: ['cube', 'sphere', 'cylinder', 'capsule', 'plane', 'camera', 'directional_light', 'point_light'],
    scene: 'Project-relative .unity scene under Assets/Shots, e.g. Assets/Shots/Scene.unity.',
  }, async (action, args, ctx) => {
    if (action === 'create_project') return createProject(args, ctx);
    const assets = args.scene && shotPath(args.scene);
    const { project, unityVersion } = await projectInfo({ project: args.project }, false);
    const app = editorFor(ctx, unityVersion);
    return withProjectLock(project, async () => {
      if (args.session) {
        const info = await checkSession(args.session, project);
        if (info.launched !== true || info.connector !== 'unity' || info.unityVersion !== unityVersion) {
          throw new Error('Use an editor session started by OpenFilm for this Unity project.');
        }
      } else await requireClosed(project, ctx.signal);
      await verifyScripts(project);
      if (action === 'open_editor') {
        return openSession({ project, app, signal: ctx.signal, cwd: project, env: unityEnv({}),
          args: ['-projectPath', project, '-executeMethod', 'OpenFilmSession.Open'] });
      }
      const run = fields => dispatch(action, { ...fields, project }, app, ctx, unityVersion);
      if (action === 'close_editor') return run(args);
      const backup = await shotFiles(project, args.scene, assets, action);
      const file = join(project, args.scene);
      const before = action !== 'create_shot' && await sceneDigest(file, ctx.signal, true);
      try {
        if (action === 'render_shot') {
          const { output, ...fields } = args;
          return await renderMovie(args, ctx.signal, output_dir => run({ ...fields, output_dir }));
        }
        const report = await run(args);
        if (action === 'create_shot') await shotFiles(project, args.scene, assets, 'inspect_shot');
        if (action === 'inspect_shot' && await sceneDigest(file, ctx.signal) !== before) {
          throw new Error('The saved Unity scene changed during inspection. Discarding the report.');
        }
        return { ...report, backup };
      } catch (error) {
        if (backup) throw new Error(error.message + ' Original scene and assets backup: ' + backup);
        throw error;
      }
    });
  });
}
