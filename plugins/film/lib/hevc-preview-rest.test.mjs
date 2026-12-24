import assert from "node:assert/strict";
import { test } from "node:test";

// What is on screen when the film stops. The page's players, decoders and
// tracks are stood in for. The preview's own rules run as they are.
const STEP = 40000;
const IDENTITY = "a".repeat(64);
// Groups of eight. The two pictures shown just before a key frame are stored
// after it, as x265 does unless it is told not to.
const DECODE = [0, 1, 2, 3, 4, 5, 8, 6, 7, 9, 10, 11, 12, 13, 16, 14, 15, 17];
const packets = DECODE.map((picture, i) => {
  const group = Math.floor(picture / 8) * 8;
  const from = DECODE.indexOf(group);
  return {
    pts: picture * STEP,
    offset: i * 10,
    size: 10,
    key: picture === group,
    seek: Array.from({ length: i - from + 1 }, (_, n) => from + n),
  };
});
const index = {
  identity: IDENTITY,
  codec: "hvc1",
  description: "",
  width: 3840,
  height: 2160,
  rotation: 0,
  bytes: DECODE.length * 10,
  selective: true,
  packets,
  order: packets
    .map((_, i) => i)
    .sort((a, b) => packets[a].pts - packets[b].pts),
};
const at = (picture) => (picture * STEP + 1000) / 1e6;

// What a camera on a track of its own looks like to the scene, and the page
// around it (see hevc-preview-scene.mjs).
const all = (names, value) =>
  Object.fromEntries(names.split(" ").map((name) => [name, value]));
const CAMERA = {
  ...all("left top margin padding borderWidth borderRadius", "0px"),
  ...all("boxShadow outlineStyle backgroundImage clipPath maskImage", "none"),
  ...all("filter backdropFilter transform rotate translate scale", "none"),
  ...all("clip maskSize imageRendering", "auto"),
  ...all("maskOrigin maskClip", "border-box"),
  width: "3840px",
  height: "2160px",
  display: "block",
  visibility: "visible",
  position: "absolute",
  backgroundColor: "rgba(0, 0, 0, 0)",
  mixBlendMode: "normal",
  opacity: "1",
  objectFit: "cover",
  objectPosition: "50% 50%",
  maskMode: "match-source",
  maskRepeat: "repeat",
  maskPosition: "0% 0%",
  maskComposite: "add",
  offsetPath: "none",
  zoom: "1",
};
const BODY = {
  ...all("padding borderWidth", "0px"),
  width: "3840px",
  height: "2160px",
  position: "relative",
  backgroundImage: "none",
  backgroundColor: "rgb(0, 0, 0)",
};

class Frame {
  rotation = 0;
  codedWidth = 3840;
  codedHeight = 2160;
  colorSpace = {
    primaries: "bt2020",
    transfer: "hlg",
    matrix: "bt2020-ncl",
    fullRange: false,
  };
  // The files a composed picture shows.
  cameras = null;
  constructor(source) {
    const picture = typeof source === "number" ? source : source.picture;
    if (picture == null) throw new Error("no picture");
    this.timestamp = picture * STEP;
  }
  close() {}
}

