/** A folder picked for one missing page. Inspect text only, without creating a document or running its scripts.
 * Dynamic loads are left to the film's usual check once the person has reviewed and copied this list. */
const PAGE = /\.(?:html?|svg)$/i;
const SCRIPT = /\.[cm]?js$/i;
const TEXT = /\.(?:html?|svg|css|[cm]?js|json|vtt|srt)$/i;
const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|heic|exr|psd|mp4|mov|m4v|mkv|webm|avi|mp3|m4a|qta|wav|aac|ogg|oga|opus|flac|aiff?|aifc|caf|woff2?|otf|ttf)$/i;
const PRIVATE = /(?:^|[._ -])(?:node_modules|credentials?|secrets?|private|passwords?|tokens?|(?:api[_-]?)?keys?|auth|service[_-]?account|cookies?|env|config|settings|package)(?:[._ -]|$)/i;
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:ofk_[\w-]{16,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16}|gh[pousr]_\w{36,}|xox[baprs]-[\w-]{10,}|AIza[\w-]{35})|["']?(?:(?:api|private)[_-]?key|(?:(?:access|refresh)[_-]?)?token|(?:client[_-]?)?secret|password)["']?\s*[:=]\s*["'][^"']+/i;

function localPath(base: string, ref: string): string | null {
  let path = ref.trim().split(/[?#]/, 1)[0];
  if (!path || path.length > 1000 || /%(?:2f|5c)/i.test(path)) return null;
  try { path = decodeURIComponent(path); } catch { return null; }
  if (/^\/|[:\\\x00-\x1f]/.test(path)) return null;
  const parts = base.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (part === '..') { if (!parts.pop()) return null; }
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

type Add = (ref: string, base?: string) => void;

function css(text: string, add: Add) {
  const tokens = /\/\*[\s\S]*?\*\/|"[^"]*"|'[^']*'|(?:\burl\(\s*|@import\s+(?=["']))(?:"([^"]*)"|'([^']*)'|([^'"\s)]+))/gi;
  for (const m of text.matchAll(tokens)) if (m[1] || m[2] || m[3]) add(m[1] ?? m[2] ?? m[3]);
}

function srcset(value: string, add: Add, page: string) {
  for (const m of value.matchAll(/(?:^|,)\s*(data:[^\s]+|[^,\s]+)(?:\s+[^,]*)?/gi)) add(m[1], page);
}

function script(text: string, add: Add, page: string) {
  /* As in timelineFiles, look only at static load sites. Comments and ordinary strings are not dependencies. */
  const strings: string[] = [];
  const code = text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60/g,
    token => token[0] === '/' ? ' ' : '@' + (strings.push(token.slice(1, -1)) - 1) + '@');
  const loads = /(?:\b(?:from|import)\s*|\b(?:fetch|import|new\s+(?:URL|Audio|Worker))\s*\(\s*|\.(?:src|srcset|poster|href)\s*=\s*|\.setAttribute\s*\(\s*@(\d+)@\s*,\s*)@(\d+)@(?!\s*[+.])/g;
  for (const m of code.matchAll(loads)) {
    const attr = m[1] ? strings[Number(m[1])]?.toLowerCase() : null;
    if (m[1] && !/^(?:src|srcset|poster|href)$/.test(attr ?? '')) continue;
    const ref = strings[Number(m[2])];
    if (!ref || ref.includes('$' + '{')) continue;
    if (/^new\s+URL/.test(m[0]) && !/^\s*,\s*import\.meta\.url\s*\)/.test(code.slice(m.index! + m[0].length))) continue;
    if (attr === 'srcset' || m[0].startsWith('.srcset')) srcset(ref, add, page);
    else add(ref, /^(?:from|import|new\s+URL)/.test(m[0]) ? undefined : page);
  }
}

function html(text: string, add: Add, page: string) {
  /* Skip comments in the original text. Removing them could join fragments into a new tag. */
  const tags = /<!--[\s\S]*?(?:-->|$)|<([a-z][\w:-]*)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
  for (let tag = tags.exec(text); tag; tag = tags.exec(text)) {
    if (!tag[1]) continue;
    const element = tag[1].toLowerCase(), attrs = tag[2];
    if (element === 'script' || element === 'style') {
      const end = element === 'script' ? /<\/script\s*>/gi : /<\/style\s*>/gi;
      end.lastIndex = tags.lastIndex;
      const close = end.exec(text);
      const body = text.slice(tags.lastIndex, close?.index);
      tags.lastIndex = close ? end.lastIndex : text.length;
      if (element === 'style') css(body, add);
      else if (!/\bsrc\s*=/i.test(attrs)) script(body, add, page);
    }
    for (const a of attrs.matchAll(/([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const name = a[1].toLowerCase();
      const value = (a[2] ?? a[3] ?? a[4]).replace(/&(amp|quot|apos);/gi,
        (_, key: string) => /^amp$/i.test(key) ? '&' : /^quot$/i.test(key) ? '"' : "'");
      if (name === 'style') css(value, add);
      else if (/^(?:image)?srcset$/.test(name)) srcset(value, add, page);
      else if (/^(?:src|poster|xlink:href)$/.test(name) || (name === 'href' && !/^(?:a|base|area)$/.test(element))
        || (name === 'data' && element === 'object')) add(value);
    }
  }
}

export async function filmCollection(files: File[], name: string): Promise<{ entry: string; files: Map<string, File> } | null> {
  if (!/\.html?$/i.test(name)) return null;
  const folder = new Map<string, File>();
  let entry = '', root = '';
  for (const file of files) {
    const [top, ...parts] = (file.webkitRelativePath || '').split('/');
    if (!top || top.startsWith('.') || parts.at(-1) !== file.name) continue;
    if (root && top !== root) return null;
    root = top;
    const path = parts.join('/');
    if (path.length > 400 || parts.some(p => !p || p.startsWith('.') || PRIVATE.test(p) || /[\\:*?"<>|\x00-\x1f]|[. ]$/.test(p))) continue;
    if (file.name === name) {
      if (entry) return null;
      entry = path;
    }
    if (TEXT.test(path) || MEDIA.test(path)) folder.set(path, file);
  }
  if (!entry) return null;
  const collected = new Map<string, File>();
  const queue = [{ path: entry, page: entry }];
  const seen = new Set([entry]);
  let remaining = 32 << 20;
  for (const { path, page } of queue) {
    const file = folder.get(path)!;
    if (TEXT.test(path)) {
      if (file.size > (4 << 20) || file.size > remaining) continue;
      remaining -= file.size;
      const text = await file.text().catch(() => null);
      if (text === null || SECRET.test(text)) continue;
      const add: Add = (ref, base = path) => {
        const next = localPath(base, ref);
        if (!next || !folder.has(next)) return;
        const key = SCRIPT.test(next) ? next + '\n' + page : next;
        if (seen.has(key)) return;
        seen.add(key);
        queue.push({ path: next, page: PAGE.test(next) ? next : page });
      };
      if (PAGE.test(path)) html(text, add, page);
      else if (SCRIPT.test(path)) script(text, add, page);
      else if (/\.css$/i.test(path)) css(text, add);
    }
    collected.set(path, file);
  }
  return collected.has(entry) ? { entry, files: collected } : null;
}
