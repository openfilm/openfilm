/**
 * What the cover design shares about pictures made with AI and templates drawn small: the words a picture is asked with
 * (OpenFilm's, before the person's), the file a service made, the picture styles; the templates' pages read ahead, and a
 * template drawn over the cover's picture at any size (CoverLookPreview: the cards, the one the pointer rests on, the
 * AI's designs, the look over the editor's own player while a moment is picked), with words and colors of its own.
 */
import React from 'react';
import { receiptOf } from 'openfilm/make';

/** The words a picture made for a cover is asked with: OpenFilm's own, in English (every model reads it), then the person's. */
export const COVER_PICTURE_LEAD = 'A striking video cover picture: a bold clear composition with one focal point, high contrast and rich light, readable at a small size, and no words, letters or logos anywhere in it. ';
export const COVER_REDRAW_LEAD = 'Redraw the reference picture as a striking video cover picture: keep its people and main subject recognizable, a bold clear composition with one focal point, high contrast and rich light, readable at a small size, and no words, letters or logos anywhere in it. ';
export const COVER_BACKGROUND_LEAD = 'A background for a video cover, with empty room in the middle for a person placed over it later: a bold clear scene, rich light, no people, and no words, letters or logos anywhere in it. ';

/** What a service made, by its receipt: the file, as the project names it. */
export function madePath(text: string): string {
  const r = receiptOf<{ src?: string; images?: { src?: string }[] }>(text);
  const made = r.src ?? r.images?.[0]?.src;
  if (!made) throw new Error('no picture');
  return made;
}

/** How a picture is asked for: the words, made from the cover's picture or not, the person kept and only the background new. */
export interface CoverMakeAsk { words: string; fromPicture: boolean; keepSubject: boolean }

/** The styles a picture can be asked in, said after the person's words. */
export const COVER_PICTURE_STYLES = ['sharper', 'cinematic', 'anime', 'render3d', 'illustration', 'film'] as const;

/** A template's words and colors: its text slots by their selector, its colors by their custom property. */
export type LookSlot = { name: string; type: string; at?: string; var?: string };

/** The looks' pages already read, by their address. */
const LOOK_PAGES = new Map<string, string>();
const LOOK_READS = new Map<string, Promise<string | null>>();
const readLook = (page: string): Promise<string | null> => {
  const known = LOOK_PAGES.get(page);
  if (known) return Promise.resolve(known);
  let reading = LOOK_READS.get(page);
  if (!reading) {
    reading = fetch(page).then((r) => (r.ok ? r.text() : null), () => null).then((text) => { if (text) LOOK_PAGES.set(page, text); LOOK_READS.delete(page); return text; });
    LOOK_READS.set(page, reading);
  }
  return reading;
};
/** The looks' pages read ahead (the design opened), so the first one the pointer rests on shows at once. */
export function readLooksAhead(pages: readonly string[]) {
  for (const page of pages) void readLook(page);
}
/** A page read (a look's, or a text template's in a cover), once: its text, null when it could not be. */
export const readLookPage = (page: string): Promise<string | null> => readLook(page);
/** A look's page as read (null: not yet). */
export const lookText = (page: string): string | null => LOOK_PAGES.get(page) ?? null;

/**
 * A look's page with words and colors of its own: each text slot's element given its words, each color slot set on
 * the page's root. As it was when given none.
 */
export function lookDocWith(doc: string, slots: readonly LookSlot[] | undefined, words?: Readonly<Record<string, string>>, colors?: Readonly<Record<string, string>>): string {
  const wordsGiven = words && Object.keys(words).length;
  const colorsGiven = colors && Object.keys(colors).length;
  if (!wordsGiven && !colorsGiven) return doc;
  const page = new DOMParser().parseFromString(doc, 'text/html');
  for (const slot of slots ?? []) {
    if (slot.type !== 'text' || !slot.at) continue;
    const said = words?.[slot.name];
    if (said == null) continue;
    const el = page.querySelector(slot.at);
    if (el) el.textContent = said;
  }
  const css = Object.entries(colors ?? {}).filter(([k, v]) => /^--[\w-]+$/.test(k) && typeof v === 'string' && v.length < 80)
    .map(([k, v]) => `${k}:${v.replace(/[;{}<>]/g, '')}`).join(';');
  if (css) {
    const style = page.createElement('style');
    style.textContent = `:root{${css}}`;
    page.head.append(style);
  }
  return `<!doctype html>\n${page.documentElement.outerHTML}`;
}

