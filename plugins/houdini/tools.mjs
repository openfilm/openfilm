import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { localPath } from 'openfilm/project-tools';
import { studio } from './studio.mjs';

const LIMIT = 10_000;

async function regularPath(file, folder = false) {
  const entry = await lstat(file);
  if (folder ? !entry.isDirectory() : !entry.isFile()) {
    throw new Error((folder ? 'Expected a cache folder: ' : 'Expected a regular Houdini scene file: ') + file);
  }
  // Check the resolved path too. A parent folder may be a link to another volume.
  localPath(await realpath(file));
  return entry;
}

function sequence(pattern) {
  const folder = dirname(pattern);
  const name = basename(pattern);
  const matches = [...name.matchAll(/\$\{F(\d*)\}|\$F(\d*)(?![A-Za-z0-9])|#+/g)];
  if (matches.length !== 1 || /[$#`*?]/.test(folder + name.replace(matches[0][0], ''))) {
    throw new Error('Use a local folder and one frame token in the filename, such as smoke.$F4.bgeo.sc or smoke.####.vdb. Resolve $HIP and other expressions first.');
  }
  const [token, braced, plain] = matches[0];
  const width = token.startsWith('#') ? token.length : Number((braced ?? plain) || '1');
  if (width < 1 || width > 12) throw new Error('Frame padding must be between 1 and 12 digits.');
  return (frame) => {
    const sign = frame < 0 ? '-' : '';
    const digits = String(Math.abs(frame)).padStart(width - sign.length, '0');
    return join(folder, name.replace(token, sign + digits));
  };
}

async function checkCache({ pattern, start, end, step = 1 }, { signal } = {}) {
  if (![start, end, step].every(Number.isSafeInteger) || !Number.isSafeInteger(end - start) || start > end || step <= 0) {
    throw new Error('Use integer frames with start <= end and a positive integer step.');
  }
  const expected = Math.floor((end - start) / step) + 1;
  if (expected > LIMIT) throw new Error('Check at most 10,000 frames at a time.');
  pattern = localPath(pattern);
  const pathAt = sequence(pattern);
  await regularPath(dirname(pattern), true);
  const missing = [], empty = [], invalid = [];
  let present = 0;
  // Stat the requested frames alone, even if the folder also has other versions or millions of files.
  for (let frame = start; frame <= end; frame += step) {
    signal?.throwIfAborted();
    try {
      const entry = await lstat(pathAt(frame));
      if (!entry.isFile()) invalid.push({ frame, reason: 'not a regular file' });
      else if (!entry.size) empty.push(frame);
      else present++;
    } catch (error) {
      if (error.code === 'ENOENT') missing.push(frame);
      else invalid.push({ frame, reason: error.code ?? 'stat failed' });
    }
  }
  return { pattern, start, end, step, expected, present, missing, empty, invalid, complete: present === expected };
}

async function inspectScene({ file }, ctx) {
  file = localPath(file);
  if (!['.hip', '.hipnc', '.hiplc'].includes(extname(file).toLowerCase())) {
    throw new Error('Select a trusted Houdini scene ending in .hip, .hipnc or .hiplc.');
  }
  if (!ctx.app) throw new Error('Houdini hython was not found. Install and license Houdini or use read_editor_report for a report from an open Houdini session.');
  if (!(await regularPath(file)).size) throw new Error('The Houdini scene is empty.');
  // hython can open a .hip from its command line before the script has set manual update mode.
  return ctx.runEditor({
    args: [ctx.script], env: { OPENFILM_HOUDINI_SCENE: file },
    exitMessage(stdout, stderr) {
      // The licensing client can include the server address and account details.
      if ([stdout, stderr].some((log) => /No licenses could be found to run this application|Please check for a valid license server host/i.test(log))) {
        return 'Houdini could not obtain a license. Check activation and the license server in Houdini License Administrator. ' +
          'For local Apprentice licensing, check that both HoudiniServer and HoudiniLicenseServer are running. ' +
          'Use check_cache to check files without starting Houdini.';
      }
      if ([stdout, stderr].some((log) => /Invalid \.hip file header/i.test(log))) {
        return 'Houdini rejected the scene (invalid .hip file header). Check that the file is a complete scene ' +
          'and opens in this Houdini version. No scene report was produced.';
      }
    },
  });
}

export const tools = [
  {
    name: 'check_cache', title: 'Check a Houdini cache sequence', readOnly: true,
    description: 'Find missing, empty and non-file frames without starting Houdini. Checks names and sizes only. Up to 10,000 frames per call.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['pattern', 'start', 'end'],
      properties: {
        pattern: { type: 'string', description: 'Absolute local filename with a single $F, $F4, ${F4} or #### frame token. Resolve $HIP first.' },
        start: { type: 'integer', description: 'First frame, inclusive.' },
        end: { type: 'integer', description: 'Last frame, inclusive.' },
        step: { type: 'integer', minimum: 1, default: 1, description: 'Stride between frames.' },
      },
    },
    run: checkCache,
  },
  {
    name: 'inspect_scene', title: 'Inspect a saved Houdini scene', readOnly: false,
    description: 'Start hython on a trusted scene to list nodes, raw cache templates, FPS and frame ranges. Loading a scene can run embedded code. The inspector does not cook nodes or save the scene.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['file'],
      properties: { file: { type: 'string', description: 'Absolute path to a trusted local .hip, .hipnc or .hiplc scene.' } },
    },
    run: inspectScene,
  },
  ...studio,
];
