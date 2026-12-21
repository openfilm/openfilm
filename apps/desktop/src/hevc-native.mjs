// Only the desktop host can select the helper, the destination process or
// a texture handle. The project frame supplies local track IDs and ordinals.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const MAX = 12 * 1024 ** 2;
const HLG = {
  matrix: "bt2020-ncl",
  primaries: "bt2020",
  range: "limited",
  transfer: "hlg",
};
function check(ok) {
  if (!ok) throw Error("Native HEVC preview unavailable");
}
function header(id, n) {
  const buf = Buffer.alloc(12);
  buf.write("OFP1");
  buf.writeUInt32LE(id, 4);
  buf.writeUInt32LE(n, 8);
  return buf;
}
async function body(url, signal, limit, exact, retry = false) {
  const r = await fetch(url, { signal, redirect: "error", cache: "no-store" });
  if (r.status === 204 && retry) {
    await new Promise((r) => setTimeout(r, 8));
    signal.throwIfAborted();
    return body(url, signal, limit, exact);
  }
  const length = r.headers.get("content-length");
  const size = Number(length);
  if (
    r.status !== 200 ||
    (length !== null && !(size > 0 && size <= limit)) ||
    (exact != null && size !== exact)
  ) {
    await r.body?.cancel();
    throw Error("Unverified HEVC response");
  }
  const parts = [];
  let total = 0;
  for await (const chunk of r.body) {
    total += chunk.length;
    check(total <= limit);
    parts.push(chunk);
  }
  check(total > 0 && (length === null || total === size));
  const bytes =
    parts.length === 1
      ? Buffer.from(parts[0].buffer, parts[0].byteOffset, total)
      : Buffer.concat(parts, total);
  return bytes;
}
// Only metadata is retained. Every seek, including a repeated time, reads
// its samples through the same file revision and bounds checks as WebCodecs.
async function packets(info, base, cache, signal) {
  const { of, identity, index } = info;
  check(
    typeof of === "string" &&
      of.length <= 4096 &&
      typeof identity === "string" &&
      identity.length > 0 &&
      identity.length <= 128 &&
      Number.isInteger(index) &&
      index >= 0
  );
  const url = new URL("__film/hevc-index", base);
  url.searchParams.set("of", of);
  let table = cache.get(of);
  if (!table || table.identity !== identity) {
    table = JSON.parse((await body(url, signal, 2 << 20)).toString());
    check(
      table.selective &&
        table.identity === identity &&
        table.width === 3840 &&
        table.height === 2160 &&
        [0, 90, 180, 270].includes(table.rotation) &&
        table.packets?.length <= 4096
    );
    if (cache.size >= 6) cache.delete(cache.keys().next().value);
    cache.set(of, table);
  }
  let list = table.packets[index]?.seek;
  check(
    Array.isArray(list) &&
      list.length &&
      list.length <= 120 &&
      list.at(-1) === index &&
      table.packets[list[0]].key
  );
  const config = Buffer.from(table.description, "base64");
  check(config.length >= 23 && config.length <= 65536);
  const refs = info.refs ?? [];
  check(
    Array.isArray(refs) &&
      refs.length <= 2 &&
      new Set(refs).size === refs.length
  );
  const requested = [index, ...refs];
  check(refs.every((i) => Number.isInteger(i) && i >= 0 && i !== index));
  const through = Math.max(...requested);
  if (through !== index) {
    const extra = table.packets[through]?.seek;
    check(
      through - index <= 12 &&
        extra?.[0] === list[0] &&
        extra.at(-1) === through
    );
    list = [...new Set([...list, ...extra])].sort((a, b) => a - b);
    check(list.length <= 120);
  }
  // Rust drains the final access unit first in the reply. Map its slot
  // back to the editor's order when a reference follows the target.
  const wire = [through, ...requested.filter((i) => i !== through)];
  const setup = Buffer.alloc(8);
  setup.writeUInt32LE(config.length);
  setup.writeUInt32LE(list.length, 4);
  wire.slice(1).forEach((i, k) => {
    check(list.includes(i));
    setup[6 + k] = list.indexOf(i) + 1;
  });
  const samples = list.map((i) => table.packets[i]);
  let length = 0;
  for (const p of samples) {
    check(
      Number.isSafeInteger(p.pts) &&
        p.pts >= 0 &&
        Number.isInteger(p.size) &&
        p.size > 0
    );
    length += p.size;
  }
  check(length <= MAX);
  const route = new URL("__film/hevc-packets", base);
  route.searchParams.set("of", of);
  route.searchParams.set("identity", identity);
  route.searchParams.set("frame", String(index));
  if (through !== index) route.searchParams.set("through", String(through));
  // A preempted WebCodecs request can briefly occupy the last bounded
  // server slot. Retry busy/empty replies once, never unverified bytes.
  const data = await body(route, signal, MAX, length, true);
  const buffers = [setup, config];
  let pos = 0;
  for (const p of samples) {
    const part = Buffer.alloc(12);
    part.writeBigInt64LE(BigInt(p.pts));
    part.writeUInt32LE(p.size, 8);
    buffers.push(part, data.subarray(pos, pos + p.size));
    pos += p.size;
  }
  return {
    buffers,
    pictures: wire.map((i) => ({
      slot: requested.indexOf(i),
      pts: table.packets[i].pts,
      rotation: table.rotation,
    })),
  };
}

