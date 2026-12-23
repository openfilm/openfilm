// @ts-check
/**
 * Agent save-to-library end to end, all on an isolated Studio (its own HOME / OPENFILM_HOME / SAVED / port 0):
 * the CLI runs as a separate process with a real agent key (run.json keyKind: 'agent', as the desktop app gives its
 * agents), against a real canvas board, and one case compares with a real right-click › Save to Library in Chromium.
 * The CLI is spawned asynchronously so this test process's Studio can answer its requests meanwhile.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OPENFILM_BIN } from 'openfilm/plugin-server';
import { after, before, test } from 'node:test';

const REAL_HOME = process.env.HOME;
const scratch = await realpath(await mkdtemp(join(tmpdir(), 'of-save-lib-agent-')));
const ENV_KEYS = ['HOME', 'PLAYWRIGHT_BROWSERS_PATH', 'OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_SAVED', 'OPENFILM_EXPORTS', 'OPENFILM_TRASH_DIR', 'OPENFILM_AGENT', 'OPENFILM_SESSION', 'OPENFILM_AGENT_NAME'];
const savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));

process.env.HOME = join(scratch, 'os-home');
process.env.PLAYWRIGHT_BROWSERS_PATH = join(REAL_HOME, 'Library/Caches/ms-playwright');
process.env.OPENFILM_HOME = join(scratch, 'ohome');
process.env.OPENFILM_SHARED_HOME = process.env.OPENFILM_HOME;
process.env.OPENFILM_LIBRARY = join(scratch, 'projects');
process.env.OPENFILM_SAVED = join(scratch, 'saved');
process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
process.env.OPENFILM_NO_BROWSER = '1';
delete process.env.OPENFILM_AGENT;
delete process.env.OPENFILM_SESSION;
delete process.env.OPENFILM_AGENT_NAME;

const { startStudio } = await import('openfilm/server');
const { openProject, agentKeyOf } = await import('openfilm/kernel/server/projects');
const { showWorkbench } = await import('openfilm/testing/show-workbench');
const { chromium } = await import('playwright-core');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PNG_ALT = Buffer.concat([PNG, Buffer.from('same-name-different-bytes')]);
const PNG_UNIQUE = Buffer.concat([PNG, Buffer.from('unique-shared-asset')]);

/** @type {import('openfilm/server').Studio | any} */
let studio;
let project, partDir, root, savedRoot, agentKey;
/** @type {import('playwright-core').Browser | undefined} */
let browser;

before(async () => {
  root = join(process.env.OPENFILM_LIBRARY, 'Film');
  partDir = join(root, 'timelines', 'Vertical');
  await mkdir(join(root, 'assets'), { recursive: true });
  await mkdir(partDir, { recursive: true });
  await writeFile(join(root, 'film.html'), '<!doctype html><script>window.film={duration:1,frame(){}}</script>');
  await writeFile(join(partDir, 'film.html'), '<!doctype html><script>window.film={duration:1,frame(){}}</script>');
  await writeFile(join(root, 'assets', 'pic.png'), PNG);
  await writeFile(join(root, 'assets', 'v1.png'), PNG);
  await writeFile(join(root, 'assets', 'v2.png'), PNG_ALT);
  await writeFile(join(root, 'assets', 'from-part-shared.png'), PNG_UNIQUE);
  await writeFile(join(partDir, 'local.png'), PNG_ALT);
  await mkdir(join(root, '.openfilm'), { recursive: true });
  await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({
    nodes: [
      { id: 'pic', x: 40, y: 40, w: 240, h: 135, path: 'assets/pic.png' },
      { id: 'multi', x: 340, y: 40, w: 260, h: 180, make: 'image', prompt: 'a lamp', versions: ['assets/v1.png', 'assets/v2.png'], path: 'assets/v2.png' },
      { id: 'partPic', x: 640, y: 40, w: 240, h: 135, path: 'timelines/Vertical/local.png' },
      { id: 'note', x: 40, y: 260, w: 200, h: 100, text: 'A note' },
      { id: 'pending', x: 340, y: 260, w: 240, h: 160, make: 'image', prompt: 'not made yet' },
    ],
    edges: [],
  }));

  project = await openProject(root);
  await openProject(partDir);
  savedRoot = process.env.OPENFILM_SAVED;
  await mkdir(join(savedRoot, '我的文件'), { recursive: true });
  await mkdir(join(savedRoot, '道具'), { recursive: true });
  await writeFile(join(savedRoot, '.openfilm-shelf.json'), JSON.stringify({ version: 1, shelf: ['saved/我的文件', 'saved/道具'], hidden: [] }));

  studio = await startStudio({ port: 0, openBrowser: () => {} });
  assert.notEqual(studio.port, 4757, 'never the person\'s Studio port');
  agentKey = agentKeyOf(studio.key);
  await mkdir(process.env.OPENFILM_HOME, { recursive: true });
  const runFile = join(process.env.OPENFILM_HOME, 'run.json');
  await writeFile(runFile, JSON.stringify({ pid: process.pid, origin: studio.origin, pagesOrigin: studio.pagesOrigin, key: agentKey, keyKind: 'agent' }));
  const runJsonText = await readFile(runFile, 'utf8');
  const runJson = JSON.parse(runJsonText);
  assert.equal(runJson.keyKind, 'agent');
  assert.equal(runJson.key, agentKey);
  assert.ok(!runJsonText.includes(studio.key), 'person key is never on disk for the agent');
});

