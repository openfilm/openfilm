// The generated fixture is six simultaneous HEVC camera feeds plus its
// transparent labels. See make-six-hdr.mjs. No capture in timed cases.
//
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=path/to/timeline.mjs] [play drag60 seek]
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=path/to/timeline.mjs] shots
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=timeline.mjs --preview=hevc-preview.mjs] resume
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=timeline.mjs --preview=hevc-preview.mjs --playback=hevc-preview-playback.mjs] sustain
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";

const [, , dir, out, ...args] = process.argv;
if (!dir || !out)
  throw Error("Expected a six-camera project and a new results file");
const root = resolve(dir);
const manifest = JSON.parse(readFileSync(join(root, "six-hdr.json")));
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
if (
  manifest.tracks.length !== 6 ||
  new Set(manifest.tracks.map((t) => t.digest)).size !== 6 ||
  manifest.tracks.some(({ src, digest }) => sha(join(root, src)) !== digest)
)
  throw Error("Originals missing, changed or repeated");
const baseline = args.find((a) => a.startsWith("--baseline="))?.slice(11);
const preview = args.find((a) => a.startsWith("--preview="))?.slice(10);
const playback = args.find((a) => a.startsWith("--playback="))?.slice(11);
if ((preview && !baseline) || (playback && !preview))
  throw Error(
    "Specify the baseline timeline, preview and optionally playback together"
  );
if (baseline) {
  // Swap only the timed page's script. Network routing/interception can
  // otherwise perturb every camera range request during the baseline run.
  const file = resolve(baseline);
  registerHooks({
    load(url, ctx, next) {
      const r = next(url, ctx);
      if (url !== new URL("../lib/host.mjs", import.meta.url).href) return r;
      let source = String(r.source);
      if (preview) {
        const reader = "readFileSync(new URL(module, import.meta.url))";
        if (!source.includes(reader)) throw Error("Preview reader not found");
        source = source.replace(
          reader,
          () =>
            'readFileSync(module==="hevc-preview.mjs"?' +
            JSON.stringify(resolve(preview)) +
            (playback
              ? ':module==="hevc-preview-playback.mjs"?' +
                JSON.stringify(resolve(playback))
              : "") +
            ":new URL(module, import.meta.url))"
        );
      }
      const read = "fileURLToPath(new URL('./timeline.mjs', import.meta.url))";
      if (!source.includes(read)) throw Error("Could not select baseline");
      return { ...r, source: source.replace(read, () => JSON.stringify(file)) };
    },
  });
}
const { launch, serve } = await import("../lib/host.mjs");
const cases = args.filter((a) => !/^--(baseline|preview|playback)=/.test(a));
if (!cases.length) cases.push("play", "drag60", "seek");
if (cases.includes("shots") && cases.length !== 1)
  throw Error("Run screenshots separately from timed tests");
