import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { localPath, readText } from 'openfilm/project-tools';
import { checkSession, exists, openSession, renderMovie, sessionRequest, withProjectLock } from 'openfilm/project-studio';
import { shotTools } from 'openfilm/shot-schema';

export const editorScript = join(import.meta.dirname, 'session.py');
const implementation = join(import.meta.dirname, 'shot.py');
const state = 'OpenFilmState';
const version = file => /^Houdini (\d+\.\d+\.\d+)$/i.exec(basename(dirname(dirname(file))))?.[1];
const sceneName = /^[\p{L}\p{M}\p{N}_-][\p{L}\p{M}\p{N}_ -]*\.hipnc$/u;

function application(ctx, requested) {
  if (!ctx.app) throw new Error('Install and activate Houdini Apprentice for personal non-commercial use.');
  const app = (ctx.candidates ?? [ctx.app]).find(path => !requested || version(path) === requested);
  if (!app) throw new Error('No matching Houdini ' + requested + ' installation. Check HOUDINI_HYTHON.');
  return app;
}

async function direct(path, folder = false) {
  const info = await lstat(path);
  if (folder ? !info.isDirectory() : !info.isFile() || info.nlink !== 1 || !info.size) {
    throw new Error('Expected an unlinked local ' + (folder ? 'folder' : 'nonempty file') + ' at ' + path);
  }
}

async function createProject({ project, engine }, ctx) {
  project = localPath(project);
  const app = application(ctx, engine);
  if (await exists(project)) throw new Error('Choose a new Houdini project directory. Existing folders are never overwritten.');
  await mkdir(project);
  await mkdir(join(project, state));
  const info = { connector: 'houdini', engine: version(app) ?? null, edition: 'Apprentice', nonCommercial: true };
  await writeFile(join(project, state, 'project.json'), JSON.stringify(info, null, 2) + '\n', { flag: 'wx' });
  return { ...info, project };
}

// The process lock covers each launch. This second marker persists while a GUI
// is open, including across an idle restart of the connector.
async function requireClosed(project) {
  const file = join(project, state, 'editor.lock');
  if (!await exists(file)) return;
  await direct(file);
  const lock = JSON.parse(await readText(file, 8192));
  if (lock.connector !== 'houdini' || !Number.isSafeInteger(lock.pid) || lock.pid <= 0 ||
      relative(project, localPath(lock.project))) throw new Error('Invalid Houdini project lock. Check the project before retrying.');
  try { process.kill(lock.pid, 0); }
  catch (error) {
    if (error.code !== 'ESRCH') throw error;
    await unlink(file);
    return;
  }
  throw new Error('The Houdini project is already open. Use its editor session or close the window before retrying.');
}

async function sceneFiles({ project, scene }, action) {
  if (!sceneName.test(scene) || /^(?:con|nul|aux|prn|com\d|lpt\d)\./i.test(scene)) {
    throw new Error('Use one .hipnc filename in the project folder, e.g. Studio.hipnc.');
  }
  const file = join(project, scene);
  if (action === 'create_shot') {
    if (await exists(file)) throw new Error('Scene already exists. Choose another name or use edit_shot.');
    return;
  }
  if (!await exists(file)) throw new Error('Missing Houdini scene: ' + scene);
  await direct(file);
  if (action !== 'edit_shot') return;
  const root = join(project, 'OpenFilmBackups');
  if (!await exists(root)) await mkdir(root);
  await direct(root, true);
  const backup = await mkdtemp(join(root, 'take-'));
  await copyFile(file, join(backup, scene), constants.COPYFILE_EXCL);
  return backup;
}

function environment(project) {
  return {
    OPENFILM_HOUDINI_PROJECT: project, OPENFILM_HOUDINI_SHOT: implementation,
    HOUDINI_USER_PREF_DIR: join(project, state, 'houdini__HVER__').replaceAll('\\', '/'),
  };
}

