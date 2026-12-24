/**
 * Windows consoles can misalign the half blocks in Doubao's terminal QR code. Ask the CLI
 * for its PNG instead. The CLI owns authentication and the roster still checks auth status.
 */
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdtempSync, openSync, readSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { DOUBAO_LOGIN } from './i18n/doubao.mjs';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

/** Only a small, square PNG made inside this login's temporary folder, never a URL or a shell command. */
export function doubaoPng(file, folder) {
  if (!isAbsolute(file) || !/\.png$/i.test(file) || /^[\\/]{2}/.test(file)) return null;
  const inside = (path) => path && path !== '..' && !isAbsolute(path) && !path.startsWith('..' + sep);
  if (!inside(relative(folder, file))) return null;
  const source = realpathSync(file);
  if (!inside(relative(realpathSync(folder), source))) return null;
  const fd = openSync(source, 'r');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 33 || stat.size > 1024 * 1024) return null;
    const bytes = Buffer.alloc(stat.size);
    if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length || !bytes.subarray(0, 8).equals(PNG)) return null;
    const width = bytes.readUInt32BE(16);
    return width >= 21 && width <= 2048 && width === bytes.readUInt32BE(20) ? bytes : null;
  } finally { closeSync(fd); }
}

/* The window has no preload, scripts, network or Studio bridge. Its URL contains only fixed copy.
   Supply the image in memory after loading so it cannot turn up in a navigation or error URL. */
function page(words, state) {
  const html = `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
    <title>${words.title}</title>
    <style>
      body{margin:0;min-height:100vh;display:grid;align-content:center;justify-items:center;background:white;color:#181818;
           text-align:center;font:15px/1.5 system-ui,sans-serif;user-select:none}
      p{margin:0 24px;text-wrap:balance}
      #qr{width: min(78vw, 68vh);aspect-ratio:1;background-position:center;background-size:contain;background-repeat:no-repeat;image-rendering:pixelated;margin-bottom:28px}
    </style>${state === 'scan' ? '<div id="qr"></div>' : ''}<p>${words[state]}</p>`;
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

/** One login at a time. Restarting replaces the previous process and its one-time image. */
export function createDoubaoSignIn({ BrowserWindow, nativeImage, language, stopTree, launch = spawn }) {
  let active, exiting;
  return async function signIn({ cmd, args, env, options }, track) {
    active?.close();
    const words = DOUBAO_LOGIN[language()] ?? DOUBAO_LOGIN.en;
    let win, folder, child, timer, scanned = false, displayed = false, stopped = false;
    const cleanup = () => {
      if (!folder) return;
      try {
        rmSync(folder, { recursive: true, force: true });
        folder = null;
      } catch { /* Windows may hold a file open until the process exits. Retry on close. */ }
    };
    const stop = () => {
      clearTimeout(timer);
      if (stopped) return;
      stopped = true;
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        // Wait for the CLI to give up its single-login lock before starting its replacement.
        exiting = new Promise((resolve) => {
          const limit = setTimeout(resolve, 2000);
          child.once('close', () => { clearTimeout(limit); resolve(); });
        });
        stopTree(child);
      }
      cleanup();
    };
    const close = () => {
      stop();
      if (win && !win.isDestroyed()) win.destroy();
    };
    const failed = () => {
      if (stopped || win.isDestroyed()) return;
      stop();
      void win.loadURL(page(words, displayed ? 'expired' : 'failed')).catch(close);
    };
    const display = async (file) => {
      const bytes = doubaoPng(file, folder);
      if (!bytes || nativeImage.createFromBuffer(bytes).isEmpty()) return failed();
      displayed = true;
      clearTimeout(timer);
      timer = setTimeout(failed, 5 * 60_000); // Also bound a stalled CLI after it prints the code.
      await win.loadURL(page(words, 'scan'));
      if (!stopped) await win.webContents.insertCSS(`#qr{background-image:url("data:image/png;base64,${bytes.toString('base64')}")}`);
    };
    try {
      win = new BrowserWindow({
        title: words.title, width: 398, height: 446, useContentSize: true, resizable: false, maximizable: false,
        backgroundColor: '#ffffff', autoHideMenuBar: true, show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, devTools: false },
      });
      const login = { close };
      active = login;
      win.once('closed', () => {
        if (active === login) active = null;
        stop();
      });
      win.removeMenu();
      win.setContentProtection(true);
      await Promise.all([win.loadURL(page(words, 'loading')), exiting]);
      if (stopped) return { ok: false };
      win.show();
      folder = mkdtempSync(join(tmpdir(), 'openfilm-doubao-'));
      child = launch(cmd, args, { ...options, cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...env, TMPDIR: folder, TMP: folder, TEMP: folder } });
      timer = setTimeout(failed, 30_000);
      // The path may contain spaces or split a UTF-8 character across chunks. Discard all other output.
      for (const stream of [child.stdout, child.stderr]) {
        let pending = '';
        stream.setEncoding('utf8').on('data', (chunk) => {
          if (stopped || displayed) return;
          const lines = (pending + chunk).split(/[\r\n]/);
          pending = lines.pop().slice(-4096);
          for (const line of lines) {
            const match = /^QR_IMAGE=(.+)$/.exec(stripVTControlCharacters(line).trim());
            if (match) { void display(match[1].trim()).catch(failed); break; }
          }
        });
      }
      child.once('error', failed);
      child.once('close', (code) => {
        cleanup();
        if (stopped) return;
        if (code !== 0) return failed();
        scanned = true;
        close();
      });
    } catch {
      close();
      return { ok: false, error: words.failed };
    }
    // A successful CLI exit can precede the next auth check. Let the roster make that last check.
    return track ? { ok: true, isOpen: async () => scanned || !win.isDestroyed(), close,
      completion: async () => scanned ? { code: 0 } : null } : { ok: true };
  };
}
