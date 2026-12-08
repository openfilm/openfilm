/**
 * A film's captions drawn over its video, as the film draws its caption tracks (SPEC §1 Captions; plugins/film's
 * timeline): each track's WebVTT read whole, its STYLE scoped to its own layer, each cue placed as its settings and
 * regions say, its timed words marked past and future as they are said, all inside the picture's own box (a size in
 * `cqh` or `cqmin` is the picture's). For the Community's player (library/FilmPlayer), over a render made without them
 * (River, 2026-12-06: "做软字幕吧"): the stream names them as HLS subtitles (`streamCaptions`), Publish gives the
 * project's own files. A track is drawn as it is read; one that cannot be read is left out.
 */
import { CAPTION_BASE_CSS, cueCss, cueLayout, cueNodes, readVtt, regionBox } from '../../../../src/webvtt.mjs';

/** A caption track to draw: its WebVTT file's address, its language and name when said. */
export interface FilmCaptionTrack { src: string; lang?: string | undefined; label?: string | undefined }

type Cue = { id: string; start: number; end: number; settings: string; text: string };
type Region = ReturnType<typeof regionBox>;
type CueNode = { type: 'text'; text: string; t?: number | null } | { type: 'tag'; tag: string; classes: string[]; annotation?: string; t?: number | null; children: CueNode[] };
/** A track read: its cues, its regions by id, its STYLE as the page's CSS (scoped to its layer when drawn). */
export interface ReadTrack { cues: Cue[]; regions: Map<string, Region>; css: string }

/** A quoted attribute of a playlist's tag line (`NAME="English"`), or its bare value. */
const attrOf = (line: string, name: string) => new RegExp(`(?:^|[:,])${name}=(?:"([^"]*)"|([^,]*))`).exec(line)?.slice(1).find((v) => v !== undefined) ?? null;
/** The names a playlist lists (its lines that are not tags). */
const listed = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

/**
 * The captions a stream's master playlist names as HLS subtitles (community-playback.mjs playbackCaptions), in its
 * order: each one's file, the first its own playlist lists. None when it names none or cannot be read.
 */
export async function streamCaptions(master: string, signal?: AbortSignal): Promise<FilmCaptionTrack[]> {
  const text = await fetch(master, { signal }).then((r) => (r.ok ? r.text() : ''), () => '');
  const named = text.split(/\r?\n/).filter((l) => l.startsWith('#EXT-X-MEDIA:') && attrOf(l, 'TYPE') === 'SUBTITLES' && attrOf(l, 'URI'));
  const out = await Promise.all(named.map(async (line): Promise<FilmCaptionTrack | null> => {
    const list = new URL(attrOf(line, 'URI')!, master).href;
    const first = listed(await fetch(list, { signal }).then((r) => (r.ok ? r.text() : ''), () => ''))[0];
    if (!first) return null;
    const lang = attrOf(line, 'LANGUAGE') ?? undefined;
    return { src: new URL(first, list).href, ...(lang ? { lang } : {}), label: attrOf(line, 'NAME') ?? undefined };
  }));
  return out.filter((t): t is FilmCaptionTrack => Boolean(t));
}

/** A caption track's file read, or null when it cannot be. */
export async function readCaptionTrack(src: string, signal?: AbortSignal): Promise<ReadTrack | null> {
  const res = await fetch(src, { signal }).catch(() => null);
  if (!res?.ok) return null;
  const vtt = readVtt(await res.text()) as { cues: Cue[]; regions: string[]; styles: string[] };
  return { cues: vtt.cues, regions: new Map(vtt.regions.map((r) => regionBox(r)).map((r) => [r.id, r])), css: vtt.styles.join('\n') };
}

/** A cue's text as elements: its spans as the tags WebVTT names, a word after a timestamp marked by it (timeline.mjs's). */
function cueContent(parent: Element, nodes: CueNode[]) {
  for (const n of nodes) {
    if (n.type === 'text') {
      if (n.t == null) { parent.append(n.text); continue; }
      const span = document.createElement('span');
      span.dataset.t = String(n.t);
      span.textContent = n.text;
      parent.append(span);
      continue;
    }
    const el = document.createElement(n.tag);
    if (n.classes.length) el.className = n.classes.join(' ');
    if (n.tag === 'v' && n.annotation) el.setAttribute('voice', n.annotation);
    if (n.tag === 'lang' && n.annotation) el.setAttribute('lang', n.annotation);
    if (n.t != null) el.dataset.t = String(n.t);
    cueContent(el, n.children);
    parent.append(el);
  }
}

