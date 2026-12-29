import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { localPath, readText } from 'openfilm/project-tools';
import { checkSession, exists, openSession, renderMovie, sessionRequest, withProjectLock } from 'openfilm/project-studio';
import { shotTools } from 'openfilm/shot-schema';

const scripts = ['session.gd', 'batch.gd', 'shot.gd'];
const plugin = '[plugin]\nname="OpenFilm"\ndescription="OpenFilm editor session"\nauthor="OpenFilm"\nversion="1.0"\nscript="session.gd"\n';
const config = [
  'config_version=5',
  '[application]', 'config/name="OpenFilm Shot"', 'config/features=PackedStringArray("4.8", "GL Compatibility")',
  '[display]', 'window/size/viewport_width=1280', 'window/size/viewport_height=720',
  '[editor_plugins]', 'enabled=PackedStringArray("res://addons/openfilm/plugin.cfg")',
  '[openfilm]', 'studio=true',
  '[rendering]', 'renderer/rendering_method="gl_compatibility"', 'renderer/rendering_method.mobile="gl_compatibility"', '',
].join('\n');

function application(ctx) {
  const app = (ctx.candidates ?? [ctx.app]).find(path => path &&
    /^godot(?:_v4\.8(?:\.\d+)?-stable_win(?:32|64|arm64))?\.exe$/i.test(basename(path)));
  if (!app) throw new Error('Install Godot 4.8 standard or point GODOT_EDITOR to its editor executable, not the console wrapper.');
  return app;
}

async function direct(path, folder = false) {
  const info = await lstat(path);
  if (folder ? !info.isDirectory() : !info.isFile() || info.nlink !== 1 || !info.size) {
    throw new Error('Expected an unlinked local ' + (folder ? 'folder' : 'nonempty file') + ' at ' + path);
  }
}

async function addonFiles() {
  const files = [['plugin.cfg', plugin]];
  for (const name of scripts) files.push([name, await readText(join(import.meta.dirname, name))]);
  return files;
}

async function createProject(args, ctx) {
  const project = localPath(args.project);
  application(ctx);
  if (await exists(project)) throw new Error('Choose a new Godot project directory. Existing folders are never overwritten.');
  const files = await addonFiles();
  await mkdir(project);
  await mkdir(join(project, 'addons'));
  const dir = join(project, 'addons', 'openfilm');
  await mkdir(dir);
  for (const [name, data] of files) await writeFile(join(dir, name), data, { flag: 'wx' });
  await writeFile(join(project, 'project.godot'), config, { flag: 'wx' });
  return { connector: 'godot', engine: '4.8', project, scripts: scripts.map(name => join(dir, name)) };
}

