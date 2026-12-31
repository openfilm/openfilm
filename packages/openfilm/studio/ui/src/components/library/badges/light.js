const tau = Math.PI * 2,
  clamp = (n) => Math.min(1, Math.max(0, n)),
  seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (p) => 1 - (1 - p) ** 3,
  silk = (p) => p * p * (3 - 2 * p),
  smooth = (t, a, b) => silk(seg(t, a, b));

// Indexed by the grade on the server's earned card. Time is in seconds.
const kinds = [null, 'bronze', 'silver', 'gold', 'collection', 'festival', 'secret', 'special', 'honor'];
export const kindFor = (grade) => (Number.isInteger(grade) ? kinds[grade] : undefined);
const tints = {
  gold: [255, 202, 102],
  secret: [188, 154, 255],
  silver: [175, 213, 255],
  bronze: [255, 174, 119],
  collection: [142, 201, 251],
  festival: [251, 147, 135],
  special: [117, 214, 204],
  honor: [244, 186, 92],
};
const richLight = (kind) => ['gold', 'secret', 'collection', 'festival', 'honor'].includes(kind);
const beat = (kind) => (kind === 'secret' ? 0.76 : richLight(kind) ? 0.42 : 0.12);
const duration = {
  bronze: 0.86,
  silver: 1.08,
  special: 1.14,
  gold: 1.52,
  secret: 1.83,
  collection: 1.68,
  festival: 1.48,
  honor: 1.6,
};

