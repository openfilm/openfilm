import assert from "node:assert/strict";
import { test } from "node:test";
import { scenePlan } from "./hevc-preview-scene.mjs";

function scene() {
  const doc = { defaultView: { getComputedStyle: (el) => el.css } };
  function element(localName, parentElement, css) {
    const el = {
      localName,
      parentElement,
      css,
      ownerDocument: doc,
      children: [],
      style: { visibility: "visible" },
      hasAttribute: () => false,
      getAnimations: () => [],
    };
    parentElement?.children.push(el);
    return el;
  }
  doc.body = element("body", null, {
    width: "3840px",
    height: "2160px",
    position: "relative",
    padding: "0px",
    borderWidth: "0px",
    backgroundImage: "none",
    backgroundColor: "rgb(0, 0, 0)",
  });
  const section = () => element("section", doc.body, { display: "contents" });
  const label = element("img", section(), {
    position: "absolute",
    zIndex: "9",
  });
  const batch = [2, 7, 4].map((z) => {
    const track = section();
    const el = element("video", track, {
      left: "10px",
      top: "-22px",
      width: "1600px",
      height: "900px",
      margin: "0px",
      padding: "0px",
      borderWidth: "0px",
      display: "block",
      visibility: "visible",
      position: "absolute",
      zIndex: String(z),
      boxShadow: "none",
      outlineStyle: "none",
      borderRadius: "0px",
      backgroundImage: "none",
      backgroundColor: "rgba(0, 0, 0, 0)",
      mixBlendMode: "normal",
      opacity: "1",
      objectFit: "cover",
      objectPosition: "50% 17%",
      imageRendering: "auto",
      clip: "auto",
      clipPath: "none",
      maskImage: "none",
      maskSize: "auto",
      maskMode: "match-source",
      maskRepeat: "repeat",
      maskPosition: "0% 0%",
      maskComposite: "add",
      maskOrigin: "border-box",
      maskClip: "border-box",
      filter: "none",
      backdropFilter: "none",
      transform: "none",
      rotate: "none",
      translate: "none",
      scale: "none",
      offsetPath: "none",
      zoom: "1",
    });
    const video = element("video", track, { zIndex: String(z) });
    return [
      {
        c: { el, kind: "video", seen: true, shown: true },
        video,
        back: {
          video: element("video", track, {
            zIndex: String(z),
            visibility: "hidden",
          }),
        },
        index: { width: 3840, height: 2160, rotation: 90 },
      },
      1,
    ];
  });
  return {
    batch,
    label,
    body: doc.body,
    styles: batch.map(([l]) => l.c.el.css),
    element,
  };
}

test("compile cover, pure translations and per-layer color in CSS stacking order", () => {
  const { batch, styles } = scene();
  Object.assign(styles[0], {
    transform: "matrix(1, 0, 0, 1, -82, 50)",
    opacity: "0.75",
    mixBlendMode: "screen",
    filter: "contrast(1.2) brightness(1.5)",
  });
  styles[1].filter = "grayscale(1)";
  styles[2].filter = "hue-rotate(90deg)";
  const rows = scenePlan(batch);
  assert.ok(
    rows.every(
      (row) =>
        Array.isArray(row) && row.length === 64 && row.every(Number.isFinite)
    )
  );
  assert.deepEqual(
    rows.map((row) => row[60]),
    [0, 2, 1]
  );
  assert.deepEqual(
    rows[0].slice(0, 8),
    [-72, 28, 1600, 900, 0.5, 0.17, 90, 0.75].map(Math.fround)
  );
  assert.deepEqual(rows[0].slice(8, 12), [1.8, 0, 0, -0.15].map(Math.fround));
  assert.equal(rows[0][24], 1);
  assert.ok(Math.abs(rows[1][10] - 1) < 1e-6);
  assert.deepEqual(
    rows[2].slice(8, 12),
    [0.2126, 0.7152, 0.0722, 0].map(Math.fround)
  );
  for (const row of rows) {
    assert.deepEqual(row.slice(20, 24), [0, 0, 0, 1]);
    assert.deepEqual(row.slice(61), [0, 0, 0]);
  }
  styles[0].filter = "brightness(1.5) contrast(1.2)";
  assert.equal(scenePlan(batch)[0][11], Math.fround(-0.1));
});

