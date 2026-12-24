// Build a disposable, deterministic timeline from original, local camera
// files. The only generated image is the transparent title/label overlay.
import { execFileSync } from "node:child_process";
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { sourceDigest } from "./six-hdr-digest.mjs";
import {
  constants,
  copyFileSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const [, , assets, out] = process.argv;
if (!assets || !out)
  throw Error("Expected an original MOV directory and a new project directory");
// The original drag trace loops a short cut. The paged test needs the
// source clock itself to advance past the 4096-sample native request cap.
const duration = process.argv.includes("--long") ? 140 : 4.6;
function probe(file) {
  const entries =
    "stream=width,height,codec_name,codec_tag_string,pix_fmt,profile,color_range,color_space,color_transfer,color_primaries,start_pts,duration,avg_frame_rate:stream_side_data=rotation:packet=pts_time";
  const { streams, packets } = parseFfprobeJson(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        entries,
        "-of",
        "json",
        "-i",
        file,
      ],
      { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
    )
  );
  const s = streams[0];
  if (
    !s ||
    s.width !== 3840 ||
    s.height !== 2160 ||
    s.codec_name !== "hevc" ||
    s.profile !== "Main 10" ||
    s.codec_tag_string !== "hvc1" ||
    s.pix_fmt !== "yuv420p10le" ||
    s.color_range !== "tv" ||
    s.color_primaries !== "bt2020" ||
    s.color_transfer !== "arib-std-b67" ||
    s.color_space !== "bt2020nc" ||
    s.start_pts !== 0 ||
    s.avg_frame_rate !== "30/1" ||
    !(Number(s.duration) >= duration) ||
    !s.side_data_list?.some((d) => d.rotation === -90)
  )
    return;
  const pts = packets
    .map((p) => Math.round(Number(p.pts_time) * 1e6))
    .sort((a, b) => a - b);
  if (
    !pts.length ||
    pts[0] !== 0 ||
    pts.some((t, i) => !Number.isSafeInteger(t) || (i && t <= pts[i - 1]))
  )
    return;
  return { file, seconds: Number(s.duration), pts };
}
const candidates = readdirSync(assets)
  .filter((name) => /\.mov$/i.test(name))
  .sort()
  .map((name) => probe(join(assets, name)))
  .filter(Boolean)
  .sort((a, b) => b.seconds - a.seconds);
const sources = [];
for (const item of candidates) {
  const digest = await sourceDigest(item.file);
  if (!sources.some((s) => s.digest === digest))
    sources.push({ ...item, digest });
  if (sources.length === 6) break;
}
if (sources.length !== 6)
  throw Error(
    `Need six distinct portrait-oriented 4K HLG Main 10 MOVs at 30 fps, each at least ${duration} seconds long`
  );
mkdirSync(out);
mkdirSync(join(out, "assets"));
const manifest = { duration, tracks: [] },
  labels = [],
  tracks = [];
for (const [i, { file, seconds, pts, digest }] of sources.entries()) {
  const n = "0" + (i + 1),
    id = "cam" + n,
    src = "assets/" + id + ".mov";
  copyFileSync(file, join(out, src), constants.COPYFILE_EXCL);
  if ((await sourceDigest(join(out, src))) !== digest) throw Error("Copy changed " + id);
  manifest.tracks.push({ id, src, seconds, pts, digest });
  const x = (i % 3) * 1280,
    y = i < 3 ? 0 : 1080;
  tracks.push(
    `<section><video id="${id}" src="${src}#t=0,${duration}" muted style="left:${
      x - 96
    }px;top:${y - 64}px;width:1472px;height:1208px"></video></section>`
  );
  labels.push(
    `<g transform="translate(${x + 134} ${
      y + 832
    })"><rect width="274" height="84" rx="8" fill="#091420" opacity=".85"/><rect width="10" height="84" fill="#9df4d2"/><text x="38" y="60" fill="#fff" font-family="Arial" font-weight="bold" font-size="52">CAM ${n}</text></g>`
  );
}
writeFileSync(
  join(out, "labels.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" width="3840" height="2160" viewBox="0 0 3840 2160">${labels.join(
    "\n"
  )}</svg>\n`
);
writeFileSync(
  join(out, "film.html"),
  `<!doctype html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=3840, height=2160">
<style>
  video { object-fit:cover; object-position:50% 17%; }
  #cam01 { filter:brightness(1.02) contrast(1.06) saturate(1.13); clip-path:polygon(0 0,100% 0,91% 100%,0 100%); }
  #cam02 { filter:hue-rotate(-8deg) saturate(1.2) contrast(1.05); mask-image:linear-gradient(90deg,transparent,#000 11%,#000 89%,transparent); }
  #cam03 { filter:sepia(.13) saturate(1.08) contrast(1.05); clip-path:ellipse(67% 75% at 50% 40%); }
  #cam04 { filter:brightness(.95) contrast(1.09) saturate(.88); mix-blend-mode:screen; }
  #cam05 { filter:contrast(1.08) brightness(1.05) hue-rotate(6deg); mask-image:radial-gradient(ellipse at center,#000 61%,transparent 98%); }
  #cam06 { filter:grayscale(.32) contrast(1.1) brightness(1.05); }
</style>
</head><body>
<section><img id="labels" src="labels.svg#t=0,${duration}" style="left:0px;top:0px;width:3840px;height:2160px"></section>
${tracks.join("\n")}
</body></html>
`
);
writeFileSync(
  join(out, "six-hdr.json"),
  JSON.stringify(manifest, null, 2) + "\n"
);
console.log(
  "Six original HEVC Main 10 HLG files",
  sources.map((s) => s.seconds)
);
