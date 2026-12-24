// Evaluated by bench-six-hdr in Film's own Electron subframe. Keep the
// entire function serializable. This checks the renderer's imported GPU
// textures before CSS, independently of the native raw-P010 check.
export async function checkShared({ tracks, displayed = false }) {
  await window.film.ready;
  if (tracks.length !== 6) throw Error("Expected six camera originals");
  // IDs above 100000 belong to the live preview, lower probe IDs to
  // bench-six-hdr. Accept only our own picture slots, in any arrival order.
  let serial = 10000;
  function send(data, count = 0) {
    return new Promise((resolve, reject) => {
      const frames = [];
      let left = count;
      const timer = setTimeout(() => finish("GPU response timeout"), 4500);
      function finish(reason) {
        clearTimeout(timer);
        removeEventListener("message", receive);
        if (!reason) return resolve(frames);
        for (const f of frames) f?.close();
        reject(Error(reason + " for " + data.type + " " + (data.id ?? "")));
      }
      function receive(event) {
        const msg = event.data;
        if (
          event.source !== window ||
          event.origin !== location.origin ||
          msg?.source !== "openfilm-gpu" ||
          msg.id !== data.id
        )
          return;
        if (!count && msg.type === "ready") return finish();
        const { slot, frame } = msg;
        if (
          msg.type !== "picture" ||
          msg.lane !== 0 ||
          !Number.isInteger(slot) ||
          slot < 0 ||
          slot >= count ||
          frames[slot] ||
          !(frame instanceof VideoFrame)
        ) {
          frame?.close?.();
          return finish("Missing or invalid GPU picture");
        }
        frames[slot] = frame;
        if (--left === 0) finish();
      }
      addEventListener("message", receive);
      try {
        postMessage({ source: "openfilm-film", ...data }, location.origin);
      } catch (e) {
        finish(e.message);
      }
    });
  }
  const editor = window.__filmEditor;
  const snapshots = window.__filmBenchSnapshots ?? new Map();
  if (!displayed) await send({ type: "gpu-probe" });
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: "high-performance",
  });
  if (!adapter) throw Error("No WebGPU adapter in Electron");
  const device = await adapter.requestDevice();
  const errors = [],
    cameras = [];
  device.addEventListener("uncapturederror", (e) =>
    errors.push(e.error.message)
  );
  const code = `
@group(0) @binding(0) var a: texture_external;
@group(0) @binding(1) var b: texture_external;
@group(0) @binding(2) var<storage,read_write> counts: array<atomic<u32>>;
@compute @workgroup_size(16,16)
fn main(@builtin(global_invocation_id) g:vec3<u32>) {
  let p=g.xy;
  let size=textureDimensions(a);
  let other=textureDimensions(b);
  if(all(p==vec2(0u))){
    atomicStore(&counts[1],size.x);
    atomicStore(&counts[2],size.y);
    atomicStore(&counts[3],other.x);
    atomicStore(&counts[4],other.y);
  }
  if(any(p>=size)||any(p>=other)){return;}
  let x=textureLoad(a,p);
  let y=textureLoad(b,p);
  if(any(bitcast<vec4<u32>>(x)!=bitcast<vec4<u32>>(y))){
    atomicAdd(&counts[0],1u);
    let d=abs(x-y);
    let peak=max(max(d.r,d.g),max(d.b,d.a));
    atomicMax(&counts[5],bitcast<u32>(peak));
    if(peak>1.0/1023.0){ atomicAdd(&counts[6],1u); }
  }
}`;
  try {
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code }),
        entryPoint: "main",
      },
    });
    const size = 28;
    const counts = device.createBuffer({
      size,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_DST |
        GPUBufferUsage.COPY_SRC,
    });
    const result = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    async function compare(a, b) {
      const input = (source, binding) => ({
        binding,
        resource: device.importExternalTexture({
          source,
          colorSpace: "display-p3",
        }),
      });
      const bindings = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          input(a, 0),
          input(b, 1),
          { binding: 2, resource: { buffer: counts } },
        ],
      });
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(counts);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindings);
      pass.dispatchWorkgroups(240, 240);
      pass.end();
      encoder.copyBufferToBuffer(counts, 0, result, 0, size);
      device.queue.submit([encoder.finish()]);
      await result.mapAsync(GPUMapMode.READ);
      const buffer = result.getMappedRange();
      const [different, w, h, bw, bh, , overOneIn1023] = new Uint32Array(
        buffer
      );
      const maxAbs = new Float32Array(buffer)[5];
      result.unmap();
      const complete =
        w === bw &&
        h === bh &&
        w * h === 3840 * 2160 &&
        Math.max(w, h) === 3840;
      return {
        different,
        maxAbs,
        overOneIn1023,
        complete,
        ...(!complete && { sizes: [w, h, bw, bh] }),
      };
    }
    function info(f) {
      return {
        width: f.codedWidth,
        height: f.codedHeight,
        rotation: f.rotation,
        flip: f.flip,
        format: f.format,
        ...f.colorSpace.toJSON(),
      };
    }
    function valid(f, pts) {
      const c = f.colorSpace;
      return (
        f.timestamp === pts &&
        f.codedWidth === 3840 &&
        f.codedHeight === 2160 &&
        f.rotation === 90 &&
        !f.flip &&
        c.transfer === "hlg" &&
        c.primaries === "bt2020" &&
        c.matrix === "bt2020-ncl" &&
        c.fullRange === false
      );
    }
    async function camera({ src, pts }, number) {
      const of = new URL(src, location.href).pathname;
      const url = new URL("__film/hevc-index", location.href);
      url.searchParams.set("of", of);
      const index = await (await fetch(url, { cache: "no-store" })).json();
      const {
        packets,
        order,
        width,
        height,
        rotation,
        codec,
        description,
        identity,
      } = index;
      const r = await fetch(of, { cache: "no-store" });
      if (
        !index.selective ||
        width !== 3840 ||
        height !== 2160 ||
        rotation !== 90 ||
        order.length !== pts.length ||
        order.some((j, i) => Math.abs(packets[j].pts - pts[i]) > 1) ||
        !r.ok ||
        r.headers.get("x-openfilm-media-id") !== identity
      )
        throw Error("Unexpected camera index or revision");
      const bytes = await r.arrayBuffer();
      if (bytes.byteLength !== index.bytes)
        throw Error("Truncated camera original");
      const config = {
        codec,
        codedWidth: width,
        codedHeight: height,
        rotation,
        description: Uint8Array.from(atob(description), (c) => c.charCodeAt(0)),
        hardwareAcceleration: "prefer-hardware",
      };
      const rows = [],
        saved = new Map(),
        wanted = new Set();
      const decoder = new VideoDecoder({
        error: (e) => errors.push(e.message),
        output(f) {
          if (wanted.has(f.timestamp) && !saved.has(f.timestamp))
            saved.set(f.timestamp, f);
          else f.close();
        },
      });
      let negativeControl = 0,
        originalInfo,
        sharedInfo;
      try {
        decoder.configure(config);
        // Seek in both directions across the CRA. Ask for two future
        // references in reverse order, then for one on either side.
        for (const rank of displayed
          ? [...snapshots.keys()]
          : [0, 1, 32, 31, 129, 83, 8, 11]) {
          const ix = order[rank],
            p = packets[ix];
          const shared = index.shared[ix];
          const before = shared.filter((j) => packets[j].pts < p.pts).at(-1);
          const after = shared.filter((j) => packets[j].pts > p.pts);
          const refs = displayed
            ? []
            : rank === 8
            ? [order[12], order[16]]
            : rank === 11
            ? [order[12], order[16]]
            : p.key
            ? []
            : after.length >= 2
            ? after.slice(0, 2).reverse()
            : [before, after[0]];
          if (
            !p.seek ||
            refs.some(
              (j) =>
                !Number.isInteger(j) ||
                (!p.seek.includes(j) &&
                  !packets[Math.max(...refs)].seek?.includes(j)) ||
                j === ix
            )
          )
            throw Error("Unexpected HEVC dependency");
          const ids = [ix, ...refs];
          let received = [];
          try {
            // Sequential WebCodecs reference from the original file at
            // offset zero. At most three output pictures remain pinned.
            for (const j of ids) wanted.add(packets[j].pts);
            for (let i = 0; i <= Math.max(...ids); i++) {
              const packet = packets[i];
              decoder.decode(
                new EncodedVideoChunk({
                  type: packet.key ? "key" : "delta",
                  timestamp: packet.pts,
                  data: new Uint8Array(bytes, packet.offset, packet.size),
                })
              );
            }
            await decoder.flush();
            if (saved.size !== ids.length)
              throw Error("Missing sequential HEVC output");
            received = displayed
              ? [snapshots.get(rank)[number - 1]]
              : await send(
                  {
                    type: "gpu-decode",
                    id: serial++,
                    tracks: [{ of, identity, index: ix, refs }],
                  },
                  ids.length
                );
            for (const [slot, j] of ids.entries()) {
              const pts = packets[j].pts;
              const original = saved.get(pts),
                frame = received[slot];
              originalInfo ??= info(original);
              sharedInfo ??= info(frame);
              const metadata = valid(original, pts) && valid(frame, pts);
              const comparison = await compare(original, frame);
              const details =
                !metadata || comparison.different || !comparison.complete;
              rows.push({
                rank,
                slot,
                ptsUs: pts,
                metadata,
                ...comparison,
                ...(details && {
                  original: info(original),
                  shared: info(frame),
                  receivedPts: frame.timestamp,
                }),
              });
              if (displayed && !negativeControl) {
                const control = await compare(
                  original,
                  snapshots.get(20)[number - 1]
                );
                if (control.complete) negativeControl = control.different;
              }
              if (slot && !negativeControl) {
                const control = await compare(saved.get(p.pts), frame);
                if (control.complete) negativeControl = control.different;
              }
            }
          } finally {
            for (const f of saved.values()) f.close();
            for (const f of received) f.close();
            saved.clear();
            wanted.clear();
          }
        }
        return { number, originalInfo, sharedInfo, negativeControl, rows };
      } finally {
        if (decoder.state !== "closed") decoder.close();
      }
    }
    if (displayed && !snapshots.size) {
      if (!(await editor.watch(0.01))) throw Error("Missing initial frame");
      const clips = tracks.map((t) =>
        editor.stage.clips().find((c) => c.id === t.id)
      );
      // Hold the actual compositor inputs across later submissions. A
      // premature lease release can corrupt them without changing any PTS.
      for (const rank of [8, 13, 14, 27, 24, 21, 20]) {
        if (
          !(await editor.watch(rank / 30, null, { scrub: true, moving: true }))
        )
          throw Error("Missing editor frame");
        if (![13, 14, 21, 20].includes(rank)) continue;
        const group = [];
        snapshots.set(rank, group);
        for (const clip of clips) {
          const v = editor.previewSurface(clip);
          if (v === clip.el) throw Error("Missing streaming surface");
          group.push(new VideoFrame(v));
        }
      }
      if (!editor.previewStats().promoted)
        throw Error(
          "Missed reference promotion " + JSON.stringify(editor.previewStats())
        );
    }
    for (const [i, track] of tracks.entries())
      cameras.push(await camera(track, i + 1));
    const rows = cameras.flatMap((c) => c.rows);
    const targets = rows.filter((r) => r.slot === 0),
      refs = rows.filter((r) => r.slot > 0);
    const differences = (list) => list.reduce((n, r) => n + r.different, 0);
    const summary = {
      frames: rows.length,
      targets: targets.length,
      references: refs.length,
      pixels: rows.filter((r) => r.complete).length * 3840 * 2160,
      different: differences(rows),
      targetDifferent: differences(targets),
      referenceDifferent: differences(refs),
      maxAbs: Math.max(...rows.map((r) => r.maxAbs)),
      overOneIn1023: rows.reduce((n, r) => n + r.overOneIn1023, 0),
      invalidMetadata: rows.filter((r) => !r.metadata).length,
      incomplete: rows.filter((r) => !r.complete).length,
      negativeControls: cameras.filter((c) => c.negativeControl > 0).length,
    };
    return {
      summary,
      cameras,
      errors,
      previewStats: displayed ? editor.previewStats() : undefined,
      passed:
        !errors.length &&
        summary.negativeControls === 6 &&
        summary.targets === (displayed ? 24 : 48) &&
        summary.references === (displayed ? 0 : 72) &&
        !summary.different &&
        !summary.invalidMetadata &&
        !summary.incomplete,
    };
  } finally {
    for (const group of snapshots.values()) for (const f of group) f.close();
    device.destroy();
  }
}
