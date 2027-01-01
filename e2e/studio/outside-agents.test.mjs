/* An agent outside OpenFilm: a film's whole work through `openfilm mcp` over standard input and output, with a Studio it
   starts itself, everything (the person's folders, 剪映's drafts) in a scratch folder; the same export and versions as
   commands; and Settings' page that says how one is connected. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const BIN = fileURLToPath(new URL('../../packages/openfilm/bin/openfilm.mjs', import.meta.url));

/** A computer of its own: folders in a scratch one, a port of its own, and what runs `openfilm` there. */
async function computer() {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'of-outside-')));
  const port = await new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => done(p)); }); });
  const env = {
    ...process.env, HOME: join(at, 'person'), USERPROFILE: join(at, 'person'), LOCALAPPDATA: join(at, 'person', 'AppData'),
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), process.platform === 'darwin' ? 'Library/Caches' : process.platform === 'win32' ? 'AppData/Local' : '.cache', 'ms-playwright'),
    OPENFILM_HOME: join(at, 'home'), OPENFILM_LIBRARY: join(at, 'films'), OPENFILM_SAVED: join(at, 'saved'), OPENFILM_EXPORTS: join(at, 'exports'),
    OPENFILM_TRASH_DIR: join(at, 'trash'), OPENFILM_SKILLS: join(at, 'skills'), OPENFILM_STUDIO_PORT: String(port),
    OPENFILM_NO_BROWSER: '1', OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_NO_STATS: '1',
  };
  for (const name of ['OPENFILM_SHARED_HOME', 'OPENFILM_AGENT', 'OPENFILM_SESSION', 'OPENFILM_HOST_NOTES', 'OPENFILM_RUN']) delete env[name];
  mkdirSync(join(at, 'person'), { recursive: true });
  mkdirSync(join(at, 'somewhere'));
  return {
    at, env,
    cli: (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: 'utf8', timeout: 90_000 }),
    async done() {
      let run = null;
      try { run = JSON.parse(readFileSync(join(env.OPENFILM_HOME, 'run.json'), 'utf8')); } catch { /* none was started */ }
      if (run?.pid) {
        try { process.kill(run.pid); } catch { /* gone */ }
        for (let i = 0; i < 100; i++) { try { process.kill(run.pid, 0); } catch { break; } await new Promise((r) => setTimeout(r, 50)); }
      }
      rmSync(at, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

/** An agent's host: `openfilm mcp` started where the host happens to run, its tools called by name. */
function host({ env, at }) {
  const child = spawn(process.execPath, [BIN, 'mcp'], { cwd: join(at, 'somewhere'), env, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map();
  const notes = [];
  let id = 0;
  createInterface({ input: child.stdout }).on('line', (line) => {
    const said = JSON.parse(line);
    if (said.id === undefined) notes.push(said); else { waiting.get(said.id)(said); waiting.delete(said.id); }
  });
  const ask = (method, params) => new Promise((done) => { waiting.set(++id, done); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const call = async (name, args = {}, more = {}) => (await ask('tools/call', { name, arguments: args, ...more })).result;
  const told = (answer) => answer.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  return {
    ask, call, notes,
    /* what a tool says, which must have worked */
    does: async (name, args, more) => { const answer = await call(name, args, more); assert.equal(answer.isError, false, `${name}: ${told(answer)}`); return Object.assign(told(answer) ? new String(told(answer)) : new String(''), { pictures: answer.content.filter((c) => c.type === 'image') }); },
    fails: async (name, args) => { const answer = await call(name, args); assert.equal(answer.isError, true, `${name}: ${told(answer)}`); return told(answer); },
    end: () => new Promise((done) => { child.on('exit', done); child.stdin.end(); }),
  };
}

test('an agent with no shell makes a project, brings footage in, cuts it, looks at it, exports it for other editors and goes back a version', { timeout: 180_000 }, async () => {
  const mac = await computer();
  const agent = host(mac);
  const drafts = join(mac.at, 'person', 'Movies', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft');
  try {
    const clip = join(mac.at, 'shot one.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'sine=440:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
    if (process.platform === 'darwin') mkdirSync(drafts, { recursive: true });

    const { result } = await agent.ask('initialize', { protocolVersion: '2025-06-18' });
    assert.match(result.instructions, /No project is open yet/);
    assert.match(await agent.fails('film_look'), /project/);
    assert.match(await agent.fails('list_files'), /No project is open yet/);
    assert.match(String(await agent.does('open')), /No projects yet/);

    /* by a name, in the person's projects folder, not where the host runs */
    const film = join(mac.at, 'films', 'Harbour');
    assert.match(String(await agent.does('open', { project: 'Harbour' })), /Harbour/);
    assert.ok(existsSync(join(film, '.openfilm', 'id')));
    assert.deepEqual(readdirSync(join(mac.at, 'somewhere')), []);
    assert.match(String(await agent.does('open')), /Harbour {2}.*\(open now\)/);

    assert.match(await agent.fails('bring_in', { paths: [join(mac.at, 'none.mp4')] }), /Nothing was brought in/);
    const landed = String(await agent.does('bring_in', { paths: [clip] }));
    assert.match(landed, /^assets\//);
    await agent.does('cut_add', { files: [landed] });
    assert.match(String(await agent.does('read_file', { path: 'film.html' })), /<video/);
    await agent.does('write_file', { path: 'title.html', content: '<!doctype html><h1>Harbour</h1><script type="module">window.film = { frame() {} };</script>\n' });

    const looked = await agent.does('film_look', { target: ['0.5', '1.5'] });
    assert.equal(looked.pictures.length, 1);
    assert.match(looked.pictures[0].mimeType, /^image\/(png|jpeg)$/);
    assert.ok(Buffer.from(looked.pictures[0].data, 'base64').length > 1000);

    /* kept, spoilt, put back; what was there is a version too */
    assert.match(String(await agent.does('film_history')), /No versions kept yet|\d{4}-\d\d-\d\d/);
    const kept = /version ([0-9a-f]{10})/.exec(await agent.does('film_history', { do: 'save', version: 'The good one' }))[1];
    const good = readFileSync(join(film, 'film.html'), 'utf8');
    await agent.does('write_file', { path: 'film.html', content: '<!doctype html><section></section>\n' });
    assert.match(String(await agent.does('film_history')), new RegExp(`${kept} .*The good one`));
    assert.match(await agent.fails('film_history', { do: 'restore', version: 'ffffffffff' }), /no version starts with/);
    assert.match(String(await agent.does('film_history', { do: 'restore', version: kept })), /What was there is version/);
    assert.equal(readFileSync(join(film, 'film.html'), 'utf8'), good);

    /* for other editors, several at once, as a host may ask */
    const [xml, fcpxml, jianying, gif] = await Promise.all([
      agent.does('film_export', { kind: 'nle', format: 'xml' }), agent.does('film_export', { kind: 'nle', format: 'fcpxml' }),
      agent.does('film_export', { kind: 'nle', format: 'jianying' }), agent.does('film_export', { kind: 'gif', range: [0, 1], width: 160, folder: join(mac.at, 'for me') }),
    ]);
    const first = (said) => /→ (.+)/.exec(said)[1];
    assert.match(first(xml), /\.xml$/);
    assert.match(readFileSync(first(xml), 'utf8'), /<xmeml/);
    assert.match(String(xml), /its media: .*media/);
    assert.match(readFileSync(first(fcpxml), 'utf8'), /<fcpxml/);
    assert.ok(existsSync(first(jianying)));
    if (process.platform === 'darwin') assert.ok(first(jianying).startsWith(drafts), 'a 剪映 draft is where 剪映 lists its own');
    assert.ok(first(gif).startsWith(join(mac.at, 'for me')) && existsSync(first(gif)));
    const poster = await agent.does('film_export', { kind: 'poster', at: [1], format: 'jpg' }, { _meta: { progressToken: 'poster' } });
    assert.equal(poster.pictures.length, 1);
    assert.ok(agent.notes.some((n) => n.method === 'notifications/progress' && n.params.progressToken === 'poster'), 'how far it is, to a host that asks');
    assert.match(await agent.fails('film_export', { kind: 'nle', format: 'aep' }), /xml, fcpxml, otio, jianying or capcut/);

    /* another timeline of the project: the film's tools are about it, the files still the whole project's */
    await agent.does('write_file', { path: 'timelines/Tall/film.html', content: good.replace('width=1920, height=1080', 'width=1080, height=1920').replace('src="assets/', 'src="../../assets/') });
    await agent.does('open', { project: 'timelines/Tall' });
    assert.match(String(await agent.does('film_look', { target: ['1'] })), /film {2}1080×1920/);
    assert.match(String(await agent.does('list_files')), /^film\.html /m);
    await agent.does('open', { project: film });
    assert.match(String(await agent.does('film_look', { target: ['1'] })), /film {2}1920×1080/);

    /* the same two as commands, from the project's folder */
    const cli = mac.cli(['film', 'export', 'gif', '--range', '[0,1]', '--width', '160', '--name', 'short', '--folder', 'out'], film);
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(readdirSync(join(film, 'out')), ['short.gif']);
    /* a GIF that moves is looked at by its times */
    const gifLook = mac.cli(['film', 'look', 'out/short.gif', '0.5'], film);
    assert.match(gifLook.stdout, /short-0\.5s\.(png|jpg)/, gifLook.stderr);
    assert.match(mac.cli(['film', 'history'], film).stdout, /The good one/);
    assert.equal(mac.cli(['film', 'export'], film).status, 2, 'which kind: a wrong command');
    assert.equal(mac.cli(['film', 'export', 'gif'], join(mac.at, 'somewhere')).status, 2, 'no project');
  } finally { await agent.end(); await mac.done(); }
});

test('Settings says how to connect an agent, each text copied as it is shown, and what the plugins on let it do', { timeout: 90_000 }, async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-outside-page-')));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'SKILLS', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map([...names, 'COMMAND'].map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  process.env.OPENFILM_COMMAND = '/Users/me/.openfilm/bin/openfilm';
  let studio, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    for (const [language, name, prompt, film] of [
      ['zh-CN', 'MCP', '请先运行 `/Users/me/.openfilm/bin/openfilm`，按照返回的说明使用 OpenFilm。准备好后告诉我。', '影片'],
      ['en', 'MCP', 'Run `/Users/me/.openfilm/bin/openfilm` first and follow its instructions to use OpenFilm. Tell me when you’re ready.', 'Film'],
    ]) {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript((lang) => {
        localStorage.setItem('openfilm.language', lang);
        localStorage.setItem('openfilm.mode', 'studio');
        navigator.clipboard.writeText = async (text) => { if (window.noCopying) throw new Error('not allowed'); window.copied = text; };
        window.openfilmHost = {
          version: 1,
          conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
          settings: { onOpen: (listener) => { window.openTheSettings = listener; return () => {}; } },
          tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, rename: async () => {}, contextMenu: async () => null },
        };
      }, language);
      await page.goto(`${studio.origin}/?key=${studio.key}`);
      await page.waitForFunction(() => typeof window.openTheSettings === 'function');
      await page.evaluate(() => window.openTheSettings());
      const settings = page.getByRole('dialog').first();
      /* found by what is on it, as people search */
      await settings.getByRole('searchbox').or(settings.locator('input')).first().fill('Codex');
      await settings.getByRole('navigation').getByRole('button', { name }).click();
      const text = (which) => settings.locator(`[data-outside-text="${which}"]`);
      const method = (value) => settings.locator(`input[name="outside-method"][value="${value}"]`);
      const checkCopy = async (which) => {
        await settings.locator(`[data-outside-copy="${which}"]`).click();
        assert.equal(await page.evaluate(() => window.copied), await text(which).textContent());
      };
      assert.equal(await text('command').textContent(), prompt);
      assert.ok(await method('command').isChecked());
      assert.equal(await text('mcp').isVisible(), false);
      assert.doesNotMatch(await settings.textContent(), /Cursor|settings\.outside/);
      await checkCopy('command');
      assert.match(await text('example').textContent(), /OpenFilm/);
      await checkCopy('example');

      await method('mcp').check();
      assert.deepEqual(JSON.parse(await text('mcp').textContent()), { mcpServers: { openfilm: { command: '/Users/me/.openfilm/bin/openfilm', args: ['mcp'] } } });
      assert.equal(await text('command').isVisible(), false);
      await checkCopy('mcp');
      await checkCopy('example');
      const capabilities = settings.locator('details[data-outside-capabilities]');
      assert.equal(await capabilities.evaluate(el => el.open), false);
      await capabilities.locator('summary').click();
      assert.ok(await capabilities.evaluate(el => el.open));
      const said = await settings.innerText();
      const { can } = await page.evaluate(() => fetch('/api/outside').then((r) => r.json()));
      assert.deepEqual(can.map((p) => p.id), ['film', 'cut', 'media', 'canvas', 'sound']);
      assert.equal(can[0].title[language], film);
      for (const plugin of can) for (const title of plugin.actions) assert.ok(said.includes(title[language]), `${plugin.id}: ${title[language]}`);
      assert.doesNotMatch(said, /settings\.outside|\{command\}/, 'every word is there');
      /* a page that may not copy selects the text instead */
      await page.evaluate(() => { window.noCopying = true; });
      await settings.locator('[data-outside-copy="mcp"]').click();
      await page.waitForFunction(() => String(window.getSelection()).includes('mcpServers'));
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [n, value] of saved) { if (value === undefined) delete process.env[n]; else process.env[n] = value; }
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
