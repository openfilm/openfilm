// @ts-check
import { installedFontFile, installedFonts, typeBox } from 'openfilm/kernel/server/fonts';
import { cueFrameSpan, cueLayout } from '../lib/captions.mjs';

/** @typedef {{ lines: string[], x: number, y: number, w: number, size: number, pitch: number }} DrawnCaption
 *   A caption as the film draws it (timeline.mjs captionLayouts): its lines as they are broken there, the middle of its
 *   words and how wide they are, its type's size and how far apart its lines are, in parts of the picture */
/** @typedef {{ css: Record<string, string>, align?: string, settings?: string, region?: ReturnType<typeof import('../lib/captions.mjs').regionBox>,
 *   nth?: number, drawn?: DrawnCaption, keywords?: { css: Record<string, string>, spans: { from: number, to: number }[] } }} CaptionLook
 *   `nth`: its cue's place among its track's with words; `drawn`: without it, its place is worked out from its settings; `keywords`: which of its
 *   characters are (no spaces counted) and their own CSS */
/** @typedef {{ name: string, path: string, box?: number, lift?: number, cjk?: boolean }} DraftFont Its file, and how its letters stand on a line (typeBox) */
/** @typedef {{ width: number, height: number }} Stage */

/**
 * How tall words of size 1 are in the editor: this part of the picture's width, whatever its shape. Measured in 剪映
 * 11.9 (2026-12-28) on pictures 16:9, 9:16 and 1:1, sizes 4 to 16: it is the box of the font that is as tall (typeBox:
 * 0.94 of Arial's size, all of a Chinese font's), and lines are that box apart, and line_spacing of it more.
 */
const SIZE_ONE = 1 / 173;

/** A font as the draft takes it, with how its letters stand on a line. @param {{ name: string, path: string }} font @returns {Promise<DraftFont>} */
export const draftFont = async (font) => ({ ...font, ...await typeBox(font.path).catch(() => null) });

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
/** The box and the lift of `words` in a font: Chinese, Japanese or Korean ones it has not are drawn in the editor's own,
 * whose box is its size. @param {DraftFont | undefined} font @param {string} words */
function typeOf(font, words) {
  const others = !font?.cjk && (words.match(CJK)?.length ?? 0) * 2 > words.replace(/\s+/gu, '').length;
  return others ? { box: 1, lift: 0 } : { box: font?.box ?? 1, lift: font?.lift ?? 0 };
}

const length = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(cqmin|cqh|cqw|px|em|rem|%)$/i;
const shorthand = /^(?:(italic|normal)\s+)?(?:(bold|normal|\d{3})\s+)?([\d.]+(?:cqmin|cqh|cqw|px|em|rem|%))(?:\s*\/\s*([\w.%]+))?\s+(.+)$/i;

/** @param {Record<string, string>} css */
function captionFont(css) {
  const [, italic, weight, size, leading, family] = shorthand.exec(css.font ?? '') ?? [];
  return {
    family: css['font-family'] ?? family ?? css['--font'] ?? '',
    size: css['font-size'] ?? size ?? css['--size'] ?? '',
    leading: css['line-height'] ?? leading ?? '',
    weight: css['font-weight'] ?? weight ?? css['--weight'],
    italic: (css['font-style'] ?? italic ?? css['--italic']) === 'italic',
  };
}