class Video extends EventTarget {
  localName = "video";
  muted = true;
  paused = true;
  seeking = false;
  readyState = 0;
  videoWidth = 3840;
  videoHeight = 2160;
  picture = null;
  cameras = null;
  gone = false;
  style = {
    visibility: "visible",
    getPropertyValue(name) {
      return this[name] ?? "";
    },
    getPropertyPriority: () => "",
    setProperty(name, value) {
      this[name] = value;
    },
  };
  #calls = new Map();
  #last = 0;
  #time = 0;
  #file = "";
  get src() {
    return this.#file;
  }
  set src(file) {
    this.#file = this.currentSrc = file;
    this.readyState = 0;
    this.picture = null;
  }
  set srcObject(stream) {
    if (!stream) return;
    stream.tracks[0].video = this;
    queueMicrotask(() => this.dispatchEvent(new Event("loadstart")));
  }
  get currentTime() {
    return this.#time;
  }
  set currentTime(time) {
    this.#time = time;
    this.seeking = true;
  }
  /** As Chromium does it: from the last key frame stored before the picture. */
  settle() {
    const picture = Math.floor((this.#time * 1e6) / STEP);
    const i = DECODE.indexOf(picture);
    const key = DECODE.findLast((p, n) => n <= i && p % 8 === 0);
    const first = this.readyState < 2;
    this.picture = Math.max(picture, key);
    this.seeking = false;
    this.readyState = 4;
    if (first) this.dispatchEvent(new Event("loadeddata"));
    this.dispatchEvent(new Event("seeked"));
  }
  /** A new element is told of its first picture before that is on screen. */
  show(picture, cameras = null) {
    const put = () => {
      Object.assign(this, { picture, cameras, readyState: 4 });
      this.dispatchEvent(new Event("loadeddata"));
    };
    if (this.readyState < 2) setImmediate(put);
    else put();
    const calls = [...this.#calls.values()];
    this.#calls.clear();
    for (const call of calls) call(0, { mediaTime: (picture * STEP) / 1e6 });
  }
  requestVideoFrameCallback(call) {
    this.#calls.set(++this.#last, call);
    return this.#last;
  }
  cancelVideoFrameCallback(id) {
    this.#calls.delete(id);
  }
  #attributes = new Set();
  setAttribute(name) {
    this.#attributes.add(name);
  }
  removeAttribute(name) {
    this.#attributes.delete(name);
    if (name === "src") this.src = "";
  }
  hasAttribute(name) {
    return this.#attributes.has(name);
  }
  getAnimations() {
    return [];
  }
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  load() {}
  // What was put right after it, the last one first.
  beside = [];
  after(el) {
    this.beside = [el, ...this.beside.filter((v) => v !== el)];
  }
  remove() {
    this.gone = true;
  }
}

// The desktop's side: it draws the cameras, one picture of them all where it
// is given their scene, unless it is held up.
class Host extends EventTarget {
  parent = {};
  held = null;
  postMessage(m) {
    if (m.type === "gpu-probe") this.answer({ type: "ready", gpuEffects: true });
    if (m.type !== "gpu-decode") return;
    const composite = Boolean(m.scene);
    const cameras = m.tracks.map(({ of }) => of);
    const draw = () =>
      m.tracks.slice(0, composite ? 1 : undefined).forEach((track, lane) =>
        [track.index, ...track.refs].forEach((packet, slot) => {
          const frame = new Frame(packets[packet].pts / STEP);
          const { colorSpace } = frame;
          const rgb = { ...colorSpace, matrix: "rgb", fullRange: true };
          if (composite) Object.assign(frame, { colorSpace: rgb, cameras });
          const picture = { composite, lane, slot, frame };
          this.answer({ type: "picture", id: m.id, ...picture });
        })
      );
    if (this.held) this.held.push(draw);
    else draw();
  }
  answer(data) {
    const event = new Event("message");
    Object.assign(event, { data: { source: "openfilm-gpu", ...data } });
    Object.defineProperty(event, "source", { value: this });
    Object.defineProperty(event, "origin", { value: location.origin });
    queueMicrotask(() => this.dispatchEvent(event));
  }
}

let pages = 0;
const turn = () => new Promise((done) => setImmediate(done));
async function stage(t, cameras = 1, host = undefined) {
  const decoders = [];
  // The files whose samples are held back, until each is let go.
  const slow = new Map();
  // While it is on, no read of samples succeeds.
  const faulty = { on: false };
  const body = { css: BODY, children: [] };
  const document = {
    hidden: false,
    head: { appendChild: (el) => el },
    body,
    defaultView: {
      // The preview's own rule for a player whose picture is elsewhere.
      getComputedStyle: (el) =>
        el.hasAttribute?.("data-film-stream-source")
          ? { ...el.css, visibility: "hidden" }
          : el.css,
    },
    createElement: (name) => (name === "video" ? new Video() : {}),
  };
  body.appendChild = (el) => body.children.push(el);
  const globals = {
    VideoFrame: Frame,
    EncodedVideoChunk: class {
      constructor({ timestamp, data }) {
        this.timestamp = timestamp;
        this.byteLength = data.byteLength;
      }
    },
    VideoDecoder: class {
      state = "unconfigured";
      constructor({ output }) {
        this.output = output;
        decoders.push(this);
      }
      configure() {
        this.state = "configured";
      }
      // Pictures come out in the order they are shown, a few later.
      held = [];
      emit(rest) {
        this.held.sort((a, b) => a - b);
        while (this.held.length > rest)
          this.output(new Frame(this.held.shift() / STEP));
      }
      decode({ timestamp }) {
        this.held.push(timestamp);
        this.emit(3);
      }
      async flush() {
        this.emit(0);
      }
      close() {
        this.state = "closed";
      }
    },
    MediaStream: class {
      constructor(tracks) {
        this.tracks = tracks;
      }
    },
    MediaStreamTrackGenerator: class {
      writable = {
        getWriter: () => ({
          write: async (frame) =>
            this.video.show(frame.timestamp / STEP, frame.cameras),
          abort: async () => {},
        }),
      };
      stop() {}
    },
    // Nothing shows through a camera, unless a test has it so.
    getComputedStyle: (el) => ({
      visibility: el.hasAttribute?.("data-film-stream-source")
        ? "hidden"
        : el.style?.visibility,
      opacity: el.style?.opacity || "1",
      mixBlendMode: "normal",
      maskImage: "none",
      getPropertyValue: () => "",
    }),
    // The screen is drawn at every turn.
    requestAnimationFrame: (call) => setImmediate(call),
    location: new URL("http://localhost:4000/p/test/film.html"),
    window: host ?? { parent: {}, addEventListener() {}, postMessage() {} },
    document,
    fetch: async (url, { method, headers } = {}) => {
      const known = { "x-openfilm-media-id": IDENTITY };
      if (String(url).includes("hevc-index")) return Response.json(index);
      if (String(url).includes("hevc-packets"))
        return new Response(null, { status: 204 });
      if (method === "HEAD") return new Response(null, { headers: known });
      if (faulty.on) return new Response(null, { status: 503 });
      await slow.get(String(url))?.promise;
      const range = headers.Range.slice("bytes=".length);
      const [from, to] = range.split("-").map(Number);
      return new Response(new Uint8Array(to - from + 1), {
        status: 206,
        headers: {
          ...known,
          "content-range": `bytes ${range}/${index.bytes}`,
          "content-length": String(to - from + 1),
        },
      });
    },
  };
  // What a test leaves behind goes while the page still stands: a picture kept
  // over the cameras has a timer, and letting it go tells the desktop.
  let preview;
  const stop = new AbortController();
  // A surface that goes stays for two refreshes more (see linger).
  const refreshed = async () => {
    for (let i = 0; i < 3; i++) await turn();
  };
  t.after(async () => {
    stop.abort();
    preview?.settlePreviews();
    await refreshed();
  });
  for (const [key, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    });
  }
  // A page of its own each time: the preview asks its desktop only once.
  preview = await import("./hevc-preview.mjs?page=" + ++pages);
  const clips = Array.from({ length: cameras }, (_, i) => {
    const el = new Video();
    const track = { localName: "section", css: { display: "contents" } };
    Object.assign(track, { parentElement: body, children: [el] });
    body.children.push(track);
    Object.assign(el, {
      parentElement: track,
      ownerDocument: document,
      css: { ...CAMERA, zIndex: String(cameras - i) },
    });
    const file = (el.src = new URL(i + ".mov", location).href);
    el.currentTime = at(2);
    el.settle();
    const c = {
      el,
      file,
      at: 0,
      row: { reverse: false },
      span: { from: 0, to: 1, speed: 1 },
      kind: "video",
      seen: true,
      shown: true,
    };
    preview.indexPreview(c, stop.signal);
    return c;
  });
  // Every index is read before a gesture, as after a moment at rest.
  await turn();
  // What is in sight in a camera's place, the top one last: a group's picture,
  // its own surface or its player.
  const layers = (c) => {
    const level = Number(c.el.css.zIndex);
    const there = body.children
      .filter((v) => v.cameras && !v.gone)
      .map((v) => [v, Number(v.style["z-index"] ?? 1)]);
    if (!c.el.hasAttribute("data-film-stream-source") && c.seen)
      there.push([c.el, level]);
    for (const v of c.el.beside) if (!v.gone) there.push([v, level]);
    const lit = there.filter(
      ([v]) => v.style.visibility === "visible" && v.picture != null
    );
    lit.sort(([a, i], [b, j]) => i - j || (a.cameras ? 1 : 0) - (b.cameras ? 1 : 0));
    return lit.map(([v]) => v);
  };
  // The picture there. Null: it is dark. A group's picture covers the whole
  // stage, black where a camera is not in it.
  const place = (c) => {
    const top = layers(c).at(-1);
    const file = new URL(c.file).pathname;
    if (top?.cameras && !top.cameras.includes(file)) return "black";
    return top?.picture ?? null;
  };
  // The next refresh of the screen, as the browser draws it: a video has a
  // picture for it if the one before was drawn with that video in it. One
  // behind something opaque was not.
  const drawn = new Set();
  const refresh = () => {
    const now = new Set();
    const pictures = clips.map((c) => {
      const there = layers(c);
      const from = there.findLastIndex((v) => (v.style.opacity || "1") === "1");
      const seen = there.slice(Math.max(from, 0));
      for (const v of seen) now.add(v);
      return seen.findLast((v) => drawn.has(v))?.picture ?? null;
    });
    drawn.clear();
    for (const v of now) drawn.add(v);
    return pictures;
  };
  return {
    ...preview,
    clips,
    decoders,
    slow,
    faulty,
    place,
    refresh,
    // Everything that was in the places of these until the work was done.
    async during(work, of = clips) {
      const seen = [of.map(place)];
      let done = false;
      const end = work.finally(() => (done = true));
      while (!done) {
        await turn();
        seen.push(of.map(place));
      }
      await end;
      return seen;
    },
    // The timeline shows a camera the preview has drawn, and leaves any
    // other to its own player (drawClip in timeline.mjs), unless something
    // else was asked for meanwhile.
    async rest(picture, moving = false, current = () => true) {
      const on = clips.filter((c) => c.shown);
      const targets = new Map(on.map((c) => [c, at(picture)]));
      const drawn = await preview.seekPreviews(targets, current, 0, moving);
      if (!current()) return null;
      for (const c of on)
        if (!drawn?.has(c) || !preview.showPreview(c)) preview.leavePreview(c);
      return drawn;
    },
    picture: (c) => preview.previewSurface(c).picture,
    refreshed,
  };
}

// The page draws the cameras itself, or its desktop does.
async function eachWay(t, run) {
  await t.test("in the page", (t) => run(t, undefined));
  await t.test("by the desktop", (t) => run(t, new Host()));
}

test("a picture that no player can show is drawn by the preview, wherever the player stands", async (t) => {
  const { rest, clips, picture, previewSurface } = await stage(t);
  const [c] = clips;
  // An ordinary picture of a player that is there already is left to it.
  c.el.currentTime = at(4);
  c.el.settle();
  assert.equal(await rest(4), null);
  assert.equal(previewSurface(c), c.el);
  assert.equal(picture(c), 4);
  // Playing has just brought this one to the picture before a key frame. Its
  // own seek would land on that key frame.
  c.el.currentTime = at(7);
  c.el.settle();
  assert.equal(c.el.picture, 8);
  await c.el.play();
  assert.ok((await rest(7)).has(c));
  assert.equal(c.el.paused, true);
  assert.notEqual(previewSurface(c), c.el);
  assert.equal(picture(c), 7);
});

test("the timeline is told of a player that stands in for a picture it cannot show", async (t) => {
  const { rest, clips, playerMisses } = await stage(t);
  const [c] = clips;
  const missed = [4, 5, 6, 7, 8, 9].filter((n) => playerMisses(c, at(n), 0));
  assert.deepEqual(missed, [6, 7]);
  await rest(7);
  assert.equal(playerMisses(c, at(7), 0), false, "the preview shows it now");
  assert.equal(playerMisses({}, at(7), 0), false);
});

test("Play waits for a player to match the held picture, not for one that never can", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { rest, clips, cuePreviews, previewSurface } = await stage(t);
  const [c] = clips;
  const settled = async (picture) => {
    await rest(picture);
    // At rest the player is brought to the same place, under the surface.
    t.mock.timers.tick(180);
    assert.equal(c.el.seeking, true);
    assert.equal(await cued(), false);
    c.el.settle();
    return [await cued(), previewSurface(c) === c.el, previewSurface(c).picture];
  };
  // Whether Play may start, with no clock to run a wait out.
  const cued = async () => {
    let ready = false;
    void cuePreviews().then(() => (ready = true));
    await turn();
    return ready;
  };
  assert.deepEqual(await settled(5), [true, true, 5]);
  assert.deepEqual(await settled(6), [true, false, 6]);
  // It stood where it did, and nothing was sought a second time.
  assert.equal(c.el.seeking, false);
});

test("Play gives a group back once every player is ready for it, though some had been before", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = await stage(t, 4, new Host());
  const { rest, clips, place, previewSurface } = page;
  await rest(9, true);
  // At rest the players are brought to the same place, all but one in time.
  t.mock.timers.tick(180);
  const [last, ...first] = clips;
  for (const c of first) c.el.settle();
  // The desktop plays no clip backwards: they all open their files again.
  last.row.reverse = true;
  void page.cuePreviews();
  for (let i = 0; i < 5; i++) await turn();
  last.el.settle();
  assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
  for (const c of first) c.el.settle();
  assert.ok(clips.every((c) => previewSurface(c) === c.el));
  assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
});

