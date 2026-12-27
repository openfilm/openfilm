// @ts-check
import { open, realpath, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { BROWSER_WORDS } from './i18n/browser.mjs';
import { TYPES } from 'openfilm/kernel/folder-server';
import { clipKind } from 'openfilm/kernel/media-kind';
import { extname, isAbsolute, join, relative, sep } from 'node:path';

/** A literal project-relative path. Even approved external media links are outside a chat preview.
 * `false` is outside, `null` is missing or unreadable.
 * @param {string} root @param {string} path @returns {Promise<string | false | null>} */
export async function checkedFile(root, path) {
  if (typeof path !== 'string' || /[\\:\x00-\x1f\x7f]/.test(path) || path.split('/').some(part => !part || part.startsWith('.'))) return false;
  try {
    const home = await realpath(root);
    const file = await realpath(join(home, path));
    const back = relative(home, file);
    if (!back || isAbsolute(back) || back.split(sep).some(part => part.startsWith('.'))) return false;
    return (await stat(file)).isFile() ? file : null;
  } catch { return null; }
}

/** The project comes from the sending page, never from the link.
 * @param {{ path: string, id: string }} project @param {string} path @param {string} action
 * @param {{ browserOn: () => Promise<boolean>, reveal: (file: string) => void, copy: (file: string) => void, open: (id: string, root: string, path: string) => boolean }} host */
export async function actOnChatFile(project, path, action, host) {
  const file = await checkedFile(project.path, path);
  if (action === 'check') return file === false ? 'outside' : Boolean(file);
  if (!file) return false;
  if (action === 'open') {
    if (!await host.browserOn()) return 'browser-off';
    return host.open(project.id, project.path, path);
  }
  if (action === 'reveal') host.reveal(file);
  else if (action === 'copy') host.copy(file);
  else return false;
  return true;
}

export const previewScheme = { scheme: 'openfilm-chat-file', privileges: { standard: true, secure: true, stream: true } };

/** An inert viewer. A file is never loaded as a document or allowed to run scripts, even if named .html or .svg.
 * @param {string} path @param {string} language */
export function previewPage(path, language) {
  const name = path.split('/').pop() ?? '';
  const escape = (/** @type {string} */ text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const error = (BROWSER_WORDS[/** @type {keyof typeof BROWSER_WORDS} */ (language)] ?? BROWSER_WORDS.en).previewFailed;
  const kind = clipKind(name);
  const tag = kind === 'still' ? 'img' : kind === 'sound' ? 'audio' : kind === 'video' ? 'video' : null;
  return `<!doctype html><meta charset="utf-8"><title>${escape(name)}</title>
<style>body{color-scheme:light dark;font:14px system-ui;margin:0;display:grid;place-items:center;min-height:100vh}img,video{max-width:100%;max-height:100vh}audio{width:min(90vw,560px)}p{overflow-wrap:anywhere;text-align:center}</style>
<p role="alert" ${tag ? 'hidden' : ''}>${error}</p>
${tag ? `<${tag} controls onerror="this.hidden=true;document.querySelector('p').hidden=false" src="/content">${tag === 'img' ? '' : `</${tag}>`}` : ''}`;
}

/** Only an opaque, tab-owned URL reaches here. Check again on every read, including a reload after a symlink change.
 * @param {{root: string, path: string}} file @param {Request} request @param {string} language */
export async function previewResponse(file, request, language) {
  const route = new URL(request.url).pathname;
  const headers = { 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'" };
  const text = route === '/' && /\.(?:html?|txt|md|json|csv|srt|vtt|css|m?js|ts|xml|yaml|yml)$/i.test(file.path);
  const viewer = () => new Response(previewPage(file.path, language), { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } });
  const missing = () => text ? viewer() : new Response(null, { status: 404 });
  if (route === '/' && !text) return viewer();
  if (!text && route !== '/content') return missing();
  const path = await checkedFile(file.root, file.path);
  if (!path) return missing();
  const handle = await open(path, 'r').catch(() => null);
  if (!handle) return missing();
  try {
    // Pin the checked file for the lifetime of this range, including if a link was swapped while opening it.
    const info = await handle.stat();
    const current = await checkedFile(file.root, file.path);
    const actual = current && await stat(current);
    if (!actual || actual.dev !== info.dev || actual.ino !== info.ino) throw new Error('File changed');
    const size = info.size;
    if (!size && text) { await handle.close(); return viewer(); }
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
    const start = range?.[1] ? Number(range[1]) : range?.[2] ? Math.max(0, size - Number(range[2])) : 0;
    const end = range?.[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end) {
      await handle.close();
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    }
    const body = Readable.toWeb(handle.createReadStream({ start, end }));
    return new Response(/** @type {ReadableStream} */ (body), { status: range ? 206 : 200, headers: {
      'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'content-type': text ? 'text/plain; charset=utf-8' : TYPES[extname(file.path).toLowerCase()] ?? 'application/octet-stream',
      'accept-ranges': 'bytes', 'content-length': String(end - start + 1),
      ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    } });
  } catch {
    await handle.close();
    return missing();
  }
}
