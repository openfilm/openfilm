// @ts-check
/**
 * How a brand looks in a film: its opening, its ending, its mark in a corner, a name strap and its captions. All of it is
 * drawn from the little a brand is (its mark, its colors, its letters, its name and a line of words), so it belongs
 * together with nothing more to decide, and each comes in a few ways to choose from.
 *
 * Drawn once, for two places: the Library's page of the brand shows the markup in a box of any size (studio/ui
 * library-page/BrandPart), and the same markup is a page of a film (brandPage; studio/server brands.mjs writes it into a
 * project). So what is seen there is what a film gets. Everything is measured by the box it is in (cqw, cqh, cqmin): the
 * same page fits a wide film and a tall one. It moves by CSS animations alone, which a film's host holds at any moment.
 */

/**
 * @typedef {{ hex: string, name?: string }} Ink  a color of it; the first is the main one
 * @typedef {{ family: string, weight: number, file?: string }} Letters  a font; `file`: its own, kept with the brand (none: one installed here)
 * @typedef {{ file: string, clear?: boolean, edge?: string, ground?: string, ratio?: number, trim?: readonly number[] }} Mark
 *   its logo. As it was looked at when it came: `clear`, nothing is behind it, and `edge`, the color of its rim; else
 *   `ground`, the one color around it, if it is one; `trim`, how much of its picture is empty at the top, right, bottom
 *   and left (of its height and width, in hundredths): it is drawn without that; `ratio`, how wide it is for its height then
 * @typedef {'opening' | 'ending' | 'corner' | 'strap' | 'captions'} BrandPart
 * @typedef {{ name: string, line?: string, mark?: Mark, inks: readonly Ink[], title?: Letters, text?: Letters, ways?: Partial<Record<BrandPart, string>> }} BrandLook
 */

/** The ways each part can be drawn, the first where none is chosen. */
export const BRAND_WAYS = /** @type {Readonly<Record<BrandPart, readonly string[]>>} */ ({
  /* over the film's first shot; a whole picture of its own that then lifts off it; a line at the foot of it */
  opening: ['over', 'full', 'foot'],
  /* in the middle; the mark beside the words; over the film's last shot */
  ending: ['middle', 'side', 'over'],
  /* the corner it is in: top or bottom, left or right */
  corner: ['tr', 'tl', 'br', 'bl'],
  /* a bar beside the name; the name on a box; a line under it */
  strap: ['bar', 'box', 'under'],
  /* on a box; with an edge; only the words */
  captions: ['box', 'edge', 'plain'],
});
export const BRAND_PARTS = /** @type {readonly BrandPart[]} */ (Object.keys(BRAND_WAYS));
/** How long each plays (seconds); one that is not here lasts as long as its clip. */
export const BRAND_LASTS = /** @type {Readonly<Partial<Record<BrandPart, number>>>} */ ({ opening: 2.5, ending: 3, strap: 4 });
/** The moment each is best seen at when it is still. */
export const BRAND_REST = /** @type {Readonly<Record<BrandPart, number>>} */ ({ opening: 1.6, ending: 3, corner: 1, strap: 2, captions: 0 });

/** The way a part is drawn. @param {Pick<BrandLook, 'ways'>} brand @param {BrandPart} part */
export const wayOf = (brand, part) => BRAND_WAYS[part].find((way) => way === brand.ways?.[part]) ?? BRAND_WAYS[part][0];

/* ── its colors, each to its place ── */