const site = await serve(root);
let browser;
try {
  const timeline = await (
    await fetch(site.url + "/__film/timeline.mjs")
  ).text();
  const timelineSha = createHash("sha256").update(timeline).digest("hex");
  if (baseline && timelineSha !== sha(baseline))
    throw Error("Served a different baseline");
  const previewSha = createHash("sha256")
    .update(await (await fetch(site.url + "/__film/hevc-preview.mjs")).text())
    .digest("hex");
  if (preview && previewSha !== sha(preview))
    throw Error("Served a different preview");
  const playbackSha = createHash("sha256")
    .update(
      await (await fetch(site.url + "/__film/hevc-preview-playback.mjs")).text()
    )
    .digest("hex");
  if (playback && playbackSha !== sha(playback))
    throw Error("Served a different playback module");
  browser = await launch();
  const results = {
    timelineSha,
    previewSha,
    playbackSha,
    browser: browser.version(),
    baseline: !!baseline,
  };
  for (const kind of cases) {
    const page = await browser.newPage({
      viewport: { width: 3840, height: 2160 },
      serviceWorkers: "block",
    });
    const session = await page.context().newCDPSession(page);
    const players = new Map(),
      originals = new Set(),
      packets = { replies: 0, bytes: 0, skipped: 0 },
      errors = [];
    session.on("Media.playerPropertiesChanged", ({ playerId, properties }) => {
      if (!players.has(playerId)) players.set(playerId, {});
      const item = players.get(playerId);
      for (const { name, value } of properties) {
        if (name === "kVideoDecoderName") item.decoder = value;
        if (name === "kIsPlatformVideoDecoder")
          item.platform = value === "true";
        if (name === "kVideoTracks")
          item.hevc4k = value.includes('"hevc"') && value.includes("3840x2160");
      }
    });
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    await session.send("Media.enable");
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      const url = new URL(r.url());
      if (r.status() === 200 && url.pathname.endsWith("/__film/hevc-packets")) {
        packets.replies++;
        packets.bytes += Number(r.headers()["content-length"]);
        packets.skipped += Number(url.searchParams.get("skip"));
      }
      if (
        r.ok() &&
        !url.searchParams.has("film-facts") &&
        /[.]mov$/i.test(url.pathname)
      )
        originals.add(url.pathname);
    });
    await page.goto(site.url + "/film.html?film-missing=skip");
    await page.waitForFunction(() => !!window.film);
    if (kind === "shots")
      await page.exposeFunction("saveShot", async (name) => {
        const { data } = await session.send("Page.captureScreenshot", {
          format: "png",
          optimizeForSpeed: true,
        });
        writeFileSync(out + "." + name + ".png", Buffer.from(data, "base64"), {
          flag: "wx",
        });
      });
    const result = await page.evaluate(exercise, { kind, ...manifest });
    // CDP flushes player metadata in batches.
    const hw = () =>
      [...players.values()].filter((p) => p.platform && p.hevc4k && p.decoder);
    for (let i = 0; i < 12 && hw().length < 6; i++)
      await page.waitForTimeout(100);
    const decoders = [...players.values()].filter((p) => p.decoder);
    const hardware4K = hw().length;
    await page.close();
    if (
      errors.length ||
      result.rendered ||
      manifest.tracks.some((t) => !originals.has("/" + t.src))
    ) {
      throw Error(
        "Invalid run " +
          JSON.stringify({
            errors,
            rendered: result.rendered,
            originals: [...originals],
          })
      );
    }
    results[kind] = {
      ...result,
      packets,
      originals: originals.size,
      hardware4K,
      decoders,
    };
    console.log(kind, JSON.stringify({ ...result, hardware4K }));
  }
  writeFileSync(out, JSON.stringify(results, null, 2) + "\n", { flag: "wx" });
} finally {
  await browser?.close();
  await site.close();
}

