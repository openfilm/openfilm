/** Landmark-defined feature masks. Each channel is independent; eyes, brows and lips stay out of skin smoothing. */
export function faceAnalysis(faces, width, height, preview = false, settings = {}) {
  const w = Math.min(preview ? 256 : 512, width),
    h = Math.max(1, Math.round((height * w) / width));
  const canvas = new OffscreenCanvas(w, h),
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  const mask = (draw) => {
    ctx.clearRect(0, 0, w, h);
    ctx.filter = 'blur(1px)';
    ctx.fillStyle = '#fff';
    ctx.globalCompositeOperation = 'source-over';
    draw();
    const pixels = ctx.getImageData(0, 0, w, h).data;
    return Uint8Array.from({ length: w * h }, (_, i) => pixels[i * 4 + 3]);
  };
  const outline = (points) => {
    ctx.beginPath();
    points.forEach(({ x, y }, i) => ctx[i ? 'lineTo' : 'moveTo'](x * w, y * h));
    ctx.closePath();
    ctx.fill();
  };
  const polygon = (face, ids) => outline(ids.map((id) => face[id]));
  const oval = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150,
    136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
  ];
  const left = [33, 160, 158, 133, 153, 144],
    right = [362, 385, 387, 263, 373, 380];
  // Around each eye: the lash line above it, the lower edge of its brow, and the three lines the skin under it falls in.
  const lids = [
    { lash: [33, 246, 161, 160, 159, 158, 157, 173, 133], brow: [46, 46, 53, 53, 52, 52, 65, 65, 55],
      under: [25, 110, 24, 23, 22, 26, 112], bag: [31, 228, 229, 230, 231, 232, 233], trough: [111, 117, 118, 119, 120, 121, 128] },
    { lash: [263, 466, 388, 387, 386, 385, 384, 398, 362], brow: [276, 276, 283, 283, 282, 282, 295, 295, 285],
      under: [255, 339, 254, 253, 252, 256, 341], bag: [261, 448, 449, 450, 451, 452, 453], trough: [340, 346, 347, 348, 349, 350, 357] },
  ];
  const lips = [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91];
  const inner = [78, 81, 13, 311, 308, 402, 14, 178];
  const brows = [
    [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
    [336, 296, 334, 293, 300, 276, 283, 282, 295, 285],
  ];
  const folds = [
    [129, 203, 206, 216, 212],
    [358, 423, 426, 436, 432],
  ];
  // The mask has the frame's proportions, so its pixels are square: sizes and angles are worked out in them.
  const span = (a, b) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);
  const between = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  /** A patch that is strongest in its middle and ends nowhere in particular. */
  const patch = (x, y, rx, ry, angle) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(Math.max(1, rx), Math.max(1, ry));
    const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [at, alpha] of [[0, 1], [0.25, 0.86], [0.5, 0.5], [0.75, 0.14], [1, 0]]) fade.addColorStop(at, `rgba(255,255,255,${alpha})`);
    ctx.fillStyle = fade;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  };
  const center = (face, ids) => ({
    x: ids.reduce((s, id) => s + face[id].x, 0) / ids.length,
    y: ids.reduce((s, id) => s + face[id].y, 0) / ids.length,
  });
  const skin = mask(() => {
    for (const face of faces) {
      ctx.globalCompositeOperation = 'source-over';
      // Landmark 10 can sit well below the hairline. Follow the head's tilt and
      // fade toward the hairline instead of ending the effect at that landmark.
      // Only the upper arc moves. Keep the measured cheeks, chin and feature holes.
      const top = face[10], chin = face[152];
      const dx = top.x - chin.x, dy = top.y - chin.y;
      const heightPx = Math.hypot(dx * w, dy * h);
      const contour = face.slice();
      const lift = [.16, .15, .12, .08, .04, .01];
      for (let i = 0; i < oval.length; i++) {
        const amount = lift[Math.min(i, oval.length - i)];
        if (!amount) continue;
        const id = oval[i];
        contour[id] = { x: face[id].x + dx * amount, y: face[id].y + dy * amount };
      }
      ctx.save();
      if (heightPx > 1) {
        const fade = ctx.createLinearGradient((top.x + dx * .16) * w, (top.y + dy * .16) * h,
          (top.x - dx * .03) * w, (top.y - dy * .03) * h);
        fade.addColorStop(0, 'rgba(255,255,255,0)');
        fade.addColorStop(.2, 'rgba(255,255,255,.1)');
        fade.addColorStop(.8, 'rgba(255,255,255,.9)');
        fade.addColorStop(1, '#fff');
        ctx.fillStyle = fade;
        ctx.filter = `blur(${Math.max(1, heightPx * .017)}px)`;
      }
      polygon(contour, oval);
      ctx.restore();
      ctx.globalCompositeOperation = 'destination-out';
      for (const ids of [left, right, lips, ...brows]) polygon(face, ids);
    }
  });
  const lip = settings.lip
    ? mask(() => {
        for (const face of faces) {
          ctx.globalCompositeOperation = 'source-over';
          polygon(face, lips);
          ctx.globalCompositeOperation = 'destination-out';
          polygon(face, inner);
        }
      })
    : null;
  const eye =
    settings.eyeBright || settings.shadow
      ? mask(() => {
          for (const face of faces) for (const ids of [left, right]) polygon(face, ids);
        })
      : null;
  const mouth = settings.teeth
    ? mask(() => {
        for (const face of faces) polygon(face, inner);
      })
    : null;
  const dark = settings.darkCircles
    ? mask(() => {
        for (const face of faces) {
          ctx.filter = `blur(${Math.max(1, span(face[454], face[234]) * 0.014)}px)`;
          for (const { under, bag, trough } of lids)
            outline([...under.map((id) => face[id]), ...bag.map((id, i) => between(face[id], face[trough[i]], 0.35)).reverse()]);
        }
      })
    : null;
  // On the apple of each cheek, drawn out and up toward the ear. A cheek turned away is as narrow as it is seen.
  const cheek = settings.blush
    ? mask(() => {
        ctx.filter = 'none';
        for (const face of faces)
          for (const [ids, ear] of [
            [[50, 101, 205], 234],
            [[280, 330, 425], 454],
          ]) {
            const p = between(center(face, ids), face[ear], 0.16);
            const side = span(face[ear], face[1]);
            patch(p.x * w, p.y * h, side * 0.5, Math.min(side * 0.36, span(face[10], face[152]) * 0.135),
              Math.atan2((face[ear].y - p.y) * h, (face[ear].x - p.x) * w));
          }
      })
    : null;
  // From the lashes up over the lid, gone before the brow.
  const shadow = settings.shadow
    ? mask(() => {
        for (const face of faces) {
          ctx.filter = `blur(${Math.max(1, span(face[454], face[234]) * 0.012)}px)`;
          for (const { lash, brow } of lids)
            outline([...lash.map((id) => face[id]), ...lash.map((id, i) => between(face[id], face[brow[i]], 0.62)).reverse()]);
        }
      })
    : null;
  // From beside each nostril down past the corner of the mouth, as wide as the fold and the shade beside it.
  const lines = settings.smileLines
    ? mask(() => {
        for (const face of faces) {
          const reach = span(face[454], face[234]);
          ctx.filter = `blur(${Math.max(1, reach * 0.018)}px)`;
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = Math.max(1, reach * 0.075);
          ctx.lineCap = ctx.lineJoin = 'round';
          for (const ids of folds) {
            ctx.beginPath();
            ids.forEach((id, i) => ctx[i ? 'lineTo' : 'moveTo'](face[id].x * w, face[id].y * h));
            ctx.stroke();
          }
        }
      })
    : null;
  // Skin tones reach under the brows too, or a face made lighter keeps a dark patch around each.
  const brow = settings.light || settings.warm || settings.rosy
    ? mask(() => {
        for (const face of faces) for (const ids of brows) polygon(face, ids);
      })
    : null;
  const rgba = (...channels) => {
    if (channels.every((channel) => !channel)) return undefined;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = channels[c]?.[i] ?? 0;
    return { w, h, data, rgba: true };
  };
  const anchors = new Float32Array(4 * 6 * 4);
  faces.slice(0, 4).forEach((face, i) => {
    const l = center(face, left),
      r = center(face, right),
      mouth = center(face, inner),
      cx = (face[10].x + face[152].x) / 2,
      cy = (face[10].y + face[152].y) / 2;
    anchors.set(
      [
        cx,
        cy,
        Math.hypot((face[454].x - face[234].x) * width, (face[454].y - face[234].y) * height) / width,
        Math.hypot((face[152].x - face[10].x) * width, (face[152].y - face[10].y) * height) / height,
        l.x,
        l.y,
        r.x,
        r.y,
        face[1].x,
        face[1].y,
        mouth.x,
        mouth.y,
        face[172].x,
        face[172].y,
        face[397].x,
        face[397].y,
        face[234].x,
        face[234].y,
        face[454].x,
        face[454].y,
        face[152].x,
        face[152].y,
        face[10].x,
        face[10].y,
      ],
      i * 24,
    );
  });
  // What the finer shapes hold on to, beside the anchors: the corners of the mouth, the brows, the wings of the nose
  // and the cheekbones, each a pair (4 faces of 4 pairs).
  const marks = new Float32Array(4 * 4 * 4);
  faces.slice(0, 4).forEach((face, i) => {
    const pairs = [[face[61], face[291]], brows.map((ids) => center(face, ids)), [face[129], face[358]], [face[116], face[345]]];
    marks.set(pairs.flat().flatMap(({ x, y }) => [x, y]), i * 16);
  });
  return {
    skin: { w, h, data: skin },
    features: rgba(lip, eye, mouth, dark),
    makeup: rgba(cheek, shadow, lines, brow),
    anchors,
    marks,
    faceCount: Math.min(4, faces.length),
  };
}