export const HEX = /^#[0-9a-f]{6}$/;
const channels = (/** @type {string} */ hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
/** How light it is to the eye, 0 to 1. @param {string} hex */
export function lightOf(hex) {
  const [r, g, b] = channels(hex).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** How well one is told from the other, 1 (not at all) to 21. @param {string} a @param {string} b */
export function contrast(a, b) {
  const [one, other] = [lightOf(a), lightOf(b)];
  return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);
}
const vivid = (/** @type {string} */ hex) => { const c = channels(hex); return Math.max(...c) - Math.min(...c); };
/** Whether it is a color at all, and not a black, a grey or a white: a dark green is one with little of it. @param {string} hex */
export const colored = (hex) => vivid(hex) >= 48 || (vivid(hex) >= 18 && vivid(hex) >= 0.3 * Math.max(...channels(hex)));
const LIGHT = '#ffffff';
const DARK = '#141416';

/**
 * What each color is for. `main`: the brand's own, behind words (`onMain`); `seat`: what its mark is well seen on, the
 * main one where that will do, with `onSeat` for words there; `spark`: a little of its liveliest, on a picture.
 * @param {Pick<BrandLook, 'inks' | 'mark'>} brand
 */
export function brandInks({ inks, mark }) {
  const all = inks.map(({ hex }) => hex).filter((hex) => HEX.test(hex));
  const main = all[0] ?? DARK;
  /** Words on a color: the brand's own that reads best there, if one does. */
  const on = (/** @type {string} */ ground) => {
    const best = all.reduce((had, hex) => (contrast(hex, ground) > contrast(had, ground) ? hex : had), ground);
    return contrast(best, ground) >= 4.5 ? best : contrast(LIGHT, ground) >= contrast(DARK, ground) ? LIGHT : DARK;
  };
  const edge = mark?.clear && mark.edge && HEX.test(mark.edge) ? mark.edge : null;
  const own = mark && !mark.clear && mark.ground && HEX.test(mark.ground) ? mark.ground : null;
  const best = edge ? all.reduce((had, hex) => (contrast(hex, edge) > contrast(had, edge) ? hex : had), edge) : main;
  /* a light mark is well seen on any strong color, a dark one only on a light one */
  const seat = own ?? (!edge || contrast(edge, main) >= (lightOf(edge) > 0.5 ? 2.4 : 4.5) ? main : contrast(best, edge) >= 3.5 ? best : contrast(LIGHT, edge) >= contrast(DARK, edge) ? LIGHT : DARK);
  /* its liveliest color that is seen on a picture, whatever is in that: not one near black */
  const spark = all.filter((hex) => vivid(hex) >= 60 && lightOf(hex) >= 0.06).sort((a, b) => vivid(b) - vivid(a))[0] ?? LIGHT;
  return { main, onMain: on(main), seat, onSeat: on(seat), spark };
}

/** How far one color is from another to the eye, 0 to about 760. @param {string} a @param {string} b */
function apart(a, b) {
  const [x, y] = [channels(a), channels(b)];
  const red = (x[0] + y[0]) / 2;
  return Math.sqrt((2 + red / 256) * (x[0] - y[0]) ** 2 + 4 * (x[1] - y[1]) ** 2 + (2 + (255 - red) / 256) * (x[2] - y[2]) ** 2);
}
/** Two that one would not have apart from each other. */
const ALIKE = 56;
/** At most this many colors are a brand's. */
export const INKS_MOST = 8;

/**
 * A brand's colors, its main one first, put together from what there is to see: those its logo is made of, and those its
 * web site calls its own (`said`), uses (`often`), is on (`ground`) and is written in (`words`). A color counts for more
 * the more of these it is in: what a site calls "primary" may be left over from what it was built with.
 * @param {{ mark?: readonly string[], said?: readonly string[], often?: readonly string[], ground?: string, words?: string }} from
 * @returns {string[]}
 */
export function gatherInks({ mark = [], said = [], often = [], ground, words }) {
  /** @type {{ hex: string, score: number, from: Set<string> }[]} */
  const all = [];
  const count = (/** @type {readonly string[]} */ list, /** @type {string} */ from, /** @type {(i: number) => number} */ worth) => list.forEach((hex, i) => {
    if (!HEX.test(hex) || !colored(hex)) return;
    const had = all.find((one) => apart(one.hex, hex) < ALIKE);
    const score = Math.max(0.2, worth(i));
    if (had) { had.score += score; had.from.add(from); } else all.push({ hex, score, from: new Set([from]) });
  });
  count(mark, 'mark', (i) => 6 - i);
  count(said, 'said', (i) => 3 - i * 0.4);
  count(often, 'often', (i) => 2.5 - i * 0.25);
  all.sort((a, b) => b.score - a.score);
  /** @type {string[]} */
  const out = [];
  const add = (/** @type {string | undefined} */ hex) => { if (hex && HEX.test(hex) && out.length < 5 && !out.some((had) => apart(had, hex) < ALIKE)) out.push(hex); };
  /* a logo in black alone is of a brand in black, unless the site both names a color its own and uses it */
  const plain = mark.length > 0 && mark.every((hex) => !HEX.test(hex) || !colored(hex));
  const main = all.find((one) => !plain || one.from.size > 1)?.hex ?? mark.find((hex) => lightOf(hex) < 0.6) ?? words ?? all[0]?.hex;
  add(main);
  for (const hex of mark) add(hex);
  for (const one of all) if (one.from.size > 1 || (one.from.has('said') && !plain)) add(one.hex);
  /* something light and something dark, to be on and to be written in */
  if (!out.some((hex) => lightOf(hex) > 0.6)) add(ground && lightOf(ground) > 0.6 ? ground : LIGHT);
  if (!out.some((hex) => lightOf(hex) < 0.12)) add(words && lightOf(words) < 0.12 ? words : DARK);
  return out;
}

/* ── words and letters ── */

/** Text in a page. @param {string} text */
export const inPage = (text) => text.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
const REST_OF_FONTS = "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
/** A family as CSS has it, with what takes over where it has no such letter. @param {Letters | undefined} letters */
export const familyOf = (letters) => { const name = letters?.family.replace(/["'\\<>{};\n]/g, '').trim(); return name ? `'${name}', ${REST_OF_FONTS.replace(`'${name}', `, '')}` : REST_OF_FONTS; };
/** Only what is drawn in a logo's picture, without the empty room around it (CSS). @param {Mark | undefined} mark */
export const trimOf = (mark) => (mark?.trim?.length === 4 && mark.trim.every((n) => n >= 0 && n < 50) ? `inset(${mark.trim.map((n) => `${n}%`).join(' ')})` : '');
const weightOf = (/** @type {Letters | undefined} */ letters, /** @type {number} */ usual) => Math.min(1000, Math.max(1, Math.round(letters?.weight ?? usual)));
/** How wide a line is, in heights of its letters: near enough to choose a size it fits at. @param {string} text */
export const wideOf = (text) => [...text].reduce((sum, c) => sum + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(c) ? 1 : /[\sfijlrt.,'’|!:;()[\]-]/.test(c) ? 0.34 : /[A-Zmw@%&\d]/.test(c) ? 0.7 : 0.56), 0);
/** A size of `most` (of the picture's shorter side), smaller where the line would be wider than `room` (of its width). */
const sized = (/** @type {string} */ text, /** @type {number} */ most, /** @type {number} */ room) => `min(${most}cqmin, ${(room / Math.max(1, wideOf(text))).toFixed(2)}cqw)`;

/**
 * The CSS of its captions, as a film's caption track has it (`::cue { … }` in the STYLE of its WebVTT file).
 * @param {BrandLook} brand
 */
export function captionLook(brand) {
  const { main, onMain } = brandInks(brand);
  const way = wayOf(brand, 'captions');
  const words = `font: ${weightOf(brand.text, 600)} 4.8cqmin/1.45 ${familyOf(brand.text)}; letter-spacing: 0.02em`;
  if (way === 'box') return `${words}; color: ${onMain}; background: ${main}; padding: 0.16em 0.62em; border-radius: 0.28em`;
  const shadow = 'text-shadow: 0 0.04em 0.2em rgba(0, 0, 0, 0.6)';
  /* an edge of its main color where white is told from that, else a dark one */
  if (way === 'edge') return `${words}; color: #ffffff; background: none; -webkit-text-stroke: 0.1em ${contrast(main, LIGHT) >= 3 ? main : DARK}; paint-order: stroke fill; ${shadow}`;
  return `${words}; color: #ffffff; background: none; ${shadow}`;
}

/* ── drawn ── */

const EASE = 'cubic-bezier(.2, .8, .2, 1)';
const COMMON = `
.b { position: absolute; inset: 0; overflow: hidden; container-type: size; }
.b * { box-sizing: border-box; margin: 0; }
.b .ground, .b .stack, .b .row { position: absolute; inset: 0; }
.b .mark { display: block; flex: none; width: auto; max-width: 62cqw; object-fit: contain; }
.b .seat { display: block; flex: none; padding: 3.2cqmin; border-radius: 5cqmin; background: var(--seat); }
.b .name { font-family: var(--title); font-weight: var(--title-weight); line-height: 1.2; white-space: nowrap; }
.b .line { font-family: var(--text); font-weight: var(--text-weight); line-height: 1.5; text-align: center; white-space: pre-line; }
.b .stack { display: flex; flex-direction: column; align-items: center; justify-content: center; }
.b .row { display: flex; align-items: center; justify-content: center; }
@keyframes b-in { from { opacity: 0; } }
@keyframes b-out { to { opacity: 0; } }
@keyframes b-rise { from { opacity: 0; transform: translateY(0.5em); } }
@keyframes b-grow { from { opacity: 0; transform: scale(.7); } }
@keyframes b-wipe { from { opacity: 0; clip-path: inset(-20% 100% -20% 0); transform: translateX(-0.3em); } to { clip-path: inset(-20% -4% -20% 0); } }
@keyframes b-up { from { transform: translateY(101%); } }
@keyframes b-away { to { transform: translateY(-101%); } }
@keyframes b-tall { from { transform: scaleY(0); } }
@keyframes b-long { from { transform: scaleX(0); } }`;

/**
 * One part of a brand: its markup and its CSS, for a box that is the picture. `mark`: where its logo is read from.
 * @param {BrandPart} part @param {BrandLook} brand
 * @param {{ mark?: string, person?: string, role?: string, words?: string }} [with_] what a strap and a caption say
 * @returns {{ html: string, css: string }}
 */
export function brandPart(part, brand, { mark, person = 'Name', role = '', words = '' } = {}) {
  const inks = brandInks(brand);
  const way = wayOf(brand, part);
  const has = Boolean(mark && brand.mark);
  /* a wide mark says the name itself */
  const says = has && (brand.mark?.ratio ?? 1) >= 2;
  const name = brand.name.trim();
  const clear = brand.mark?.clear !== false;
  const trim = trimOf(brand.mark);
  const img = (/** @type {number} */ high, /** @type {string} */ more = '') => (has ? `<img class="mark" src="${inPage(mark ?? '')}" alt="" draggable="false" style="height: ${high}cqmin${trim ? `; object-view-box: ${trim}` : ''}${clear ? '' : `; border-radius: ${(high * 0.16).toFixed(1)}cqmin`}${more}">` : '');
  /* on the main color: the mark on a ground of its own, unless it is well seen without */
  const onMain = (/** @type {number} */ high) => (has && clear && inks.seat !== inks.main ? `<span class="seat">${img(high)}</span>` : img(high));
  /* on a picture, whatever is in that: a dark mark on a light ground of its own, a light one with a soft shadow */
  const dark = has && clear && lightOf(brand.mark?.edge ?? DARK) < 0.4;
  const onPicture = (/** @type {number} */ high) => (dark ? `<span class="seat" style="background: ${lightOf(inks.seat) < 0.4 ? LIGHT : 'var(--seat)'}">${img(high * 0.74)}</span>` : img(high, '; filter: drop-shadow(0 .3cqmin .8cqmin rgba(0, 0, 0, .3))'));
  const called = (/** @type {number} */ most, /** @type {number} */ room) => (says || !name ? '' : `<b class="name" style="font-size: ${sized(name, most, room)}">${inPage(name)}</b>`);
  const line = (/** @type {number} */ most, /** @type {number} */ room = 84) => (brand.line ? `<p class="line" style="font-size: ${sized(brand.line.split('\n').reduce((a, b) => (wideOf(b) > wideOf(a) ? b : a), ''), most, room)}">${inPage(brand.line)}</p>` : '');
  /* words that are dark want more of the color behind them where a picture shows through it */
  const thick = lightOf(inks.onMain) < 0.4;
  const vars = `--main: ${inks.main}; --on-main: ${inks.onMain}; --seat: ${inks.seat}; --on-seat: ${inks.onSeat}; --spark: ${inks.spark}; --title: ${familyOf(brand.title)}; --title-weight: ${weightOf(brand.title, 700)}; --text: ${familyOf(brand.text)}; --text-weight: ${weightOf(brand.text, 400)}`;
  const box = (/** @type {string} */ inside) => `<div class="b ${part} ${way}" style="${inPage(vars)}">${inside}</div>`;
  const css = (/** @type {string} */ own) => `${COMMON}\n${own.trim()}`;

  if (part === 'opening') {
    const lasts = BRAND_LASTS.opening ?? 0;
    if (way === 'full') return {
      html: box(`<div class="lift"><i class="ground"></i><div class="stack">${img(says ? 18 : 30)}${called(11, 80)}</div></div>`),
      css: css(`
.full .lift { position: absolute; inset: 0; animation: b-away .55s ${(lasts - 0.55).toFixed(2)}s cubic-bezier(.7, 0, .2, 1) forwards; }
.full .ground { background: var(--seat); animation: b-in .25s ease-out both; }
.full .stack { gap: 4cqmin; color: var(--on-seat); }
.full .mark { animation: b-grow .6s .1s ${EASE} both; }
.full .name { letter-spacing: .06em; animation: b-rise .55s .4s ${EASE} both; }`),
    };
    if (way === 'foot') return {
      html: box(`<div class="row">${onPicture(says ? 7 : 11)}${called(6.4, 56)}</div>`),
      css: css(`
.foot { animation: b-out .35s ${(lasts - 0.35).toFixed(2)}s ease-in forwards; }
.foot .row { inset: auto auto 9cqmin 7cqmin; justify-content: flex-start; gap: 2.6cqmin; color: #fff; text-shadow: 0 .06em .3em rgba(0, 0, 0, .55); }
.foot .seat { padding: 1.3cqmin; border-radius: 2.2cqmin; }
.foot .seat, .foot .row > .mark { animation: b-grow .5s ${EASE} both; }
.foot .name { animation: b-wipe .6s .25s ${EASE} both; }`),
    };
    return {
      html: box(`<i class="ground"></i><div class="row">${onMain(says ? 16 : 20)}${called(14, has ? 52 : 80)}</div>`),
      css: css(`
.over { animation: b-out .4s ${(lasts - 0.4).toFixed(2)}s ease-in forwards; }
.over .ground { background: var(--main); opacity: ${thick ? 0.8 : 0.58}; animation: b-in .35s ease-out both; }
.over .row { gap: 5cqmin; color: var(--on-main); }
.over .seat, .over .row > .mark { animation: b-grow .6s .1s ${EASE} both; }
.over .name { letter-spacing: .06em; animation: b-wipe .7s .35s ${EASE} both; }
@container (max-aspect-ratio: 1/1) { .over .row { flex-direction: column; } }`),
    };
  }

  if (part === 'ending') {
    const stack = `
.ending .mark, .ending .seat { animation: b-grow .6s .25s ${EASE} both; }
.ending .seat .mark { animation: none; }
.ending .name { letter-spacing: .05em; animation: b-rise .55s .45s ${EASE} both; }
.ending .line { opacity: .82; animation: b-rise .55s .6s ${EASE} both; }`;
    if (way === 'side') {
      const [ground, ink] = inks.seat === inks.main ? [inks.onMain, inks.main] : [inks.main, inks.onMain];
      /* with no mark its name has the first half, and the line the other */
      const title = (/** @type {number} */ most) => (name ? `<b class="name" style="font-size: ${sized(name, most, 38)}">${inPage(name)}</b>` : '');
      return {
        html: box(`<div class="halves"><div class="one">${has ? img(says ? 13 : 26, '; max-width: 34cqw') : title(11)}</div><div class="two" style="background: ${ground}; color: ${ink}">${has ? title(9) : ''}${line(4, 46)}</div></div>`),
        css: css(`
.side .halves { position: absolute; inset: 0; display: grid; grid-template-columns: 42% 1fr; }
.side .halves > div { display: flex; flex-direction: column; gap: 2.4cqmin; justify-content: center; min-width: 0; }
.side .one { align-items: center; background: var(--seat); color: var(--on-seat); animation: b-up .55s cubic-bezier(.7, 0, .2, 1) both; }
.side .two { align-items: flex-start; padding: 0 5cqw; animation: b-up .55s .08s cubic-bezier(.7, 0, .2, 1) both; }
.side .line { text-align: left; }${stack}
@container (max-aspect-ratio: 1/1) { .side .halves { grid-template: 56% 1fr / 100%; } .side .two { align-items: center; } .side .line { text-align: center; } }`),
      };
    }
    const over = way === 'over';
    return {
      html: box(`<i class="ground"></i><div class="stack">${over ? onMain(says ? 14 : 20) : img(says ? 17 : 27)}${called(10, 80)}${line(4.4)}</div>`),
      css: css(`
.ending .ground { background: var(${over ? '--main' : '--seat'}); ${over ? `opacity: ${thick ? 0.86 : 0.74}; animation: b-in .5s ease-out both;` : 'animation: b-up .55s cubic-bezier(.7, 0, .2, 1) both;'} }
.ending .stack { gap: 3.4cqmin; color: var(${over ? '--on-main' : '--on-seat'}); }${stack}`),
    };
  }

  if (part === 'corner') {
    return {
      html: box(has ? onPicture(says ? 6.4 : 11) : name ? `<b class="name" style="font-size: ${sized(name, 4.4, 40)}">${inPage(name)}</b>` : ''),
      css: css(`
.corner > * { position: absolute; opacity: .94; animation: b-in .5s ease-out both; }
.corner .seat { padding: 1.5cqmin; border-radius: 2.4cqmin; }
.corner > .name { color: #fff; text-shadow: 0 .06em .3em rgba(0, 0, 0, .6); }
.tl > *, .tr > * { top: 5cqmin; } .bl > *, .br > * { bottom: 5cqmin; }
.tl > *, .bl > * { left: 5cqmin; } .tr > *, .br > * { right: 5cqmin; }`),
    };
  }

  if (part === 'strap') {
    const out = `.strap { animation: b-out .35s ${((BRAND_LASTS.strap ?? 0) - 0.35).toFixed(2)}s ease-in forwards; }
.strap .who { position: absolute; bottom: 11cqmin; left: 7cqmin; font-size: 6.4cqmin; color: #fff; }
.strap .t1 { display: block; font-family: var(--title); font-weight: var(--title-weight); font-size: 1em; line-height: 1.25; white-space: nowrap; }
.strap .t2 { display: block; font-family: var(--text); font-weight: var(--text-weight); font-size: .54em; line-height: 1.5; white-space: nowrap; }
.strap .t2:empty { display: none; }`;
    const said = `<b class="t1">${inPage(person)}</b><span class="t2">${inPage(role)}</span>`;
    if (way === 'box') return {
      html: box(`<div class="who">${said}</div>`),
      css: css(`${out}
.box .t1 { width: max-content; padding: .1em .44em; background: var(--main); color: var(--on-main); animation: b-wipe .5s ${EASE} both; }
.box .t2 { width: max-content; padding: .22em .82em; background: ${inks.onMain === inks.main ? LIGHT : 'var(--on-main)'}; color: var(--main); animation: b-wipe .5s .16s ${EASE} both; }`),
    };
    const shadow = 'text-shadow: 0 .05em .28em rgba(0, 0, 0, .6);';
    if (way === 'under') return {
      html: box(`<div class="who"><b class="t1">${inPage(person)}</b><i></i><span class="t2">${inPage(role)}</span></div>`),
      css: css(`${out}
.under .t1 { ${shadow} animation: b-rise .5s .1s ${EASE} both; }
.under i { display: block; width: 1.7em; height: .1em; margin: .12em 0 .2em; background: var(--spark); transform-origin: 0 50%; animation: b-long .5s .25s ${EASE} both; }
.under .t2 { ${shadow} animation: b-rise .5s .35s ${EASE} both; }`),
    };
    return {
      html: box(`<div class="who"><i></i>${said}</div>`),
      css: css(`${out}
.bar .who { padding-left: .42em; }
.bar i { position: absolute; top: .08em; bottom: .08em; left: 0; width: .11em; background: var(--spark); transform-origin: 50% 100%; animation: b-tall .4s ${EASE} both; }
.bar .t1 { ${shadow} animation: b-wipe .55s .12s ${EASE} both; }
.bar .t2 { ${shadow} animation: b-wipe .55s .24s ${EASE} both; }`),
    };
  }

  return {
    html: box(`<div class="foot"><p class="cue">${inPage(words)}</p></div>`),
    css: css(`
.captions .foot { position: absolute; right: 7cqw; bottom: 8cqmin; left: 7cqw; display: flex; justify-content: center; text-align: center; }
.captions .cue { ${captionLook(brand)}; }
@container (max-aspect-ratio: 1/1) { .captions .foot { bottom: 20cqh; } }`),
  };
}

const TITLES = /** @type {Readonly<Record<BrandPart, string>>} */ ({ opening: 'opening', ending: 'ending', corner: 'mark in the corner', strap: 'name strap', captions: 'captions' });
const FORMATS = /** @type {Readonly<Record<string, string>>} */ ({ woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' });

/**
 * One part as a page of a film. `mark` and `fonts` are where its logo and its own font files are, from the page.
 * @param {Exclude<BrandPart, 'captions'>} part @param {BrandLook} brand
 * @param {{ mark?: string, fonts?: { title?: string, text?: string }, person?: string, role?: string }} [from]
 */
export function brandPage(part, brand, { fonts = {}, ...said } = {}) {
  const { html, css } = brandPart(part, brand, said);
  const lasts = BRAND_LASTS[part];
  const face = (/** @type {Letters | undefined} */ letters, /** @type {string | undefined} */ file) => {
    if (!letters || !file) return '';
    const format = FORMATS[file.split('.').at(-1)?.toLowerCase() ?? ''];
    return `@font-face { font-family: '${letters.family.replace(/["'\\<>{};\n]/g, '').trim()}'; src: url("${encodeURI(file)}")${format ? ` format('${format}')` : ''}; font-weight: 1 1000; font-display: block; }\n`;
  };
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${inPage(`${brand.name}, ${TITLES[part]}`)}</title>
<style>
${face(brand.title, fonts.title)}${brand.text?.family === brand.title?.family ? '' : face(brand.text, fonts.text)}html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
${css.trim()}
</style>
</head>
<body>
${html}
<script>
/*
 * Drawn from the brand's mark, colors and letters. What it shows at t comes from t alone: its CSS animations are held at
 * t by the host. Its words can be typed over, and its colors are the variables on the first element.${part === 'strap' ? `
 * One page is everybody's: name.html?name=Mia%20Chen&role=Founder says who.` : ''}
 */
${part === 'strap' ? `const said = new URLSearchParams(location.search);
if (said.has('name')) for (const [key, at] of [['name', '.t1'], ['role', '.t2']]) document.querySelector(at).textContent = said.get(key) ?? '';
` : ''}window.film = {${lasts ? ` duration: ${lasts},` : ''} frame() {}, ready: Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode().catch(() => {}))]) };
</script>
</body>
</html>
`;
}
