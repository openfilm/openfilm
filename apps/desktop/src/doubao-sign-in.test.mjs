import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { createDoubaoSignIn, doubaoPng } from './doubao-sign-in.mjs';

// A blank 24 × 24 test image. No real login or account data.
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAAOElEQVR4AbXBAQEAAAiAIPP/5+qEMPsISUxiEpOYxCQmMYlJTGISk5jEJCYxiUlMYhKTmMQkJrEDFy0ELB6+qKAAAAAASUVORK5CYII=', 'base64');

function fixture(t) {
  const windows = [], processes = [];
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      windows.push(this);
    }
    webContents = { insertCSS: async (css) => { this.css = css; } };
    async loadURL(url) { this.page = decodeURIComponent(url); this.css = ''; }
    removeMenu() {}
    setContentProtection(value) { this.protected = value; }
    show() {}
    isDestroyed() { return !!this.closed; }
    destroy() { this.closed = true; this.emit('closed'); }
  }
  const open = createDoubaoSignIn({
    BrowserWindow: Window, language: () => 'zh-CN',
    nativeImage: { createFromBuffer: (bytes) => ({ isEmpty: () => !bytes.equals(image) }) },
    launch(cmd, args, options) {
      const child = Object.assign(new EventEmitter(), {
        cmd, args, options, stdout: new PassThrough(), stderr: new PassThrough(), pid: 1000, exitCode: null, signalCode: null,
        end(code) { this.exitCode = code; this.emit('close', code); },
      });
      processes.push(child);
      return child;
    },
    stopTree(child) { child.signalCode = 'SIGTERM'; child.emit('close', null); },
  });
  t.after(() => { for (const win of windows) if (!win.isDestroyed()) win.destroy(); });
  const start = (track = true) => open({ cmd: 'doubao', args: ['login', '--qr=png'], env: { PATH: 'test' } }, track);
  return { start, windows, processes };
}

test('the QR window renders the original PNG even when the CLI splits a Chinese filename across writes', async (t) => {
  const { start, windows, processes } = fixture(t);
  const login = await start();
  const [child] = processes, [win] = windows;
  const { env, cwd, windowsHide } = child.options;
  assert.equal(windowsHide, true);
  assert.equal(env.TEMP, cwd);
  assert.equal(env.TMP, cwd);
  assert.equal(env.PATH, 'test');
  const dir = join(cwd, '二维码 测试');
  mkdirSync(dir);
  const file = join(dir, 'qrcode.png');
  writeFileSync(file, image);
  const line = Buffer.from('unrelated private output\r\nQR_IMAGE=' + file + '\r\n');
  const split = line.indexOf(Buffer.from('二')) + 1;
  child.stderr.write(line.subarray(0, split));
  child.stderr.write(line.subarray(split));
  await tick();
  assert.equal(win.protected, true);
  assert.equal(win.options.webPreferences.javascript, false);
  assert.match(win.page, /豆包 App/);
  assert.doesNotMatch(win.page, /qrcode.png|private output|base64/);
  assert.ok(win.css.includes(image.toString('base64')));
  assert.equal(await login.completion(), null);
  child.end(0);
  assert.equal(win.isDestroyed(), true);
  assert.equal(existsSync(cwd), false);
  assert.equal(await login.isOpen(), true, 'allow one final auth probe');
  assert.deepEqual(await login.completion(), { code: 0 });
});

test('a retry replaces the QR login, and closing the window stops the new process', async (t) => {
  const { start, windows, processes } = fixture(t);
  const first = await start();
  const second = await start();
  assert.equal(await first.isOpen(), false);
  assert.equal(processes[0].signalCode, 'SIGTERM');
  assert.equal(existsSync(processes[0].options.cwd), false);
  first.close();
  assert.equal(await second.isOpen(), true);
  windows[1].destroy();
  assert.equal(await second.isOpen(), false);
  assert.equal(processes[1].signalCode, 'SIGTERM');
  assert.equal(existsSync(processes[1].options.cwd), false);
});

test('an expired code is removed, and CLI errors never reach the window or the IPC reply', async (t) => {
  const { start, windows, processes } = fixture(t);
  assert.deepEqual(await start(false), { ok: true });
  const file = join(processes[0].options.cwd, 'qrcode.png');
  writeFileSync(file, image);
  processes[0].stdout.write('QR_IMAGE=' + file + '\n');
  await tick();
  assert.ok(windows[0].css);
  processes[0].end(1);
  assert.match(windows[0].page, /已失效/);
  assert.equal(windows[0].css, '');
  await start();
  processes[1].emit('error', new Error('sensitive details'));
  assert.ok(windows[1].page.includes('获取二维码失败'));
  assert.doesNotMatch(windows[1].page, /sensitive details/);
});

test('only a bounded square PNG inside this attempt’s own folder is accepted', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-doubao-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'attempt');
  mkdirSync(dir);
  const outside = join(root, 'qrcode.png');
  writeFileSync(outside, image);
  assert.equal(doubaoPng(outside, dir), null);
  assert.equal(doubaoPng('https://example.org/qrcode.png', dir), null);
  assert.equal(doubaoPng('\\\\server\\share\\qrcode.png', dir), null);
  const file = join(dir, 'qrcode.png');
  for (const data of [Buffer.from('text'), Buffer.alloc(2 ** 20 + 1), Buffer.from(image).fill(0, 16, 20)]) {
    writeFileSync(file, data);
    assert.equal(doubaoPng(file, dir), null);
  }
  const link = join(dir, 'outside');
  symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(doubaoPng(join(link, 'qrcode.png'), dir), null);
});
