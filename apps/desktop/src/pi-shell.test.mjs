import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import { openfilmCli } from './openfilm-command.mjs';
import { piPermissions } from './pi-permissions.mjs';
import { piShell } from './pi-shell.mjs';
import { sandboxUnavailable } from './process-sandbox.mjs';

async function fixture(t, request, env = {}) {
  const root = mkdtempSync(join(tmpdir(), 'of-shell-'));
  const cwd = join(root, 'Project [1]');
  mkdirSync(cwd);
  const permissions = await piPermissions({ cwd, cancelled: () => false });
  const shell = piShell({}, { ...process.env, OPENFILM_HOME: join(root, 'home'), ...env });
  t.after(async () => { await shell.close(); rmSync(root, { recursive: true, force: true }); });
  const tool = shell.tool(cwd, permissions, request);
  const run = (command, id = 'call') => tool.execute(id, { command, timeout: 10 }, new AbortController().signal);
  return { root, cwd, permissions, run, tool };
}

const skip = await sandboxUnavailable() ?? false;

test('the system sandbox confines child processes, file links, credentials, temporary files and network access', { skip }, async t => {
  const hits = [];
  async function serve(value) {
    const server = createServer((_req, res) => { hits.push(value); res.end(value); });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    t.after(() => server.close());
    return 'http://127.0.0.1:' + server.address().port;
  }
  const allowed = await serve('scoped'), blocked = await serve('unrelated');
  const { root, cwd, permissions, run } = await fixture(t, () => assert.fail('no retry outside the sandbox'), {
    OPENFILM_BROWSER_DOOR: allowed, OPENFILM_BYOK_KEY_test: 'private-value', GITHUB_TOKEN: 'private-value',
  });
  const input = join(root, 'asset [1].txt');
  writeFileSync(input, 'clip');
  writeFileSync(join(root, 'asset 1.txt'), 'private-value');
  writeFileSync(join(root, 'secret'), 'private-value');
  symlinkSync(join(root, 'secret'), join(cwd, 'link'));
  permissions.newTurn([{ kind: 'file', path: input }]);
  const result = await run(`set -e
cat '../asset [1].txt' > out
echo local > "$TMPDIR/output"
for path in '../asset 1.txt' ../secret link; do
  if cat "$path"; then exit 1; fi
done
# Linux may let a child write a private, disposable overlay. Check the host originals below.
echo changed > link || true
echo changed > '../asset [1].txt' || true
env | grep 'private-value' && exit 1
"${process.execPath}" -e 'fetch(process.env.OPENFILM_BROWSER_DOOR).then(r => r.text()).then(console.log); fetch("${blocked}").catch(() => {})'`);
  assert.ok(!result.isError, result.content[0].text);
  assert.match(result.content[0].text, /scoped/);
  assert.deepEqual(hits, ['scoped']);
  assert.equal(readFileSync(join(cwd, 'out'), 'utf8'), 'clip');
  assert.equal(readFileSync(input, 'utf8'), 'clip');
  assert.equal(readFileSync(join(root, 'secret'), 'utf8'), 'private-value');
  permissions.newTurn();
  assert.equal((await run("cat '../asset [1].txt'")).isError, true);
  t.mock.method(SandboxManager, 'wrapWithSandbox', async command => command);
  await assert.rejects(run('touch unwrapped'), /isolate/);
  assert.ok(!readdirSync(cwd).includes('unwrapped'));
});

test('shell utilities and child runtimes share one private temporary directory', { skip }, async t => {
  const { run, tool } = await fixture(t, () => assert.fail('unexpected approval'));
  assert.match(tool.description, /\$OPENFILM_SCRATCH.*read/);
  assert.match(tool.description, /\$TMPDIR/);
  const result = await run(`set -eu
work=$(mktemp -d "$TMPDIR/work.XXXXXXXX")
file=$(mktemp "$work/frame.XXXXXXXX")
echo good > "$file"
test "$(cat "$file")" = good
test "$TMPDIR" = "$TMP"
test "$TMPDIR" = "$TEMP"
test "$TMPDIR" = "$TEMPDIR"
test "$TMPDIR" = "$XDG_RUNTIME_DIR"
mkdir -p "$XDG_CACHE_HOME"
echo good > "$XDG_CACHE_HOME/frame"
"${process.execPath}" -e 'console.log(require("node:os").tmpdir())'`);
  assert.ok(!result.isError, result.content[0].text);
  const temp = result.content[0].text.trim();
  assert.notEqual(temp, realpathSync(tmpdir()));
  assert.equal(statSync(temp).mode & 0o777, 0o700);
  if (process.platform === 'darwin') {
    // Darwin can return a different directory via confstr. Never grant the whole shared directory.
    const check = await run('shared=$(getconf DARWIN_USER_TEMP_DIR) && test -n "$shared" && test ! -w "$shared"');
    assert.ok(!check.isError, check.content[0].text);
  }
});

test('an unavailable sandbox offers only the displayed command, once, and rejects a second call or an error', async t => {
  t.mock.method(SandboxManager, 'checkDependenciesAsync', async () => ({ errors: ['missing sandbox dependency'], warnings: [] }));
  const calls = [];
  const { cwd, run } = await fixture(t, request => {
    calls.push(request);
    if (calls.length === 3) throw new Error('client gone');
    return { outcome: { outcome: 'selected', optionId: calls.length === 1 ? 'once' : 'always' } };
  });
  const command = 'echo ok > approved.txt';
  await run(command, 'first');
  assert.equal(calls[0].toolCall.title, command);
  assert.equal(calls[0].toolCall.toolCallId, 'first');
  assert.equal(calls[0]._meta.openfilm.scope, 'unsandboxed');
  assert.ok(calls[0]._meta.openfilm.reason);
  assert.deepEqual(calls[0].options.map(option => option.kind), ['allow_once']);
  await assert.rejects(run('echo bad > second.txt', 'second'), /Permission denied/);
  await assert.rejects(run('echo bad > third.txt', 'third'), /client gone/);
  assert.deepEqual(readdirSync(cwd), ['approved.txt']);
});

test('only the conversation key reaches Studio and a rejected project action is never retried locally', { skip }, async t => {
  const calls = [];
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/health') return res.end(JSON.stringify({ product: 'openfilm-studio', version: 'test' }));
    calls.push([req.method, new URL(req.url, 'http://studio').pathname, req.headers['x-studio-key'], req.headers['x-openfilm-session']]);
    res.writeHead(403).end(JSON.stringify({ error: 'revoked' }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const { root, cwd, run } = await fixture(t, () => assert.fail(), {
    OPENFILM_AGENT: 'app:conversation', OPENFILM_HOST_NOTES: '1',
    OPENFILM_STUDIO_SESSION: JSON.stringify({ origin, key: 'scoped', keyKind: 'agent' }),
  });
  mkdirSync(join(root, 'home'));
  const machineKey = join(root, 'home', 'run.json');
  writeFileSync(machineKey, JSON.stringify({ origin, key: 'machine' }));
  writeFileSync(join(cwd, 'film.html'), '<html><body><section></section></body></html>');
  const result = await run(`if cat "${relative(cwd, machineKey)}"; then exit 1; fi
"${process.execPath}" "${openfilmCli()}" film look --check`);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /revoked/);
  assert.deepEqual(calls, [['POST', '/api/actions/film/look', 'scoped', 'conversation']]);
});