after(async () => {
  await browser?.close();
  await studio?.close();
  for (const [k, v] of savedEnv) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Run the real openfilm CLI asynchronously with an agent env (only the agent key is reachable). */
function cli(args, cwd = root, extraEnv = {}) {
  return new Promise((resolvePromise, reject) => {
    const env = {
      ...process.env,
      OPENFILM_AGENT: 'app:test-save-library-conv',
      OPENFILM_AGENT_NAME: 'test-save-library-agent',
      OPENFILM_SESSION: 'sess-save-library-1',
      ...extraEnv,
    };
    assert.ok(!JSON.stringify(env).includes(studio.key), 'person key never reaches the child environment');
    const child = spawn(process.execPath, [OPENFILM_BIN, 'canvas', 'save-library', ...args], { cwd, env });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('CLI timed out: ' + stderr + stdout)); }, 60_000);
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolvePromise({ status: code, stdout, stderr }); });
  });
}

async function agentApi(method, route, body) {
  const res = await fetch(studio.origin + route, {
    method,
    headers: { 'x-studio-key': agentKey, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function libraryFiles(place) {
  return (await readdir(join(savedRoot, place))).filter((f) => !f.startsWith('.')).sort();
}

test('negative control: the agent key is not the person (person-only route 403, library locations open)', async () => {
  const voices = await agentApi('POST', '/api/voices', {});
  assert.equal(voices.status, 403);
  const libGet = await agentApi('GET', '/api/locations');
  assert.equal(libGet.status, 200);
  assert.equal(libGet.body.saved.path, savedRoot);
});

test('saves by --files (repeated flags and JSON array) into an existing folder and into the default place', async () => {
  const explicit = await cli(['--files', 'assets/pic.png', '--files', 'assets/v2.png', '--into', 'saved/道具']);
  assert.equal(explicit.status, 0, explicit.stderr + explicit.stdout);
  assert.match(explicit.stdout, /saved\/道具\/pic\.png/);
  assert.match(explicit.stdout, /saved\/道具\/v2\.png/, 'every listed file is saved');

  const viaJson = await cli(['--files', '["assets/pic.png"]', '--into', 'saved/道具']);
  assert.equal(viaJson.status, 0, viaJson.stderr + viaJson.stdout);
  assert.equal((await libraryFiles('道具')).filter((f) => f.startsWith('pic')).length, 1, 'same bytes reuse the copy');

  const def = await cli(['--files', 'assets/v1.png']);
  assert.equal(def.status, 0, def.stderr + def.stdout);
  assert.match(def.stdout, /saved\/我的文件\/v1\.png/, 'omitted --into lands on the first shelf place');
  assert.deepEqual(await readFile(join(savedRoot, '我的文件', 'v1.png')), PNG);
  assert.deepEqual(await readFile(join(root, 'assets', 'pic.png')), PNG, 'project original untouched');
  assert.equal(existsSync(join(scratch, 'projects', 'Film', 'saved', '道具', 'pic.png')), false, 'not saved into a project-local folder');
});

test('saves by --nodes: multi-version saves the version currently shown, and follows switching it', async () => {
  const v2 = await cli(['--nodes', 'multi', '--into', 'saved/道具']);
  assert.equal(v2.status, 0, v2.stderr + v2.stdout);
  assert.deepEqual(await readFile(join(savedRoot, '道具', 'v2.png')), PNG_ALT);

  const board = await (await fetch(`${studio.origin}/api/plugins/canvas/projects/${project.id}/boards/main`, { headers: { 'x-studio-key': agentKey } })).json();
  const nodes = board.nodes.map((/** @type {any} */ n) => n.id === 'multi' ? { ...n, path: 'assets/v1.png' } : n);
  const put = await fetch(`${studio.origin}/api/plugins/canvas/projects/${project.id}/boards/main`, {
    method: 'PUT',
    headers: { 'x-studio-key': agentKey, 'content-type': 'application/json' },
    body: JSON.stringify({ nodes, edges: board.edges, base: board.rev }),
  });
  assert.equal(put.status, 200);

  const v1 = await cli(['--nodes', 'multi', '--into', 'saved/道具']);
  assert.equal(v1.status, 0, v1.stderr + v1.stdout);
  assert.match(v1.stdout, /saved\/道具\/v1\.png/);
  assert.deepEqual(await readFile(join(savedRoot, '道具', 'v1.png')), PNG);
});

test('bad inputs save nothing: nonexistent into never creates a folder, bad file does not half-save, nodes without files fail', async () => {
  const beforeDir = await libraryFiles('道具');

  const noInto = await cli(['--files', 'assets/pic.png', '--into', 'saved/不存在的文件夹']);
  assert.equal(noInto.status, 1, noInto.stderr + noInto.stdout);
  assert.match(noInto.stdout, /not an existing folder in the library/);
  assert.equal(existsSync(join(savedRoot, '不存在的文件夹')), false, 'never creates a missing into folder');

  const fileAsInto = await cli(['--files', 'assets/pic.png', '--into', 'saved/我的文件/v1.png']);
  assert.equal(fileAsInto.status, 1, fileAsInto.stderr + fileAsInto.stdout);

  const partial = await cli(['--files', 'assets/pic.png', '--files', 'assets/does-not-exist.png', '--into', 'saved/道具']);
  assert.equal(partial.status, 1, partial.stderr + partial.stdout);
  assert.match(partial.stdout, /no file in the project/);
  assert.deepEqual(await libraryFiles('道具'), beforeDir, 'valid sibling file was not partially saved');

  for (const id of ['note', 'pending', 'ghost']) {
    const r = await cli(['--nodes', id, '--into', 'saved/道具']);
    assert.equal(r.status, 1, `node ${id} must fail`);
  }
  const both = await cli(['--files', 'assets/pic.png', '--nodes', 'pic', '--into', 'saved/道具']);
  assert.equal(both.status, 2, 'schema/XOR misuse exits 2');
  assert.deepEqual(await libraryFiles('道具'), beforeDir);
});

test('result matches right-click Save to Library on a real board in Chromium', { timeout: 120_000 }, async () => {
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN', reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();

    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    const save = page.locator('#ctxmenu-save');
    await save.waitFor();
    await page.waitForFunction(() => {
      const b = document.querySelector('#ctxmenu-save');
      return b && !b.disabled && b.getAttribute('aria-haspopup') === 'menu';
    });
    await save.click();
    const target = page.locator('[id="ctxmenu-sub-我的文件"]');
    await target.waitFor();
    const resp = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await target.click();
    const uiJson = await (await resp).json();
    assert.deepEqual(uiJson, { paths: ['saved/我的文件/pic.png'] });

    /* agent saves the exact same node into the same folder: same library path, independent copy, same bytes */
    const agent = await cli(['--nodes', 'pic', '--into', 'saved/我的文件']);
    assert.equal(agent.status, 0, agent.stderr + agent.stdout);
    assert.match(agent.stdout, /saved\/我的文件\/pic\.png/);
    assert.deepEqual(await readFile(join(savedRoot, '我的文件', 'pic.png')), PNG);
    assert.deepEqual(await libraryFiles('我的文件'), ['pic.png', 'v1.png']);
  } finally {
    await context.close();
  }
});

test('run from a timeline subfolder: node and file paths resolve against the outer project home', async () => {
  const res = await cli(['--nodes', 'partPic', '--nodes', 'pic', '--into', 'saved/道具'], partDir);
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /saved\/道具\/local\.png/);
  assert.deepEqual(await readFile(join(savedRoot, '道具', 'local.png')), PNG_ALT, 'part\'s own file found from outer root');
  assert.deepEqual(await readFile(join(savedRoot, '道具', 'pic.png')), PNG, 'shared asset resolved to outer project');

  /* unique asset proves which folder it came from without name collisions */
  const unique = await cli(['--files', '../../assets/from-part-shared.png', '--into', 'saved/道具'], partDir);
  assert.equal(unique.status, 0, unique.stderr + unique.stdout);
  assert.deepEqual(await readFile(join(savedRoot, '道具', 'from-part-shared.png')), PNG_UNIQUE);

  /* Studio was never restarted or replaced by ensureStudio */
  const runJson = JSON.parse(await readFile(join(process.env.OPENFILM_HOME, 'run.json'), 'utf8'));
  assert.equal(runJson.origin, studio.origin);
  assert.equal(runJson.keyKind, 'agent');
  assert.ok((await agentApi('GET', '/api/health')).status === 200);
});