function helper(executable) {
  const child = spawn(executable, [String(process.pid)], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  let pending = null,
    closed = false,
    serial = 0;
  const replies = createInterface({ input: child.stdout, crlfDelay: Infinity });
  function close() {
    if (closed) return;
    closed = true;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(Error("HEVC decoder stopped"));
      pending = null;
    }
    child.stdin.end();
    if (child.exitCode == null) {
      const grace = setTimeout(() => {
        if (child.exitCode == null) child.kill();
      }, 2500);
      grace.unref();
      child.once("exit", () => clearTimeout(grace));
    }
  }
  child.on("error", close);
  child.on("exit", close);
  child.stdin.on("error", close);
  child.stdout.on("error", close);
  replies.on("line", (line) => {
    if (closed) return;
    const item = pending;
    if (!item || line.length > 1024) return close();
    const [status, id, ...values] = line.split(" ");
    if (id !== String(item.serial)) return close();
    pending = null;
    clearTimeout(item.timer);
    if (
      status === "OK" &&
      values.length === 2 * item.n &&
      values.every((x) => /^\d{1,20}$/.test(x))
    )
      item.resolve({ batch: item.serial, values });
    else {
      item.reject(Error("HEVC output failed: " + values[0]));
      close();
    }
  });
  function decode(lanes) {
    check(!pending && !closed);
    const batch = (serial = serial === 0xffffffff ? 1 : serial + 1);
    return new Promise((resolve, reject) => {
      pending = {
        serial: batch,
        n: lanes.reduce((n, l) => n + l.pictures.length, 0),
        resolve,
        reject,
        timer: setTimeout(close, 1800),
      };
      child.stdin.cork();
      child.stdin.write(header(batch, lanes.length));
      for (const lane of lanes)
        for (const buffer of lane.buffers) child.stdin.write(buffer);
      child.stdin.uncork();
    });
  }
  return {
    decode,
    close,
    release(batch, i) {
      if (!closed) child.stdin.write(header(batch, 0x80000000 + i));
    },
  };
}

export function createNativePreview({ sharedTexture }) {
  check(
    process.platform === "win32" &&
      process.arch === "x64" &&
      sharedTexture?.importSharedTexture &&
      sharedTexture?.sendSharedTexture
  );
  const exe = fileURLToPath(
    import.meta.resolve("openfilm/kernel/native-preview")
  ).replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  check(existsSync(exe));
  const tables = new Map();
  let worker = null,
    busy = false,
    closed = false,
    active,
    idle;
  function close() {
    closed = true;
    clearTimeout(idle);
    active?.abort();
    worker?.close();
    worker = null;
    tables.clear();
  }
  async function request(frame, id, tracks, folder) {
    check(
      !busy &&
        !closed &&
        Array.isArray(tracks) &&
        tracks.length >= 1 &&
        tracks.length <= 6
    );
    const base = new URL(frame.url);
    check(
      base.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(base.hostname) &&
        !base.username &&
        !base.password &&
        base.href.startsWith(folder) &&
        folder.endsWith("/")
    );
    busy = true;
    clearTimeout(idle);
    const controller = (active = new AbortController());
    const deadline = setTimeout(() => controller.abort(), 2000);
    try {
      worker ??= helper(exe);
      const engine = worker;
      const data = await Promise.all(
        tracks.map((t) => packets(t, base, tables, controller.signal))
      );
      const { batch, values } = await engine.decode(data);
      check(!closed && !controller.signal.aborted && frame.url === base.href);
      // Release each picture independently. A displayed target must not
      // pin every unused reference of the same six-camera group.
      const pictures = data.flatMap(({ pictures }, lane) =>
        pictures.map((p) => ({ ...p, lane }))
      );
      check(
        pictures.every(({ pts }, i) => {
          const handle = BigInt(values[2 * i]);
          return (
            handle > 0n &&
            handle <= (1n << 64n) - 1n &&
            Number(values[2 * i + 1]) === pts
          );
        })
      );

      await Promise.all(
        pictures.map(async ({ pts, rotation, lane, slot }, i) => {
          const ntHandle = Buffer.alloc(8);
          ntHandle.writeBigUInt64LE(BigInt(values[2 * i]));

          const texture = sharedTexture.importSharedTexture({
            textureInfo: {
              pixelFormat: "p010le",
              handle: { ntHandle },
              codedSize: { width: 3840, height: 2160 },
              colorSpace: HLG,
              timestamp: pts,
            },
            allReferencesReleased: () => {
              engine.release(batch, i);
            },
          });
          try {
            await sharedTexture.sendSharedTexture(
              { frame, importedSharedTexture: texture },
              { id, lane, slot, pts, rotation }
            );
          } finally {
            texture.release();
          }
        })
      );
    } catch (e) {
      close();
      throw e;
    } finally {
      clearTimeout(deadline);
      busy = false;
      active = null;
      if (!closed)
        idle = setTimeout(() => {
          worker?.close();
          worker = null;
          tables.clear();
        }, 1800);
    }
  }
  function warm() {
    if (!worker && !closed) {
      worker = helper(exe);
      idle = setTimeout(() => {
        worker?.close();
        worker = null;
      }, 1800);
    }
  }
  return { request, close, warm };
}