test("normalize polygons, ellipses, linear and radial alpha ramps to the video rectangle", () => {
  const { batch, styles } = scene();
  styles[0].clipPath = "polygon(0px 0px, 100% 0px, 1440px 100%, 0px 900px)";
  styles[1].clipPath = "ellipse(67% 75% at 50% 40%)";
  styles[1].maskImage =
    "radial-gradient(rgb(0, 0, 0) 61%, rgba(0, 0, 0, 0) 98%)";
  styles[2].maskImage =
    "linear-gradient(90deg, rgba(0, 0, 0, 0), rgb(0, 0, 0) 11%, rgb(0, 0, 0) 89%, rgba(0, 0, 0, 0))";
  const [a, b, c] = scenePlan(batch);
  assert.deepEqual(a.slice(26, 28), [2, 4]);
  assert.deepEqual(
    a.slice(44, 52),
    [0, 0, 1, 0, 0.9, 1, 0, 1].map(Math.fround)
  );
  assert.deepEqual(b.slice(25, 28), [1, 0, 0]);
  assert.deepEqual(
    b.slice(28, 40),
    [0, 0.5, 1, 0.5, 0, 0.11, 0.89, 1, 0, 1, 1, 0].map(Math.fround)
  );
  assert.deepEqual(c.slice(25, 28), [2, 1, 0]);
  assert.deepEqual(
    c.slice(28, 44),
    [
      0.5,
      0.5,
      Math.SQRT1_2,
      Math.SQRT1_2,
      0,
      0.61,
      0.98,
      1,
      1,
      1,
      0,
      0,
      0.5,
      0.4,
      0.67,
      0.75,
    ].map(Math.fround)
  );
});

test("a single unsupported edit, animation or intervening layer rejects the complete stack", () => {
  for (const patch of [
    { filter: "blur(1px)" },
    { visibility: "hidden" },
    { filter: "brightness(17)" },
    { transform: "matrix(1, 1, 0, 1, 4, 2)" },
    { objectFit: "contain" },
    { objectPosition: "4px 20%" },
    { clipPath: "path('M0 0L100 100')" },
    { clipPath: "polygon(0% 0%, 100% 100%, 100% 0%, 0% 100%)" },
    { mixBlendMode: "multiply" },
    { maskImage: "linear-gradient(45deg, rgb(255, 0, 0), rgb(0, 0, 0))" },
    { maskImage: "radial-gradient(rgb(0, 0, 0) 50%, rgb(255, 0, 0) 50%)" },
    { maskImage: "url(logo.svg)" },
    { borderRadius: "8px" },
    { zIndex: "7" },
  ]) {
    const { batch, styles } = scene();
    Object.assign(styles[0], patch);
    assert.equal(scenePlan(batch), null, JSON.stringify(patch));
  }
  const { batch, label, body } = scene();
  label.css.zIndex = "3";
  assert.equal(scenePlan(batch), null);
  label.css.zIndex = "9";
  assert.ok(scenePlan(batch));
  batch[0][0].c.moves = true;
  assert.equal(scenePlan(batch), null);
  batch[0][0].c.moves = false;
  body.css.backgroundColor = "rgb(240, 240, 240)";
  assert.equal(scenePlan(batch), null);
});

test("captions lie over the one surface, and neither their file nor a sound has a say in it", () => {
  const { batch, label, element } = scene();
  const section = label.parentElement;
  const unplaced = { position: "static", zIndex: "auto" };
  element("audio", section, unplaced);
  element("track", section, unplaced);
  assert.ok(scenePlan(batch));
  const words = element("div", section, { position: "absolute", zIndex: "9" });
  assert.ok(scenePlan(batch));
  // Beneath a camera they would be lost under it.
  words.css.zIndex = "2";
  assert.equal(scenePlan(batch), null);
});

