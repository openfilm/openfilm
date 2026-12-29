/**
 * The sandbox runtime owns one policy and a pair of filtering proxies per process.
 * Use it only in a dedicated worker, never the Electron main process. Keep the network
 * grants fixed for its lifetime. File grants are passed afresh on every execution.
 */
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const linux = process.platform === 'linux';
const seccomp = linux && fileURLToPath(new URL(`../vendor/seccomp/${process.arch}/apply-seccomp`, import.meta.resolve('@anthropic-ai/sandbox-runtime')));

// The runtime allows reads by default. Start at / and reopen only the OS, toolchain
// and explicit grants. Every dynamic path is literal, including brackets and stars.
const system = [
  '/bin', '/sbin', '/lib', '/lib64', '/dev', '/usr/bin', '/usr/sbin', '/usr/share', '/usr/lib',
  '/usr/lib64', '/usr/libexec', '/usr/local/bin', '/usr/local/lib', '/usr/local/share',
  '/etc/ssl', '/etc/hosts', '/etc/localtime', '/etc/ld.so.cache', '/etc/passwd', '/etc/group',
  ...(process.platform === 'darwin' ? [
    '/System', '/private/var/select', '/Library/Developer', '/Library/Fonts', '/usr/local/Cellar',
    '/usr/local/opt', '/usr/local/etc/openssl@3', '/opt/homebrew/etc/openssl@3',
    '/opt/homebrew/bin', '/opt/homebrew/lib', '/opt/homebrew/opt', '/opt/homebrew/share', '/opt/homebrew/Cellar',
  ] : ['/etc/fonts', '/var/cache/fontconfig']),
].filter(existsSync).map(path => realpathSync(path));
// Seatbelt also denies traversal of /tmp, /etc and /var if their symlinks are
// hidden. Deny their targets under /private while keeping those links traversable.
const denyRead = process.platform === 'darwin'
  ? readdirSync('/', { withFileTypes: true }).filter(file => !file.isSymbolicLink()).map(file => literal('/' + file.name))
  : ['/'];
function literal(path) { return { path, literal: true }; }

export async function sandboxUnavailable() {
  if (!['darwin', 'linux'].includes(process.platform)) return 'OpenFilm shell isolation requires macOS or Linux.';
  const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime');
  if (!SandboxManager.isSupportedPlatform()) return 'The system sandbox is unavailable on this platform.';
  if (linux && !existsSync(seccomp)) return 'The Linux sandbox needs its seccomp helper.';
  if (process.platform === 'darwin' && !existsSync('/usr/bin/sandbox-exec')) return 'sandbox-exec is missing.';
  const { errors, warnings } = await SandboxManager.checkDependenciesAsync();
  // SRT treats missing Unix socket filtering as a warning. A desktop session requires it.
  return [...errors, ...warnings.filter(w => w.includes('seccomp'))].join('\n') || null;
}

export function createProcessSandbox({ ports }) {
  let ready, manager, temp;
  const previous = process.env.CLAUDE_CODE_TMPDIR;
  async function initialize() {
    const unavailable = await sandboxUnavailable();
    if (unavailable) return unavailable;
    const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime');
    temp = realpathSync(mkdtempSync(join(tmpdir(), 'openfilm-shell-')));
    // Override the runtime's shared /tmp/claude, also removed from the write grants below.
    process.env.CLAUDE_CODE_TMPDIR = temp;
    manager = SandboxManager;
    await manager.initialize({
      network: {
        strictAllowlist: true, deniedDomains: [],
        // Linux has a private network namespace. The runtime's proxy is the only route out.
        allowedDomains: linux ? ports.map(port => `127.0.0.1:${port}`) : [],
        ...(!linux ? { allowLocalPorts: ports } : {}),
      },
      ...(linux ? { seccomp: { applyPath: seccomp } } : {}),
      filesystem: { denyRead, allowWrite: [], denyWrite: [] },
    });
    return null;
  }

  return {
    async wrap(command, { cwd, read, signal }) {
      // Only a known missing prerequisite can be offered for one-time approval.
      // A policy error, wrapped-command failure or cancellation never gets a plain retry.
      const unavailable = await (ready ??= initialize());
      if (unavailable) return { unavailable };
      signal?.throwIfAborted();
      const write = [realpathSync(cwd), temp];
      // bubblewrap starts the relay and seccomp helper inside its mount namespace.
      const helpers = linux ? [seccomp, manager.getLinuxHttpSocketPath(), manager.getLinuxSocksSocketPath()] : [];
      const filesystem = {
        denyRead,
        allowRead: [...new Set([...system, ...helpers, ...write, ...read].filter(p => p && isAbsolute(p)))].map(literal),
        allowWrite: write.map(literal), denyWrite: ['/tmp/claude', '/private/tmp/claude'],
      };
      const setup = 'export PATH="$OPENFILM_SHELL_PATH"; unset OPENFILM_SHELL_PATH\n'
        + (linux ? 'unset NO_PROXY no_proxy; export NODE_USE_ENV_PROXY=1\n' : '');
      const wrapped = await manager.wrapWithSandbox(setup + command, '/bin/bash', { filesystem }, signal);
      if (!wrapped || wrapped === command || wrapped === setup + command) throw new Error('Could not isolate this command.');
      return { command: wrapped, temp };
    },
    cleanup() { manager?.cleanupAfterCommand(); },
    async close() {
      try { await manager?.reset(); }
      finally {
        if (temp) {
          if (previous === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
          else process.env.CLAUDE_CODE_TMPDIR = previous;
          rmSync(temp, { recursive: true, force: true });
        }
      }
    },
  };
}
