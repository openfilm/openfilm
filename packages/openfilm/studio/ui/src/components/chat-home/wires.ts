/**
 * What stands in the place of a skill's cover (ThingCover) until it has one of its own: a small line drawing that says
 * what comes out, drawn here so that none looks like a finished picture. One whose cover is made leaves this file.
 * `.wire` in Home.module.css draws the classes: `f` lightly filled, `f2` a bar of words, `k` solid, `g` the ground.
 */
const box = (x: number, y: number, w: number, h: number, r = 3, c = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" class="${c}"/>`;
const fill = (x: number, y: number, w: number, h: number, r = 2, c = 'f') => box(x, y, w, h, r, c);
const bar = (x: number, y: number, w: number, h = 4, c = 'f2') => box(x, y, w, h, h / 2, c);
const d = (p: string, c = '') => `<path d="${p}" class="${c}"/>`;
const dot = (x: number, y: number, r = 2, c = '') => `<circle cx="${x}" cy="${y}" r="${r}" class="${c}"/>`;
const at = (x: number, y: number, s: number, inner: string, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${s})">${inner}</g>`;
const text = (x: number, y: number, size: number, s: string, c = 't') => `<text x="${x}" y="${y}" font-size="${size}" class="${c}">${s}</text>`;
/* someone from the chest up, their shoulders at y */
const man = (x: number, y: number, s = 1, c = 'f') => at(x, y, s, `<circle cy="-32" r="10.5" class="${c}"/><path d="M-24 0c0-13 9-19 24-19s24 6 24 19" class="${c}"/>`);
const play = (x: number, y: number, s = 1) => at(x, y, s, `${dot(0, 0, 9)}<path d="M-2.6-4.4 4.4 0l-7 4.4z" class="k"/>`);
/* a photo: hills and a sun */
const pic = (x: number, y: number, w: number, h: number, r = 3) => `${box(x, y, w, h, r, 'f')}<path d="M${x + w * 0.1} ${y + h * 0.82}l${w * 0.26}-${h * 0.36} ${w * 0.2} ${h * 0.24} ${w * 0.14}-${h * 0.15} ${w * 0.2} ${h * 0.27}"/>${dot(x + w * 0.72, y + h * 0.28, Math.min(w, h) * 0.09)}`;
/* something for sale: a bottle */
const thing = (x: number, y: number, s = 1, c = 'f') => at(x, y, s, `<path d="M-6-30h12v7c6 3 9 7 9 14v31a4 4 0 0 1-4 4h-22a4 4 0 0 1-4-4v-31c0-7 3-11 9-14z" class="${c}"/><path d="M-15 0h30M-15 13h30"/>`);
const spark = (x: number, y: number, s = 1) => at(x, y, s, '<path d="M0-7C1-2 2-1 7 0 2 1 1 2 0 7-1 2-2 1-7 0-2-1-1-2 0-7z" class="k"/>');
const heart = (x: number, y: number, s = 1) => at(x, y, s, '<path d="M0 8C-9 1-9-7-4-7-1-7 0-4 0-3c0-1 1-4 4-4 5 0 5 8-4 15z" class="k"/>');
const wave = (x: number, y: number, n: number, gap = 4, top = 9) => Array.from({ length: n }, (_, i) => { const h = 2 + Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)) * top; return `M${x + i * gap} ${y - h}v${h * 2}`; }).join('');
const arrow = (x: number, y: number, w = 10) => d(`M${x} ${y}h${w}m-3.5-3.5 3.5 3.5-3.5 3.5`);
const cursor = (x: number, y: number, s = 1) => at(x, y, s, '<path d="M0 0l3 13 3.4-4.4 5.4-1z" class="k"/>');
const flake = (x: number, y: number, s = 1) => at(x, y, s, '<path d="M0-5v10M-4.3-2.5l8.6 5M-4.3 2.5l8.6-5"/>');

