// Opt in on Windows with six independent 4K HLG clips from make-six-hdr.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { launch } from "./host.mjs";
import { pageSource } from "../server/film-pages.mjs";

const project = process.env.OPENFILM_SIX_HDR_PROJECT;
test(
  "Studio delivers the final HDR picture through drag, interruption, range fallback and play",
  { skip: !project, timeout: 60000 },
  async (t) => {
    const root = resolve(project);
    async function listen(handler) {
      const server = createServer(handler);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => {
        server.closeAllConnections();
        server.close();
      });
      return "http://127.0.0.1:" + server.address().port;
    }
    let files,
      pausePackets,
      requested = 0,
      packed = 0,
      rangeOnly = false,
      tails = 0,
      checks = 0,
      missedTails = 0,
      skipped = 0;
    const origin = await listen(async (req, res) => {
      const { pathname, searchParams } = new URL(req.url, "http://local");
      if (req.method === "HEAD") checks++;
      if (pathname.endsWith("/hevc-packets")) {
        requested++;
        const tail = Number(searchParams.get("skip")) > 0;
        if (rangeOnly) {
          if (tail) missedTails++;
          skipped++;
          res.writeHead(204).end();
          return;
        }
        if (pausePackets) await pausePackets;
        res.once("finish", () => {
          if (res.statusCode === 200) {
            packed++;
            if (tail) tails++;
          }
        });
      }
      if (!files(req, res, pathname, searchParams)) res.writeHead(403).end();
    });
    const top = await listen((req, res) =>
      res
        .writeHead(200, { "content-type": "text/html" })
        .end(
          '<script>window.events=[];onmessage=e=>events.push(e.data)</script><iframe width=3840 height=2160 src="' +
            origin +
            '/film.html?film-missing=skip"></iframe>'
        )
    );
    files = pageSource({ editorOrigin: top, policy: () => ({}) }).files(root);
    const browser = await launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 3840, height: 2160 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(top);
    await page.waitForFunction(
      () => window.events.some((e) => e.type === "ready"),
      null,
      { timeout: 10000 }
    );
    await page.evaluate(async (origin) => {
      const p = frames[0],
        send = (t, seq, scrub) =>
          p.postMessage(
            { type: "seek", source: "openfilm-studio", t, seq, scrub },
            origin
          );
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const done = async (seq) => {
        for (let i = 0; i < 300; i++) {
          const e = events.find(
            (e) =>
              e.seq === seq &&
              ((e.type === "seeked" && e.drawn) || e.type === "seek-ready")
          );
          if (e) return e;
          await wait(10);
        }
        throw Error(
          "missing " + seq + " " + JSON.stringify(events.slice(-1)).slice(-250)
        );
      };
      send(0.01, 1, false);
      await done(1);
      const now = () => performance.now(),
        start = now();
      for (let i = 0; i < 180; i++) {
        await wait(Math.max(0, start + ((i + 1) * 1000) / 60 - now()));
        send((((i < 90 ? i : 179 - i) + 0.5) * 4.6) / 90, i + 2, true);
      }

      send(2.55, 182, false);
      if (!(await done(182)).playerCue)
        throw Error("Missing held-player acknowledgement");
    }, origin);
    const frame = page.frames().find((f) => f.url().startsWith(origin + "/"));
    function picture() {
      const editor = window.__filmEditor;
      const clips = editor.stage.clips().filter((c) => c.kind === "video");
      return {
        stamps: clips.map((c) => {
          const f = new VideoFrame(editor.previewSurface(c));
          try {
            return [
              f.timestamp,
              f.colorSpace.transfer,
              f.colorSpace.primaries,
              f.rotation,
            ];
          } finally {
            f.close();
          }
        }),
        rendered: editor.rendering(),
        studio: window.filmHost.studioPreview,
        stats: editor.previewStats(),
      };
    }
    const info = await frame.evaluate(picture);
    assert.ok(info.studio && !info.rendered);
    t.diagnostic(JSON.stringify(info.stats));
    assert.equal(info.stats.held, 0);
    assert.ok(info.stats.highWater <= 12);
    assert.ok(info.stats.shared > 0);
    assert.deepEqual(
      info.stamps,
      Array(6).fill([2533333, "hlg", "bt2020", 90])
    );
    assert.ok(packed >= 6);
    const synced = await frame.evaluate(() => {
      const editor = window.__filmEditor;
      const clip = editor.stage.clips().find((c) => c.kind === "video");
      const stream = editor.previewSurface(clip);
      if (stream === clip.el) return false;
      const initial = getComputedStyle(stream).filter;
      editor.stage.look(clip.id, "filter: brightness(1.24)");
      const ok =
        getComputedStyle(stream).filter === getComputedStyle(clip.el).filter &&
        getComputedStyle(stream).filter !== initial;
      editor.stage.look(clip.id, null);
      return ok;
    });
    assert.ok(synced, "live inspector CSS reaches the stream");
    // Release the pointer on the same timestamp during a real native seek.
    // Hold the packet responses until a clock reply proves that the bridge
    // received the commit. An interrupted batch would fetch all six twice.
    const sendRelease = (scrub) =>
      page.evaluate(
        ({ origin, scrub }) => {
          const send = (message) =>
            frames[0].postMessage(
              { source: "openfilm-studio", ...message },
              origin
            );
          send({ type: "seek", t: 1.15, seq: scrub ? 183 : 184, scrub });
          if (!scrub) send({ type: "clock", ping: 184 });
        },
        { origin, scrub }
      );
    const gate = Promise.withResolvers();
    const beforeRequests = requested;
    const beforeRelease = packed;
    pausePackets = gate.promise;
    try {
      await Promise.all([
        page.waitForRequest(
          (req) => new URL(req.url()).pathname.endsWith("/hevc-packets"),
          { timeout: 2000 }
        ),
        sendRelease(true),
      ]);
      await sendRelease(false);
      await page.waitForFunction(
        () => events.some((e) => e.type === "clock" && e.ping === 184),
        null,
        { timeout: 1500 }
      );
    } finally {
      pausePackets = null;
      gate.resolve();
    }
    await page.waitForFunction(
      () =>
        events.some(
          (e) =>
            e.type === "seeked" && e.seekSeq === 184 && e.drawn && e.playerCue
        ),
      null,
      { timeout: 3000 }
    );
    const release = await frame.evaluate(picture);
    assert.equal(requested - beforeRequests, 6);
    assert.equal(packed - beforeRelease, 6);
    assert.equal(release.stats.held, 0);
    assert.ok(!release.rendered);
    assert.deepEqual(
      release.stamps,
      Array(6).fill([1133333, "hlg", "bt2020", 90])
    );
    // The second and third seeks share a GOP. They read only what is new
    // in it, or check the original of a picture that is already decoded.
    // Force the last request through the ordinary media range after its
    // compact route misses.
    const previous = tails + checks;
    const move = (t) =>
      frame.evaluate(async (t) => {
        const editor = window.__filmEditor;
        if (!(await editor.watch(t, null, { scrub: true, moving: true })))
          return false;
        const pts = Math.round((Math.floor((t + 0.001) * 30) * 1e6) / 30);
        return editor.stage
          .clips()
          .filter((c) => c.kind === "video")
          .every((c) => {
            const v = editor.previewSurface(c);
            if (v === c.el) return false;
            const f = new VideoFrame(v);
            try {
              return (
                Math.abs(f.timestamp - pts) <= 2 &&
                f.colorSpace.transfer === "hlg"
              );
            } finally {
              f.close();
            }
          });
      }, t);
    assert.ok(await move(0.34));
    assert.ok(await move(0.49));
    assert.ok(tails + checks >= previous + 6);
    rangeOnly = true;
    assert.ok(await move(0.61));
    assert.ok(missedTails >= 6);
    // The ordinary range path must revalidate the target, even on a
    // one-shot handoff of an already decoded reference picture.
    const stats = () =>
      frame.evaluate(() => window.__filmEditor.previewStats());
    const beforeStep = await stats();
    assert.ok(await move(21 / 30));
    assert.ok(await move(22 / 30));
    const afterStep = await stats();
    assert.ok(afterStep.promoted > beforeStep.promoted);
    assert.ok(afterStep.verified > beforeStep.verified);
    assert.ok(afterStep.direct + afterStep.assembled > 0);
    const rows = await frame.evaluate(async () => {
      const { stage, watch } = window.__filmEditor,
        clips = stage.clips().filter((c) => c.kind === "video"),
        now = () => performance.now();
      const editor = window.__filmEditor,
        arr = [],
        wait = (ms) => new Promise((done) => setTimeout(done, ms));
      await watch(0.01);
      for (let i = 0; i < 12; i++) {
        const start = now(),
          old = watch((((i * 7) % 19) + 0.5) * 0.23, null, {
            scrub: true,
            moving: true,
          });
        await wait([0, 5, 26, 60][i % 4]);
        const t = (((i * 11 + 3) % 20) + 0.5) * 0.23;
        const last = await watch(t);
        const earlier = await old;
        let bad = 0;
        for (const c of clips) {
          let v = editor.previewSurface(c);
          try {
            const f = new VideoFrame(v);
            if (
              Math.abs(
                f.timestamp -
                  Math.round((Math.floor((t + 0.001) * 30) / 30) * 1e6)
              ) > 3
            )
              bad++;
            f.close();
          } catch {
            bad++;
          }
        }
        arr.push([
          Math.round(now() - start),
          earlier,
          last,
          bad,
          clips.filter((c) => editor.previewSurface(c) !== c.el).length,
        ]);
      }
      return arr;
    });
    assert.deepEqual(
      rows.filter(([, , ok, wrong, lanes]) => !ok || wrong || lanes !== 6),
      []
    );
    assert.ok(skipped >= 6);
    const afterInterrupt = await stats();
    assert.ok(afterInterrupt.preemptions > 0);
    assert.equal(afterInterrupt.held, 0);
    rangeOnly = false;
    await frame.waitForFunction(
      () => {
        const editor = window.__filmEditor;
        return editor.stage
          .clips()
          .every(
            (c) =>
              c.kind !== "video" ||
              (editor.previewSurface(c) === c.el && c.el.readyState >= 2)
          );
      },
      null,
      { timeout: 5000 }
    );
    // Fail during partial construction of the third surface. The whole
    // request must fall back, and the very next seek must still accelerate.
    const recovered = await frame.evaluate(async () => {
      const editor = window.__filmEditor;
      const videos = editor.stage.clips().filter((c) => c.kind === "video");
      const Generator = window.MediaStreamTrackGenerator;
      let n = 0;
      window.MediaStreamTrackGenerator = class extends Generator {
        constructor(arg) {
          if (++n === 3) throw new Error("Simulated allocation failure");
          super(arg);
        }
      };
      try {
        if (!(await editor.watch(1.22))) return "fallback failed";
        if (
          videos.some(
            (c) => editor.previewSurface(c) !== c.el || c.el.readyState < 2
          )
        )
          return "fallback unavailable";
      } finally {
        window.MediaStreamTrackGenerator = Generator;
      }
      if (n < 3 || !(await editor.watch(2.11))) return "retry failed";
      return videos.every((c) => editor.previewSurface(c) !== c.el);
    });
    assert.equal(recovered, true);
    await page.evaluate(
      (origin) =>
        frames[0].postMessage(
          {
            type: "stage",
            source: "openfilm-studio",
            op: "cuePlayers",
            seq: 185,
          },
          origin
        ),
      origin
    );
    await page.waitForFunction(
      () =>
        events.some(
          (e) => e.type === "stage" && e.seq === 185 && e.result === true
        ),
      null,
      { timeout: 1600 }
    );
    const resumed = await frame.evaluate(async () => {
      const editor = window.__filmEditor;
      const videos = editor.stage.clips().filter((c) => c.kind === "video");
      const stamp = (c) => {
        const v = editor.previewSurface(c);
        if (v.readyState < 2 || getComputedStyle(v).visibility !== "visible")
          throw Error("Missing continuation surface");
        const f = new VideoFrame(v);
        try {
          if (
            f.colorSpace.transfer !== "hlg" ||
            f.colorSpace.primaries !== "bt2020" ||
            f.rotation !== 90
          )
            throw Error("Bad HDR picture");
          return f.timestamp;
        } finally {
          f.close();
        }
      };
      if (
        editor.needsPlayerCue() ||
        videos.some((c) => editor.previewSurface(c) === c.el)
      )
        return false;
      const first = videos.map(stamp);
      const start = performance.now();
      for (let i = 0; i < 18; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const time = 2.11 + (performance.now() - start) / 1000;
        if (!(await editor.watch(time, { now: time, rate: 1 }))) return false;
        videos.forEach(stamp);
      }
      if (
        videos.some(
          (c, i) => editor.previewSurface(c) === c.el || stamp(c) <= first[i]
        )
      )
        return false;
      // A second drag owns the tracks even while the previous cue is
      // waiting for the next GOP. No stale async decoder may replace it.
      if (!(await editor.watch(1.42))) return false;
      const cue = editor.cuePreviews();
      if (!(await editor.watch(0.35))) return false;
      await cue;
      if (videos.some((c) => Math.abs(stamp(c) - 333333) > 2)) return false;
      // An untrusted media range must abort the entire prepared group
      // and position the original players before starting the clock.
      const realFetch = window.fetch;
      let rejected = 0;
      window.fetch = (url, init) => {
        if (init?.headers?.Range) {
          rejected++;
          return Promise.resolve(new Response(null, { status: 206 }));
        }
        return realFetch(url, init);
      };
      try {
        await editor.cuePreviews();
      } finally {
        window.fetch = realFetch;
      }
      if (
        !rejected ||
        videos.some(
          (c) =>
            editor.previewSurface(c) !== c.el ||
            Math.abs(c.el.currentTime - 0.35) > 0.003 ||
            c.el.readyState < 2
        )
      )
        return false;
      const now = performance.now();
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const time = 0.35 + (performance.now() - now) / 1000;
        await editor.watch(time, { now: time, rate: 1 });
        videos.forEach(stamp);
      }
      return videos.every((c) => c.el.currentTime > 0.35 && !c.el.paused);
    });
    assert.ok(resumed);
    // Exercise the Studio frame grid and its real message loop. Direct
    // watch() calls do not cover refresh prediction or the stop boundary.
    const at = await frame.evaluate(async () => {
      const ed = window.__filmEditor;
      await ed.watch(0.01);
      if (!(await ed.watch(0.25, null, { scrub: true, moving: true })))
        throw Error("prepare");
      await ed.watch(0.25);
      await ed.cuePreviews();
      const lanes = ed.stage.clips().filter((c) => c.kind === "video");
      window.observed = lanes.map((c) => {
        const v = ed.previewSurface(c);
        if (v === c.el) throw Error("Expected six active HDR streams");
        const history = [];
        const record = (_, meta) => {
          history.push(Math.round(meta.mediaTime * 1e6));
          pending = v.requestVideoFrameCallback(record);
        };
        let pending = v.requestVideoFrameCallback(record);
        return () => {
          v.cancelVideoFrameCallback(pending);
          return history;
        };
      });
      return window.filmHost.now();
    });
    await page.evaluate(
      ({ at, origin }) =>
        frames[0].postMessage(
          {
            type: "play",
            source: "openfilm-studio",
            t: 0.25,
            at,
            fps: 30,
            rate: 1,
          },
          origin
        ),
      { at, origin }
    );
    await page.waitForFunction(
      () => events.filter((e) => e.type === "played").length >= 3,
      null,
      { timeout: 6500 }
    );
    const summary = await frame.evaluate(() =>
      window.observed.map((stop) => {
        const a = stop();
        return {
          pictures: new Set(a).size,
          reverse: a.some((x, i) => i > 0 && x < a[i - 1]),
          maxStepUs: Math.max(...a.slice(1).map((t, i) => t - a[i])),
        };
      })
    );
    const live = await page.evaluate((origin) => {
      frames[0].postMessage(
        {
          type: "seek",
          source: "openfilm-studio",
          seq: 187,
          t: 0.61,
          scrub: false,
        },
        origin
      );
      return events
        .filter((e) => e.type === "played")
        .map((e) => [e.frames, e.drawn, e.late, e.rendered]);
    }, origin);
    t.diagnostic(JSON.stringify({ summary, live }));
    assert.equal(summary.length, 6);
    assert.ok(
      summary.every(({ pictures, reverse }) => pictures > 60 && !reverse)
    );
    assert.ok(live.every(([, n, , rendered]) => n > 0 && !rendered));
    await page.waitForFunction(
      () =>
        events.some(
          (e) =>
            e.seq === 187 &&
            ((e.type === "seeked" && e.drawn) || e.type === "seek-ready")
        ),
      null,
      { timeout: 4000 }
    );
    const stopped = await frame.evaluate(() => {
      const ed = window.__filmEditor;
      return ed.stage
        .clips()
        .filter((c) => c.kind === "video")
        .every((c) => {
          const f = new VideoFrame(ed.previewSurface(c));
          try {
            return (
              Math.abs(f.timestamp - 600000) <= 2 &&
              f.colorSpace.transfer === "hlg" &&
              f.colorSpace.primaries === "bt2020"
            );
          } finally {
            f.close();
          }
        });
    });
    assert.ok(stopped);
    assert.equal(
      await frame.evaluate(() => window.__filmEditor.previewStats().held),
      0
    );
    assert.deepEqual(errors, []);
  }
);
