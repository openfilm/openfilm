// node plugins/film/scripts/check-six-hdr-p010.mjs PROJECT NEW.json
// Run it from the repository's root: the Rust helper is the kernel's.
// The ignored Rust test uses the actual IPC parser, HEVC decoder and P010
// surface copy. Test pipes carry one camera at a time. Never persist pixel
// data, source filenames, video hashes or per-frame digests in the report.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { hevcPreviewIndex } from "../lib/hevc-preview-index.mjs";

const [dir, out] = process.argv.slice(2);
if (dir !== "--pipe") {
  if (!dir || !out || process.platform !== "win32")
    throw Error("Expected a six-camera project and a new report on Windows");
  const manifest = resolve("packages/openfilm/rust/preview/Cargo.toml");
  execFileSync(
    "cargo",
    [
      "test",
      "--locked",
      "--manifest-path",
      manifest,
      "--bin",
      "openfilm-preview",
      "--",
      "--ignored",
      "--exact",
      "decoder::tests::original_p010",
      "--nocapture",
    ],
    {
      stdio: "inherit",
      windowsHide: true,
      timeout: 180000,
      env: {
        ...process.env,
        OPENFILM_SIX_HDR_PROJECT: resolve(dir),
        OPENFILM_P010_RESULTS: resolve(out),
      },
    }
  );
  assert.equal(JSON.parse(readFileSync(out, "utf8")).frames, 180);
  process.exit(0);
}

const root = process.env.OPENFILM_SIX_HDR_PROJECT;
const results = process.env.OPENFILM_P010_RESULTS;
if (!root) throw Error("Missing OPENFILM_SIX_HDR_PROJECT");
const { tracks } = JSON.parse(readFileSync(join(root, "six-hdr.json"), "utf8"));
assert.equal(tracks.length, 6);
assert.equal(new Set(tracks.map((t) => t.digest)).size, 6);

// Leading pictures, clean access points, returns to the same PTS and
// alternating forward/backward jumps across open GOPs.
const targets = [
  0, 1, 2, 3, 4, 5, 6, 14, 23, 25, 31, 32, 33, 37, 52, 63, 64, 72, 101, 120, 8,
  5, 23, 122, 1, 83, 60, 2, 61, 138,
];
const sorted = [...new Set(targets)].sort((a, b) => a - b);
const frameBytes = 3840 * 2160 * 3;
function reference(file) {
  const hashes = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-noautorotate",
      "-hwaccel",
      "none",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vf",
      "select=" + sorted.map((i) => "eq(n\\," + i + ")").join("+"),
      "-fps_mode",
      "passthrough",
      "-pix_fmt",
      "p010le",
      "-f",
      "framehash",
      "-hash",
      "SHA256",
      "pipe:1",
    ],
    { encoding: "utf8", windowsHide: true, timeout: 60000 }
  );
  assert.match(hashes, /^#tb 0: 1\/30\r?$/m);
  const expected = new Map();
  for (const line of hashes.trim().split(/\r?\n/)) {
    if (line.startsWith("#")) continue;
    const fields = line.split(",").map((s) => s.trim());
    const n = Number(fields[2]);
    assert.equal(n, sorted[expected.size]);
    assert.equal(Number(fields[4]), frameBytes);
    expected.set(n, fields[5]);
  }
  assert.equal(expected.size, sorted.length);
  assert.ok(
    new Set(expected.values()).size > 1,
    "Expected different reference pictures"
  );
  return expected;
}
function command(id, count) {
  const header = Buffer.alloc(12);
  header.write("OFP1");
  header.writeUInt32LE(id, 4);
  header.writeUInt32LE(count, 8);
  return header;
}
function request(id, index, goal, source) {
  const config = Buffer.from(index.description, "base64");
  const sizes = Buffer.alloc(8);
  sizes.writeUInt32LE(config.length);
  sizes.writeUInt32LE(goal.seek.length, 4);
  const data = [command(id, 1), sizes, config];
  for (const i of goal.seek) {
    const { pts, offset, size } = index.packets[i];
    const info = Buffer.alloc(12);
    info.writeBigInt64LE(BigInt(pts));
    info.writeUInt32LE(size, 8);
    data.push(info, source.subarray(offset, offset + size));
  }
  return Buffer.concat(data);
}
const pixels = process.stdin[Symbol.asyncIterator]();
async function readback() {
  let n = 0;
  const hash = createHash("sha256");
  while (n < frameBytes) {
    const { value, done } = await pixels.next();
    if (done || value.length + n > frameBytes)
      throw Error("Unexpected P010 readback length");
    hash.update(value);
    n += value.length;
  }
  return hash.digest("hex");
}
let frames = 0;
for (const { src, digest } of tracks) {
  assert.match(src, /^assets\/cam0[1-6]\.mov$/);
  const file = join(root, src);
  const source = readFileSync(file);
  if (createHash("sha256").update(source).digest("hex") !== digest)
    throw Error("Original changed");
  const index = await hevcPreviewIndex(file);
  assert.ok(index && index.width === 3840 && index.height === 2160);
  const expected = reference(file);
  for (const n of targets) {
    const goal = index.packets[index.order[n]];
    assert.equal(goal.pts, Math.round((n * 1e6) / 30));
    if (!process.stdout.write(request(frames + 1, index, goal, source)))
      await once(process.stdout, "drain");
    if ((await readback()) !== expected.get(n))
      throw Error(
        "P010 mismatch at camera " +
          ((1 + frames / targets.length) | 0) +
          ", frame " +
          n
      );
    frames++;
  }
  console.error(
    "Verified camera " +
      frames / targets.length +
      " on " +
      targets.length +
      " native seeks"
  );
}
// cargo test --include-ignored also runs the verifier directly. In that
// case compare all 180 frames but leave no report in the working tree.
if (results) writeFileSync(
  results,
  JSON.stringify(
    {
      frames,
      cameras: tracks.length,
      distinctFramesPerCamera: sorted.length,
      matchingBytes: frames * frameBytes,
      format: "P010",
      differentFrames: 0,
    },
    null,
    2
  ) + "\n",
  { flag: "wx" }
);
process.stdout.end(command(frames + 1, 0x80000000));