/** By the id of OpenFilm's own skills (lib/scene-cards), drawn 160 by 90. */
const WIDE: Readonly<Record<string, string>> = {
  'follow-video': box(14, 22, 54, 38) + man(41, 60, .72) + bar(26, 65, 30, 3) + arrow(75, 41) + box(92, 22, 54, 38, 3, 'dash') + thing(119, 46, .5) + bar(104, 65, 30, 3),
  'clean-talk': man(80, 56, .98) + box(16, 64, 44, 14, 2.5) + d(wave(21, 71, 9, 4, 4)) + box(66, 64, 18, 14, 2.5, 'dash') + d('M71 67l8 8m0-8-8 8') + box(90, 64, 54, 14, 2.5) + d(wave(95, 71, 12, 4, 4)),
  'make-shorter': box(12, 26, 62, 36) + man(43, 62, .74) + arrow(80, 44, 8) + [96, 117, 138].map((x, i) => box(x - 1, 24 + i * 0, 17, 40, 2.5, i === 1 ? 'f' : '') + bar(x + 2, 55, 11, 2.5)).join(''),
  'add-captions': man(80, 66, 1.3) + bar(40, 70, 34, 6) + bar(78, 70, 20, 6, 'k') + bar(102, 70, 18, 6),
  'package-talk': man(80, 58, 1) + fill(18, 14, 34, 9, 2, 'k') + bar(46, 64, 68, 5) + box(14, 74, 40, 9, 2) + box(58, 74, 60, 9, 2, 'f') + box(122, 74, 24, 9, 2),
  'screen-guide': box(18, 14, 124, 62, 4) + d('M18 25h124M48 25v51') + dot(24, 19.5, 1.5) + dot(29.5, 19.5, 1.5) + dot(35, 19.5, 1.5) + [33, 41, 49].map((y) => bar(24, y, 17, 3)).join('') + box(58, 34, 34, 22, 2, 'f') + box(98, 34, 34, 22, 2) + dot(112, 47, 12, 'dash') + cursor(112, 46),
  'footage-to-film': [18, 52, 86, 120].map((x, i) => (i % 2 ? pic(x - 4, 15, 30, 22) : box(x - 4, 15, 30, 22, 3, 'f') + play(x + 11, 26, .55))).join('') + d('M80 43v8m-3.5-3.5 3.5 3.5 3.5-3.5') + box(14, 57, 132, 17, 3) + d('M44 57v17M66 57v17M98 57v17M120 57v17') + bar(14, 78, 132, 2),
  'memory-film': at(56, 46, 1, pic(-24, -20, 44, 34), -9) + at(104, 44, 1, pic(-20, -18, 44, 34), 8) + at(80, 50, 1, box(-25, -22, 50, 42, 3, 'g') + pic(-21, -18, 42, 29)),
  'translate-video': man(44, 74, .9) + `<path d="M66 20h28a5 5 0 0 1 5 5v13a5 5 0 0 1-5 5H76l-7 6v-6h-3a5 5 0 0 1-5-5V25a5 5 0 0 1 5-5z"/>` + text(80, 36.5, 13, '文') + `<path d="M104 45h32a5 5 0 0 1 5 5v13a5 5 0 0 1-5 5h-3v6l-7-6h-22a5 5 0 0 1-5-5V50a5 5 0 0 1 5-5z" class="f"/>` + text(120, 61.5, 13, 'A'),
  'add-music': pic(20, 16, 120, 44, 4) + d(wave(24, 74, 29, 4, 6)),
  'add-voice': pic(20, 16, 72, 50, 4) + at(118, 42, 1, box(-8, -22, 16, 28, 8, 'f') + d('M-14-4c0 9 6 14 14 14s14-5 14-14M0 10v10')),
  'explain-why': text(46, 63, 52, '?', 't dim') + [28, 41, 54].map((y, i) => dot(84, y + 2, 3.5, i ? '' : 'k') + bar(93, y, [46, 38, 42][i], 4)).join(''),
  'slides-to-video': at(80, 45, 1, box(-46, -33, 92, 56, 3, 'dash')) + box(26, 20, 92, 56, 3, 'g') + bar(34, 28, 34, 5) + d('M36 66v-14M46 66v-22M56 66v-10M66 66v-28') + play(98, 52, 1),
  'article-to-video': box(20, 12, 46, 66, 3) + bar(27, 20, 28, 5) + [31, 38, 45, 52, 59, 66].map((y, i) => bar(27, y, i % 3 ? 32 : 26, 2.5)).join('') + arrow(73, 45) + box(90, 27, 54, 36, 3, 'f') + play(117, 45, 1),
  'moving-numbers': d('M22 14v60h118') + [[34, 26], [54, 36], [74, 30], [94, 46], [114, 54]].map(([x, h], i) => fill(x, 74 - h, 13, h, 2, i === 4 ? 'k' : 'f')).join('') + d('M40 40l20-9 20 5 20-15 20-9'),
  'route-map': d('M8 24l40-10 52 12 52-12M8 66l40-10 52 14 52-12', 'thin') + d('M24 66c16-24 34-2 48-18s28 10 40-6 14-14 22-16', 'dash') + [[24, 66], [72, 48], [134, 26]].map(([x, y], i) => at(x, y, 1, `<path d="M0 0c-5-6-8-9-8-13a8 8 0 0 1 16 0c0 4-3 7-8 13z" class="${i === 2 ? 'k' : 'g'}"/>`)).join(''),
  book: d('M80 24c-14-9-34-9-52-5v48c18-4 38-4 52 5 14-9 34-9 52-5V19c-18-4-38-4-52 5zM80 24v48', 'f') + [30, 38, 46].map((y) => bar(38, y, 30, 3) + bar(92, y, 30, 3)).join(''),
  'product-film': box(20, 14, 120, 62, 4) + d('M20 25h120') + dot(26, 19.5, 1.5) + dot(31.5, 19.5, 1.5) + dot(37, 19.5, 1.5) + bar(54, 18, 52, 3) + bar(30, 36, 36, 6) + bar(30, 47, 26, 3) + bar(30, 54, 30, 3) + box(80, 33, 50, 34, 3, 'f') + play(105, 50, .9),
  'app-demo': box(40, 10, 34, 70, 6) + box(86, 10, 34, 70, 6, 'f') + box(46, 20, 22, 14, 2, 'f') + [40, 47, 54].map((y) => bar(46, y, 22, 3)).join('') + bar(46, 66, 22, 7, 'k') + dot(57, 69.5, 9, 'dash') + d('M96 45l5 5 9-10'),
  'logo-motion': dot(80, 45, 24) + d('M80 21 101 57H59z', 'f') + d('M36 45h88M80 7v76', 'thin') + dot(80, 45, 34, 'dash') + spark(110, 18, .9),
  'shop-tour': d('M36 34h88v42H36zM32 34l8-18h80l8 18') + [0, 1, 2, 3, 4, 5].map((i) => `<path d="M${32 + i * 16} 34c0 9 16 9 16 0" class="${i % 2 ? 'f' : ''}"/>`).join('') + box(46, 50, 34, 18, 2, 'f') + box(92, 48, 20, 28, 1) + dot(108, 62, 1.2, 'k'),
  'house-tour': d('M28 14h104v62H28zM28 44h38M80 14v22M80 48v28M80 58h52M66 44v8') + d('M66 52a14 14 0 0 0 14 14', 'dash') + box(36, 22, 20, 14, 2, 'f') + box(96, 22, 26, 20, 2, 'f') + box(92, 64, 20, 8, 1),
  'party-opening': d('M34 0l18 62M54 0 40 62M126 0l-18 62M106 0l14 62', 'thin') + d('M50 0h60l22 62H28z', 'f') + d('M16 66h128l8 12H8z') + bar(50, 34, 60, 9, 'k') + bar(62, 49, 36, 4),
  'year-review': text(80, 48, 32, String(new Date().getFullYear()), 't') + [0, 1, 2].map((i) => box(20 + i * 42, 58, 36, 20, 3, 'f') + bar(26 + i * 42, 63, 14, 5, i === 1 ? 'k' : 'f2') + bar(26 + i * 42, 71, 24, 2.5)).join(''),
  'product-ad': d('M62 0 44 66h72L98 0', 'f') + d('M40 72c0-5 18-8 40-8s40 3 40 8-18 8-40 8-40-3-40-8z', 'g') + thing(80, 44, .82, 'g') + spark(112, 24, .9),
  'to-vertical': box(16, 25, 72, 40) + man(58, 65, .8) + box(47, 25, 22.5, 40, 1, 'dash') + arrow(94, 45, 9) + box(112, 13, 34, 64, 4, 'f') + man(129, 77, 1.05),
  'new-background': d('M80 12v66', 'dash') + box(18, 12, 124, 66, 4) + d('M80 54c14-8 22 4 34-2s18-4 28 0M80 62c16-6 26 4 40 0s14-4 22-2') + dot(118, 30, 7, 'f') + man(80, 78, 1.2, 'g'),
  'look-better': man(80, 92, 1.75) + dot(80, 36, 27, 'dash') + spark(116, 18, 1) + spark(44, 26, .7),
  'better-color': pic(18, 14, 124, 62, 4) + fill(18, 14, 62, 62, 4, 'f') + d('M80 14v62') + dot(80, 45, 6, 'k'),
  steady: at(80, 44, 1, pic(-46, -26, 92, 52), -5) + box(30, 16, 100, 58, 3, 'dash') + d('M20 82h120'),
  'lyrics-video': d(wave(18, 26, 32, 4, 8)) + bar(48, 46, 64, 4) + bar(34, 57, 92, 8, 'k') + bar(52, 72, 56, 4),
  visualizer: dot(80, 45, 15, 'f') + Array.from({ length: 28 }, (_, i) => { const a = i / 28 * 6.2832, l = 7 + Math.abs(Math.sin(i * 1.9)) * 14; return d(`M${80 + Math.cos(a) * 20} ${45 + Math.sin(a) * 20}L${80 + Math.cos(a) * (20 + l)} ${45 + Math.sin(a) * (20 + l)}`); }).join(''),
};
/** The same of those that come out tall, drawn 90 by 160. */
const TALL: Readonly<Record<string, string>> = {
  'photo-alive': box(14, 20, 62, 96, 4) + man(42, 116, 1.05) + d('M8 56c12-8 20 4 34-2s20-6 40-2M4 68c14-6 22 4 36 0') + play(45, 138, 1),
  'old-photo': at(45, 78, 1, box(-32, -46, 64, 88, 2, 'g') + box(-26, -40, 52, 66, 1, 'f') + man(-3, 26, .9) + d('M-26-22l14 10-4 8 16 12M26-34l-9 8 3 9'), -4) + spark(74, 24, 1.1) + spark(16, 136, .8),
  restyle: box(14, 24, 62, 100, 4) + man(45, 124, 1.15) + d('M45 24v100', 'dash') + d('M50 40l22-14M50 54l26-17M50 68l26-17M60 76l16-10M66 88l10-6', 'thin') + d('M26 150l20-14 6 6-22 12z', 'k'),
  'new-year-wishes': Array.from({ length: 12 }, (_, i) => { const a = i / 12 * 6.2832; return d(`M${45 + Math.cos(a) * 9} ${44 + Math.sin(a) * 9}L${45 + Math.cos(a) * (i % 2 ? 19 : 27)} ${44 + Math.sin(a) * (i % 2 ? 19 : 27)}`); }).join('') + Array.from({ length: 8 }, (_, i) => { const a = i / 8 * 6.2832; return d(`M${72 + Math.cos(a) * 4} ${88 + Math.sin(a) * 4}L${72 + Math.cos(a) * 10} ${88 + Math.sin(a) * 10}`); }).join('') + bar(18, 112, 54, 9, 'k') + bar(26, 127, 38, 4),
  'my-year': [0, 1, 2, 3].map((j) => [0, 1, 2].map((i) => ((i + j) % 3 === 1 ? pic(10 + i * 24, 14 + j * 34, 21, 30, 2) : box(10 + i * 24, 14 + j * 34, 21, 30, 2, 'f'))).join('')).join(''),
  'birthday-wishes': d('M18 106h54v28H18zM26 86h38v20H26z', 'f') + d('M18 114c5 6 9 6 14 0s9-6 13 0 9 6 14 0 9-6 13 0') + d('M35 86V72M45 86V68M55 86V72') + [[35, 66], [45, 62], [55, 66]].map(([x, y]) => at(x, y, .8, '<path d="M0-6c3 4 4 5 4 7a4 4 0 0 1-8 0c0-2 1-3 4-7z" class="k"/>')).join('') + bar(20, 28, 50, 7) + bar(28, 41, 34, 4),
  'snow-on-photo': d('M14 128V92l31-26 31 26v36z', 'f') + d('M8 96l37-31 37 31') + box(36, 102, 18, 26, 1) + [[18, 30, 1], [50, 20, .8], [74, 44, 1], [32, 54, .7], [66, 72, .7], [12, 68, .8]].map(([x, y, s]) => flake(x, y, s)).join(''),
  'our-story': man(30, 112, .98) + man(60, 112, .98, 'g') + heart(45, 46, 1.5) + bar(20, 128, 50, 5) + bar(28, 139, 34, 4),
  'wedding-invite': d('M12 66h66v62H12z', 'f') + d('M12 66l33 28 33-28') + box(20, 28, 50, 52, 2, 'g') + dot(39, 46, 7) + dot(50, 46, 7) + bar(29, 62, 32, 4),
  'song-for-someone': at(42, 74, 1, dot(-10, 22, 9, 'f') + dot(22, 14, 9, 'f') + d('M-1 22v-42l32-8v42M-1-10l32-8')) + bar(20, 122, 50, 5) + bar(28, 133, 34, 4),
};

/** A skill's line drawing and the box it is drawn in; null for one that has none. */
export function wireOf(id: string): { box: string; lines: string } | null {
  const wide = WIDE[id], tall = TALL[id];
  return wide ? { box: '0 0 160 90', lines: wide } : tall ? { box: '0 0 90 160', lines: tall } : null;
}