async function batch(request, app, ctx) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-houdini-'));
  const input = join(dir, 'request.json');
  try {
    await writeFile(input, JSON.stringify(request), { flag: 'wx' });
    return await ctx.runEditor({
      app, args: [editorScript], cwd: request.project,
      env: { ...environment(request.project), OPENFILM_HOUDINI_INPUT: input },
      exitMessage: () => 'Check that Houdini Apprentice is activated and that the project and graphics device are available.',
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function dispatch(action, { session, ...args }, app, ctx) {
  const request = { ...args, action, job_id: randomBytes(16).toString('hex') };
  const report = session ? await sessionRequest(session, request, ctx.signal) : await batch(request, app, ctx);
  if (report.connector !== 'houdini' || report.action !== action || report.job_id !== request.job_id ||
      report.source !== (session ? 'editor' : 'batch') || relative(args.project, localPath(report.project))) {
    throw new Error('Unexpected Houdini response. Verify the project before retrying.');
  }
  if (report.error) throw new Error(String(report.error).slice(0, 1500));
  if (action === 'close_editor') {
    if (report.closed !== true) throw new Error('Houdini did not confirm the session closed.');
  } else if (report.scene !== args.scene || report.edition !== 'Apprentice' || !report.nonCommercial ||
      !Array.isArray(report.actors) || !Array.isArray(report.bindings) || !Array.isArray(report.cuts)) {
    throw new Error('Incomplete or mismatched Houdini Apprentice shot report.');
  }
  return report;
}

async function execute(action, args, ctx) {
  if (action === 'create_project') return createProject(args, ctx);
  const project = localPath(await realpath(localPath(args.project)));
  return withProjectLock(project, async () => {
    await direct(join(project, state), true);
    const config = join(project, state, 'project.json');
    await direct(config);
    const info = JSON.parse(await readText(config, 8192));
    if (info.connector !== 'houdini' || info.edition !== 'Apprentice' || !info.nonCommercial) {
      throw new Error('Choose a Houdini Apprentice project created with create_project.');
    }
    const app = application(ctx, info.engine);
    if (args.session) {
      const session = await checkSession(args.session, project);
      if (session.connector !== 'houdini' || session.launched !== true) throw new Error('Use a session started by OpenFilm.');
    } else await requireClosed(project);
    if (action === 'open_editor') {
      const editor = join(dirname(app), 'houdini.exe');
      await direct(editor);
      return openSession({ project, app: editor, cwd: project, signal: ctx.signal, env: environment(project),
        args: ['-foreground', 'waitforui', editorScript.replaceAll('\\', '/')] });
    }
    const run = fields => dispatch(action, { ...fields, project }, app, ctx);
    if (action === 'close_editor') return run(args);
    const backup = await sceneFiles({ project, scene: args.scene }, action);
    if (action === 'render_shot') {
      const { output, ...fields } = args;
      return renderMovie(args, ctx.signal, output_dir => run({ ...fields, output_dir }));
    }
    try {
      const report = await run(args);
      if (action === 'create_shot') await direct(join(project, args.scene));
      return { ...report, backup };
    } catch (error) {
      if (backup) throw new Error(error.message + ' Original Houdini scene backup: ' + backup);
      throw error;
    }
  });
}

export const studio = shotTools({
  editor: 'Houdini Apprentice', engine: 'Houdini build, e.g. 22.0.508.', versionPattern: '^\\d+\\.\\d+\\.\\d+$',
  kinds: ['cube', 'sphere', 'cylinder', 'plane', 'camera', 'point_light', 'directional_light'],
  scene: 'An Apprentice scene filename in the project directory, e.g. Studio.hipnc.',
}, execute);

const render = studio.find(tool => tool.name === 'render_shot');
render.inputSchema.required = render.inputSchema.required.filter(key => key !== 'width' && key !== 'height');
Object.assign(render.inputSchema.properties.width, { maximum: 1920, default: 640 });
Object.assign(render.inputSchema.properties.height, { maximum: 1080, default: 360 });
const renderShot = render.run;
render.run = async (args, ctx) => {
  if (args.width > 1920 || args.height > 1080) {
    throw new Error('Houdini Apprentice limits renders to 1920×1080. Choose a smaller frame and retain the native watermark.');
  }
  return renderShot({ width: 640, height: 360, ...args }, ctx);
};
for (const tool of studio) tool.description += ' Personal non-commercial use only. Retain the native Apprentice watermark.';