/**
 * Draws read tracks into `box` (the picture's box, laid over it) at film second `t`: each a layer of its own, the first
 * on top, as the film stacks them. `draw(t)` at each moment; `clear()` takes every cue away; `remove()` when done.
 */
export function captionDrawer(box: HTMLElement, tracks: readonly ReadTrack[]) {
  const sheet = document.createElement('style');
  const scope = `film-captions-${Math.random().toString(36).slice(2, 8)}`;
  box.dataset.filmCaptionsBox = scope;
  sheet.textContent = [CAPTION_BASE_CSS, ...tracks.map((track, i) => cueCss(track.css, `[data-film-captions-box="${scope}"] [data-film-captions="${i}"]`))].join('\n');
  document.head.append(sheet);
  const layers = tracks.map((track, i) => {
    const el = document.createElement('div');
    el.dataset.filmCaptions = String(i);
    el.style.zIndex = String(tracks.length - i);
    box.append(el);
    return { track, el, on: new Map<Cue, { el: HTMLElement; words: { el: HTMLElement; at: number }[] }>() };
  });

  /* a cue's element, placed as its settings say (an `auto` one stacked from the bottom, a region's in its region) */
  const cueElement = (layer: (typeof layers)[number], cue: Cue) => {
    const cueBox = document.createElement('div');
    cueBox.className = 'cue';
    const text = document.createElement('span');
    text.className = 'cue-text';
    if (cue.id) text.dataset.cueId = cue.id;
    const words = document.createElement('span');
    words.className = 'cue-words';
    cueContent(words, cueNodes(cue.text) as CueNode[]);
    text.append(words);
    cueBox.append(text);
    cueBox.style.setProperty('--clip-length', `${Math.max(0, cue.end - cue.start)}s`);
    const at = cueLayout(cue.settings, new Set(layer.track.regions.keys()));
    cueBox.style.textAlign = at.align;
    let into: HTMLElement = layer.el;
    if (at.mode === 'auto') {
      into = layer.el.querySelector<HTMLElement>(':scope > .cue-auto') ?? layer.el.appendChild(Object.assign(document.createElement('div'), { className: 'cue-auto' }));
      Object.assign(cueBox.style, { width: `${at.width}%`, marginLeft: `${at.left}%`, alignSelf: 'flex-start' });
    } else if (at.mode === 'region' && at.region) {
      const r = layer.track.regions.get(at.region)!;
      into = layer.el.querySelector<HTMLElement>(`:scope > .cue-region[data-region="${CSS.escape(at.region)}"]`)
        ?? layer.el.appendChild(Object.assign(document.createElement('div'), { className: 'cue-region' }));
      into.dataset.region = at.region;
      Object.assign(into.style, { left: `${r.left}%`, top: `${r.top}%`, width: `${r.width}%`, height: `${r.height}%` });
    } else {
      Object.assign(cueBox.style, { left: `${at.left}%`, width: `${at.width}%`, ...(at.top != null ? { top: `${at.top}%` } : { bottom: `${at.bottom}%` }), ...(at.shift ? { transform: `translateY(${at.shift}%)` } : {}) });
    }
    into.append(cueBox);
    return { el: cueBox, words: [...cueBox.querySelectorAll<HTMLElement>('[data-t]')].map((w) => ({ el: w, at: Number(w.dataset.t) })) };
  };

  const draw = (t: number) => {
    for (const layer of layers) {
      const now = new Set(layer.track.cues.filter((c) => c.start <= t && t < c.end));
      for (const [cue, drawn] of layer.on) if (!now.has(cue)) { drawn.el.remove(); layer.on.delete(cue); }
      for (const cue of now) {
        let drawn = layer.on.get(cue);
        if (!drawn) { drawn = cueElement(layer, cue); layer.on.set(cue, drawn); }
        for (const w of drawn.words) {
          w.el.classList.toggle('past', w.at < t);
          w.el.classList.toggle('future', w.at > t);
        }
      }
      for (const empty of layer.el.querySelectorAll(':scope > .cue-auto, :scope > .cue-region')) if (!empty.childElementCount) empty.remove();
    }
  };
  const clear = () => { for (const layer of layers) { layer.on.clear(); layer.el.replaceChildren(); } };
  return { draw, clear, remove: () => { clear(); for (const layer of layers) layer.el.remove(); sheet.remove(); delete box.dataset.filmCaptionsBox; } };
}