test("a surface gives its place back once the screen has the player's picture", async (t) => {
  for (const [name, cameras, together, played, cut] of [
    ["one camera at rest", 1],
    ["six drawn together, at rest", 6, true],
    ["three played", 3, false, true],
    ["four drawn together, played", 4, true, true],
    ["four drawn together, played as one has gone off", 4, true, true, true],
  ])
    await t.test(name, async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const host = together ? new Host() : undefined;
      const page = await stage(t, cameras, host);
      const { rest, clips, refresh, previewSurface, resumePlayer } = page;
      await rest(9, together);
      const surfaces = clips.map(previewSurface);
      assert.equal(new Set(surfaces).size, together ? 1 : cameras);
      const held = clips.map(() => 9);
      refresh();
      assert.deepEqual(refresh(), held);
      const on = cut ? clips.slice(1) : clips;
      const play = (c) => resumePlayer(c, at(9), (o) => on.includes(o));
      if (played) on.forEach(play);
      else t.mock.timers.tick(180);
      for (const { el } of on) el.settle();
      if (played) assert.ok(on.map(play).every(Boolean));
      assert.deepEqual(on.map(previewSurface), on.map((c) => c.el));
      for (let i = 0; i < 6; i++) {
        assert.deepEqual(refresh(), held, `refresh ${i}`);
        await turn();
      }
      // The place of one that has gone off keeps it, with nothing over it.
      assert.ok(surfaces.every((v) => v.gone !== Boolean(cut)));
    });
  await t.test("one that others show through goes at once", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { rest, clips, place, previewSurface } = await stage(t);
    const [c] = clips;
    await rest(9);
    const surface = previewSurface(c);
    surface.style.opacity = "0.5";
    t.mock.timers.tick(180);
    c.el.settle();
    await null;
    await null;
    assert.equal(surface.gone, true);
    assert.equal(place(c), 9);
  });
});