test("the other shots of a track stay out of the stack until the draw that brings one on", () => {
  const { batch, element } = scene();
  const track = batch[0][0].c.el.parentElement;
  const shot = (localName, css) =>
    element(localName, track, { position: "absolute", zIndex: "2", ...css });
  // Each is one that a cut has left or not reached, beneath the cameras.
  const next = shot("video", { visibility: "hidden" });
  shot("iframe", { visibility: "hidden" });
  shot("img", { visibility: "visible", display: "none" });
  assert.ok(scenePlan(batch));
  assert.ok(scenePlan(batch, new Set()));
  // The picture is composed before the timeline shows what comes on with
  // it. A shot beneath the cameras would be lost under the one surface.
  assert.equal(scenePlan(batch, new Set([next])), null);
  next.css.zIndex = "9";
  assert.ok(scenePlan(batch, new Set([next])));
  // One in sight always has a say, and so has a hidden box: a child of it
  // can be visible all the same.
  next.css = { position: "absolute", zIndex: "2", visibility: "visible" };
  assert.equal(scenePlan(batch), null);
  next.css.visibility = "hidden";
  assert.ok(scenePlan(batch));
  shot("div", { visibility: "hidden" });
  assert.equal(scenePlan(batch), null);
});

test("an unpublished composite sink releases its pending frame even if loadstart never fires", async (t) => {
  const { stagePreview } = await import("./hevc-preview-stage.mjs");
  const { batch } = scene();
  for (const [l] of batch) {
    l.parked = true;
    l.path = new URL("http://localhost/__film/hevc-index?of=/test.mov");
    Object.assign(l.index, {
      selective: true,
      order: [0],
      packets: [{ pts: 1e6, seek: [0] }],
    });
  }
  const controller = new AbortController();
  const loaded = Promise.withResolvers();
  let released = 0,
    disposed = 0;
  const engine = stagePreview({
    textures: {
      canCompose: () => true,
      compose: async () => [
        {
          close() {
            released++;
          },
        },
      ],
    },
    packetFor: () => 0,
    openTrack(s) {
      s.video = { style: {}, setAttribute() {} };
      s.loaded = loaded.promise;
    },
    disposeTrack(s) {
      disposed++;
      s.video = null;
    },
  });
  const old = globalThis.document;
  globalThis.document = {
    body: {
      appendChild() {
        queueMicrotask(() => controller.abort());
      },
    },
  };
  t.after(() => {
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  });
  const result = engine.seek(batch, 0, false, controller.signal, () => true);
  assert.equal(await result, false);
  assert.equal(released, 1);
  assert.equal(disposed, 1);
  assert.equal(engine.active, undefined);
});

test("structural reuse checks live styles, active clips and synchronous edits", () => {
  const { batch, body, element, label } = scene();
  const view = body.ownerDocument.defaultView;
  let notify;
  const pending = [];
  view.MutationObserver = class {
    constructor(callback) {
      notify = callback;
    }
    observe(el, options) {
      assert.equal(el, body);
      assert.ok(options.childList && options.subtree);
    }
    takeRecords() {
      return pending.splice(0);
    }
  };
  const section = label.parentElement;
  const next = element("video", section, {
    visibility: "hidden",
    zIndex: "1",
    position: "absolute",
  });
  let reads = 0;
  view.getComputedStyle = (el) => {
    if (el === next) reads++;
    return el.css;
  };
  assert.ok(scenePlan(batch));
  assert.equal(scenePlan(batch, new Set([next])), null);
  next.css.visibility = "visible";
  assert.equal(scenePlan(batch), null);
  next.css.visibility = "hidden";
  section.css.display = "block";
  assert.equal(scenePlan(batch), null);
  section.css.display = "contents";
  pending.push({ target: label }); // e.g. nested caption text
  assert.ok(scenePlan(batch));
  assert.equal(reads, 1);
  element("div", section, { zIndex: "2", position: "absolute" });
  pending.push({ target: section });
  assert.equal(scenePlan(batch), null);
  section.children.pop();
  notify([{ target: section }]);
  assert.ok(scenePlan(batch));
  const extra = element("video", body, { visibility: "visible" });
  let composite = true;
  extra.hasAttribute = () => composite;
  pending.push({ target: body });
  assert.ok(scenePlan(batch));
  composite = false;
  assert.equal(scenePlan(batch), null);
});

test("an atomic switch rejects even a higher active camera missing from the batch", () => {
  const { batch, element } = scene();
  const track = batch[0][0].c.el.parentElement;
  const extra = element("video", track, {
    visibility: "hidden",
    zIndex: "99",
    position: "absolute",
  });
  const on = new Set(batch.map(([lane]) => lane.c.el));
  assert.ok(scenePlan(batch, on, true));
  on.add(extra);
  assert.ok(scenePlan(batch, on));
  assert.equal(scenePlan(batch, on, true), null);
  on.clear();
  assert.equal(scenePlan(batch, on, true), null);
});
