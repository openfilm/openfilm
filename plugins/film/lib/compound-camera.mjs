// Fold a repeated camera cut into its original video and stills for this render
// only. Nested timelines otherwise open an independent player for every cut,
// then force the whole shot through browser capture. Never cache a parsed
// child across renders: both its content and its media links may have changed.
import { readFileSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileOf } from 'openfilm/kernel/media-links';
import { filmHtml, keyframeBlocks, kindOf, readFilmFile, srcHref } from './film-doc.mjs';

const only = (obj, keys) => Object.keys(obj ?? {}).every(k => keys.includes(k));
const plain = c => only(c, ['id', 'src', 'at', 'box', 'time', 'attrs', 'style'])
  && only(c.attrs, ['title']) && c.time?.length === 2 && c.box?.w > 0 && c.box.h > 0 && !c.box.r;
const trackOf = t => only(t, ['clips', 'attrs']) && only(t.attrs, ['title']);
const local = src => !/^(?:[a-z]+:|[\\/])|[?#%]/i.test(src);
const ms = t => Math.abs(t * 1000 - Math.round(t * 1000)) < 1e-7;

// Accept the editor's local translate/scale animations. Opacity and filters
// cannot in general be distributed over the layers of a group.
function movesOnly(style, keyframes) {
  if (!style) return true;
  if (!/^animation:\s*[^;]+;?$/i.test(style)) return false;
  return style.slice(10).split(',').every(item => {
    const match = /^([\w-]+)\s+[\d.]+s linear both;?$/.exec(item.trim());
    const body = match && keyframes?.[match[1]];
    return typeof body === 'string' && !/[^\w\s.%{}:;,()+-]/.test(body)
      && !/\b(?:var|calc)\(/.test(body)
      // A percentage would move each layer by a fraction of its own box, not the group's.
      && !/\btranslate\s*:[^;}]*%/i.test(body)
      && body.replace(/(?:translate|scale|animation-timing-function)\s*:[^;}]+/g, '').indexOf(':') < 0;
  });
}

function simpleHead(text) {
  if (/<(?:script|base|link)\b|\bon\w+\s*=|\b(?:html|body)\s+[^>]*style\s*=/i.test(text)) return false;
  for (const [,css] of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    let rest = css;
    for (const { start, end } of keyframeBlocks(css).reverse()) rest = rest.slice(0, start) + rest.slice(end);
    if (rest.trim()) return false;
  }
  return true;
}

export function cameraTimeline(root, text) {
  if (!text?.includes('/film.html') || !simpleHead(text)) return null;
  try {
    const { doc, problems } = readFilmFile(text);
    const track = doc?.tracks.at(-1);
    if (problems.length || !track || !trackOf(track) || track.clips.length < 2 || track.clips.length > 200) return null;
    const shots = track.clips, src = shots[0].src;
    if (!local(src) || !src.endsWith('/film.html') || src.includes('..')) return null;
    // A page above the group could read its siblings or change their CSS.
    if (doc.tracks.slice(0, -1).some(t => t.clips.some(c => kindOf(c) === 'page'))) return null;
    let end = 0;
    for (const shot of shots) {
      if (!plain(shot) || shot.src !== src || !movesOnly(shot.style, doc.keyframes)
          || (shot.at ?? 0) !== end || shot.time[0] !== end || !ms(shot.time[1])) return null;
      end = shot.time[1];
    }
    const file = fileOf(root, 'film.html', srcHref(src));
    if (file !== resolve(root, src) || statSync(file).size > 128 * 1024) return null;
    const child = readFileSync(file, 'utf8');
    const parsed = readFilmFile(child), inner = parsed.doc;
    if (!inner || parsed.problems.length || !simpleHead(child) || inner.keyframes
        || inner.tracks.length > 8 || inner.tracks.length * shots.length > 512) return null;
    const { w, h } = inner.stage;
    // Keep precisely one unmodified audio source, with the same continuous
    // source clock and edit boundaries. Every layer spans the complete cut.
    let movies = 0;
    const rebuilt = [];
    for (const layer of inner.tracks) {
      if (!trackOf(layer) || layer.clips.length !== 1) return null;
      const c = layer.clips[0], kind = kindOf(c);
      if (!plain(c) || c.style || c.at || c.time[0] !== 0 || c.time[1] < end
          || !['video', 'still'].includes(kind) || !local(c.src)) return null;
      if (kind === 'video') movies++;
      const asset = fileOf(root, srcHref(src), srcHref(c.src));
      const path = relative(root, asset).split(sep).join('/');
      if (path.startsWith('../') || !local(path) || fileOf(root, 'film.html', srcHref(path)) !== asset) return null;
      const b = c.box;
      const clips = shots.map((s, i) => {
        const p = s.box, k = Math.min(p.w / w, p.h / h);
        const x = p.x + (p.w - w * k) / 2, y = p.y + (p.h - h * k) / 2;
        const box = { x: x + b.x * k, y: y + b.y * k, w: b.w * k, h: b.h * k };
        const style = [];
        // Preserve the iframe's clipping and animate around the group's center.
        const inset = [-b.y, b.x + b.w - w, b.y + b.h - h, -b.x].map(n => Math.max(0, n * k));
        if (inset.some(Boolean)) style.push('clip-path: inset(' + inset.map(n => n + 'px').join(' ') + ')');
        if (s.style) style.push('--fx-ax: ' + ((w - b.w) / 2 - b.x) * k + 'px',
          '--fx-ay: ' + ((h - b.h) / 2 - b.y) * k + 'px', s.style);
        return { id: 'camera_' + rebuilt.length + '_' + i, src: path, at: s.at, time: s.time, box,
          ...(style.length ? { style: style.join('; ') } : {}) };
      });
      rebuilt.push({ clips });
    }
    if (movies !== 1) return null;
    const timeline = filmHtml({ ...doc, tracks: [...doc.tracks.slice(0, -1), ...rebuilt] }, text);
    const checked = readFilmFile(timeline);
    if (!checked.doc || checked.problems.length) return null;
    return { timeline, file, cuts: shots.length };
  } catch { return null; }
}
