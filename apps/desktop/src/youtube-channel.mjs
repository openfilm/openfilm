// Public channel previews are display hints only. Never contact Studio or use
// the user's browser session, and never give a link the authority of OAuth.
export function channelPage(value) {
  if (typeof value !== 'string' || value.length > 2048) return;
  const raw = value.trim();
  if (!raw || /[\s\\]/.test(raw)) return;
  const address = raw.startsWith('@') ? 'https://www.youtube.com/' + raw :
    raw.startsWith('https://') ? raw : 'https://' + raw;
  if (!URL.canParse(address)) return;
  const url = new URL(address);
  if (url.username || url.password || url.port || !['youtube.com', 'www.youtube.com', 'studio.youtube.com', 'm.youtube.com'].includes(url.hostname)) return;
  const id = url.pathname.match(/^\/channel\/(UC[\w-]{22})(?:\/|$)/)?.[1];
  if (id) return { url: 'https://www.youtube.com/channel/' + id, id };
  if (url.hostname === 'studio.youtube.com') return;
  const segment = url.pathname.split('/')[1];
  let handle;
  try { handle = decodeURIComponent(segment); } catch { return; }
  if (/^@[\p{L}\p{N}\p{M}._·-]{1,64}$/u.test(handle)) {
    return { url: 'https://www.youtube.com/@' + encodeURIComponent(handle.slice(1)), handle };
  }
}

function unescapeText(text) {
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return text.replace(/&(amp|quot|apos|lt|gt|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (_, key) => {
    if (key[0] !== '#') return entities[key];
    const n = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

export async function publicChannel(fetch, page, signal) {
  const response = await fetch(page.url, { headers: { accept: 'text/html', 'accept-language': 'en-US,en;q=0.8' }, redirect: 'error', credentials: 'omit',
    cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  if (!response.ok || !/^text\/html\b/i.test(response.headers.get('content-type')) || !response.body) {
    await response.body?.cancel();
    return;
  }
  // YouTube may put the Open Graph block after the head. Stop as soon as the
  // public card has arrived, with an upper bound even for streamed pages.
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > 2 * 1024 * 1024) return;
    chunks.push(chunk);
    if (Buffer.from(chunk).includes('<meta property="og:image:height"')) break;
  }
  const html = Buffer.concat(chunks).toString('utf8');
  const fields = new Map();
  for (const [, key, value] of html.matchAll(/<meta property="og:(url|title|image)" content="([^"]{1,2048})"\s*\/?>/g)) {
    if (fields.has(key)) return;
    fields.set(key, unescapeText(value));
  }
  const canonical = fields.get('url')?.match(/^https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})$/)?.[1];
  if (!canonical || (page.id && canonical !== page.id) || !fields.get('title')) return;
  return { name: fields.get('title'), image: fields.get('image') };
}
