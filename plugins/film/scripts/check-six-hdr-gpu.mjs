// node plugins/film/scripts/check-six-hdr-gpu.mjs PROJECT NEW.json
//
// Compare exact random access with uninterrupted decoding on each original
// from make-six-hdr.mjs. This is a correctness experiment, separate from the
// six-way timing run. Chromium does not expose P010 bytes from opaque decoder
// surfaces. Compare every component of each WebGPU Display-P3 external-texture
// sample as float32 bits. This measures agreement at the GPU sampling stage,
// without an 8-bit canvas, and cannot certify raw P010 or HDR display output.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { hevcPreviewIndex } from "../lib/hevc-preview-index.mjs";
import { launch, serve } from "../lib/host.mjs";

const [, , directory, out] = process.argv;
if (!directory || !out)
  throw Error("Expected a six-camera project and a new results file");
const root = resolve(directory);
const { tracks } = JSON.parse(readFileSync(join(root, "six-hdr.json"), "utf8"));
if (tracks.length !== 6 || new Set(tracks.map((t) => t.digest)).size !== 6)
  throw Error("Expected six distinct original files");
for (const { src, digest } of tracks) {
  if (
    !/^assets\/cam0[1-6]\.mov$/.test(src) ||
    createHash("sha256")
      .update(readFileSync(join(root, src)))
      .digest("hex") !== digest
  ) {
    throw Error("Missing or modified camera original");
  }
}

const shader = `
@group(0) @binding(0) var a: texture_external;
@group(0) @binding(1) var b: texture_external;
@group(0) @binding(2) var<storage, read_write> counts: array<atomic<u32>>;

@compute @workgroup_size(16,16)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let p = g.xy;
  let size = textureDimensions(a);
  if (any(p >= size)) { return; }
  let x = textureLoad(a, p);
  let y = textureLoad(b, p);
  if (any(bitcast<vec4<u32>>(x) != bitcast<vec4<u32>>(y))) { atomicAdd(&counts[0], 1u); }
  if (all(p == vec2(0u))) {
    atomicStore(&counts[1], size.x);
    atomicStore(&counts[2], size.y);
    atomicStore(&counts[3], textureDimensions(b).x);
    atomicStore(&counts[4], textureDimensions(b).y);
  }
}`;