test("the picture kept of a shot that has gone off stays until the screen has the next one's", async (t) => {
  for (const [name, { playing, through }] of [
    ["at rest", {}],
    ["not where the next one plays", { playing: true }],
    ["nor once it was seen through as the next one was drawn", { through: true }],
  ])
    await t.test(name, async (t) => {
      const page = await stage(t);
      const { rest, clips, refresh, previewSurface } = page;
      const [c] = clips;
      await rest(9);
      const surface = previewSurface(c);
      refresh();
      assert.deepEqual(refresh(), [9]);
      // Its surface is let go before anything else is drawn, and the next shot
      // comes behind what is kept of it.
      const next = new Video();
      Object.assign(next, { ownerDocument: document, picture: 12 });
      next.style.visibility = "visible";
      c.el.beside.unshift(next);
      if (through) await page.linger([surface], true);
      page.leavePreview(c);
      Object.assign(c, { shown: false, seen: false });
      assert.deepEqual([page.previewKept(), refresh()], [true, [9]]);
      page.settlePreviews(null, playing);
      const atOnce = Boolean(playing || through);
      assert.deepEqual([page.previewKept(), surface.gone], [false, atOnce]);
      if (atOnce) return;
      for (let i = 0; i < 4; i++) {
        assert.notDeepEqual(refresh(), [null], `refresh ${i}`);
        await turn();
      }
      assert.deepEqual([surface.gone, refresh()], [true, [12]]);
    });
});

test("a frame drawn exactly has nothing over it of what was there before", async (t) => {
  for (const [name, cameras, composed, leaving] of [
    ["a camera's own surface", 1],
    ["those of three", 3],
    ["the picture of a group", 3, true],
    ["one on its way out", 3, true, true],
  ])
    await t.test(name, async (t) => {
      const page = await stage(t, cameras, composed ? new Host() : undefined);
      const { rest, clips, place, previewSurface } = page;
      await rest(9, composed);
      const surfaces = [...new Set(clips.map(previewSurface))];
      assert.equal(surfaces.length, composed ? 1 : cameras);
      for (const c of clips) page.leavePreview(c);
      // Their files were away.
      for (const c of clips) {
        c.el.currentTime = at(12);
        c.el.settle();
      }
      if (leaving) page.settlePreviews();
      assert.deepEqual(surfaces.map((v) => Boolean(v.gone)), surfaces.map(() => false));
      page.clearKept();
      assert.equal(page.previewKept(), false);
      assert.deepEqual(surfaces.map((v) => v.gone), surfaces.map(() => true));
      assert.deepEqual(clips.map(place), clips.map(() => 12));
    });
});

test("a shot on its way out is not given back to its player, which would stand over the next one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { rest, clips, place, cuePreviews, previewSurface } = await stage(t);
  const [c] = clips;
  const cued = async () => {
    let ready = false;
    void cuePreviews().then(() => (ready = true));
    await turn();
    return ready;
  };
  await rest(9, true);
  // At rest the player is brought to the same place, under the surface.
  t.mock.timers.tick(180);
  assert.equal(c.el.seeking, true);
  // The pointer has crossed the cut, and the next shot is being drawn.
  c.shown = false;
  c.el.settle();
  assert.notEqual(previewSurface(c), c.el);
  assert.ok(c.el.hasAttribute("data-film-stream-source"));
  assert.equal(place(c), 9);
  // It came back before that was drawn: Play brings its player there again.
  c.shown = true;
  assert.equal(await cued(), false);
  assert.equal(c.el.seeking, true);
  c.el.settle();
  assert.equal(await cued(), true);
  assert.equal(previewSurface(c), c.el);
  assert.equal(place(c), 9);
});

test("a stop before the players are ready goes on from the surfaces that still have the picture", async (t) => {
  const { rest, clips, picture, previewSurface, resumePlayer } = await stage(
    t,
    3
  );
  await rest(10);
  const surfaces = clips.map(previewSurface);
  // The film plays: each player is given its file back, and has no picture.
  for (const c of clips) {
    assert.equal(resumePlayer(c, at(11)), false);
    assert.equal(c.el.readyState, 0);
  }
  assert.deepEqual(clips.map(previewSurface), surfaces);
  assert.equal((await rest(12)).size, 3);
  assert.deepEqual(clips.map(previewSurface), surfaces);
  assert.deepEqual(clips.map(picture), [12, 12, 12]);
  // Played again, they are handed over as ever.
  for (const c of clips) {
    assert.equal(resumePlayer(c, at(13)), false);
    c.el.settle();
    assert.equal(resumePlayer(c, at(13)), true);
    assert.equal(previewSurface(c), c.el);
    assert.equal(picture(c), 13);
  }
});

