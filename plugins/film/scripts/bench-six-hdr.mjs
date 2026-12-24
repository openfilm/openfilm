// The generated fixture is six simultaneous HEVC camera feeds plus its
// transparent labels. See make-six-hdr.mjs. No capture in timed cases.
//
// Add --desktop to run in Windows Electron. --desktop --native enables
// the project texture bridge. Run sharedCheck separately from timed cases.
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=path/to/timeline.mjs] [play drag60 seek]
// node bench-six-hdr.mjs PROJECT NEW.json drag60 dragVar step interrupt
// node bench-six-hdr.mjs PROJECT NEW.json --desktop --native redirect
// node bench-six-hdr.mjs PROJECT NEW.json --desktop --native release
// node bench-six-hdr.mjs PROJECT NEW.json --desktop --native revisit dragReverse dragHandoff
// node bench-six-hdr.mjs PROJECT NEW.json --desktop --native drag60Long dragVarLong
// node bench-six-hdr.mjs PROJECT NEW.json --desktop --native soak  (three minutes, no reload)
// node bench-six-hdr.mjs PROJECT NEW.json --desktop --native stepJoin
// node bench-six-hdr.mjs LONG_PROJECT NEW.json --desktop --native paged  (make-six-hdr --long)
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=path/to/timeline.mjs] shots
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=timeline.mjs --preview=hevc-preview.mjs] resume
// node bench-six-hdr.mjs PROJECT NEW.json [--baseline=timeline.mjs --preview=hevc-preview.mjs --playback=hevc-preview-playback.mjs] sustain
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { sourceDigest } from "./six-hdr-digest.mjs";

const [, , dir, out, ...args] = process.argv;
if (!dir || !out)
  throw Error("Expected a six-camera project and a new results file");
const root = resolve(dir);
const manifest = JSON.parse(readFileSync(join(root, "six-hdr.json")));
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
if (manifest.tracks.length !== 6 || new Set(manifest.tracks.map((t) => t.digest)).size !== 6)
  throw Error("Originals missing, changed or repeated");
for (const { src, digest } of manifest.tracks) {
  if ((await sourceDigest(join(root, src))) !== digest)
    throw Error("Original changed: " + src);
}
const baseline = args.find((a) => a.startsWith("--baseline="))?.slice(11);
const preview = args.find((a) => a.startsWith("--preview="))?.slice(10);
const playback = args.find((a) => a.startsWith("--playback="))?.slice(11);
const surfaces = args.find((a) => a.startsWith("--surfaces="))?.slice(11);
const packetsModule = args.find((a) => a.startsWith("--packets="))?.slice(10);
if ((surfaces || packetsModule) && !preview)
  throw Error("Supply the preview baseline with its dependencies");
if ((preview && !baseline) || (playback && !preview))
  throw Error(
    "Specify the baseline timeline, preview and optionally playback together"
  );