/** Words as CSS `text-transform` shows them: the draft keeps the letters themselves. @param {string} text @param {string | undefined} transform */
export function casedAs(text, transform) {
  const cased = transform === 'uppercase' ? text.toUpperCase() : transform === 'lowercase' ? text.toLowerCase()
    : transform === 'capitalize' ? text.replace(/(?<![\p{L}\p{N}]['’]?)\p{Ll}/gu, (letter) => letter.toUpperCase()) : text;
  /* a letter that becomes two (ß) would move the styles after it: its words stay as typed */
  return [...cased].length === [...text].length ? cased : text;
}

/* One CSS stack may serve Korean and Latin cues. The draft can store just one file per style. */
const fontKey = (/** @type {string} */ family, /** @type {string} */ text) => /\p{Script=Hangul}/u.test(text) ? '\0ko:' + family : family;

/** @param {readonly { draftLook?: CaptionLook, text?: string }[]} cues @returns {Promise<Map<string, DraftFont>>} */
export async function jianyingCaptionFonts(cues) {
  const families = new Map(cues.map((cue) => {
    const family = captionFont(cue.draftLook?.css ?? {}).family;
    return [fontKey(family, cue.text ?? ''), family];
  }));
  families.delete('');
  /** @type {Map<string, DraftFont>} */
  const fonts = new Map();
  /* The kernel checks each CJK font's cmap before giving it a sample. Respect named Korean faces in stack
     order, then the system sans. Without a verified face, leave the choice to the editor. */
  const korean = [...families].some(([key, family]) => key !== family)
    ? (await installedFonts()).filter((f) => f.sample === '한') : [];
  const aliases = new Map(korean.flatMap((f) => [f.family, ...(f.aliases ?? [])].map((name) => [name.toLowerCase(), f.family])));
  await Promise.all([...families].map(async ([key, family]) => {
    let names = (family.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? []).map((name) => name.trim().replace(/^["']|["']$/g, ''));
    if (key !== family) {
      names.push('Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', 'Noto Sans CJK KR');
      const face = names.map((name) => aliases.get(name.toLowerCase())).find(Boolean) ?? korean[0]?.family;
      if (!face) return;
      names = [face];
    }
    const font = await installedFontFile(names);
    if (font) fonts.set(key, await draftFont(font));
  }));
  return fonts;
}

const clamp = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
const round = (/** @type {number} */ v) => Number(v.toFixed(4));

/** A length in the cue's CSS, in stage pixels. @param {string} value @param {Stage} stage @param {number} em */
function pixels(value, stage, em) {
  if (value === '0') return 0;
  const m = length.exec(value.trim());
  if (!m) return;
  const unit = m[2].toLowerCase();
  const scale = unit === 'px' ? 1 : unit === 'em' ? em : unit === 'rem' ? 16 : unit === '%' ? em / 100
    : unit === 'cqw' ? stage.width / 100 : unit === 'cqh' ? stage.height / 100 : Math.min(stage.width, stage.height) / 100;
  const px = Number(m[1]) * scale;
  return Number.isFinite(px) ? px : undefined;
}

/** WebVTT's base style sets 5cqh and a line height of 1.25. @param {ReturnType<typeof captionFont>} font @param {Stage} stage */
function metrics(font, stage) {
  const px = Math.max(stage.width * SIZE_ONE, pixels(font.size, stage, 16) ?? stage.height * 0.05);
  const height = pixels(font.leading, stage, px) ?? Number(font.leading) * px;
  return { px, line: Number.isFinite(height) && height > 0 ? height : px * 1.25 };
}

/**
 * What the film draws of each caption, put on its look: its words with it only where they are the same ones.
 * `layouts`: a list for each of `tracks` (their numbers in the film), as captionLayouts gives them.
 * @template {{ text: string, captionTrack?: { index: number }, draftLook?: CaptionLook }} T
 * @param {readonly T[]} cues @param {readonly number[]} tracks @param {readonly (readonly (DrawnCaption | null)[])[]} layouts @returns {T[]}
 */
export function captionsAsDrawn(cues, tracks, layouts) {
  const bare = (/** @type {string} */ s) => s.replace(/\s+/gu, '');
  return cues.map((cue) => {
    const look = cue.draftLook;
    const drawn = look?.nth === undefined ? undefined : layouts[tracks.indexOf(cue.captionTrack?.index ?? -1)]?.[look.nth];
    return look && drawn && bare(drawn.lines.join('')) === bare(cue.text) ? { ...cue, draftLook: { ...look, drawn } } : cue;
  });
}

/** Height of the lines: those drawn, else the explicit ones. A legacy cue without a WebVTT style uses the editor size 6.
 * @param {CaptionLook | undefined} look @param {Stage} stage @param {string} text */
export function captionBlockHeight(look, stage, text) {
  if (look?.drawn) return look.drawn.pitch * stage.height * look.drawn.lines.length;
  const line = look ? metrics(captionFont(look.css), stage).line : stage.width * SIZE_ONE * 6 * 1.25;
  return line * text.split(/\r\n?|\n/).length;
}

/** Region and auto cues stack from the bottom. The editor anchors a block at the centre of all its lines.
 * @param {CaptionLook | undefined} look @param {Stage} stage @param {string} [text] */
export function captionPosition(look, stage, text = '') {
  if (!look) return { x: 0, y: -0.8 };
  if (look.drawn) return { x: round(look.drawn.x * 2 - 1), y: round(1 - look.drawn.y * 2) };
  const box = cueLayout(look.settings ?? '', new Set(look.region ? [look.region.id] : []));
  const region = box.mode === 'region' ? look.region : undefined;
  const half = Math.min(50, captionBlockHeight(look, stage, text) / stage.height * 50);
  const x = region ? cueFrameSpan(box, region) : box;
  const y = region ? region.top + region.height - half
    : box.top != null ? box.top + (box.shift === -50 ? 0 : half) : 100 - (box.bottom ?? 4) - half;
  return { x: round(clamp((x.left + x.width / 2) / 100) * 2 - 1), y: round(1 - Math.max(half, Math.min(100 - half, y)) / 50) };
}

/** Solid CSS colors written by the inspector and the built-in caption looks. @param {string | undefined} value */
function colorOf(value) {
  const css = value?.trim().toLowerCase();
  if (css === 'transparent' || css === 'none') return { alpha: 0, color: [0, 0, 0] };
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(css ?? '')?.[1];
  if (hex) {
    const digits = hex.length <= 4 ? [...hex].map((ch) => ch + ch).join('') : hex;
    const bytes = digits.match(/../g)?.map((part) => parseInt(part, 16) / 255) ?? [];
    return { alpha: bytes[3] ?? 1, color: bytes.slice(0, 3) };
  }
  const rgb = /^rgba?\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(css ?? '');
  if (rgb) {
    const channel = (/** @type {string} */ v, /** @type {number} */ max) => clamp((parseFloat(v) || 0) / (v.endsWith('%') ? 100 : max));
    return { alpha: rgb[4] == null ? 1 : channel(rgb[4], 1), color: rgb.slice(1, 4).map((v) => channel(v, 255)) };
  }
  if (css === 'white' || css === 'black') return { alpha: 1, color: css === 'white' ? [1, 1, 1] : [0, 0, 0] };
}

/**
 * A text's shadow (one CSS text-shadow: its color, its offset and blur in px) as the editor's, for words `px` tall:
 * how far and which way it falls (degrees from the right, counterclockwise, as the editor's dial: below is -90), how
 * soft, in what color and how strong.
 * @param {{ color: string, x: number, y: number, blur: number } | null} shadow @param {number} px
 */
export function jianyingShadow(shadow, px) {
  const paint = shadow && colorOf(shadow.color);
  if (!shadow || !paint || paint.alpha <= 0 || !(px > 0)) return null;
  const distance = Math.hypot(shadow.x, shadow.y);
  return {
    alpha: round(paint.alpha), content: { solid: { color: paint.color.map(round) } },
    /* the editor's distance and softness are of the words' size: 100 as far as they are tall */
    distance: round((distance / px) * 100), diffuse: round(Math.max(0, shadow.blur) / px / 6),
    angle: distance > 0 ? round((Math.atan2(-shadow.y, shadow.x) * 180) / Math.PI) : -45,
  };
}

/* Preserve the first shadow in a stack. Keep spaces and commas inside the colour, which may appear at either end. */
/** @param {string} value @param {number} px @param {Stage} stage */
function captionShadow(value, px, stage) {
  const tokens = value.split(/,(?![^(]*\))/)[0].trim().match(/rgba?\([^)]*\)|\S+/gi) ?? [];
  const color = tokens.find((part) => colorOf(part));
  const lengths = tokens.filter((p) => p !== color).map((v) => pixels(v, stage, px));
  const [x, y, blur = 0] = lengths;
  if (x == null || y == null || lengths.length > 3 || lengths.includes(undefined)) return null;
  return jianyingShadow({ color: color ?? 'black', x, y, blur }, px);
}

/** A subtitle has the cue's original CSS. Library text arrives with its own measured em values and shadows.
 * @param {CaptionLook | undefined} look @param {Stage} stage @param {ReadonlyMap<string, DraftFont> | undefined} fonts
 * `drop`: how much lower than its middle it goes, in half-heights of the picture, for its letters to be where the film has them.
 * @param {string} [text] The displayed subtitle, omitted for a library text clip. @param {string} [words] That clip's. */
export function jianyingCaptionStyle(look, stage, fonts, text, words = text ?? '') {
  const css = look?.css ?? {};
  const font = captionFont(css);
  const installed = fonts?.get(fontKey(font.family, text ?? ''));
  const { box, lift } = typeOf(installed, words);
  const subtitle = text !== undefined && look !== undefined;
  const type = subtitle ? look.drawn ? { px: look.drawn.size * stage.height, line: look.drawn.pitch * stage.height } : metrics(font, stage) : undefined;
  const px = type ? type.px : /(?:cqmin|cqh|cqw|px)$/i.test(font.size) ? pixels(font.size, stage, 16) : undefined;
  const size = px == null ? 6 : Math.max(1, round((px * box) / (stage.width * SIZE_ONE)));
  /* a library text's lines are 1.15 of its size apart (sampleTextPage leaves any other to a picture) */
  const line = type?.line ?? (px == null ? undefined : px * 1.15);
  let fill = colorOf(css.color ?? css['--color']);
  const stroke = css['-webkit-text-stroke']?.match(/rgba?\([^)]*\)|\S+/gi) ?? [];
  const strokeWidth = css['-webkit-text-stroke-width'] ?? stroke.find((v) => length.test(v) || v === '0') ?? css['--stroke'];
  const em = (/** @type {string} */ value) => subtitle && px ? round((pixels(value, stage, px) ?? 0) / px) : parseFloat(value);
  let width = em(strokeWidth ?? (Object.keys(css).length ? '0' : '0.08em'));
  let edge = colorOf(css['-webkit-text-stroke-color'] ?? stroke.find((v) => colorOf(v)) ?? css['--stroke-color']) ?? { alpha: 1, color: [0, 0, 0] };
  const shadow = subtitle && px ? captionShadow(css['text-shadow'] ?? css['--shadow'] ?? '', px, stage) : null;
  if (subtitle) {
    /* A gradient paints through transparent letters in WebVTT. A draft needs a solid ink. Keep an intentional
       outline-only style, and replace a missing box behind the words with a contrasting edge. */
    const gradient = css['--fill'] === 'none' ? undefined : css['--fill'];
    const outlined = width > 0 && edge.alpha > 0;
    const invisible = fill?.alpha === 0 && !outlined;
    if (invisible || (fill?.alpha === 0 && gradient)) {
      const stops = gradient?.match(/rgba?\([^)]*\)|#[\da-f]{3,8}\b|\b(?:white|black)\b/gi) ?? [];
      fill = stops.map(colorOf).find((s) => s && s.alpha > 0);
    }
    const behind = css['background-color'] ?? css.background ?? css['--box'];
    if (!outlined && (invisible || gradient || colorOf(behind)?.alpha !== 0)) {
      const [r, g, b] = fill?.color ?? [1, 1, 1];
      const contrast = r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.5 ? 0 : 1;
      edge = { alpha: 0.84, color: [contrast, contrast, contrast] };
      width = 0.055;
    }
  }
  const strokes = width > 0 && edge.alpha > 0 ? [{ width, content: { render_type: 'solid', solid: edge } }] : [];
  /* The editor breaks a subtitle where it is wider than this part of the picture (its own subtitles': 0.82), which drew
     a line the film shows whole as two, over the captions under it. Room for the widest line, in letters it may draw a
     little wider; with none left, no breaking (-1). The lines are broken where the film breaks them. */
  const room = subtitle && look.drawn ? look.drawn.w * 1.08 : 0;
  const spacing = em(css['letter-spacing'] ?? css['--spacing'] ?? '');
  const align = css['text-align'] ?? look?.align;
  return {
    glyph: {
      fill: { alpha: 1, content: { render_type: 'solid', solid: fill ?? { alpha: 1, color: [1, 1, 1] } } },
      size, bold: font.weight === 'bold' || Number(font.weight) >= 600, italic: font.italic, underline: /\bunderline\b/.test(css['text-decoration'] ?? ''), strokes,
      ...(shadow ? { shadows: [shadow] } : {}),
      ...(installed ? { font: { id: '', path: installed.path } } : {}),
    },
    material: {
      alignment: align === 'left' || align === 'start' ? 0 : align === 'right' || align === 'end' ? 2 : 1,
      check_flag: (strokes.length ? 15 : 7) | (shadow ? 32 : 0),
      letter_spacing: Number.isFinite(spacing) ? spacing : 0,
      /* the editor's lines are their letters' box apart, and this much of it more */
      ...(line && px ? { line_spacing: round(Math.max(0, line / (px * box) - 1)) } : {}),
      ...(room ? { line_max_width: room > 1 ? -1 : round(Math.max(0.82, room)) } : {}),
      font_size: size, text_alpha: 1,
      ...(installed ? { font_name: installed.name, font_path: installed.path } : {}),
    },
    drop: look?.drawn && px ? round((2 * lift * px) / stage.height) : 0,
  };
}

/**
 * A subtitle's styles by ranges of its characters: its own look, and its keywords in theirs (their color, their size as
 * a part of its own; bold and italic where they say so). A space between two keywords is one with them.
 * @param {CaptionLook | undefined} look @param {string} text the subtitle as shown @param {ReturnType<typeof jianyingCaptionStyle>['glyph']} glyph its own look
 */
export function subtitleStyles(look, text, glyph) {
  const chars = [...text];
  const { css = {}, spans = [] } = look?.keywords ?? {};
  if (!spans.length) return [{ range: [0, chars.length], ...glyph }];
  const ink = colorOf(css.color), part = /^([\d.]+)(em|%)$/.exec(css['font-size'] ?? '');
  const by = part ? Number(part[1]) / (part[2] === 'em' ? 1 : 100) : 1;
  const own = {
    ...glyph, ...(ink ? { fill: { alpha: 1, content: { render_type: 'solid', solid: ink } } } : {}), size: round(glyph.size * by),
    ...(css['font-weight'] ? { bold: css['font-weight'] === 'bold' || Number(css['font-weight']) >= 600 } : {}), ...(css['font-style'] ? { italic: css['font-style'] === 'italic' } : {}),
  };
  let n = 0;
  const places = chars.map((ch) => (ch.trim() ? n++ : null));
  const spanOf = (/** @type {number | null} */ at) => (at === null ? -1 : spans.findIndex((s) => at >= s.from && at < s.to));
  const keys = places.map((at, i) => {
    if (at !== null) return spanOf(at) >= 0;
    const before = places.slice(0, i).findLast((p) => p !== null) ?? null, after = places.slice(i).find((p) => p !== null) ?? null;
    return spanOf(before) >= 0 && spanOf(before) === spanOf(after);
  });
  /** @type {({ range: number[] } & typeof glyph)[]} */
  const styles = [];
  keys.forEach((key, i) => {
    if (i && key === keys[i - 1]) styles[styles.length - 1].range[1] = i + 1; else styles.push({ range: [i, i + 1], ...(key ? own : glyph) });
  });
  return styles;
}