test("Play pressed while a drag's last picture is still being decoded keeps the one there is", async (t) => {
  const host = new Host();
  const { rest, clips, picture, previewSurface, resumePlayer, previewStats } =
    await stage(t, 3, host);
  assert.equal((await rest(9, true)).size, 3);
  assert.equal(previewStats().composedGroups, 1);
  const surface = previewSurface(clips[0]);
  const composed = () => clips.map((c) => previewSurface(c) === surface);
  assert.deepEqual(composed(), [true, true, true]);
  host.held = [];
  let playing = false;
  const late = rest(12, true, () => !playing);
  while (!host.held.length) await turn();
  // The players are given their files back. None has a picture yet.
  playing = true;
  const hand = () => clips.map((c) => resumePlayer(c, at(12)));
  assert.deepEqual(hand(), [false, false, false]);
  for (const answer of host.held) answer();
  await late;
  assert.deepEqual(composed(), [true, true, true]);
  assert.equal(picture(clips[0]), 9);
  assert.deepEqual(hand(), [false, false, false]);
  for (const c of clips) c.el.settle();
  assert.deepEqual(hand(), [true, true, true]);
  assert.deepEqual(composed(), [false, false, false]);
  assert.deepEqual(clips.map(picture), [12, 12, 12]);
});

test("a shot that has gone off keeps its picture and gives up its decoder", async (t) => {
  const stage3 = await stage(t, 3);
  const { rest, clips, decoders, previewSurface } = stage3;
  await rest(9);
  await stage3.cuePreviews();
  const open = () => decoders.filter((d) => d.state === "configured").length;
  assert.equal(open(), 3);
  for (const c of clips) {
    stage3.holdPreview(c);
    assert.notEqual(previewSurface(c), c.el);
    assert.equal(stage3.picture(c), 9);
  }
  assert.equal(open(), 0);
  for (const c of clips) {
    stage3.leavePreview(c);
    assert.equal(previewSurface(c), c.el);
  }
});

test("a cut on some of a group's cameras leaves no place dark, whoever draws those that go on", async (t) => {
  const scenes = {
    // Enough of them go on to be drawn together again.
    "five go on": [6, [0]],
    "three go on": [6, [0, 2, 4]],
    // Each by itself.
    "two go on": [4, [1, 2]],
    // A still between them, which no composed picture can have.
    "all go on, not together": [4, [], true],
  };
  for (const [name, [cameras, off, still]] of Object.entries(scenes))
    await t.test(name, async (t) => {
      const host = new Host();
      const page = await stage(t, cameras, host);
      const { rest, clips, slow, place, during, previewSurface } = page;
      assert.equal((await rest(9, true)).size, cameras);
      const first = previewSurface(clips[0]);
      assert.deepEqual(clips.map(place), Array(cameras).fill(9));
      for (const i of off) clips[i].shown = false;
      if (still) {
        const css = { ...CAMERA, zIndex: "2" };
        const el = { localName: "img", css, children: [], getAnimations: () => [] };
        const track = { localName: "section", css: { display: "contents" }, children: [el] };
        document.body.children.push(track);
      }
      // Both the desktop's answer and the samples are held back a while.
      host.held = [];
      for (const c of clips) slow.set(c.file, Promise.withResolvers());
      const draw = rest(11, true);
      for (let i = 0; i < 20; i++) {
        await turn();
        assert.deepEqual(clips.map(place), Array(cameras).fill(9));
      }
      for (const { resolve } of slow.values()) resolve();
      for (const answer of host.held.splice(0)) answer();
      host.held = null;
      const seen = await during(draw);
      assert.ok(seen.flat().every(Number.isInteger), JSON.stringify(seen));
      const on = clips.filter((c) => c.shown);
      assert.equal((await draw).size, on.length);
      // The old picture lies over all of them. The others' next shots may
      // not be there yet, and the new picture does not show before them.
      assert.deepEqual(clips.map(place), Array(cameras).fill(9));
      assert.equal(first.style["z-index"], cameras);
      assert.equal(page.previewKept(), true);
      page.settlePreviews();
      assert.equal(page.previewKept(), false);
      await page.refreshed();
      assert.equal(first.gone, true);
      assert.deepEqual(on.map(place), on.map(() => 11));
      const surfaces = new Set(on.map(previewSurface));
      assert.equal(surfaces.size, on.length > 2 && !still ? 1 : on.length);
      // A shot that is off is let go, its surface with it.
      for (const i of off) page.leavePreview(clips[i]);
      assert.equal((await rest(12, true)).size, on.length);
      page.settlePreviews();
      await page.refreshed();
      assert.deepEqual(on.map(place), on.map(() => 12));
    });
});

test("a camera that joins a group is not lost behind the picture before", async (t) => {
  const page = await stage(t, 5, new Host());
  const { rest, clips, during, place, previewSurface, previewKept } = page;
  const joins = async (c) => {
    c.shown = true;
    c.el.currentTime = at(9);
    c.el.settle();
  };
  clips[0].shown = clips[1].shown = false;
  await rest(9, true);
  await joins(clips[1]);
  const [, ...on] = clips;
  assert.deepEqual(on.map(place), [9, 9, 9, 9]);
  const seen = await during(rest(11, true), on);
  assert.ok(seen.flat().every(Number.isInteger), JSON.stringify(seen));
  // Nobody has gone off: there is nothing for the picture before to cover.
  assert.equal(previewKept(), false);
  assert.deepEqual(on.map(place), [11, 11, 11, 11]);
  assert.equal(new Set(on.map(previewSurface)).size, 1);
  // One joins as another goes off. The place of that one keeps its picture,
  // and the one that joins shows its own.
  await joins(clips[0]);
  clips[4].shown = false;
  const both = await during(rest(12, true));
  assert.ok(both.flat().every(Number.isInteger), JSON.stringify(both));
  assert.deepEqual(clips.map(place), [12, 11, 11, 11, 11]);
  // As the timeline lets go of what went off, once all of it is drawn.
  Object.assign(clips[4].el, { css: { ...clips[4].el.css, visibility: "hidden" } });
  page.leavePreview(clips[4]);
  page.settlePreviews();
  await page.refreshed();
  assert.deepEqual(clips.slice(0, 4).map(place), [12, 12, 12, 12]);
  // The next step has them together again.
  await rest(13, true);
  assert.equal(new Set(clips.slice(0, 4).map(previewSurface)).size, 1);
});