// Runs in a fresh Chromium context for each camera. A small reference queue
// matters because retaining too many output surfaces can stall the decoder.
async function checkCamera({ src, index, shader }) {
  const { playbackPlan } = await import("/__film/hevc-preview-playback.mjs");
  const { commonSamples } = await import("/__film/hevc-preview.mjs");
  const { packets, order, description, width, height, rotation, codec } = index;
  const response = await fetch("/" + src, { cache: "no-store" });
  if (!response.ok) throw Error("Could not read original");
  const bytes = await response.arrayBuffer();
  const request = (endpoint, params) =>
    fetch(
      "/__film/hevc-" +
        endpoint +
        "?" +
        new URLSearchParams({ of: "/" + src, ...params }),
      { cache: "no-store" }
    );
  // Obtain the host's revision and register its validated packet table.
  // Keep the independent local index for the existing reference decodes.
  const host = await (await request("index")).json();
  if (
    !host?.selective ||
    !index.engine ||
    host.engine !== index.engine ||
    index.shared?.length !== packets.length ||
    host.shared?.length !== packets.length ||
    host.identity !== response.headers.get("x-openfilm-media-id") ||
    host.bytes !== bytes.byteLength ||
    host.packets.length !== packets.length ||
    host.packets.some(
      (p, i) =>
        p.pts !== packets[i].pts ||
        p.offset !== packets[i].offset ||
        p.size !== packets[i].size ||
        JSON.stringify(host.shared[i]) !== JSON.stringify(index.shared[i]) ||
        JSON.stringify(p.seek) !== JSON.stringify(packets[i].seek)
    )
  )
    throw Error("Host packet table does not match " + src);
  const config = {
    codec,
    codedWidth: width,
    codedHeight: height,
    rotation,
    description: Uint8Array.from(atob(description), (c) => c.charCodeAt(0)),
    hardwareAcceleration: "prefer-hardware",
  };
  const chunk = (p, data = new Uint8Array(bytes, p.offset, p.size)) =>
    new EncodedVideoChunk({
      type: p.key ? "key" : "delta",
      timestamp: p.pts,
      data,
    });
  const n = order.length;
  const targets = [
    ...new Set([
      0,
      1,
      4,
      27,
      29,
      30,
      31,
      32,
      33,
      39,
      64,
      80,
      104,
      130,
      n - 3,
      n - 2,
      n - 1,
    ]),
  ]
    .filter((i) => i >= 0 && i < n)
    .sort((a, b) => a - b);
  const wanted = new Set(targets.map((i) => packets[order[i]].pts));
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error("WebGPU unavailable");
  const device = await adapter.requestDevice();
  const errors = [];
  device.addEventListener("uncapturederror", (e) =>
    errors.push(e.error.message)
  );
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto",
    compute: {
      module: device.createShaderModule({ code: shader }),
      entryPoint: "main",
    },
  });
  const counts = device.createBuffer({
    size: 20,
    usage:
      GPUBufferUsage.STORAGE |
      GPUBufferUsage.COPY_SRC |
      GPUBufferUsage.COPY_DST,
  });
  const result = device.createBuffer({
    size: 20,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const external = (source) =>
    device.importExternalTexture({ source, colorSpace: "display-p3" });
  async function compare(a, b) {
    for (const f of [a, b]) {
      const c = f.colorSpace;
      if (
        f.rotation !== rotation ||
        f.codedWidth !== width ||
        f.codedHeight !== height ||
        c.transfer !== "hlg" ||
        c.primaries !== "bt2020" ||
        c.matrix !== "bt2020-ncl" ||
        c.fullRange !== false
      ) {
        throw Error("Missing HLG, geometry or range information");
      }
    }
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: external(a) },
        { binding: 1, resource: external(b) },
        { binding: 2, resource: { buffer: counts } },
      ],
    });
    const commands = device.createCommandEncoder();
    commands.clearBuffer(counts);
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    const groups = Math.ceil(Math.max(width, height) / 16);
    pass.dispatchWorkgroups(groups, groups);
    pass.end();
    commands.copyBufferToBuffer(counts, 0, result, 0, 20);
    device.queue.submit([commands.finish()]);
    await result.mapAsync(GPUMapMode.READ);
    const [different, w, h, bw, bh] = new Uint32Array(result.getMappedRange());
    result.unmap();
    if (w * h !== width * height || w !== bw || h !== bh)
      throw Error("Incomplete comparison");
    return different;
  }

  const saved = new Map();
  const bank = new Map();
  let target, selected, control;
  const error = (e) => errors.push(e.message);
  const continuous = new VideoDecoder({
    error,
    output(f) {
      if (wanted.has(f.timestamp) && !saved.has(f.timestamp))
        saved.set(f.timestamp, f);
      else f.close();
    },
  });
  const random = new VideoDecoder({
    error,
    output(f) {
      if (target) {
        if (target.pts === f.timestamp && !selected) selected = f;
        else f.close();
      } else if (wanted.has(f.timestamp) && !bank.has(f.timestamp))
        bank.set(f.timestamp, f);
      else f.close();
    },
  });
  const frames = [];
  let prior = { ids: [], chunks: [] };
  let cursor = 0,
    negativeControl = 0;
  try {
    continuous.configure(config);
    random.configure(config);
    for (const frame of targets) {
      const ix = order[frame];
      target = packets[ix];
      while (!saved.has(target.pts)) {
        if (cursor === n) {
          await continuous.flush();
          break;
        }
        for (let i = 0; i < 5 && cursor < n; i++)
          continuous.decode(chunk(packets[cursor++]));
        await new Promise((r) => setTimeout(r, 1));
      }
      const original = saved.get(target.pts);
      if (!original) throw Error("No continuous frame at " + target.pts);
      const head = packets[target.start];
      const range = ix - target.start + 1;
      const path =
        target.seek ??
        Array.from({ length: range }, (_, i) => target.start + i).filter(
          (j) =>
            j === ix || (!packets[j].discardable && packets[j].pts >= head.pts)
        );
      // Retain only consecutive compressed samples from this seek, with
      // the same eight-packet / 2 MiB budget as the moving preview.
      const current = { ids: [], chunks: [] };
      let held = 0;
      for (const j of path) {
        const sample = chunk(packets[j]);
        random.decode(sample);
        held += sample.byteLength;
        if (target.seek && current.ids.length < 8 && held <= 2 * 1024 ** 2) {
          current.ids.push(j);
          current.chunks.push(sample);
        }
      }
      await random.flush();
      if (!selected) throw Error("No random access frame at " + target.pts);
      const different = await compare(original, selected);
      frames.push({
        frame,
        ptsUs: target.pts,
        decodeIndex: ix,
        start: target.start,
        range,
        fed: path.length,
        exactReferences: !!target.seek,
        different,
      });
      // A different timestamp must eventually yield unequal pixels. This
      // guards against silently comparing a pair of empty GPU textures.
      if (control && !negativeControl) {
        negativeControl = await compare(control, selected);
        control.close();
        control = null;
      }
      // Resume from the preceding sampled PTS, including leading
      // pictures and windows ending before a future reference.
      if (frames.length > 1) {
        const previous = packets[order[targets[frames.length - 2]]].pts;
        const plan = playbackPlan(
          { ...index, selective: true },
          previous,
          target.pts + 1
        );
        if (!plan) throw Error("No continuation plan at " + target.pts);
        selected.close();
        selected = null;
        for (const p of plan.feed) random.decode(chunk(p));
        await random.flush();
        if (!selected) throw Error("Missing resumed frame at " + target.pts);
        frames.at(-1).resumedDifferent = await compare(original, selected);
      }
      // Replay the previous seek's actual chunks on the flushed decoder.
      // Always obtain the target packet from a new revision-checked response.
      const list = host.packets[ix].seek;
      const skip = list ? commonSamples(prior.ids, list) : 0;
      if (skip) {
        if (skip >= list.length || list.at(-1) !== ix)
          throw Error("Prefix included target packet " + ix);
        selected.close();
        selected = null;
        for (let j = 0; j < skip; j++) random.decode(prior.chunks[j]);
        const tail = list.slice(skip);
        const expected = tail.reduce((n, j) => n + packets[j].size, 0);
        const packed = await request("packets", {
          identity: host.identity,
          frame: ix,
          skip,
        });
        if (
          packed.status !== 200 ||
          Number(packed.headers.get("content-length")) !== expected
        )
          throw Error("Missing packed suffix for frame " + ix);
        const data = new Uint8Array(await packed.arrayBuffer());
        if (data.byteLength !== expected)
          throw Error("Incomplete packed suffix");
        let pos = 0;
        for (const j of tail) {
          const p = packets[j];
          random.decode(chunk(p, data.subarray(pos, pos + p.size)));
          pos += p.size;
        }
        await random.flush();
        if (!selected) throw Error("Missing prefix decode at " + target.pts);
        const row = frames.at(-1);
        row.prefixPackets = skip;
        row.suffixPackets = tail.length;
        row.prefixDifferent = await compare(original, selected);
      }
      prior = current;
      if (!negativeControl) control = original;
      else original.close();
      saved.delete(target.pts);
      selected.close();
      selected = null;
    }
    // Pick a non-key seek per GOP, preferring a B picture with a past
    // and a future reference. shared[] is ordered by presentation time,
    // unlike the compressed feed. Keep only the nearest two candidates.
    const groups = new Map();
    for (const ix of order) {
      const p = packets[ix];
      if (p.key || !p.seek || !index.shared[ix].length) continue;
      const before = [],
        after = [];
      let last = -Infinity;
      for (const j of index.shared[ix]) {
        const pts = packets[j].pts;
        if (j === ix || pts === p.pts || !p.seek.includes(j) || pts <= last)
          throw Error("Invalid shared reference for packet " + ix);
        last = pts;
        if (Math.abs(pts - p.pts) <= 300000)
          (pts < p.pts ? before : after).push(j);
      }
      const both = before.length && after.length;
      const refs = both
        ? [before.at(-1), after[0]]
        : before.length
        ? before.slice(-2)
        : after.slice(0, 2);
      const score = both
        ? refs.every((j) => !packets[j].key)
          ? 4
          : 3
        : refs.length;
      if (score > (groups.get(p.start)?.score ?? 0))
        groups.set(p.start, { ix, refs, score });
    }
    // Compare the actual non-target decoder outputs, with no copy or
    // conversion. Restart the independent sequential pass at packet zero
    // per sample so neither decoder ever pins more than two output frames.
    const shared = [];
    target = null;
    control?.close();
    control = null;
    for (const { ix, refs } of [...groups.values()].slice(0, 3)) {
      const p = packets[ix];
      continuous.reset();
      continuous.configure(config);
      wanted.clear();
      for (const j of refs) wanted.add(packets[j].pts);
      for (let j = 0; j <= ix; j++) continuous.decode(chunk(packets[j]));
      for (const j of p.seek) random.decode(chunk(packets[j]));
      await Promise.all([continuous.flush(), random.flush()]);
      for (const j of refs) {
        const pts = packets[j].pts;
        const original = saved.get(pts);
        const reference = bank.get(pts);
        if (!original || !reference)
          throw Error("Missing shared frame " + j + " for packet " + ix);
        shared.push({
          start: p.start,
          target: ix,
          targetPtsUs: p.pts,
          decodeIndex: j,
          ptsUs: pts,
          different: await compare(original, reference),
        });
        original.close();
        saved.delete(pts);
        reference.close();
        bank.delete(pts);
      }
    }
    return {
      frames,
      engine: index.engine,
      shared,
      sharedFrames: shared.length,
      sharedDifferent: shared.reduce((n, f) => n + f.different, 0),
      negativeControl,
      errors,
      width,
      height,
      rotation,
      codec,
    };
  } finally {
    selected?.close();
    control?.close();
    for (const f of saved.values()) f.close();
    for (const f of bank.values()) f.close();
    if (continuous.state !== "closed") continuous.close();
    if (random.state !== "closed") random.close();
    device.destroy();
  }
}

