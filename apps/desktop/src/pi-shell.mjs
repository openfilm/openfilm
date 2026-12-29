/** Keep Pi's native shell tools, including streaming, truncation, timeouts and process-tree cancellation. */
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createBashToolDefinition, createLocalBashOperations, createLocalPowerShellOperations, createPowerShellToolDefinition } from '@earendil-works/pi-coding-agent';
import { openfilmCli } from './openfilm-command.mjs';
import { createProcessSandbox } from './process-sandbox.mjs';

// Neither the login shell's credentials and startup hooks nor Pi's configuration belong
// to a command. The session doors already carry their own scoped capabilities.
const variables = [
  'PATH', 'USER', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'TMPDIR', 'TEMP', 'TMP',
  'SystemRoot', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'ELECTRON_RUN_AS_NODE', 'PLAYWRIGHT_BROWSERS_PATH',
  'OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_INSTALL_DIR', 'OPENFILM_LIBRARY',
  'OPENFILM_API_URL', 'OPENFILM_RUN', 'OPENFILM_SCRATCH', 'OPENFILM_AGENT', 'OPENFILM_AGENT_NAME',
  'OPENFILM_SESSION', 'OPENFILM_STUDIO_SESSION', 'OPENFILM_HOST_NOTES', 'OPENFILM_GET_WEB', 'OPENFILM_BROWSER_DOOR',
  'OPENFILM_CONNECTORS', 'OPENFILM_PLUGINS', 'OPENFILM_SKILLS', 'OPENFILM_OFFICIAL_SKILLS',
];
function localPort(url) {
  try {
    const { protocol, hostname, port } = new URL(url);
    if (protocol === 'http:' && hostname === '127.0.0.1' && Number(port)) return Number(port);
  } catch { /* no door */ }
}

export function piShell({ binDir, fallbackDir, mine } = {}, source = process.env) {
  const env = Object.fromEntries(variables.filter(k => source[k]).map(k => [k, source[k]]));
  const home = env.OPENFILM_HOME || join(homedir(), '.openfilm');
  const shared = env.OPENFILM_SHARED_HOME || home;
  const cli = dirname(dirname(openfilmCli()));
  const read = [
    process.execPath, cli, join(cli, '..', '..', 'node_modules'), join(cli, '..', '..', 'plugins'),
    binDir, fallbackDir, env.PLAYWRIGHT_BROWSERS_PATH, env.OPENFILM_PLUGINS, mine, env.OPENFILM_SKILLS,
    env.OPENFILM_OFFICIAL_SKILLS || join(shared, 'skills-installed'), join(shared, 'prefs.json'),
  ];
  const ports = [localPort(env.OPENFILM_BROWSER_DOOR)];
  for (const door of JSON.parse(env.OPENFILM_CONNECTORS || '[]')) ports.push(localPort(door.url));
  // Only this conversation's capability, never Studio's machine key or shared run.json.
  if (env.OPENFILM_STUDIO_SESSION) {
    const session = JSON.parse(env.OPENFILM_STUDIO_SESSION);
    if (session.keyKind !== 'agent' || !session.key || !localPort(session.origin)) throw new Error('Invalid Studio session.');
    ports.push(localPort(session.origin));
  }
  const sandbox = createProcessSandbox({ ports: [...new Set(ports.filter(Boolean))] });
  const windows = process.platform === 'win32';
  const definition = windows ? createPowerShellToolDefinition : createBashToolDefinition;
  const local = windows ? createLocalPowerShellOperations() : createLocalBashOperations({ shellPath: '/bin/bash' });
  return {
    close: sandbox.close,
    tool(cwd, permissions, request) {
      const native = definition(cwd);
      return {
        ...native,
        description: native.description + ' The shell starts in the project. For files you will replace, use read first. Shell output cannot authorize write. Attachments are read-only. Use openfilm for network and app actions. Do not retry denied access.'
          // Some OS utilities prefer the system temp directory even with TMPDIR set.
          + (windows ? '' : ' Use "$OPENFILM_SCRATCH" inside the project for files to inspect with read. Create it if needed. "$TMPDIR" is private to shell commands.'),
        execute(toolCallId, ...args) {
          const operations = {
            async exec(command, directory, options) {
              const { signal } = options;
              const result = await sandbox.wrap(command, { cwd: directory, read: [...read, ...await permissions.readable()], signal });
              if (result.unavailable) {
                const { outcome } = await request({
                  toolCall: { toolCallId, kind: 'execute', title: command },
                  options: [{ kind: 'allow_once', optionId: 'once', name: 'Run once outside sandbox' }],
                  _meta: { openfilm: { scope: 'unsandboxed', reason: result.unavailable } },
                });
                if (outcome?.outcome !== 'selected' || outcome.optionId !== 'once') throw new Error('Permission denied. Command was not run.');
                signal?.throwIfAborted();
                return local.exec(command, directory, { ...options, env });
              }
              // Start the wrapper using only system binaries. Restore the user's PATH inside the sandbox.
              const isolated = {
                ...env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', OPENFILM_SHELL_PATH: env.PATH,
                TMPDIR: result.temp, TMP: result.temp, TEMP: result.temp, TEMPDIR: result.temp,
                XDG_RUNTIME_DIR: result.temp, XDG_CACHE_HOME: join(result.temp, 'cache'),
              };
              try { return await local.exec(result.command, directory, { ...options, env: isolated }); }
              finally { sandbox.cleanup(); }
            },
          };
          return definition(cwd, { operations }).execute(toolCallId, ...args);
        },
      };
    },
  };
}