test("a camera that joins a group is not black behind an earlier one on its way out", async (t) => {
  for (const [name, whole] of [["the film was drawn whole since", true], ["it was not", false]])
    await t.test(name, async (t) => {
      const page = await stage(t, 5, new Host());
      const { rest, clips, during, place, previewSurface } = page;
      const [joins, ...others] = clips;
      joins.shown = false;
      await rest(9, true);
      const before = previewSurface(others[0]);
      Object.assign(joins, { shown: true });
      joins.el.currentTime = at(9);
      joins.el.settle();
      // Each by itself for a moment: a still is between them.
      const css = { ...CAMERA, zIndex: "2" };
      const el = { localName: "img", css, children: [], getAnimations: () => [] };
      const track = { localName: "section", css: { display: "contents" }, children: [el] };
      document.body.children.push(track);
      await rest(10, true);
      assert.equal(new Set(clips.map(previewSurface)).size, 5);
      // The screen has yet to be drawn as they are together again.
      const refreshes = [];
      t.mock.method(globalThis, "requestAnimationFrame", (call) => refreshes.push(call));
      if (whole) page.settlePreviews();
      assert.deepEqual([page.previewKept(), before.gone], [!whole, false]);
      track.children = [];
      const seen = await during(rest(11, true));
      assert.ok(seen.flat().every(Number.isInteger), JSON.stringify(seen));
      assert.equal(new Set(clips.map(previewSurface)).size, 1);
      assert.deepEqual([page.previewKept(), before.gone], [false, true]);
      assert.deepEqual(clips.map(place), Array(5).fill(11));
      t.mock.restoreAll();
      for (const call of refreshes) call();
      await page.refreshed();
    });
});

test("a camera that an effect takes from its group is not covered by those that stay", async (t) => {
  for (const [i, where] of ["on top", "between them", "under them"].entries())
    await t.test(where, async (t) => {
      const page = await stage(t, 4, new Host());
      const { rest, clips, place, previewSurface, invalidateComposite } = page;
      await rest(9, true);
      const c = clips[[0, 2, 3][i]];
      const others = clips.filter((o) => o !== c);
      // The timeline draws the moment again, with the effect on the player.
      assert.equal(invalidateComposite(c), true);
      const targets = new Map(others.map((o) => [o, at(9)]));
      const on = new Set(clips.map(({ el }) => el));
      const now = () => true;
      const drawn = await page.seekPreviews(targets, now, 0, false, false, on);
      assert.equal(drawn.size, 3);
      page.leavePreview(c);
      assert.ok(others.every((o) => page.showPreview(o)));
      assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
      c.el.currentTime = at(9);
      c.el.settle();
      page.settlePreviews();
      assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
      // Only what lies over them all can leave them one picture.
      const surfaces = new Set(others.map(previewSurface));
      assert.equal(surfaces.size, i ? 3 : 1);
    });
});

test("a cut that the pointer leaves before it is drawn keeps the group as it was", async (t) => {
  const { rest, clips, slow, place, previewSurface, previewKept } = await stage(
    t,
    4,
    new Host()
  );
  await rest(9, true);
  const first = previewSurface(clips[0]);
  clips[0].shown = clips[1].shown = false;
  slow.set(clips[3].file, Promise.withResolvers());
  let here = true;
  const left = rest(11, true, () => here);
  for (let i = 0; i < 5; i++) await turn();
  here = false;
  slow.get(clips[3].file).resolve();
  assert.equal(await left, null);
  assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
  // Back over the cut, it is drawn by the surface it never lost.
  clips[0].shown = clips[1].shown = true;
  assert.equal((await rest(12, true)).size, 4);
  assert.deepEqual(clips.map(previewSurface), Array(4).fill(first));
  assert.deepEqual(clips.map(place), [12, 12, 12, 12]);
  assert.equal(previewKept(), false);
});

test("a group's picture is not kept for good over cameras that never come", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = await stage(t, 6, new Host());
  const { rest, clips, place, previewKept } = page;
  await rest(9, true);
  clips[0].shown = false;
  await rest(11, true);
  t.mock.timers.tick(2900);
  assert.equal(previewKept(), true);
  t.mock.timers.tick(200);
  assert.equal(previewKept(), false);
  await page.refreshed();
  assert.deepEqual(clips.map(place), ["black", 11, 11, 11, 11, 11]);
});

test("Play over a cut on some of the cameras opens only the files of those that go on", async (t) => {
  const page = await stage(t, 4, new Host());
  const { rest, clips, place, resumePlayer, settlePreviews } = page;
  await rest(9, true);
  const first = page.previewSurface(clips[0]);
  const [gone, ...on] = clips;
  // The timeline has not come to it in this tick.
  const go = () => on.map((c) => resumePlayer(c, at(10), (o) => o !== gone));
  assert.deepEqual(go(), [false, false, false]);
  assert.equal(gone.el.src, "");
  assert.deepEqual(on.map((c) => c.el.src), on.map((c) => c.file));
  assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
  for (const c of on) c.el.settle();
  assert.deepEqual(go(), [true, true, true]);
  // The players' own pictures show, and in the place of the shot that went
  // the last one it had, until the next is there.
  assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
  await page.refreshed();
  assert.deepEqual(clips.map(place), [9, 10, 9, 9]);
  assert.equal(first.style["z-index"], 0);
  assert.equal(gone.el.src, "");
  // They have shown one since, whatever they are sought to next.
  for (const c of on) c.el.currentTime = at(11);
  assert.ok(!on.some(page.outdated));
  settlePreviews();
  await page.refreshed();
  assert.deepEqual(clips.map(place), [null, 10, 9, 9]);
});