async function exercise({ kind, tracks, duration }) {
  await window.film.ready;
  const editor = window.__filmEditor,
    { watch, stage } = editor;
  const clips = tracks.map((track) =>
    stage.clips().find((c) => c.id === track.id)
  );
  if (
    window.film.width !== 3840 ||
    window.film.height !== 2160 ||
    clips.some(
      (c) =>
        !c ||
        c.kind !== "video" ||
        c.hidden ||
        c.disabled ||
        c.missing ||
        c.at !== 0 ||
        c.span.speed !== 1 ||
        c.end < duration
    )
  )
    throw Error("Expected six active camera layers");
  const now = window.filmHost.now;
  const nudge = window.filmHost.seekNudge ?? 0;
  const next = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const surface = (c) => editor.previewSurface?.(c) ?? c.el;
  const q = (values) => {
    if (!values.length) return null;
    const a = values.slice().sort((a, b) => a - b);
    const pick = (p) => +a[Math.ceil(a.length * p) - 1].toFixed(2);
    return { p50: pick(0.5), p95: pick(0.95), max: pick(1) };
  };
  let rendered = 0,
    missing = 0,
    late = 0,
    draws = 0,
    completed = 0,
    submitted = 0,
    overlap = 0,
    alternate = 0;
  const initial = now();
  if (!(await watch(0.01))) throw Error("First frame failed");
  const firstMs = Math.round(now() - initial);
  const displayHigh = matchMedia("(dynamic-range: high)").matches;
  const seen = clips.map(() => new Set());
  const counts = new Map();
  let dropped = 0,
    decoded = 0,
    active = 0;
  const quality = (v) => {
    const { totalVideoFrames: n, droppedVideoFrames: d } =
      v.getVideoPlaybackQuality();
    const prev = counts.get(v);
    if (prev) {
      decoded += n >= prev.n ? n - prev.n : n;
      dropped += d >= prev.d ? d - prev.d : d;
    }
    counts.set(v, { n, d });
  };
  const lag = [],
    intervals = [],
    latency = [],
    commit = [],
    commitPoints = [],
    failures = [];
  const fresh = () => ({
    checked: 0,
    wrongPts: 0,
    invalidHdr: 0,
    unavailable: 0,
  });
  const accuracy = fresh(),
    final = fresh();
  function verify(t, stats) {
    for (const [i, c] of clips.entries()) {
      const v = surface(c);
      if (v !== c.el) alternate++;
      const expected = tracks[i].pts.findLast(
        (pts) => pts <= Math.round((t + nudge) * 1e6)
      );
      stats.checked++;
      let frame;
      try {
        // Native surfaces expose timing and color metadata without downloading pixels.
        frame = new VideoFrame(v);
        const { primaries, transfer, matrix } = frame.colorSpace;
        if (
          frame.codedWidth !== 3840 ||
          frame.codedHeight !== 2160 ||
          primaries !== "bt2020" ||
          transfer !== "hlg" ||
          matrix !== "bt2020-ncl"
        )
          stats.invalidHdr++;
        if (Math.abs(frame.timestamp - expected) > 2) {
          stats.wrongPts++;
          if (failures.length < 6)
            failures.push({
              t,
              id: c.id,
              expected,
              actual: frame.timestamp,
              commit: stats === final,
            });
        }
      } catch {
        stats.unavailable++;
      } finally {
        frame?.close();
      }
    }
  }
  verify(0.01, final);
  for (const [i, c] of clips.entries()) {
    const v = surface(c),
      style = getComputedStyle(v);
    if (
      style.visibility !== "visible" ||
      style.filter === "none" ||
      v.videoWidth * v.videoHeight !== 3840 * 2160
    ) {
      throw Error("Unexpected initial layer " + c.id);
    }
    quality(v);
    if (kind === "play") {
      const onFrame = (_, meta) => {
        seen[i].add(meta.mediaTime);
        v.requestVideoFrameCallback(onFrame);
      };
      v.requestVideoFrameCallback(onFrame);
    }
  }
  if (kind === "resume" || kind === "sustain") {
    const sustain = kind === "sustain";
    if (sustain && duration < 4.55) throw Error("Expected a 4.6s timeline");
    const rows = [];
    const errors = [];
    const starts = sustain ? [0.12, 0.25, 0.48] : [1.42, 0.333, 2.11, 0.86];
    for (const t of starts) {
      const end = sustain ? 4.55 : t + 1.4;
      // Start each turn with the original players, including on the
      // indexed path where a pause normally retains a stream for 180 ms.
      const cold = now();
      while (
        clips.some(
          (c) => surface(c) !== c.el || c.el.readyState < 2 || c.el.seeking
        )
      ) {
        if (now() - cold > 4500) throw Error("Original player did not resume");
        await next();
      }
      const asked = now();
      if (
        !(await watch(t, null, { scrub: true, moving: true })) ||
        !(await watch(t))
      )
        throw Error("Seek failed");
      verify(t, final);
      const cue = now();
      if (!editor.needsPlayerCue()) throw Error("Expected a held frame");
      if (sustain && clips.some((c) => surface(c) === c.el))
        throw Error("Expected all six held surfaces");
      await editor.cuePreviews();
      const play = now();
      const seen = clips.map(() => new Set());
      const before = clips.map(() => -1);
      const deltas = [];
      // Count the source picture covering the seek point and every following
      // picture starting before the exclusive end. rAF may miss a presentation.
      // Only getVideoPlaybackQuality reports browser-counted drops.
      const lanes = tracks.map(({ pts }, i) => {
        const start = pts.findLast((p) => p <= Math.round((t + nudge) * 1e6));
        const initial = surface(clips[i]);
        return {
          expected: new Set(
            pts.filter((p) => p >= start && p < Math.round(end * 1e6))
          ),
          observed: new Set(),
          errors: [],
          initial,
          drops: initial.getVideoPlaybackQuality().droppedVideoFrames,
          stable: true,
          last: null,
          since: 0,
          previousMs: 0,
          longestRepeatMs: 0,
          maxSampleGapMs: 0,
        };
      });
      let reverse = 0,
        wrong = 0,
        samples = 0,
        stream = 0;
      while (true) {
        await next();
        const elapsed = now() - play;
        const time = t + elapsed / 1000;
        if (time >= end) break;
        if (!(await watch(time, { now: time, rate: 1 }))) late++;
        if (editor.rendering()) rendered++;
        for (const [i, c] of clips.entries()) {
          const v = surface(c);
          const lane = lanes[i];
          if (v !== lane.initial) lane.stable = false;
          if (v !== c.el) stream++;
          if (
            !c.seen ||
            v.readyState < 2 ||
            getComputedStyle(v).visibility !== "visible"
          ) {
            missing++;
            lane.last = null;
            continue;
          }
          const f = new VideoFrame(v);
          try {
            const color = f.colorSpace;
            const stamp = f.timestamp;
            const source = tracks[i].pts.find((p) => Math.abs(p - stamp) <= 2);
            if (
              f.codedWidth !== 3840 ||
              f.codedHeight !== 2160 ||
              f.rotation !== 90 ||
              color.transfer !== "hlg" ||
              color.primaries !== "bt2020" ||
              color.matrix !== "bt2020-ncl" ||
              color.fullRange !== false ||
              source === undefined
            )
              wrong++;
            if (stamp < before[i] - 2) reverse++;
            seen[i].add(stamp);
            before[i] = stamp;
            const error = Math.abs(time * 1000 - stamp / 1000);
            deltas.push(error);
            lane.errors.push(error);
            if (lane.expected.has(source)) lane.observed.add(source);
            // A repeat spans only actual consecutive samples of the same
            // picture. A gap in sampling alone does not establish a freeze.
            const pts = source ?? stamp;
            if (lane.last !== pts) lane.since = elapsed;
            lane.last = pts;
            lane.longestRepeatMs = Math.max(
              lane.longestRepeatMs,
              elapsed - lane.since
            );
            lane.maxSampleGapMs = Math.max(
              lane.maxSampleGapMs,
              elapsed - lane.previousMs
            );
            lane.previousMs = elapsed;
            samples++;
          } finally {
            f.close();
          }
        }
      }
      errors.push(...deltas);
      rows.push({
        t,
        end,
        seekMs: Math.round(cue - asked),
        cueMs: Math.round(play - cue),
        samples,
        stream,
        reverse,
        wrong,
        frames: seen.map((x) => x.size),
        errorMs: q(deltas),
        tracks: lanes.map((lane, i) => {
          const drops =
            lane.initial.getVideoPlaybackQuality().droppedVideoFrames;
          return {
            id: tracks[i].id,
            samples: lane.errors.length,
            distinctPts: seen[i].size,
            sourceFrames: lane.expected.size,
            observedSourceFrames: lane.observed.size,
            unobservedSourceFrames: lane.expected.size - lane.observed.size,
            browserDropped:
              lane.stable && drops >= lane.drops ? drops - lane.drops : null,
            longestRepeatMs: +lane.longestRepeatMs.toFixed(2),
            maxSampleGapMs: +Math.max(
              lane.maxSampleGapMs,
              (end - t) * 1000 - lane.previousMs
            ).toFixed(2),
            errorMs: q(lane.errors),
          };
        }),
      });
      // Reset far enough from the next start to avoid the same-frame
      // optimization (0.12 + 0.1 would be just 30 ms from the next seek).
      const reset = sustain ? 0.01 : t + 0.1;
      if (!(await watch(reset))) throw Error("Pause after play failed");
      verify(reset, final);
    }
    return {
      rows,
      cueMs: q(rows.map((x) => x.cueMs)),
      seekMs: q(rows.map((x) => x.seekMs)),
      errorMs: q(errors),
      missing,
      late,
      rendered,
      final,
      failures,
    };
  }
  const start = now();
  let last = start;
  async function draw(t, at) {
    const ok =
      kind === "play"
        ? await watch(t, { now: t, rate: 1 })
        : await watch(t, null, {
            scrub: true,
            moving: kind === "drag" || kind === "drag60" || kind === "shots",
          });
    const finish = now();
    draws++;
    if (ok !== true) {
      late++;
      return;
    }
    completed++;
    intervals.push(finish - last);
    latency.push(finish - at);
    last = finish;
    let all = true;
    if (editor.rendering()) rendered++;
    for (const c of clips) {
      const v = surface(c);
      if (!c.seen || v.error || v.readyState < 2) {
        missing++;
        all = false;
      }
      if (kind === "play" && Number.isFinite(c.presented))
        lag.push(1000 * Math.abs(t - c.presented));
      quality(v);
    }
    if (all) active++;
    if (kind !== "play") verify(t, accuracy);
  }
  async function settle(t) {
    const at = now();
    if (!(await watch(t))) throw Error("Commit failed");
    commit.push(now() - at);
    if (editor.rendering()) rendered++;
    commitPoints.push(t);
    verify(t, final);
  }
  if (kind === "play") {
    for (;;) {
      await next();
      const at = now(),
        t = (at - start) / 1000;
      if (t >= duration) break;
      submitted++;
      await draw(t, at);
    }
  } else if (kind === "drag" || kind === "drag60") {
    let pending, drawing, target;
    const drain = async () => {
      while (pending) {
        const { t, at } = pending;
        pending = null;
        await draw(t, at);
      }
    };
    for (let i = 0; i < 180; i++) {
      // A live video stream can move Chromium to a 30 Hz presentation
      // cadence. Drive an independent 60 Hz input trace for a fair A/B.
      if (kind === "drag60")
        await new Promise((done) =>
          setTimeout(done, Math.max(0, start + ((i + 1) * 1000) / 60 - now()))
        );
      else await next();
      target = ((i < 90 ? i + 0.5 : 179.5 - i) * duration) / 90;
      submitted++;
      pending = { t: target, at: now() };
      if (!drawing)
        drawing = drain().finally(() => {
          drawing = null;
        });
      else {
        editor.prepareScrub(target);
        overlap++;
      }
    }
    await drawing;
    await settle(target);
  } else if (kind === "seek") {
    for (let i = 0; i < 20; i++) {
      const t = ((((i * 11 + 3) % 20) + 0.5) * duration) / 20;
      submitted++;
      await draw(t, now());
      await settle(t);
    }
  } else if (kind === "shots") {
    for (const [i, t] of [1.42, 3.73, 0.39].entries()) {
      await draw(t, now());
      await next();
      await next();
      await window.saveShot("scrub-" + i);
      await settle(t);
      await next();
      await next();
      await window.saveShot("commit-" + i);
    }
  } else throw Error("Unknown benchmark");
  const elapsedMs = Math.round(now() - start);
  return {
    firstMs,
    elapsedMs,
    draws,
    submitted,
    overlap,
    completed,
    active,
    missing,
    late,
    rendered,
    alternate,
    latency: q(latency),
    drawMs: Math.round(latency.reduce((a, b) => a + b, 0)),
    intervals: q(intervals),
    commitLatency: q(commit),
    commits: commitPoints.length,
    decoded,
    dropped,
    nudge,
    displayHigh,
    ...(kind === "play"
      ? { presented: seen.map((s) => s.size), clockErrorMs: q(lag) }
      : { accuracy }),
    final,
    failures,
  };
}
