// Run by startApart (project-studio.mjs): starts a person's editor and ends, so the editor belongs to no program of
// OpenFilm's. On Windows a program is ended together with everything it started, found by who started whom: an editor
// started by the connector itself would go with it, unsaved work and all, when the connector is disconnected.
import { spawn } from 'node:child_process';

const [cwd, app, ...args] = process.argv.slice(2);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(app, args, { cwd, env, detached: true, stdio: 'ignore', windowsHide: false, shell: false });
child.once('error', (error) => { process.stderr.write(error.message); process.exitCode = 1; });
child.once('spawn', () => { child.unref(); process.stdout.write(child.pid + '\n'); });
