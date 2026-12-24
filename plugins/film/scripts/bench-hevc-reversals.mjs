// node plugins/film/scripts/bench-hevc-reversals.mjs LONG_PROJECT
// Use the same local files as bench-six-hdr paged. Measure the six renderer
// index transitions alone, without the much larger cost of hardware decode.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "../lib/host.mjs";
import { seekPage } from "../lib/hevc-preview-playback.mjs";

const root = resolve(process.argv[2]);
const { tracks } = JSON.parse(readFileSync(join(root, "six-hdr.json")));
assert.equal(tracks.length, 6);
const site = await serve(root, { everyPicture: false });
const { signal } = new AbortController();
try {
  const lanes = await Promise.all(tracks.map(async ({ src }) => {
    const url = new URL(src, site.url + "/");
    const path = new URL("__film/hevc-index", site.url + "/");
    path.searchParams.set("of", url.pathname);
    const index = await (await fetch(path)).json();
    assert.ok(index?.paged && index.packets.length >= 4200);
    return { path, src: url.href, index, signal };
  }));
  const times = [];
  for (let i = 0; i < 26; i++) {
    const id = i % 2 ? 4096 : 512;
    const begin = performance.now();
    await Promise.all(lanes.map(lane => seekPage(lane, id, signal)));
    if (i >= 2) times.push(+(performance.now() - begin).toFixed(3));
    for (const lane of lanes) {
      assert.equal(lane.index.packets[id].seek?.at(-1), id);
      assert.equal(lane.index.packets[id === 512 ? 4096 : 512].seek, undefined);
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  console.log(JSON.stringify({ times, medianMs: (sorted[11] + sorted[12]) / 2, p95Ms: sorted[22] }));
} finally {
  await site.close();
}