test("a camera that left its group with no picture of its own is played like any other", async (t) => {
  const page = await stage(t, 4, new Host());
  const { rest, clips, place, previewable, parked, resumePlayer } = page;
  await rest(9, true);
  const [c, ...others] = clips;
  // The three others are composed again, without it.
  c.shown = false;
  await rest(11, true);
  c.shown = true;
  assert.equal(parked(c), true);
  c.el.videoWidth = c.el.videoHeight = 0;
  assert.equal(previewable(c), true, "its file is away, its size is known");
  assert.equal(resumePlayer(c, at(11)), false);
  assert.equal(c.el.src, c.file);
  assert.equal(place(c), 9);
  c.el.settle();
  assert.equal(resumePlayer(c, at(11)), true);
  page.settlePreviews();
  await page.refreshed();
  assert.equal(place(c), 11);
  assert.deepEqual(others.map(place), [11, 11, 11]);
});

test("a shot that goes off before its player is cued does not open its file again", async (t) => {
  await eachWay(t, async (t, host) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { rest, clips } = await stage(t, 3, host);
    await rest(9, Boolean(host));
    const files = () => clips.map((c) => c.el.src);
    assert.deepEqual(files(), ["", "", ""]);
    // As the timeline leaves a clip that is off (drawClip).
    clips[1].lastWant = undefined;
    t.mock.timers.tick(180);
    assert.deepEqual(files(), [clips[0].file, "", clips[2].file]);
  });
});

test("a stop right after Play is drawn, though a drag had decoded some of the cameras", async (t) => {
  const { rest, clips, slow, place, resumePlayer } = await stage(t, 3);
  await rest(9);
  let playing = false;
  slow.set(clips[2].file, Promise.withResolvers());
  const late = rest(12, true, () => !playing);
  for (let i = 0; i < 10; i++) await turn();
  playing = true;
  for (const c of clips) assert.equal(resumePlayer(c, at(12)), false);
  slow.get(clips[2].file).resolve();
  await late;
  assert.deepEqual(clips.map(place), [9, 9, 9]);
  assert.equal((await rest(13)).size, 3);
  assert.deepEqual(clips.map(place), [13, 13, 13]);
});

test("Play just past a cut keeps the shots it leaves, though a drag was still decoding them", async (t) => {
  await eachWay(t, async (t, host) => {
    const page = await stage(t, 4, host);
    const { rest, clips, slow, place, holdPreview, resumePlayer } = page;
    await rest(9, Boolean(host));
    let playing = false;
    if (host) host.held = [];
    slow.set(clips[3].file, Promise.withResolvers());
    const late = rest(11, true, () => !playing);
    for (let i = 0; i < 10; i++) await turn();
    playing = true;
    const [gone, ...on] = clips;
    gone.shown = false;
    holdPreview(gone);
    for (const c of on) assert.equal(resumePlayer(c, at(11)), false);
    slow.get(clips[3].file).resolve();
    for (const answer of host?.held ?? []) answer();
    await late;
    assert.deepEqual(clips.map(place), [9, 9, 9, 9]);
    assert.equal(gone.el.src, "");
  });
});

test("a picture on its way as a seek is called off is not taken for the one before it", async (t) => {
  const { rest, clips, place, previewSurface, holdPreview } = await stage(t, 1);
  const [c] = clips;
  await rest(6);
  // The next one is written, and the screen has yet to show it.
  const surface = previewSurface(c), show = surface.show;
  const shown = Promise.withResolvers();
  surface.show = (...picture) => {
    surface.picture = picture[0];
    shown.resolve();
  };
  let here = true;
  const late = rest(7, false, () => here);
  await shown.promise;
  here = false;
  holdPreview(c);
  await late;
  surface.show = show;
  assert.equal(place(c), 7);
  assert.ok((await rest(6)).has(c));
  assert.equal(place(c), 6);
});

test("the player stays until the surface that takes its place has the picture", async (t) => {
  for (const cameras of [1, 3])
    await t.test(`${cameras} in sight`, async (t) => {
      const { rest, clips, during } = await stage(t, cameras);
      const seen = await during(rest(12, true));
      assert.ok(seen.flat().every((picture) => picture != null));
      assert.deepEqual(seen.at(-1), clips.map(() => 12));
    });
});

test("a seek that fails leaves each camera its picture until its player has one", async (t) => {
  for (const cameras of [1, 3, 6])
    await t.test(`${cameras} in sight`, async (t) => {
      const page = await stage(t, cameras);
      const { rest, clips, during, place, faulty } = page;
      const { outdated, settlePreviews } = page;
      await rest(9);
      assert.deepEqual(clips.map(place), clips.map(() => 9));
      faulty.on = true;
      const seen = await during(rest(12, true));
      // Not dark, nor back to where a player was left before. That does not
      // show through a clip that is not opaque either.
      const hidden = ({ el }) => el.hasAttribute("data-film-stream-source");
      assert.ok(seen.flat().every((picture) => picture === 9));
      assert.ok(clips.every(hidden));
      for (const { el } of clips) el.currentTime = at(12);
      assert.ok(clips.every(outdated));
      for (const { el } of clips) el.settle();
      assert.ok(!clips.some(outdated));
      settlePreviews();
      assert.ok(!clips.some(hidden));
      await page.refreshed();
      assert.deepEqual(clips.map(place), clips.map(() => 12));
      faulty.on = false;
      assert.deepEqual(new Set((await during(rest(13))).at(-1)), new Set([13]));
    });
});

test("a camera that leaves its surface between two draws keeps its picture until it has its own", async (t) => {
  const page = await stage(t, 3);
  const { rest, clips, place, leavePreview, settlePreviews } = page;
  await rest(9);
  const [c, other] = clips;
  // An effect is tried on it: the player has to have the picture for that.
  leavePreview(c);
  leavePreview(other);
  // What was being drawn meanwhile is.
  settlePreviews();
  assert.deepEqual(clips.map(place), [9, 9, 9]);
  c.el.currentTime = at(9);
  c.el.settle();
  settlePreviews(c);
  assert.equal(place(c), c.el.picture);
  assert.deepEqual([place(c), page.previewKept()], [9, true]);
  // One that goes off has nothing to wait for.
  other.shown = false;
  settlePreviews();
  assert.equal(page.previewKept(), false);
});

