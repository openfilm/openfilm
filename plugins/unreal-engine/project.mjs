import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { localPath } from 'openfilm/project-tools';
import { exists } from 'openfilm/project-studio';

const plugins = ['PythonScriptPlugin', 'EditorScriptingUtilities', 'SequencerScripting', 'LevelSequenceEditor', 'MovieRenderPipeline'];

// Create a blank content-only project. Never patch plugin settings or startup maps in an existing project.
export async function createProject(value, engine) {
  const project = localPath(value);
  const folder = dirname(project);
  if (!/^[A-Za-z][A-Za-z0-9_]{0,31}\.uproject$/.test(basename(project)) ||
      /^(?:con|nul|aux|prn|com\d|lpt\d)\./i.test(basename(project))) {
    throw new Error('Choose a short Unreal project name such as FilmShot.uproject in a new folder.');
  }
  if (!/^5\.\d+$/.test(engine)) throw new Error('Select an installed Unreal Engine 5 version.');
  if (await exists(folder)) throw new Error('Choose a new project directory. Existing directories are never overwritten.');
  await mkdir(folder);
  await mkdir(join(folder, 'Content'));
  await mkdir(join(folder, 'Config'));
  await writeFile(join(folder, 'Config', 'DefaultEngine.ini'), [
    '[/Script/Engine.RendererSettings]',
    'r.DefaultFeature.MotionBlur=False', 'r.DynamicGlobalIlluminationMethod=0', 'r.ReflectionMethod=0',
    'r.Shadow.Virtual.Enable=0', '', '[/Script/AndroidFileServerEditor.AndroidFileServerRuntimeSettings]',
    'bEnablePlugin=False', '',
  ].join('\n'), { flag: 'wx' });
  await writeFile(project, JSON.stringify({
    FileVersion: 3, EngineAssociation: engine, Category: 'Film',
    Plugins: plugins.map(Name => ({ Name, Enabled: true })),
  }, null, 2) + '\n', { flag: 'wx' });
  return { project, engine, plugins };
}

async function directFolder(path) {
  if (!(await lstat(path)).isDirectory()) throw new Error('Use a local project folder without links or junctions.');
}

// Guard every package component before a write, including Windows directory junctions.
export async function packagesFor(action, { project, map, sequence }) {
  const root = join(dirname(project), 'Content');
  await directFolder(root);
  const files = [];
  for (const [path, ext] of [[map, '.umap'], [sequence, '.uasset']]) {
    const parts = path.slice('/Game/'.length).split('/');
    const name = parts.pop();
    let folder = root;
    for (const part of parts) {
      folder = join(folder, part);
      if (await exists(folder)) await directFolder(folder);
    }
    const file = join(folder, name + ext);
    if (action === 'create_shot') {
      if (await exists(join(folder, name + '.umap')) || await exists(join(folder, name + '.uasset'))) {
        throw new Error('Asset already exists. Choose new map and sequence paths or use edit_shot.');
      }
    } else if (!await exists(file) || !(await lstat(file)).isFile()) {
      throw new Error('Missing saved package or linked asset: ' + path);
    }
    files.push(file);
  }
  return files;
}

export async function backupShot(project, files) {
  let root = dirname(project);
  for (const part of ['Saved', 'OpenFilm', 'Backups']) {
    root = join(root, part);
    if (!await exists(root)) await mkdir(root);
    await directFolder(root);
  }
  const folder = await mkdtemp(join(root, 'take-'));
  for (const file of files) await copyFile(file, join(folder, basename(file)), constants.COPYFILE_EXCL);
  return folder;
}