const site = await serve(root);
let browser;
const report = {
  comparison:
    "Sequential vs indexed, resumed, shared-prefix and non-target reference HEVC decode. GPU Display-P3 float32 external-texture samples, all components and pixels.",
  scope:
    "One camera at a time, before CSS. Does not compare raw P010 bytes or measure display luminance.",
  cameras: [],
};
try {
  const args =
    process.platform === "win32"
      ? ["--disable-dawn-features=use_dxc", "--use-angle=d3d11"]
      : [];
  browser = await launch({ args });
  for (const { id, src, digest, pts } of tracks) {
    const index = await hevcPreviewIndex(join(root, src));
    if (
      !index ||
      index.order.length !== pts.length ||
      index.order.some((j, i) => Math.abs(index.packets[j].pts - pts[i]) > 1)
    ) {
      throw Error("Missing index or unexpected sample times for " + id);
    }
    const page = await browser.newPage({ serviceWorkers: "block" });
    const session = await page.context().newCDPSession(page);
    const decoders = new Set();
    session.on("Media.playerPropertiesChanged", ({ properties }) => {
      for (const { name, value } of properties) {
        if (/^k(VideoDecoderName|IsPlatformVideoDecoder)$/.test(name))
          decoders.add(name + "=" + value);
      }
    });
    await session.send("Media.enable");
    await page.route("**/gpu-check.html", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html>" })
    );
    await page.goto(site.url + "/gpu-check.html");
    let timer;
    try {
      const checked = await Promise.race([
        page.evaluate(checkCamera, { index, src, shader }),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error("Timed out checking " + id)),
            60000
          );
        }),
      ]);
      const passed =
        decoders.has("kIsPlatformVideoDecoder=true") &&
        checked.negativeControl > 0 &&
        checked.errors.length === 0 &&
        checked.sharedFrames > 0 &&
        checked.sharedDifferent === 0 &&
        new Set(checked.shared.map((f) => f.start)).size >= 2 &&
        checked.frames.some((f) => f.prefixPackets > 0) &&
        checked.frames.every(
          (f, i) =>
            f.different === 0 &&
            (!i || f.resumedDifferent === 0) &&
            (!f.prefixPackets || f.prefixDifferent === 0)
        );
      report.cameras.push({
        id,
        digest,
        decoders: [...decoders],
        passed,
        ...checked,
      });
      console.log(
        id,
        checked.engine,
        checked.frames.length,
        "frames",
        checked.sharedFrames,
        "shared",
        passed ? "OK" : "FAILED"
      );
    } finally {
      clearTimeout(timer);
      await page.close();
    }
  }
  const all = report.cameras.flatMap((c) => c.frames);
  const summary = {
    engines: [...new Set(report.cameras.map((c) => c.engine))],
    frames: all.length,
    pixels: report.cameras.reduce(
      (n, c) => n + c.width * c.height * c.frames.length,
      0
    ),
    different: all.reduce((n, f) => n + f.different, 0),
    resumedFrames: all.filter((f) => f.resumedDifferent != null).length,
    resumedDifferent: all.reduce((n, f) => n + (f.resumedDifferent ?? 0), 0),
    prefixFrames: all.filter((f) => f.prefixDifferent != null).length,
    prefixDifferent: all.reduce((n, f) => n + (f.prefixDifferent ?? 0), 0),
    sharedFrames: report.cameras.reduce((n, c) => n + c.sharedFrames, 0),
    sharedDifferent: report.cameras.reduce((n, c) => n + c.sharedDifferent, 0),
    prefixPackets: all.reduce((n, f) => n + (f.prefixPackets ?? 0), 0),
    suffixPackets: all.reduce((n, f) => n + (f.suffixPackets ?? 0), 0),
    packetsInRange: all.reduce((n, f) => n + f.range, 0),
    packetsFed: all.reduce((n, f) => n + f.fed, 0),
    framesWithExactReferences: all.filter((f) => f.exactReferences).length,
    passed: report.cameras.every((c) => c.passed),
  };
  writeFileSync(out, JSON.stringify({ ...report, summary }, null, 2) + "\n", {
    flag: "wx",
  });
  console.log(summary);
  if (!summary.passed) process.exitCode = 1;
} finally {
  await browser?.close();
  await site.close();
}
