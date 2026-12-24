// Compare independent 'shots' runs of bench-six-hdr.mjs. These are RGB
// display pixels after browser color management. They cannot validate HDR
// display luminance. Check each run's source PTS and VideoFrame tags too.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const [, , before, after, out] = process.argv;
if (!before || !after || !out)
  throw Error(
    "Expected before-shots.json after-shots.json new-comparison.json"
  );
const runs = [before, after].map((path) =>
  JSON.parse(readFileSync(path, "utf8"))
);
// The extended trace includes two reference promotions, with additional
// approach draws. Compare only matching traces on the same display mode.
const extended = runs[0].shots?.commits === 5;
const times = extended
  ? [1.42, 3.73, 0.39, 14 / 30, 20 / 30]
  : [1.42, 3.73, 0.39];
if (
  runs.some(
    ({ shots: s }) =>
      s?.completed !== (extended ? 10 : 3) ||
      s.commits !== times.length ||
      s.failures?.length ||
      s.missing ||
      s.late ||
      [s.accuracy, s.final].some(
        (m) => m && (m.invalidHdr || m.wrongPts || m.unavailable)
      )
  ) ||
  runs[0].shots.displayHigh !== runs[1].shots.displayHigh ||
  runs[0].deviceScaleFactor !== runs[1].deviceScaleFactor ||
  runs[0].browser !== runs[1].browser
) {
  throw Error("Use two complete screenshot runs made with the same browser");
}

const regions = ["full", "cam01", "cam02", "cam03", "cam04", "cam05", "cam06"];
const graph = [];
for (const [input, key] of ["a", "b"].entries()) {
  graph.push(
    `[${input}:v]format=gbrp,split=7${regions
      .map((r) => "[" + key + r + "]")
      .join("")}`
  );
  for (const [i, name] of regions.entries()) {
    // Exclude the label and the overlapping borders of each tile.
    const tile = i - 1,
      x = (tile % 3) * 1280 + 128,
      y = Math.floor(tile / 3) * 1080 + 128;
    const crop = i === 0 ? "" : `crop=1024:640:${x}:${y},`;
    graph.push(`[${key}${name}]${crop}split[${key}s${name}][${key}p${name}]`);
  }
}
for (const name of regions) {
  graph.push(`[as${name}][bs${name}]ssim@${name},nullsink`);
  graph.push(
    `[ap${name}][bp${name}]psnr@${name}` +
      (name === "full" ? "[out]" : ",nullsink")
  );
}
function digest(path) {
  const png = readFileSync(path);
  if (png.readUInt32BE(16) !== 3840 || png.readUInt32BE(20) !== 2160)
    throw Error("Expected 3840x2160 screenshot");
  return createHash("sha256").update(png).digest("hex");
}
function compare(suffix) {
  const a = before + suffix,
    b = after + suffix;
  const pngIdentical = digest(a) === digest(b);
  const run = spawnSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "info",
      "-i",
      a,
      "-i",
      b,
      "-filter_complex",
      graph.join(";"),
      "-map",
      "[out]",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8", windowsHide: true, timeout: 30000 }
  );
  if (run.error || run.status !== 0) throw run.error ?? Error(run.stderr);
  const scores = {};
  for (const name of regions) {
    const lines = run.stderr.split("\n");
    const s = lines
      .find((l) => l.includes("[ssim@" + name + " "))
      ?.match(/All:([0-9.-]+)/)?.[1];
    const p = lines
      .find((l) => l.includes("[psnr@" + name + " "))
      ?.match(/average:([0-9.]+|inf)/)?.[1];
    if (!s || !p) throw Error("No RGB metrics for " + name);
    scores[name] = { ssim: Number(s), psnr: p === "inf" ? "inf" : Number(p) };
  }
  return { pngIdentical, ...scores };
}
const frames = [];
for (const [i, t] of times.entries()) {
  for (const action of ["scrub", "commit"]) {
    const result = compare("." + action + "-" + i + ".png");
    frames.push({ action, t, ...result });
    console.log(
      action,
      t,
      result.full,
      "worst region SSIM",
      Math.min(...regions.slice(1).map((k) => result[k].ssim))
    );
  }
}
writeFileSync(
  out,
  JSON.stringify(
    { timelineSha: runs.map((r) => r.timelineSha), frames },
    null,
    2
  ) + "\n",
  { flag: "wx" }
);