if (baseline) {
  // Swap the selected modules at loading time. Network interception can
  // otherwise perturb every camera range request during the baseline run.
  const file = resolve(baseline);
  registerHooks({
    load(url, ctx, next) {
      const r = next(url, ctx);
      if (
        packetsModule &&
        url === new URL("../lib/hevc-preview-packets.mjs", import.meta.url).href
      ) {
        return { ...r, source: readFileSync(resolve(packetsModule)) };
      }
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
            (surfaces
              ? ':module==="hevc-preview-surfaces.mjs"?' +
                JSON.stringify(resolve(surfaces))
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
const desktop = args.includes("--desktop"),
  native = args.includes("--native"),
  effects = native && process.env.OPENFILM_GPU_EFFECTS !== "0";
if (
  (native && (!desktop || process.platform !== "win32")) ||
  (!native && args.includes("sharedCheck"))
)
  throw Error("Shared textures require --desktop --native on Windows");
const cases = args
  .filter((a) => a !== "--desktop" && a !== "--native")
  .filter((a) => !/^--(baseline|preview|playback|surfaces|packets)=/.test(a));
if (!cases.length) cases.push("play", "drag60", "seek");
const soak = cases.includes("soak");
if (soak && (!native || cases.length !== 1))
  throw Error("Run soak separately with --desktop --native");
const memory = [];
if (cases.includes("release") && !effects)
  throw Error("Release requires --desktop --native with GPU effects enabled");
if (cases.includes("shots") && cases.length !== 1)
  throw Error("Run screenshots separately from timed tests");
const site = await serve(root, { everyPicture: false });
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
  const surfacesSha = createHash("sha256")
    .update(
      await (await fetch(site.url + "/__film/hevc-preview-surfaces.mjs")).text()
    )
    .digest("hex");
  if (surfaces && surfacesSha !== sha(surfaces))
    throw Error("Served a different surface policy");
  if (desktop) {
    const { chromium } = await import("playwright-core");
    // The desktop app is found from the repository's root, where this runs.
    const executablePath = resolve(
      "apps/desktop/node_modules/electron/dist/electron.exe"
    );
    const script = resolve("apps/desktop/scripts/bench-hevc.mjs");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const env = {
      ...process.env,
      OPENFILM_BENCH_NATIVE: native ? "1" : "0",
      OPENFILM_BENCH_SOAK: soak ? "1" : "0",
      OPENFILM_BENCH_SITE: site.url,
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const tmp = mkdtempSync(join(tmpdir(), "openfilm-gpu-test-"));
    const { spawn } = await import("node:child_process");
    const { createInterface } = await import("node:readline");
    const electron = spawn(
      executablePath,
      [script, "--remote-debugging-port=0", "--user-data-dir=" + tmp],
      { env, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] }
    );
    const ended = new Promise((resolve) => electron.once("close", resolve));
    const dispose = async () => {
      if (electron.exitCode == null) electron.kill();
      await ended;
      const { rm } = await import("node:fs/promises");
      await rm(tmp, {
        recursive: true,
        force: true,
        maxRetries: 4,
        retryDelay: 160,
      }).catch(() => {});
    };
    browser = { close: dispose };
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Desktop timeout")), 10000);
      createInterface({ input: electron.stderr }).on("line", (line) => {
        if (soak && line.startsWith("OF_MEMORY ")) {
          memory.push(JSON.parse(line.slice(10)));
          return;
        }
        const m = line.match(
          /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/
        );
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        } else console.error(line.slice(0, 300));
      });
      electron.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      electron.on("exit", (code) => {
        clearTimeout(timer);
        reject(Error("Early desktop exit " + code));
      });
    });
    const remote = await chromium.connectOverCDP(url, { timeout: 12000 });
    const context = remote.contexts()[0];
    browser = {
      version: () => remote.version(),
      newPage: async () =>
        context.pages()[0] ??
        (await context.waitForEvent("page", { timeout: 8000 })),
      close: async () => {
        for (const p of context.pages()) await p.close().catch(() => {});
        await remote.close().catch(() => {});
        await Promise.race([
          ended,
          new Promise((r) => setTimeout(r, 2500).unref()),
        ]);
        await dispose();
      },
    };
  } else browser = await launch();
  const results = {
    timelineSha,
    previewSha,
    playbackSha,
    surfacesSha,
    packetsSha: sha(
      packetsModule ||
        new URL("../lib/hevc-preview-packets.mjs", import.meta.url)
    ),
    browser: browser.version(),
    desktop,
    deviceScaleFactor: 1,
    native,
    effects,
    stageSha: sha(new URL("../lib/hevc-preview-stage.mjs", import.meta.url)),
    sceneSha: sha(new URL("../lib/hevc-preview-scene.mjs", import.meta.url)),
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
    page.on("console", (m) => {
      if (m.type() === "error") console.error(m.text().slice(0, 180));
    });
    const url = site.url + "/film.html?film-missing=skip";
    let target = page;
    if (desktop) {
      const parent = site.url + "/__bench.html";
      await page.route(
        parent,
        (route) =>
          route.fulfill({
            contentType: "text/html",
            body:
              '<style>body{margin:0}iframe{border:0}</style><iframe width=3840 height=2160 src="' +
              url +
              '"></iframe>',
          }),
        { times: 1 }
      );
      await page.goto(parent);
      target = page.frames().find((f) => f.url() === url);
      if (!target) throw Error("Missing Film subframe");
    } else await page.goto(url);
    await target.waitForFunction(() => !!window.film);
    if (
      desktop &&
      !(await target.evaluate(
        () =>
          window.devicePixelRatio === 1 &&
          window.innerWidth === 3840 &&
          window.innerHeight === 2160 &&
          !document.hidden &&
          isSecureContext &&
          typeof VideoDecoder === "function" &&
          window.filmHost?.reuseWakeFrame
      ))
    )
      throw Error("Inactive desktop compositor");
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
    const result =
      kind === "sharedCheck" || kind === "surfaceCheck"
        ? await target.evaluate(
            (
              await import("./check-six-hdr-shared.mjs")
            ).checkShared,
            { tracks: manifest.tracks, displayed: kind === "surfaceCheck" }
          )
        : await target.evaluate(exercise, { kind, desktop, ...manifest });
    if (kind === "shots" && desktop && !result.previewStats?.composedGroups) {
      result.pixelCheck = await target.evaluate(
        (
          await import("./check-six-hdr-shared.mjs")
        ).checkShared,
        { tracks: manifest.tracks, displayed: true }
      );
    }
    // CDP flushes player metadata in batches.
    const hw = () =>
      [...players.values()].filter((p) => p.platform && p.hevc4k && p.decoder);
    for (let i = 0; i < 12 && hw().length < 6; i++)
      await page.waitForTimeout(100);
    const decoders = [...players.values()].filter((p) => p.decoder);
    const hardware4K = hw().length;
    if (desktop) {
      await target
        .evaluate(async () => {
          const { leavePreview, clearKept } =
            await import("/__film/hevc-preview.mjs");
          for (const c of window.__filmEditor.stage.clips()) leavePreview(c);
          // No following shot can take over once the test navigates away.
          clearKept();
        })
        .catch((error) => {
          if (soak) throw error;
        });
      await page.waitForTimeout(soak ? 4600 : 100);
      if (soak) {
        const invalid = (r) => !r?.checked || r.wrongPts || r.invalidHdr || r.unavailable;
        if (memory.length < 80 || result.submitted !== 10800 || result.missing ||
            invalid(result.accuracy) || invalid(result.final) ||
            !result.release?.exact || !result.previewStats?.composedGroups)
          throw Error("Incomplete soak or incorrect picture");
        result.memory = memory.slice();
      }
      await session.detach();
      await page.goto("about:blank");
      if (soak) {
        await page.waitForTimeout(6500);
        result.afterUnload = memory.slice(result.memory.length);
      }
      page.removeAllListeners("pageerror");
      page.removeAllListeners("response");
      page.removeAllListeners("console");
    } else await page.close();
    if (
      (desktop &&
        (hardware4K < 6 ||
          (native &&
            result.previewStats &&
            !result.previewStats.nativeGroups &&
            !result.previewStats.composedGroups &&
            !result.previewStats.planarGroups &&
            !(
              kind === "interrupt" &&
              result.previewStats.preemptions > 0 &&
              result.previewStats.interruptibleGroups > 0
            ) &&
            kind !== "play"))) ||
      (effects &&
        result.previewStats &&
        kind !== "play" &&
        kind !== "seek" &&
        kind !== "revisit" &&
        kind !== "interrupt" &&
        (process.env.OPENFILM_GPU_EFFECTS === "1" ||
          (!result.displayHigh && result.displaySrgb)) &&
        !result.previewStats.composedGroups) ||
      (native &&
        (result.previewStats?.composedFailures ||
          result.previewStats?.nativeFailures ||
          result.previewStats?.sceneErrors ||
          result.previewStats?.planarFailures)) ||
      errors.length ||
      result.rendered ||
      manifest.tracks.some((t) => !originals.has("/" + t.src))
    ) {
      throw Error(
        "Invalid run " +
          JSON.stringify({
            errors,
            hardware4K,
            previewStats: result.previewStats,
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
  if (
    (results.shots?.pixelCheck && !results.shots.pixelCheck.passed) ||
    (results.sharedCheck && !results.sharedCheck.passed) ||
    (results.surfaceCheck && !results.surfaceCheck.passed)
  )
    throw Error("Shared texture mismatch");
} finally {
  await browser?.close();
  await site.close();
}

async function exercise({ kind, tracks, duration, desktop }) {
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
  const longDrag = kind === "drag60Long" || kind === "dragVarLong" || kind === "soak";
  const handoff = kind === "dragHandoff";
  const reverse = kind === "dragReverse" || handoff;
  const dragging =
    reverse ||
    longDrag ||
    kind === "drag" ||
    kind === "drag60" ||
    kind === "dragVar";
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
  const displaySrgb =
    matchMedia("(dynamic-range: standard)").matches &&
    matchMedia("(color-gamut: srgb)").matches &&
    !matchMedia("(color-gamut: p3)").matches;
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
  const targetPts = (i, t) =>
    tracks[i].pts.findLast((pts) => pts <= Math.round((t + nudge) * 1e6));
  // Stream surfaces are exposed only after present() matched the frame
  // callback. For the native player a seek can finish before that callback.
  const presented = (c, v, pts) =>
    c.seen &&
    c.shown &&
    v.style.visibility === "visible" &&
    !v.error &&
    v.readyState >= 2 &&
    (v !== c.el ||
      (Number.isFinite(c.presented) && Math.abs(c.presented * 1e6 - pts) <= 2));
  function validSurface(v, f) {
    const { transfer, primaries, matrix, fullRange } = f.colorSpace;
    return (
      f.codedWidth === 3840 &&
      f.codedHeight === 2160 &&
      primaries === "bt2020" &&
      transfer === "hlg" &&
      (v.hasAttribute("data-film-composite")
        ? matrix === "rgb" && fullRange === true && f.rotation === 0
        : matrix === "bt2020-ncl" && fullRange === false && f.rotation === 90)
    );
  }
  function verify(t, stats) {
    const sample =
      dragging ||
      kind === "interrupt" ||
      kind === "redirect" ||
      kind === "release"
        ? { expectedPtsUs: [], actualPtsUs: [], exact: true }
        : null;
    for (const [i, c] of clips.entries()) {
      const v = surface(c);
      if (v !== c.el) alternate++;
      const expected = targetPts(i, t);
      sample?.expectedPtsUs.push(expected);
      stats.checked++;
      let frame;
      try {
        // Native surfaces expose timing and color metadata without downloading pixels.
        frame = new VideoFrame(v);
        const validHdr = validSurface(v, frame);
        if (!validHdr) stats.invalidHdr++;
        const correct = Math.abs(frame.timestamp - expected) <= 2;
        if (!correct) {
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
        if (sample) {
          sample.actualPtsUs.push(frame.timestamp);
          sample.exact &&= correct && validHdr && presented(c, v, expected);
        }
      } catch {
        stats.unavailable++;
        if (sample) {
          sample.actualPtsUs.push(null);
          sample.exact = false;
        }
      } finally {
        frame?.close();
      }
    }
    return sample;
  }
  // Independent of watch() completions. Observe the displayed video tracks
  // themselves, including real reference pictures presented between requests.
  // This fixture uses six cameras on a single aligned source clock.
  const watched = new Map(),
    latest = Array(clips.length).fill(null);
  const common = [],
    clocked = [];
  let observing = true,
    invalidSurface = 0;
  const issues = { callbackSkew: 0, unknownPts: 0, format: 0, unreadable: 0 };
  const sourceTimes = tracks.map((track) => new Set(track.pts));
  function observe(c, i) {
    const video = surface(c);
    if (watched.get(c)?.video === video) return;
    const previous = watched.get(c);
    if (previous) previous.video.cancelVideoFrameCallback(previous.id);
    latest[i] = null;
    const entry = { video };
    const note = (_, meta) => {
      if (!observing || watched.get(c) !== entry || video !== surface(c))
        return;
      entry.id = video.requestVideoFrameCallback(note);
      if (
        !c.seen ||
        !c.shown ||
        video.readyState < 2 ||
        video.style.visibility !== "visible"
      )
        return;
      let f;
      try {
        f = new VideoFrame(video);
        const pts = Math.round(meta.mediaTime * 1e6);
        const callbackSkew = Math.abs(f.timestamp - pts) > 2;
        const unknownPts = !sourceTimes[i].has(f.timestamp);
        const format = !validSurface(video, f);
        if (callbackSkew || unknownPts || format) {
          if (callbackSkew) issues.callbackSkew++;
          if (unknownPts) issues.unknownPts++;
          if (format) issues.format++;
          latest[i] = null;
          invalidSurface++;
          return;
        }
        latest[i] = f.timestamp;
        if (
          latest.every((p) => p === f.timestamp) &&
          common.at(-1) !== f.timestamp
        ) {
          common.push(f.timestamp);
          clocked.push(now());
        }
      } catch {
        issues.unreadable++;
        latest[i] = null;
        invalidSurface++;
      } finally {
        f?.close();
      }
    };
    entry.id = video.requestVideoFrameCallback(note);
    watched.set(c, entry);
  }
  function stopObserving() {
    observing = false;
    for (const { video, id } of watched.values())
      video.cancelVideoFrameCallback(id);
    watched.clear();
  }
  let initialSample = verify(0.01, final);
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
      let mixedSamples = 0,
        maxSkewUs = 0,
        refreshes = 0;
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
        let earliest = Infinity,
          latest = -Infinity;
        // A composed cut has one sink. Sample a given physical surface
        // once per refresh, then compare that PTS to each camera's index.
        // A second read of the same sink can straddle the next GPU swap.
        const acquired = new Map();
        try {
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
            if (!acquired.has(v)) acquired.set(v, new VideoFrame(v));
            const f = acquired.get(v);
            const stamp = f.timestamp;
            earliest = Math.min(earliest, stamp);
            latest = Math.max(latest, stamp);
            const source = tracks[i].pts.find((p) => Math.abs(p - stamp) <= 2);
            if (!validSurface(v, f) || source === undefined) wrong++;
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
          }
        } finally {
          for (const f of acquired.values()) f.close();
        }
        refreshes++;
        if (latest - earliest > 2) mixedSamples++;
        maxSkewUs = Math.max(maxSkewUs, latest - earliest);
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
        mixedSamples,
        maxSkewUs,
        refreshes,
        initialSinks: new Set(lanes.map((l) => l.initial)).size,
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
      displayHigh,
      displaySrgb,
      cueMs: q(rows.map((x) => x.cueMs)),
      seekMs: q(rows.map((x) => x.seekMs)),
      errorMs: q(errors),
      missing,
      late,
      rendered,
      final,
      failures,
      previewStats: editor.previewStats?.(),
    };
  }
  // One paused player already has the first requested frame. It must
  // rejoin the other five when the next precise target moves away.
  const joining = kind === "stepJoin";
  if (joining) {
    const began = now();
    const last = clips[5].el;
    last.currentTime = 2 / 30;
    while (
      last.seeking ||
      last.readyState < 2 ||
      !clips.every((c) => c.el.hasAttribute("data-film-hlg"))
    ) {
      if (now() - began > 2000) throw Error("Step fixture setup timed out");
      await next();
    }
    await next();
    await next();
  }
  // Isolate reverse motion from the initial jump to the end. The first
  // exact picture can be six individual 10-bit surfaces. Keep the cost
  // of switching to a shared GPU composite in that timed gesture.
  let cue;
  if (reverse) {
    const cueStart = now();
    const t = duration * 0.98;
    // Use an ordinary still seek to establish six independent HLG
    // surfaces. Never disable the GPU or warm up the following gesture.
    if (handoff) {
      while (!clips.every((c) => c.el.hasAttribute("data-film-hlg"))) {
        if (now() - cueStart > 2000) throw Error("Source indexes not ready");
        await next();
      }
    }
    if (
      !(await watch(t, null, { scrub: true, moving: !handoff })) ||
      !(await watch(t))
    )
      throw Error("Reverse cue failed");
    await next();
    await next();
    initialSample = verify(t, final);
    const videos = clips.map(surface);
    const composed = videos[0].hasAttribute("data-film-composite");
    if (
      !initialSample.exact ||
      (handoff && (composed || videos.some((v, i) => clips[i].el === v))) ||
      (composed
        ? !videos.every((v) => v === videos[0])
        : videos.some((v) => v.hasAttribute("data-film-composite")) ||
          new Set(videos).size !== clips.length)
    )
      throw Error(
        "Inexact or mixed reverse cue " +
          JSON.stringify({
            initialSample,
            individual: videos.filter((v, i) => v !== clips[i].el).length,
            composed,
          })
      );
    cue = { ms: +(now() - cueStart).toFixed(2), composed };
  }
  // One picture means all six sources advanced to the requested, verified
  // PTS. A return trip counts for cadence, but not as a new unique tuple.
  const distinct = new Set(),
    distinctIntervals = [],
    presentedIntervals = [];
  let previous = initialSample?.expectedPtsUs,
    lastDistinct,
    lastPresented,
    dragTrace,
    dragMetrics;
  const start = now();
  let last = start;
  async function draw(t, at) {
    const ok =
      kind === "play"
        ? await watch(t, { now: t, rate: 1 })
        : await watch(t, null, {
            scrub: true,
            moving: dragging || kind === "step" || kind === "paged" || joining || kind === "shots",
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
    const cached = editor.rendering();
    if (cached) rendered++;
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
    if (kind === "play") return;
    if (dragging) clips.forEach(observe);
    const sample = verify(t, accuracy);
    if (!all || cached || !sample?.exact) return;
    const stamps = sample.expectedPtsUs;
    const changed = stamps.every((pts, i) => pts !== previous[i]);
    previous = stamps;
    if (!changed) return;
    if (lastPresented != null) presentedIntervals.push(finish - lastPresented);
    lastPresented = finish;
    const key = stamps.join(",");
    if (distinct.has(key)) return;
    distinct.add(key);
    if (lastDistinct != null) distinctIntervals.push(finish - lastDistinct);
    lastDistinct = finish;
  }
  async function settle(t) {
    const at = now();
    if (!(await watch(t))) throw Error("Commit failed");
    commit.push(now() - at);
    const cached = editor.rendering();
    if (cached) rendered++;
    commitPoints.push(t);
    if (dragging) {
      // A native player's final frame callback can lag the decoded frame.
      // Keep the old commit timer and bound this separate release check.
      const expected = clips.map((_, i) => targetPts(i, t));
      const deadline = now() + 500;
      while (
        now() < deadline &&
        !clips.every((c, i) => presented(c, surface(c), expected[i]))
      )
        await next();
    }
    const sample = verify(t, final);
    if (cached && sample) sample.exact = false;
    return sample;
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
  } else if (dragging) {
    let pending, drawing, target, releasedAt;
    const inputs = [];
    // Wall-clock waypoints in milliseconds and fractions of the timeline.
    // Cosine easing slows into each reversal and accelerates out of it.
    const turns = [
      [0, 0.02],
      [550, 0.88],
      [770, 0.58],
      [1370, 0.97],
      [2150, 0.06],
      [2420, 0.37],
      [2680, 0.15],
      [3000, 0.68],
    ];
    const variable = (ms) => {
      if (ms >= 3000) return duration * turns.at(-1)[1];
      const i = turns.findIndex(([at]) => at > ms);
      const [a, x] = turns[i - 1],
        [b, y] = turns[i];
      const u = (1 - Math.cos((Math.PI * (ms - a)) / (b - a))) / 2;
      return duration * (x + u * (y - x));
    };
    const drain = async () => {
      while (pending) {
        const { t, at } = pending;
        pending = null;
        await draw(t, at);
      }
    };
    // Keep the same cut and decoder state for five uninterrupted passes.
    // Trace the eased path backwards on alternate passes to avoid a jump.
    const count = reverse ? 60 : kind === "soak" ? 10800 : longDrag ? 900 : 180;
    for (let i = 0; i < count; i++) {
      // A live video stream can move Chromium to a 30 Hz presentation
      // cadence. Drive an independent 60 Hz input trace for a fair A/B.
      if (kind !== "drag")
        await new Promise((done) =>
          setTimeout(done, Math.max(0, start + ((i + 1) * 1000) / 60 - now()))
        );
      else await next();
      releasedAt = now();
      const phase = i % 180;
      const ms = i === count - 1 ? count * (1000 / 60) : releasedAt - start;
      target = reverse
        ? duration * (0.5 + 0.48 * Math.cos((Math.PI * (i + 1)) / count))
        : kind === "dragVarLong" || kind === "soak"
        ? variable(Math.min(ms % 6000, 6000 - (ms % 6000)))
        : kind === "dragVar"
        ? variable(i === 179 ? 3000 : releasedAt - start)
        : ((phase < 90 ? phase + 0.5 : 179.5 - phase) * duration) / 90;
      submitted++;
      inputs.push({ t: target, at: releasedAt });
      pending = { t: target, at: releasedAt };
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
    const dragMs = now() - start;
    stopObserving();
    const sample = await settle(target);
    const releaseMs = now() - releasedAt;
    if (handoff) {
      const shared = surface(clips[0]);
      if (
        !sample.exact ||
        !shared.hasAttribute("data-film-composite") ||
        clips.some((c) => surface(c) !== shared)
      )
        throw Error("Six-camera handoff did not reach the exact composite");
    }
    const presentedFrames =
      lastPresented == null ? 0 : presentedIntervals.length + 1;
    const fps = (n) => +((1000 * n) / dragMs).toFixed(2);
    // A callback can represent an intermediate reference. Compare it to
    // the latest real pointer event at that instant, independently of the
    // completion of watch(). Score the same timestamp once per visible cut.
    const events = inputs.map(({ at, t }) => ({ at, pts: targetPts(0, t) }));
    const offsets = [],
      ages = [];
    let latestHits = 0;
    for (const [j, pts] of common.entries()) {
      const stamp = clocked[j];
      const current = events.findLast((event) => event.at <= stamp);
      if (!current) continue;
      offsets.push(Math.abs(pts - current.pts) / 1000);
      if (current.pts === pts) latestHits++;
      const match = events.findLast(
        (event) => event.at <= stamp && event.pts === pts
      );
      if (match && stamp - match.at <= 500) ages.push(stamp - match.at);
    }
    dragMetrics = {
      ...(reverse ? { cue } : {}),
      pointer: {
        samples: offsets.length,
        latestHits,
        sourceErrorMs: q(offsets),
        matchedIn500ms: ages.length,
        matchedAgeMs: q(ages),
      },
      dragMs: +dragMs.toFixed(2),
      surfaces: {
        frames: common.length,
        fps: fps(common.length),
        distinct: new Set(common).size,
        invalidSurface,
        issues,
        intervals: q(clocked.slice(1).map((t, i) => t - clocked[i])),
        pts: common,
      },
      presentedFrames,
      presentedFps: fps(presentedFrames),
      presentedIntervals: q(presentedIntervals),
      distinctFrames: distinct.size,
      distinctFps: fps(distinct.size),
      distinctIntervals: q(distinctIntervals),
      release: { target, ms: +releaseMs.toFixed(2), ...sample },
    };
    dragTrace = { events, dragMs };
  } else if (kind === "release") {
    // Mirror the Studio bridge's one moving watch and latest pending
    // pointer. A release replaces the pending input and immediately issues
    // a full watch. The long drag cases above intentionally drain first.
    const moving = (t) => watch(t, null, { scrub: true, moving: true });
    const composite = () => {
      const video = surface(clips[0]);
      return (
        video.hasAttribute("data-film-composite") &&
        clips.every((c) => surface(c) === video)
      );
    };
    for (const t of [0.4, 0.62, 0.87, 1.13]) {
      editor.prepareScrub(t - 0.1);
      if (!(await moving(t))) throw Error("Failed native warm-up");
      if (composite()) break;
    }
    if (!composite()) throw Error("Release requires native GPU composition");
    const paths = {
      reverse: (u, round) => 0.94 - (0.68 + round * 0.014) * u,
      variable: (u, round) =>
        0.5 + (0.35 - round * 0.015) * Math.cos(2.8 * Math.PI * u),
      // Fixed permutation, independent of wall time and decode speed.
      shuffle: (_u, round, i) => (((17 * i + 23 * round) % 43) + 0.5) / 43,
    };
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const rows = [];
    const samples = 24;
    const delays = [0, 2, 5, 9, 14];
    for (let round = 0; round < 2 * delays.length; round++) {
      for (const [path, position] of Object.entries(paths)) {
        let drawing, pending, inFlight, target, lastInput, drawError;
        let released = false;
        let draws = 0,
          overlap = 0,
          superseded = 0;
        const drain = async () => {
          while (pending != null) {
            inFlight = pending;
            pending = null;
            draws++;
            const ok = await moving(inFlight);
            if (ok === false && released) superseded++;
            else if (ok !== true || editor.rendering())
              throw Error("Invalid moving draw");
          }
        };
        const delay = delays[round % delays.length];
        const before = editor.previewStats().preemptions;
        const start = now();
        for (let i = 0; i < samples; i++) {
          if (i) await wait(Math.max(0, start + (i * 1000) / 60 - now()));
          if (drawError) throw drawError;
          target = position(i / (samples - 1), round, i) * duration;
          lastInput = now();
          pending = target;
          if (!drawing)
            drawing = drain()
              .catch((err) => {
                drawError = err;
              })
              .finally(() => {
                drawing = null;
                inFlight = null;
              });
          else {
            editor.prepareScrub(target);
            overlap++;
          }
        }
        if (delay) await wait(delay);
        const at = now();
        released = true;
        pending = null;
        const busy = editor.seekingNative();
        const same = busy && inFlight === target;
        // A matching native seek already owns the exact target. As in
        // bridge.js, let it finish and still issue the full watch.
        if (same) await drawing;
        const landed = await settle(target);
        const ms = now() - at;
        if (!landed?.exact || !composite())
          throw Error(
            "Inexact release " + JSON.stringify({ path, round, landed })
          );
        await drawing;
        if (drawError) throw drawError;
        for (let i = 0; i < 2; i++) {
          await next();
          const held = verify(target, final);
          if (!held.exact || !composite() || editor.rendering())
            throw Error(
              "Late frame after release " +
                JSON.stringify({ path, round, i, held })
            );
        }
        rows.push({
          path,
          round,
          target,
          delay,
          actualDelay: +(at - lastInput).toFixed(2),
          dragMs: +(lastInput - start).toFixed(2),
          submitted: samples,
          draws,
          overlap,
          busy,
          same,
          superseded,
          preemptions: editor.previewStats().preemptions - before,
          ms: +ms.toFixed(2),
        });
      }
    }
    const summary = (trials) => ({
      trials: trials.length,
      busy: trials.filter((r) => r.busy).length,
      same: trials.filter((r) => r.same).length,
      superseded: trials.reduce((n, r) => n + r.superseded, 0),
      preemptions: trials.reduce((n, r) => n + r.preemptions, 0),
      releaseMs: q(trials.map((r) => r.ms)),
    });
    const totals = summary(rows);
    if (!totals.preemptions || !totals.superseded)
      throw Error("No moving seeks were interrupted on release");
    return {
      ...totals,
      byPath: Object.fromEntries(
        Object.keys(paths).map((path) => [
          path,
          summary(rows.filter((r) => r.path === path)),
        ])
      ),
      byDelay: Object.fromEntries(
        delays.map((delay) => [
          delay,
          summary(rows.filter((r) => r.delay === delay)),
        ])
      ),
      rows,
      displayHigh,
      displaySrgb,
      rendered,
      final,
      failures,
      previewStats: editor.previewStats(),
    };
  } else if (kind === "redirect") {
    // Preempt one moving draw with another, then land on a third frame.
    // Unlike interrupt, keep the six-source composite alive between trials.
    const rows = [];
    const moving = (t) => watch(t, null, { scrub: true, moving: true });
    for (const t of [0.4, 0.62, 0.87, 1.13]) {
      editor.prepareScrub(t - 0.1);
      if (!(await moving(t))) throw Error("Failed native warm-up");
      if (surface(clips[0]).hasAttribute("data-film-composite")) break;
    }
    if (!surface(clips[0]).hasAttribute("data-film-composite"))
      throw Error(
        "Could not arm native composition " +
          JSON.stringify(editor.previewStats())
      );
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let i = 0; i < 20; i++) {
      const forward = i % 2 === 0;
      const from = duration * (forward ? 0.83 : 0.12);
      const turn = duration * (forward ? 0.19 : 0.76);
      const to = duration * (0.3 + ((i * 7) % 19) / 52);
      const delay = [8, 20, 44, 75, 110][i % 5];
      editor.prepareScrub(from + (forward ? -0.1 : 0.1));
      const a = moving(from);
      await wait(delay);
      const b = moving(turn);
      await wait(14);
      const at = now();
      const landed = await settle(to);
      const ms = now() - at;
      const completed = await Promise.all([a, b]);
      await next();
      await next();
      const held = verify(to, final);
      const video = surface(clips[0]);
      if (
        !landed?.exact ||
        !held?.exact ||
        !video.hasAttribute("data-film-composite") ||
        clips.some((c) => surface(c) !== video)
      )
        throw Error(
          "Unexpected redirect result " +
            JSON.stringify({
              i,
              landed,
              held,
              composite: video.hasAttribute("data-film-composite"),
              stats: editor.previewStats(),
            })
        );
      rows.push({
        delay,
        superseded: completed.filter((v) => v === false).length,
        ms: +ms.toFixed(1),
      });
    }
    const previewStats = editor.previewStats();
    if (!previewStats.preemptions || !rows.some((r) => r.superseded))
      throw Error("No moving draws were superseded");
    return {
      rows,
      displayHigh,
      displaySrgb,
      rendered,
      releaseMs: q(rows.map((r) => r.ms)),
      final,
      failures,
      previewStats,
    };
  } else if (kind === "interrupt") {
    // Commit a different time while the previous moving request is still
    // reading, decoding or awaiting presentation. Do not drain it first.
    const rows = [];
    await settle(0.61);
    for (let i = 0; i < 24; i++) {
      const from = ((((i * 7) % 19) + 0.5) * duration) / 20;
      const nextIndex = (i * 11 + 3) % 20;
      const to =
        (((nextIndex === (i * 7) % 19 ? (nextIndex + 1) % 20 : nextIndex) +
          0.5) *
          duration) /
        20;
      if (from === to) throw Error("Expected distinct release");
      const delay = [1, 9, 26, 52][i % 4];
      const began = now();
      const old = watch(from, null, { scrub: true, moving: true });
      await new Promise((done) => setTimeout(done, delay));
      const at = now();
      const busy = editor.seekingNative();
      const sample = await settle(to);
      const ms = now() - at;
      const superseded = (await old) === false;
      if (!sample?.exact || clips.some((c) => surface(c) === c.el))
        throw Error("Missed precise release");
      rows.push({
        delay,
        actualDelay: +(at - began).toFixed(1),
        busy,
        superseded,
        ms: +ms.toFixed(1),
      });
    }
    return {
      rows,
      displayHigh,
      displaySrgb,
      rendered,
      releaseMs: q(rows.map((r) => r.ms)),
      final,
      failures,
      previewStats: editor.previewStats(),
    };
  } else if (kind === "paged") {
    if (duration < 140 || tracks.some((track) => track.pts.length < 4200))
      throw Error("Use make-six-hdr --long with six 140 s camera originals");
    // Seek from either side, including outside the 24-sample page overlap.
    // Demand the public source timestamps, never local decoder ordinals.
    const ranks = [470, 511, 512, 513, 555, 512, 511, 470,
      4050, 4095, 4096, 4097, 4140, 4097, 4096, 4095, 4050, 512];
    for (const rank of ranks) {
      const t = rank / 30;
      submitted++;
      await draw(t, now());
      await settle(t);
    }
    if (
      completed !== ranks.length ||
      accuracy.checked !== ranks.length * 6 ||
      final.checked !== (ranks.length + 1) * 6 ||
      [accuracy, final].some((s) => s.wrongPts || s.invalidHdr || s.unavailable)
    )
      throw Error("Inaccurate page transition " + JSON.stringify({ accuracy, final, failures }));
  } else if (kind === "step" || joining) {
    // No coalescing. Demand each successive camera frame in both directions.
    // Even a picture the decoder needed for another target must be verified.
    for (let i = 0; i < 64; i++) {
      const t = (i < 32 ? i + 2 : 64 - i) / 30;
      submitted++;
      await draw(t, now());
      if (joining && (i < 4 || i === 63)) {
        const stats = editor.previewStats();
        (dragMetrics ??= { joins: [] }).joins.push([
          i,
          clips.filter((c) => surface(c) === c.el).length,
          stats.nativeGroups,
          stats.composedGroups,
        ]);
      }
    }
    if (joining) {
      const shared = surface(clips[0]);
      if (
        dragMetrics.joins[0][1] !== 1 ||
        !shared.hasAttribute("data-film-composite") ||
        !clips.every((c) => surface(c) === shared) ||
        accuracy.checked !== 384 ||
        accuracy.wrongPts ||
        accuracy.invalidHdr ||
        accuracy.unavailable
      )
        throw Error(
          "Incomplete or inaccurate six-camera join " +
            JSON.stringify({ joins: dragMetrics.joins, accuracy })
        );
    }
    await settle(1 / 30);
  } else if (kind === "revisit") {
    // The same twenty random positions as seek. For each pair, alternate
    // between the two points twice more. Keep the initial visits separate
    // from repeats. Include the exact commit in both latency samples.
    const rows = [];
    for (let i = 0; i < 20; i += 2) {
      for (let j = 0; j < 6; j++) {
        const point = i + (j % 2);
        const t = ((((point * 11 + 3) % 20) + 0.5) * duration) / 20;
        const at = now();
        submitted++;
        await draw(t, at);
        await settle(t);
        rows.push({ point, repeat: j >= 2, ms: +(now() - at).toFixed(2) });
      }
    }
    // final also includes the initial six-camera verification at 0.01 s.
    if (
      completed !== 60 ||
      accuracy.checked !== 360 ||
      final.checked !== 366 ||
      [accuracy, final].some((s) => s.wrongPts || s.invalidHdr || s.unavailable)
    )
      throw Error("Incomplete or inaccurate random revisit");
    dragMetrics = {
      rows,
      initialMs: q(rows.filter((r) => !r.repeat).map((r) => r.ms)),
      returnMs: q(rows.filter((r) => r.repeat).map((r) => r.ms)),
    };
  } else if (kind === "seek") {
    for (let i = 0; i < 20; i++) {
      const t = ((((i * 11 + 3) % 20) + 0.5) * duration) / 20;
      submitted++;
      await draw(t, now());
      await settle(t);
    }
  } else if (kind === "shots") {
    const promotedShots = [];
    const snapshot = (rank) => {
      if (
        !desktop ||
        clips.some((c) => surface(c).hasAttribute("data-film-composite"))
      )
        return;
      (window.__filmBenchSnapshots ??= new Map()).set(
        rank,
        clips.map((c) => new VideoFrame(surface(c)))
      );
    };
    const sinks = {};
    const identify = (name) => {
      const outputs = new Set(clips.map(surface));
      sinks[name] =
        outputs.size === 1 &&
        [...outputs][0].hasAttribute("data-film-composite")
          ? "composite"
          : clips.every((c) => surface(c) === c.el)
          ? "player"
          : "per-track";
    };
    dragMetrics = { promotedShots, sinks };
    for (const [i, t] of [1.42, 3.73, 0.39, 14 / 30, 20 / 30].entries()) {
      // Approach adjacent goals from both directions. These are first
      // decoded as non-target HEVC reference pictures in this fixture.
      if (i === 3) {
        await draw(8 / 30, now());
        await draw(13 / 30, now());
        snapshot(13);
      }
      if (i === 4) {
        await draw(27 / 30, now());
        await draw(24 / 30, now());
        await draw(21 / 30, now());
        snapshot(21);
      }
      const before = editor.previewStats?.().promoted;
      await draw(t, now());
      if (editor.previewStats?.().promoted > before) promotedShots.push(i);
      await next();
      await next();
      if (i >= 3) snapshot(i === 3 ? 14 : 20);
      identify("scrub-" + i);
      await window.saveShot("scrub-" + i);
      await settle(t);
      await next();
      await next();
      identify("commit-" + i);
      await window.saveShot("commit-" + i);
    }
  } else throw Error("Unknown benchmark");
  const elapsedMs = Math.round(now() - start);
  const result = {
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
    displaySrgb,
    ...dragMetrics,
    previewStats: editor.previewStats?.(),
    ...(kind === "play"
      ? { presented: seen.map((s) => s.size), clockErrorMs: q(lag) }
      : { accuracy }),
    final,
    failures,
  };
  // All clocks, presentation counters and existing measurements have
  // stopped. Replay the observations without adding work to the drag.
  if (dragTrace) {
    const { held, reversals, gaps } = followMetrics(
      dragTrace.events,
      initialSample,
      common,
      clocked,
      start,
      dragTrace.dragMs,
      q
    );
    result.pointer.held = held;
    result.pointer.reversals = reversals;
    result.surfaces.gaps = gaps;
  }
  return result;

  function followMetrics(
    events,
    initialSample,
    common,
    clocked,
    start,
    dragMs,
    q
  ) {
    // Use only pictures already observed by this input, including long
    // holds. The first draw can precede registration of the callbacks.
    const first = initialSample.actualPtsUs[0];
    const initial =
      initialSample.exact &&
      initialSample.actualPtsUs.every((pts) => pts === first)
        ? first
        : null;
    const errors = [],
      turns = [];
    let frame = 0,
      visible = initial,
      hits = 0,
      direction = 0;
    for (const [i, event] of events.entries()) {
      while (clocked[frame] <= event.at) visible = common[frame++];
      if (visible != null && Number.isFinite(event.pts)) {
        errors.push(Math.abs(event.pts - visible) / 1000);
        if (event.pts === visible) hits++;
      }
      // Repeated input PTS at a turning point do not establish a direction.
      const step = i && Math.sign(event.pts - events[i - 1].pts);
      if (!step) continue;
      if (direction && step !== direction) turns.push({ at: event.at, step });
      direction = step;
    }
    const responses = [];
    const budget = 1000 / 30 + 1;
    let late = 0,
      last = start,
      firstChange,
      worst = 0,
      turn = -1;
    visible = initial;
    for (const [i, stamp] of clocked.entries()) {
      if (i && stamp - clocked[i - 1] > budget) late++;
      const pts = common[i];
      if (visible === pts) continue;
      firstChange ??= stamp;
      worst = Math.max(worst, stamp - last);
      last = stamp;
      // A later turn supersedes any unanswered one. Require both a move
      // in the new direction and less error against the same live input.
      while (turns[turn + 1]?.at <= stamp) turn++;
      const pending = turns[turn];
      if (
        pending &&
        !pending.seen &&
        visible != null &&
        (pts - visible) * pending.step > 0
      ) {
        const target = events.findLast((event) => event.at <= stamp).pts;
        if (Math.abs(pts - target) < Math.abs(visible - target)) {
          pending.seen = true;
          responses.push(stamp - pending.at);
        }
      }
      visible = pts;
    }
    // The fraction uses the same interframe intervals as surfaces.intervals.
    // Also count the leading and trailing holds for worst-pause duration.
    const count = Math.max(0, clocked.length - 1);
    return {
      held: {
        samples: errors.length,
        unknown: events.length - errors.length,
        latestHits: hits,
        sourceErrorMs: q(errors),
      },
      reversals: {
        count: turns.length,
        responded: responses.length,
        unanswered: turns.length - responses.length,
        responseMs: q(responses),
      },
      gaps: {
        count,
        budgetMs: budget,
        overBudget: late,
        fractionOverBudget: count ? +(late / count).toFixed(4) : null,
        initialPauseMs:
          firstChange == null ? null : +(firstChange - start).toFixed(2),
        worstPauseMs: +Math.max(worst, start + dragMs - last).toFixed(2),
      },
    };
  }
}