test("playback stages only continuing cameras and reuses their matching cut frame", async (t) => {
  const page = await stage(t, 4, new Host());
  const { clips, rest, rollPreviews, cuePreviews, resumePlayer, place } = page;
  const [leaving, ...on] = clips;
  leaving.span.to = 0.52;
  await rest(9, true);
  assert.ok(await cuePreviews());
  assert.ok(clips.every((c) => page.parked(c)));
  for (const i of [9, 10, 11]) {
    assert.equal(rollPreviews(() => at(i), 0).size, 4);
    assert.deepEqual(
      clips.filter((c) => !page.parked(c)),
      on.slice(0, i - 8)
    );
    const c = on[i - 9];
    assert.equal(c.el.currentTime, leaving.span.to);
    c.el.settle();
    await turn();
    assert.deepEqual(clips.map(place), Array(4).fill(i));
  }
  assert.equal(page.previewStats().scenePrewarmed, 3);
  assert.equal(
    rollPreviews((c) => (c === leaving ? null : at(13)), 0),
    undefined
  );
  // Same VFR packet, slightly later clock. A second currentTime assignment
  // would start a new seek in each player and hold back this entire cut.
  assert.ok(resumePlayer(on[0], at(13), (c) => c !== leaving));
  assert.equal(page.previewStats().sceneWarmHits, 3);
  assert.ok(on.every((c) => !c.el.seeking));
  assert.equal(leaving.el.src, "");
  await page.refreshed();
  assert.deepEqual(on.map(place), [13, 13, 13]);
});

test("a jump or edit cannot inherit the wrong prewarmed picture", async (t) => {
  for (const action of ["jump", "edit", "seek"])
    await t.test(action, async (t) => {
      const page = await stage(t, 4, new Host());
      const { clips, rest, rollPreviews, cuePreviews, resumePlayer } = page;
      const [leaving, first] = clips;
      leaving.span.to = 0.52;
      await rest(9, true);
      assert.ok(await cuePreviews());
      assert.equal(rollPreviews(() => at(9), 0).size, 4);
      assert.ok(!page.parked(first));
      first.el.settle();
      if (action === "edit") {
        assert.ok(page.invalidateComposite(first));
        assert.ok(clips.every(page.parked));
      } else if (action === "seek") {
        await rest(3, true);
        assert.ok(clips.every(page.parked));
        assert.deepEqual(clips.map(page.place), [3, 3, 3, 3]);
      } else {
        assert.equal(
          resumePlayer(first, at(16), (c) => c !== leaving),
          false
        );
        assert.equal(first.el.currentTime, at(16));
        assert.equal(first.el.seeking, true);
      }
      assert.equal(page.previewStats().sceneWarmHits, 0);
    });
});

test("a common trim does not open a second pool of parked players", async (t) => {
  const page = await stage(t, 4, new Host());
  for (const c of page.clips) c.span.to = 0.52;
  await page.rest(9, true);
  assert.ok(await page.cuePreviews());
  assert.equal(page.rollPreviews(() => at(10), 0).size, 4);
  assert.ok(page.clips.every(page.parked));
  assert.equal(page.previewStats().scenePrewarmed, 0);
});

test("a complete same-layout camera replacement switches in a single presentation", async (t) => {
  const page = await stage(t, 5, new Host());
  const { clips, rest, previewSurface, place } = page;
  const [incoming, ...before] = clips;
  incoming.shown = false;
  await rest(9, true);
  const old = previewSurface(before[0]);
  assert.equal(new Set(before.map(previewSurface)).size, 1);
  const outgoing = before.at(-1);
  incoming.el.css.zIndex = outgoing.el.css.zIndex;
  incoming.shown = true;
  outgoing.shown = false;
  const after = clips.slice(0, -1);
  const on = new Set(after.map((c) => c.el));
  const targets = new Map(after.map((c) => [c, at(12)]));
  const drawn = await page.seekPreviews(
    targets,
    () => true,
    0,
    true,
    false,
    on
  );
  assert.equal(drawn.size, 4);
  assert.equal(page.previewStats().sceneSwitches, 1);
  assert.equal(new Set(after.map(previewSurface)).size, 1);
  assert.deepEqual(after.map(place), [12, 12, 12, 12]);
  assert.ok(old.gone);
  assert.equal(page.previewKept(), false);
  assert.ok(page.parked(outgoing));
});

test("a visible scrub proxy releases only its own kept surface while the player is stale", async (t) => {
  const page = await stage(t, 6);
  const {
    clips,
    rest,
    previewSurface,
    leavePreview,
    settlePreviews,
    outdated,
  } = page;
  await rest(9);
  const surfaces = clips.map(previewSurface);
  for (const c of clips) leavePreview(c);
  assert.ok(clips.every(outdated));
  clips[0].el.setAttribute("data-film-scrub-source", "");
  settlePreviews();
  await page.refreshed();
  assert.ok(surfaces[0].gone);
  assert.ok(surfaces.slice(1).every((v) => !v.gone));
  assert.ok(clips.every(outdated));
  for (const c of clips.slice(1)) {
    c.el.setAttribute("data-film-scrub-source", "");
    settlePreviews(c);
  }
  await page.refreshed();
  assert.ok(surfaces.every((v) => v.gone));
  assert.ok(clips.every(outdated));
  assert.equal(page.previewKept(), false);
});

test("a prewarmed clock without the matching decoded picture still reseeks", async (t) => {
  const page = await stage(t, 4, new Host());
  const [leaving, first] = page.clips;
  leaving.span.to = 0.52;
  await page.rest(9, true);
  assert.ok(await page.cuePreviews());
  assert.equal(page.rollPreviews(() => at(9), 0).size, 4);
  first.el.settle();
  first.el.picture = 12;
  assert.equal(
    page.resumePlayer(first, at(13), (c) => c !== leaving),
    false
  );
  assert.equal(first.el.seeking, true);
  assert.equal(page.previewStats().sceneWarmHits, 0);
});