export function revealPose(t, kind) {
  const secret = kind === 'secret',
    rich = richLight(kind);
  const p = seg(t, secret ? 0.59 : 0.02, duration[kind]);
  const age = t - beat(kind);
  const swing = secret ? 0.82 : rich ? -1.87 : -0.66;
  const bob = secret ? Math.sin(p * tau) * 28 * (1 - p) : 6 * Math.sin(Math.PI * p) * (1 - p);
  const line = secret ? 1 : rich ? 0.67 : 0.32;
  const size = 0.83 + 0.17 * ease(p) + (secret ? 0.115 : 0.05) * Math.sin(p * Math.PI * 1.12) * (1 - p);
  return {
    settled: p === 1,
    presence: smooth(t, secret ? 0.7 : 0.03, secret ? 0.92 : 0.34),
    yaw: swing * (1 - p) ** 3 - Math.sin(p * Math.PI * 2.2) * (1 - p) ** 2 * 0.13,
    pitch: -(secret ? 0.48 : 0.25) * (1 - p) ** 2,
    size,
    sweep: kind === 'bronze' ? 3 : -1.7 + 3.65 * seg(age, 0.24, rich ? 1.04 : 0.78),
    y: bob + (1 - p) ** 3 * (secret ? 19 : 13),
    label: seg(t, line, line + 0.44),
    title: seg(t, line + 0.12, line + 0.66),
    caption: seg(t, line + 0.27, line + 0.84),
    actions: seg(t, line + 0.5, line + 0.95),
    sealed: secret && t < 1.12,
    opening: smooth(t, 0.61, 1.08),
    sealOpacity: smooth(t, 0, 0.22) * (1 - smooth(t, 0.77, 1.1)),
    sealSize: 0.72 + 0.24 * ease(seg(t, 0, 0.44)) - 0.07 * smooth(t, 0.41, 0.59) + 0.36 * smooth(t, 0.61, 1.08),
  };
}
function rand(n) {
  const v = Math.sin(n * 324.84 + 35.13) * 35237.399;
  return v - Math.floor(v);
}
const rgba = (v, a) => 'rgba(' + v.join(',') + ',' + clamp(a) + ')';
function pad(canvas, w, h = w) {
  const c = canvas.getContext('2d');
  if (!c) return;
  c.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  c.clearRect(0, 0, w, h);
  return c;
}
function fog(c, x, y, r, col, alpha, ratio = 1) {
  if (alpha <= 0.001 || r <= 0) return;
  c.save();
  c.translate(x, y);
  c.scale(1, ratio);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
  for (const [at, a] of [
    [0, 1],
    [0.08, 0.78],
    [0.34, 0.28],
    [0.7, 0.06],
    [1, 0],
  ])
    g.addColorStop(at, rgba(col, alpha * a));
  c.fillStyle = g;
  c.fillRect(-r, -r, 2 * r, 2 * r);
  c.restore();
}
function pin(c, x, y, r, tint, a, aspect = 1) {
  if (a <= 0.01) return;
  c.save();
  c.translate(x, y);
  fog(c, 0, 0, 3.2 * r, tint, 0.46 * a);
  c.scale(0.78, aspect);
  c.beginPath();
  c.moveTo(0, -r);
  for (let k = 0; k < 4; k++) {
    c.quadraticCurveTo(r * 0.084, -r * 0.084, r, 0);
    c.rotate(tau / 4);
  }
  c.fillStyle = rgba(tint, a);
  c.fill();
  c.scale(0.48, 0.52);
  c.fillStyle = rgba([255, 255, 255], a);
  c.beginPath();
  c.arc(0, 0, r * 0.37, 0, tau);
  c.fill();
  c.restore();
}
function stroke(c, style, width = 1) {
  c.strokeStyle = style;
  c.lineWidth = width;
  c.stroke();
}
function ellipse(c, x, y, rx, ry, tilt, color, width = 1, a = 0, b = tau) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, tilt, a, b);
  stroke(c, color, width);
}
function point(c, x, y, w, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, w, 0, tau);
  c.fill();
}
function comet(c, x, y, r, ry, tilt, ang, length, col, alpha, star) {
  if (alpha <= 0.001) return;
  for (let i = 0; i < 44; i++) {
    const f = i / 44,
      e = (i + 1) / 44;
    ellipse(
      c,
      x,
      y,
      r,
      ry,
      tilt,
      rgba(col, alpha * f ** 2),
      0.32 + 0.96 * f,
      ang - length + f * length,
      ang - length + e * length + 0.004
    );
  }
  const cx = r * Math.cos(ang),
    cy = ry * Math.sin(ang);
  pin(
    c,
    x + cx * Math.cos(tilt) - cy * Math.sin(tilt),
    y + cx * Math.sin(tilt) + cy * Math.cos(tilt),
    star,
    col,
    alpha
  );
}
// Anonymous night-sky seal. No pixels of the earned design are used here.
export function night(canvas, t, open = 0) {
  const c = pad(canvas, 240),
    blue = [142, 181, 255],
    lilac = [218, 188, 255];
  if (!c) return;
  c.translate(120, 120);
  c.rotate(-0.14 + open * 0.52);
  const g = c.createLinearGradient(-64, -105, 54, 102);
  for (const [at, v] of [
    [0, '#fff2fe'],
    [0.15, '#9982ea'],
    [0.33, '#5852aa'],
    [0.52, '#b8c3ff'],
    [0.66, '#7a63d0'],
    [0.94, '#e5c1ff'],
    [1, '#65609f'],
  ])
    g.addColorStop(at, v);
  const bg = c.createRadialGradient(-24, -54, 3, 0, 5, 115);
  bg.addColorStop(0, '#6050a4');
  bg.addColorStop(0.56, '#33255d');
  bg.addColorStop(1, '#151334');
  c.beginPath();
  c.arc(0, 0, 102, 0, tau);
  c.fillStyle = bg;
  c.fill();
  stroke(c, g, 5);
  ellipse(c, 0, 0, 96, 96, 0, '#c0a4fe', 1.4);
  c.save();
  c.clip();
  fog(c, 60, 70, 134, blue, 0.54);
  fog(c, -55, -27, 110, [165, 71, 240], 0.38);
  for (let i = 0; i < 68; i++) {
    const a = rand(i) * tau + t * 0.17,
      r = 32 + rand(i + 20) * 61;
    point(c, r * Math.cos(a), r * Math.sin(a), 0.38 + 1.1 * rand(i + 60), rgba(lilac, 0.5));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8 + t * 0.13;
    c.save();
    c.rotate(a);
    c.beginPath();
    c.moveTo(5, -15);
    c.quadraticCurveTo(74, -27, 46, -85);
    stroke(c, '#e2d7ff36', 0.85);
    c.restore();
  }
  c.restore();
  c.save();
  c.rotate(0.14);
  fog(c, 0, 2, 85, lilac, 0.72);
  comet(c, 0, 0, 88, 44, -0.51, 0.55 + t * 1.38, 3.9, blue, 0.94, 11);
  const scale = 1 + Math.sin(t * 3.5) * 0.053;
  c.scale(scale, scale);
  const prism = ['#fffbe8', '#bba8fe', '#fee2ff', '#a0bcff', '#f1dfff', '#a490ec', '#ffcffe', '#ffffff'];
  for (let j = 0; j < 8; j++) {
    const ray = (k) => (k % 2 ? 17 : k % 4 === 0 ? 57 : 69);
    c.beginPath();
    c.moveTo(0, 0);
    for (let k = j; k <= j + 1; k++) c.lineTo(ray(k) * Math.cos((k * tau) / 8), ray(k) * Math.sin((k * tau) / 8));
    c.closePath();
    c.fillStyle = prism[j];
    c.fill();
  }
  pin(c, 51, -44, 13, lilac, 1);
  pin(c, -50, 45, 9, blue, 1);
  pin(c, 4, 0, 20, [255, 249, 231], 0.95);
  c.restore();
  if (open > 0) {
    c.globalCompositeOperation = 'destination-out';
    const r = 115 * open;
    c.beginPath();
    for (let i = 0; i < 9; i++) c.lineTo(r * Math.cos((i * tau) / 8), r * Math.sin((i * tau) / 8));
    c.fill();
    c.globalCompositeOperation = 'source-over';
    ellipse(c, 0, 0, r, r, 0, '#fffbfe', 2);
  }
}
// All light is drawn in a 540 by 420 coordinate space.
export function light(halo, glint, t, kind) {
  const c = pad(halo, 540, 420),
    fg = pad(glint, 540, 420);
  if (!c || !fg) return;
  const secret = kind === 'secret',
    rich = richLight(kind),
    col = tints[kind],
    accent = secret ? [133, 216, 255] : [255, 243, 187];
  const Y = 211;
  const age = t - beat(kind),
    impact = Math.exp(-(((age - 0.24) / 0.26) ** 2)),
    ambient = smooth(t, 0, 0.55);
  const life = smooth(age, -0.05, 0.7),
    quiet = smooth(age, 1.4, 3.25);
  c.save();
  c.translate(270, Y);
  fg.save();
  fg.translate(270, Y);
  c.globalCompositeOperation = 'lighter';
  fg.globalCompositeOperation = 'lighter';
  fog(c, 0, 0, 248, col, 0.065 + 0.15 * life + 0.35 * impact);
  fog(c, 0, 113, 190, col, 0.24 + 0.36 * impact, 0.24);
  fog(c, -23, 126, 114, accent, 0.12 + 0.17 * impact, 0.055);
  if (kind === 'gold' || kind === 'honor') {
    // Fans of narrow light crossing the volume above the medal.
    const cone = c.createLinearGradient(0, -218, 0, 105);
    cone.addColorStop(0, '#fcbb4e04');
    cone.addColorStop(0.38, '#f3b05011');
    cone.addColorStop(1, '#fa8c2000');
    for (let i = 0; i < 24; i++) {
      const k = rand(322 + i) - 0.5,
        a = k * 218 + 6 * Math.cos(i + t * 1.3);
      c.beginPath();
      c.moveTo(a, -220);
      c.lineTo(a + 3 + rand(i) * 25, -220);
      c.lineTo(a * 2.5 + 27, 105);
      c.lineTo(a * 2.5, 105);
      c.fillStyle = cone;
      c.fill();
    }
  }
  const ring = 148 + 8 * (1 - ambient);
  for (let i = 0; i < (rich ? 3 : 1); i++) {
    const r = ring + i * (secret ? 15 : 6);
    ellipse(c, 0, 0, r, r, 0, rgba(col, (i === 0 ? 0.29 : 0.1) * ambient), i === 0 ? 0.86 : 0.65);
  }
  if (rich) {
    for (let i = 0; i < 120; i++) {
      const a = (i * tau) / 120 + 0.001;
      const r = 159,
        len = i % 10 === 0 ? 7 : i % 5 === 0 ? 3 : 1.3;
      c.beginPath();
      c.moveTo(r * Math.cos(a), r * Math.sin(a));
      c.lineTo((r + len) * Math.cos(a), (r + len) * Math.sin(a));
      stroke(c, rgba(col, (i % 5 === 0 ? 0.39 : 0.16) * life), 0.94);
    }
    if (secret) {
      for (let i = 0; i < 15; i++) {
        const y = 36 + i * 2.2;
        c.beginPath();
        c.moveTo(-280, y - 12);
        c.bezierCurveTo(-191, -145 + t * 1.5, -120, 164, 38, 55);
        c.bezierCurveTo(144, -54 + i * 6, 217, -114 + i * 5, 286, -86 + i * 1.5);
        stroke(c, rgba(i % 2 ? col : accent, 0.065), 0.6);
      }
    }
    for (const dir of [-1, 1]) {
      const a = dir * (2.18 + 2.47 * ease(seg(age, -0.31, 1.22)) + 0.14 * t);
      comet(c, 0, 0, ring, ring, 0, a, tau * 0.34, col, 0.89 - 0.55 * quiet, 5);
      const orbit = secret ? -0.53 : kind === 'collection' ? -0.16 : kind === 'festival' ? 0.38 : -0.35;
      ellipse(c, 0, 0, 244, secret ? 67 : 54, orbit, rgba(col, 0.16 * ambient), 0.66);
      const phi = dir > 0 ? 0 : Math.PI;
      comet(
        c,
        0,
        0,
        244,
        secret ? 67 : 54,
        orbit,
        phi + 0.2 + 1.2 * ease(seg(age, -0.15, 1.5)),
        1.76,
        dir > 0 ? accent : col,
        0.94 - 0.55 * quiet,
        7
      );
    }
    if (impact > 0.002)
      ellipse(
        c,
        0,
        0,
        137 + 78 * ease(seg(age, -0.05, 0.72)),
        137 + 78 * ease(seg(age, -0.05, 0.72)),
        0,
        rgba(col, impact * 0.46),
        1
      );
  }
  for (let j = 0; j < (rich ? 210 : 56); j++) {
    const a = rand(j + 91) * tau,
      d = rand(j + 256),
      v = rand(j + 81);
    const p = clamp((age - 0.018 - d * 0.18) / (1.35 + v * 1.76));
    const ring = j % 4 === 0,
      r = ring ? 138 + 125 * d : 92 + (51 + 114 * d) * ease(p);
    const x = r * Math.cos(a) + p * 6,
      y = (0.69 + 0.21 * v) * r * Math.sin(a) - (ring ? t * 4 : p * 18);
    const alpha = ring ? 0.44 * ambient : (1 - p) ** 1.3 * smooth(p, 0, 0.065);
    const k =
      (0.38 + 0.62 * Math.cos(a * 0.78 + t * (2 + v) + j) ** 2) *
      alpha *
      clamp((y + 188) / 38) *
      clamp((174 - y) / 37);
    if (k < 0.015) continue;
    const col2 = secret && j % 3 === 0 ? accent : col;
    const w = 0.28 + 1.12 * v ** 2;
    if (v > 0.68) fog(c, x, y, w * 5, col2, k * 0.55);
    point(c, x, y, w, rgba(col2, k));
  }
  const glints = secret
    ? [
        [-157, -85, 8],
        [166, 21, 11],
        [132, -120, 4],
        [-195, 74, 5],
        [-119, 106, 6],
      ]
    : [
        [-163, -46, 7],
        [154, -82, 8],
        [179, 34, 4],
        [-150, 83, 6],
      ];
  for (const [i, [x, y, r]] of glints.entries()) {
    const amt = 0.59 + 0.37 * Math.sin(t * 4 + i * 3.4);
    pin(c, x, y, r * (0.75 + 0.31 * amt), i === 0 ? accent : col, ambient * amt);
  }
  // Front apparition and grazing glints are short and never cover lettering.
  if (rich) {
    for (const [i, [x, y, r]] of [
      [-94, -77, 18],
      [117, 9, 10],
      [42, 112, 8],
    ].entries()) {
      const f = Math.exp(-(((age - 0.63 - i * 0.33) / 0.17) ** 2));
      if (f > 0.002) pin(fg, x, y, r, accent, f, 1.26);
    }
    fog(fg, 0, 0, 207, col, impact * 0.12);
  }
  c.restore();
  fg.restore();
}
export function shimmer(canvas, kind, t) {
  const c = pad(canvas, 320, 92),
    col = tints[kind];
  if (!c || !richLight(kind)) return;
  for (let i = 0; i < 30; i++) {
    const d = rand(i + 7),
      a = rand(i * 3) * tau,
      x = 47 + (24 + 17 * d) * Math.cos(a),
      y = 49 + 30 * Math.sin(a) - t * 5 * d;
    const k = clamp(1 - t / 2.7) * (0.52 + 0.44 * Math.sin(i + t * 5));
    if (i % 7 === 0) pin(c, x, y, 5, col, k);
    else point(c, x, y, 0.69, rgba(col, k));
  }
  pin(c, 70, 21, 8, col, Math.exp(-(((t - 0.91) / 0.21) ** 2)));
}