async function verifyProject(project) {
  const settings = join(project, 'project.godot');
  await direct(settings);
  const text = await readText(settings);
  if (!/^\[openfilm\]\s+studio=true\s*$/m.test(text) ||
      !/^\[editor_plugins\]\s+enabled=PackedStringArray\([^\r\n]*"res:\/\/addons\/openfilm\/plugin\.cfg"/m.test(text)) {
    throw new Error('Use a project made with create_project with the OpenFilm editor plugin enabled.');
  }
  await direct(join(project, 'addons'), true);
  const dir = join(project, 'addons', 'openfilm');
  await direct(dir, true);
  for (const [name, data] of await addonFiles()) {
    const file = join(dir, name);
    const present = await exists(file);
    if (present) await direct(file);
    if (!present || (await readText(file)).replaceAll('\r\n', '\n') !== data.replaceAll('\r\n', '\n')) {
      throw new Error('Missing or changed OpenFilm plugin file: ' + name + '. Save and close Godot, back up the project, ' +
        'then create a new project with create_project and copy plugin.cfg, session.gd, batch.gd and shot.gd ' +
        'from its addons/openfilm folder to this project’s addons/openfilm folder. Keep existing .uid files.');
    }
  }
}

// Manual editor windows also leave a marker, but only a session launched by
// OpenFilm may accept commands. Ignore crash leftovers only when the PID is gone.
async function checkEditors(project, session) {
  const current = session && await checkSession(session, project);
  if (current && (current.connector !== 'godot' || current.launched !== true)) throw new Error('Use a Godot session started by OpenFilm.');
  const dir = join(project, '.godot');
  let matched = false;
  if (await exists(dir)) {
    await direct(dir, true);
    for (const entry of await readdir(dir)) {
      const match = /^openfilm-(\d+)\.lock$/.exec(entry);
      if (!match) continue;
      const pid = Number(match[1]);
      if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid Godot editor lock.');
      if (pid === current?.pid) {
        const path = join(dir, entry);
        await direct(path);
        const marker = JSON.parse(await readText(path, 8192));
        if (marker.pid !== pid || relative(project, localPath(marker.project))) throw new Error('Invalid Godot editor lock.');
        matched = true;
        continue;
      }
      try { process.kill(pid, 0); }
      catch (error) { if (error.code === 'ESRCH') continue; throw error; }
      throw new Error('The Godot project is already open. Use its editor session or close the window before retrying.');
    }
  }
  if (current && !matched) throw new Error('The Godot session has no matching project lock.');
}

async function prepareScene(project, scene, action) {
  if (!/^res:\/\/[\p{L}\p{M}\p{N}_-][\p{L}\p{M}\p{N}_ -]*\.tscn$/u.test(scene) ||
      /^res:\/\/(?:con|nul|aux|prn|com\d|lpt\d)\./i.test(scene)) {
    throw new Error('Use one text scene in the project root, e.g. res://Shot.tscn.');
  }
  const name = scene.slice(6);
  const file = join(project, name);
  if (action === 'create_shot') {
    if (await exists(file)) throw new Error('Scene already exists. Choose a new name or use edit_shot.');
    return;
  }
  if (!await exists(file)) throw new Error('Missing Godot scene: ' + scene);
  await direct(file);
  if (action !== 'edit_shot') return;
  const root = join(project, 'OpenFilmBackups');
  if (!await exists(root)) {
    await mkdir(root);
    await writeFile(join(root, '.gdignore'), '', { flag: 'wx' });
  }
  await direct(root, true);
  if (!(await lstat(join(root, '.gdignore'))).isFile()) throw new Error('Expected a local .gdignore in OpenFilmBackups.');
  const backup = await mkdtemp(join(root, 'take-'));
  await copyFile(file, join(backup, name), constants.COPYFILE_EXCL);
  return backup;
}

async function batch(request, app, ctx) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-godot-'));
  const input = join(dir, 'request.json');
  try {
    await writeFile(input, JSON.stringify(request), { flag: 'wx' });
    const mode = request.action === 'render_shot'
      ? ['--rendering-method', 'gl_compatibility', '--resolution', '64x64', '--position', '-32000,-32000', '--audio-driver', 'Dummy']
      : ['--headless'];
    return await ctx.runEditor({
      app, args: [...mode, '--path', request.project, '--script', 'res://addons/openfilm/batch.gd'],
      cwd: request.project, env: { OPENFILM_GODOT_INPUT: input },
    });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function dispatch(action, { session, ...args }, app, ctx) {
  const request = { ...args, action, job_id: randomBytes(16).toString('hex') };
  const report = session ? await sessionRequest(session, request, ctx.signal) : await batch(request, app, ctx);
  if (report.connector !== 'godot' || report.action !== action || report.job_id !== request.job_id ||
      report.source !== (session ? 'editor' : 'batch') || relative(args.project, localPath(report.project))) {
    throw new Error('Unexpected Godot response. Verify the project before retrying.');
  }
  if (report.error) throw new Error(String(report.error).slice(0, 1500));
  if (action === 'close_editor') {
    if (report.closed !== true) throw new Error('Godot did not confirm the session closed.');
    return report;
  }
  if (report.scene !== args.scene) throw new Error('Unexpected Godot scene in the report.');
  if (session && action === 'render_shot') {
    if (!report.ready_to_render) throw new Error('Godot did not confirm that the scene was saved.');
    const render = await dispatch(action, args, app, ctx);
    return { ...render, source: 'editor', pid: report.pid };
  }
  if (!Array.isArray(report.actors) || !Array.isArray(report.bindings) || !Array.isArray(report.cuts)) {
    throw new Error('Incomplete Godot shot report.');
  }
  if (action === 'render_shot' && (!report.gpu || !report.display || report.display === 'headless' ||
      report.renderer !== 'gl_compatibility' || !Number.isSafeInteger(report.pid) || report.pid < 1 || report.renderer_pid !== report.pid)) {
    throw new Error('Godot did not confirm a GPU render.');
  }
  return report;
}

async function execute(action, args, ctx) {
  if (action === 'create_project') return createProject(args, ctx);
  const project = localPath(await realpath(localPath(args.project)));
  return withProjectLock(project, async () => {
    await checkEditors(project, args.session);
    // A matching live session can still close safely after a connector update.
    if (action === 'close_editor') return dispatch(action, { ...args, project }, null, ctx);
    const app = application(ctx);
    await verifyProject(project);
    if (action === 'open_editor') {
      return openSession({ project, app, cwd: project, signal: ctx.signal, args: ['--editor', '--path', project, '--single-window'] });
    }
    const run = fields => dispatch(action, { ...fields, project }, app, ctx);
    const backup = await prepareScene(project, args.scene, action);
    if (action === 'render_shot') {
      const { output, ...fields } = args;
      return renderMovie(args, ctx.signal, output_dir => run({ ...fields, output_dir }));
    }
    try {
      const report = await run(args);
      if (action === 'create_shot') await direct(join(project, args.scene.slice(6)));
      return { ...report, backup };
    } catch (error) {
      if (backup) throw new Error(error.message + ' Original Godot scene backup: ' + backup);
      throw error;
    }
  });
}

export const studio = shotTools({
  editor: 'Godot', engine: 'Godot 4.8 standard.', versionPattern: '^4\\.8$',
  kinds: ['cube', 'sphere', 'cylinder', 'plane', 'camera', 'point_light', 'directional_light'],
  scene: 'A text scene in the project root, e.g. res://Shot.tscn.',
}, execute);
