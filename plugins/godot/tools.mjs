import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { localPath } from 'openfilm/project-tools';
import { inspectProject, resolveScene } from './offline.mjs';
import { studio } from './studio.mjs';

// Official Windows archives keep the version in both executable names.
export const matchesExecutable = (name) =>
  /^godot(?:_v4\.\d+(?:\.\d+)?-stable(?:_mono)?_win(?:64|32|arm64))?(?:_console)?\.exe$/i.test(name);

export async function editorPaths({ LOCALAPPDATA, ProgramFiles, GODOT_HOME } = process.env) {
  const files = [];
  for (const dir of [GODOT_HOME, LOCALAPPDATA && join(LOCALAPPDATA, 'Programs', 'Godot'),
    ProgramFiles && join(ProgramFiles, 'Godot'), ProgramFiles && join(ProgramFiles, 'Godot Engine')]) {
    if (!dir) continue;
    const entries = await readdir(localPath(dir), { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))) {
      // Use the engine itself so cancellation stops it, not just the console wrapper.
      if (entry.isFile() && matchesExecutable(entry.name) && !/_console\.exe$/i.test(entry.name)) {
        files.push(join(dir, entry.name));
      } else if (entry.isDirectory() && matchesExecutable(entry.name + '.exe')) {
        files.push(join(dir, entry.name, entry.name + '.exe'));
      }
    }
  }
  return files;
}

const inputSchema = {
  type: 'object', additionalProperties: false, required: ['project'],
  properties: {
    project: { type: 'string', description: 'Absolute local Godot 4 project directory containing project.godot.' },
    scene: { type: 'string', description: 'Scene within this project, e.g. res://shots/Intro.tscn. Defaults to the main scene if resolvable.' },
  },
};

export function validReport(r) {
  const node = n => typeof n?.name === 'string' && typeof n.type === 'string';
  return ['headless', 'editor'].includes(r?.source) && typeof r.project === 'string' && typeof r.scene === 'string' &&
    typeof r.editorVersion === 'string' && /^4\./.test(r.editorVersion) && node(r.root) &&
    Array.isArray(r.cameras) && r.cameras.every(c => node(c) && typeof c.path === 'string' &&
      (c.type === 'Camera2D' || (c.type === 'Camera3D' && Number.isFinite(c.fov)))) &&
    Array.isArray(r.animationPlayers) && r.animationPlayers.every(p => node(p) && typeof p.path === 'string' &&
      Array.isArray(p.animations) && p.animations.every(a => typeof a?.name === 'string' &&
        Number.isFinite(a.length) && Array.isArray(a.tracks) && a.tracks.every(t => typeof t?.path === 'string' &&
          Array.isArray(t.keys) && t.keys.every(k => Number.isFinite(k?.time))))) &&
    Array.isArray(r.warnings) && r.warnings.every(w => typeof w === 'string');
}

async function sceneDigest(file, signal) {
  const hash = createHash('sha256');
  let header;
  for await (const chunk of createReadStream(file, { signal })) {
    header ??= chunk.subarray(0, 8192);
    hash.update(chunk);
  }
  const valid = header && (/\.scn$/i.test(file)
    ? ['RSRC', 'RSCC'].includes(header.toString('latin1', 0, 4))
    : /^(?:\s|[;#][^\n]*\n)*\[gd_scene\b/.test(header.toString('utf8')));
  if (!valid) throw new Error('Invalid Godot scene header. Check the saved scene or export an editor snapshot.');
  return hash.digest('hex');
}

export const tools = [
  ...studio,
  {
    name: 'inspect_project', title: 'Inspect a saved Godot project', inputSchema, readOnly: true,
    description: 'Read Godot 4 settings, text scene nodes, cameras, animation tracks and external resource references without launching Godot.',
    run: inspectProject,
  },
  {
    name: 'inspect_scene', title: 'Inspect a scene with Godot 4', inputSchema, readOnly: false,
    description: 'Start Godot headless on a trusted local project copy to read a saved .tscn or .scn, cameras, animation clips and keys. Embedded scripts and extensions may run and Godot may write caches.',
    async run(args, ctx) {
      const { project, scene } = await resolveScene(args);
      const file = join(project, scene.slice('res://'.length));
      const before = await sceneDigest(file, ctx.signal);
      const report = await ctx.runEditor({
        args: ['--headless', '--path', project, '--script', ctx.script],
        env: { OPENFILM_SCENE: scene },
      });
      if (!validReport(report) || report.source !== 'headless' || report.scene !== scene || relative(project, localPath(report.project))) {
        throw new Error('Godot returned a different project, scene or engine version. Discarding the report.');
      }
      if (before !== await sceneDigest(file, ctx.signal)) {
        throw new Error('The saved Godot scene changed during inspection. Discarding the report. Retry on a stable copy.');
      }
      return report;
    },
  },
];
