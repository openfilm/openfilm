// @ts-check
/**
 * A file shown in the system's file manager, selected: Finder on a Mac, Explorer on Windows (the file selected), the
 * folder it is in elsewhere. Never through a shell; nothing happens where there is none.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';

/** A file in the system's file manager, selected. @param {string} file */
export function reveal(file) {
  /* Explorer takes `/select,"<path>"` as one argument, quoted inside: Node's own quoting of a path with spaces it
     does not read (export names always have spaces) */
  if (process.platform === 'win32') {
    try { spawn('explorer.exe', [`/select,"${file}"`], { stdio: 'ignore', detached: true, windowsVerbatimArguments: true }).on('error', () => {}).unref(); } catch { /* no file manager */ }
    return;
  }
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', '-R', file] : ['xdg-open', join(file, '..')];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* no file manager */ }
}