/** The look's default value of a color slot, as its page sets it on its root (`--accent: #ffd60a`). */
export function lookDefault(doc: string | null, name: string): string | null {
  if (!doc) return null;
  /* the slot's name as it is written, whatever it holds (a template's own names) */
  const m = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}\\s*:\\s*([^;}]+)`).exec(doc);
  return m ? m[1]!.trim() : null;
}

/**
 * A template's own words in one of its slots, as its page writes them (the element its text prop is at, the `n`th from
 * 1 or the first): what the slot's field shows until the person writes their own.
 */
export function lookWordDefault(doc: string | null, at: string | undefined, n?: number): string | null {
  if (!doc || !at || typeof DOMParser === 'undefined') return null;
  try {
    const el = new DOMParser().parseFromString(doc, 'text/html').querySelectorAll(at)[n ? n - 1 : 0];
    return el?.textContent?.replace(/\s+/g, ' ').trim() || null;
  } catch {
    return null;
  }
}

/** A cover's picture as drawn under a look: a page (a color) or a picture, where it is and how it fills the cover. */
export type CoverPictureView = { url: string; page: boolean; box?: { x: number; y: number; w: number; h: number } } | null;

/**
 * A look over the cover's picture, drawn at the stage's size and scaled to its box: the card a template is, the one the
 * pointer rests on tried on the cover, an AI's design. `clear`: no ground of its own (over something else); `words` and
 * `colors` its own (lookDocWith, by `slots`). Nothing is written.
 */
export function CoverLookPreview({ stage, picture, look, slots, words, colors, clear = false }: {
  stage: { w: number; h: number };
  picture: CoverPictureView;
  /** the look's page (null: the picture alone) */
  look: string | null;
  slots?: readonly LookSlot[];
  words?: Readonly<Record<string, string>>;
  colors?: Readonly<Record<string, string>>;
  clear?: boolean;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const [k, setK] = React.useState(0);
  /* the look's page as words, put in a frame of its own (the library hands its files out as bytes, not as pages) */
  const [doc, setDoc] = React.useState<string | null>(look ? LOOK_PAGES.get(look) ?? null : null);
  React.useEffect(() => {
    let live = true;
    if (!look) { setDoc(null); return undefined; }
    const known = LOOK_PAGES.get(look);
    if (known) { setDoc(known); return undefined; }
    setDoc(null);
    void readLook(look).then((text) => { if (live) setDoc(text); });
    return () => { live = false; };
  }, [look]);
  React.useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const seen = new ResizeObserver(() => setK(el.clientWidth / stage.w));
    seen.observe(el);
    return () => seen.disconnect();
  }, [stage.w]);
  const key = `${JSON.stringify(words ?? {})}${JSON.stringify(colors ?? {})}`;
  const shown = React.useMemo(() => (doc ? lookDocWith(doc, slots, words, colors) : null), [doc, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const pct = (n: number, of: number) => `${(n / of) * 100}%`;
  const page = (src: string | { doc: string }) => (
    <iframe {...(typeof src === 'string' ? { src } : { srcDoc: src.doc })} title="" tabIndex={-1} sandbox={typeof src === 'string' ? undefined : ''} loading="lazy"
      className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-transparent"
      /* the page's own scheme on the frame too: a frame whose scheme differs from the page around it is drawn opaque */
      style={{ width: stage.w, height: stage.h, transform: `scale(${k})`, colorScheme: 'light' }} />
  );
  return (
    <div ref={box} data-cover-look-preview="" className={`pointer-events-none absolute inset-0 z-[6] overflow-hidden ${clear ? '' : 'bg-black'}`}>
      {picture ? (picture.page ? page(picture.url)
        : picture.box ? <img src={picture.url} alt="" draggable={false} className="absolute max-w-none" style={{ left: pct(picture.box.x, stage.w), top: pct(picture.box.y, stage.h), width: pct(picture.box.w, stage.w), height: pct(picture.box.h, stage.h) }} />
        : <img src={picture.url} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />) : null}
      {k && shown ? page({ doc: shown }) : null}
    </div>
  );
}
