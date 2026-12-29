/** Tool checks for the built-in agent. Shell execution is isolated in pi-shell.mjs. */
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { resolveReadPathAsync, toolPath } from './pi-paths.mjs';

function within(root, target) {
  const path = relative(root, target);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

// For a new file, resolve the nearest existing parent. Never treat a dangling symlink as a new file.
async function destination(path) {
  try { return await realpath(path); }
  catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error;
    try { await lstat(path); }
    catch (missing) {
      if (missing.code !== 'ENOENT') throw missing;
      return join(await destination(dirname(path)), basename(path));
    }
    throw error;
  }
}

const denied = { block: true, reason: 'Permission denied. Do not retry this action through another tool.' };

export async function piPermissions({ cwd, cancelled }) {
  const root = await realpath(cwd);
  let sources = [];

  function attach(files) {
    // Trusted renderer metadata only. Quoted text, history and tool results confer no access.
    if (!Array.isArray(files)) return;
    for (const file of files) {
      if (typeof file?.path !== 'string' || !isAbsolute(file.path)) continue;
      sources.push(realpath(file.path).then(path => ({ path, folder: file.kind === 'folder' }), () => null));
    }
  }

  return {
    newTurn(files) { sources = []; attach(files); },
    attach,
    async readable() {
      const files = await Promise.all(sources);
      if (cancelled() || await realpath(cwd) !== root) throw new Error('Project access is no longer available.');
      return files.filter(Boolean).map(file => file.path);
    },
    async check(event) {
      if (cancelled()) return denied;
      const { toolName, input } = event;
      if (toolName === 'ask' || toolName === 'inspect_video') return;
      if (toolName === 'bash' || toolName === 'powershell') {
        return typeof input?.command === 'string' && input.command.trim() ? undefined : denied;
      }
      if (!['read', 'edit', 'write'].includes(toolName) || typeof input?.path !== 'string') return denied;
      const read = toolName === 'read';
      const absolute = read ? await resolveReadPathAsync(input.path, cwd) : toolPath(input.path, cwd);
      const target = await destination(absolute);
      const inProject = within(root, target);
      const attached = read && !inProject && (await Promise.all(sources)).some(file =>
        file && (file.folder ? within(file.path, target) : file.path === target));
      if (cancelled()) return denied;
      if (!inProject && !attached) {
        return { block: true, reason: 'File tools can only edit the project and read the project or current attachments. Do not retry through another tool.' };
      }
    },
  };
}
