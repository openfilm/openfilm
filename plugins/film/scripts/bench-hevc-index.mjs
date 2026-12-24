// Run at each revision against the same folder from make-six-hdr.mjs.
// No rendered frames or proxies. Each set starts with a fresh folder host.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "../lib/host.mjs";

if (!process.argv[2])
  throw Error("Expected a project created by make-six-hdr.mjs");
const root = resolve(process.argv[2]);
const { tracks } = JSON.parse(readFileSync(join(root, "six-hdr.json"), "utf8"));
assert.equal(new Set(tracks.map((t) => t.src)).size, 6);
const reference = new Map();
const metrics = { cold: [], repeat: [], concurrent: [] };
const median = (rows) =>
  +rows.toSorted((a, b) => a - b)[Math.floor(rows.length / 2)].toFixed(2);
for (let round = 0; round < 5; round++) {
  for (const repeat of [false, true]) {
    const server = await serve(root);
    try {
      const urls = tracks.map(
        (t) =>
          new URL(
            "/__film/hevc-index?" + new URLSearchParams({ of: "/" + t.src }),
            server.url
          )
      );
      async function sample(keys, name) {
        const start = performance.now();
        const results = await Promise.all(
          keys.map(async (i) => {
            const res = await fetch(urls[i], { cache: "no-store" });
            assert.equal(res.status, 200);
            return res.text();
          })
        );
        metrics[name].push(+(performance.now() - start).toFixed(2));
        for (const [j, text] of results.entries()) {
          const i = keys[j];
          if (!reference.has(i)) {
            const data = JSON.parse(text);
            assert.ok(
              data?.selective && data.order.length === tracks[i].pts.length
            );
            assert.deepEqual(
              data.order.map((k) => data.packets[k].pts),
              tracks[i].pts
            );
            reference.set(i, text);
          }
          assert.equal(
            text === reference.get(i),
            true,
            "Index changed across opens"
          );
        }
      }
      if (repeat) {
        await sample(Array(6).fill(round), "concurrent");
      } else {
        const keys = tracks.map((_, i) => i);
        await sample(keys, "cold");
        for (let i = 0; i < 5; i++) await sample(keys, "repeat");
      }
    } finally {
      await server.close();
    }
  }
}
console.log(
  JSON.stringify({
    unit: "ms",
    median: Object.fromEntries(
      Object.entries(metrics).map(([k, v]) => [k, median(v)])
    ),
    metrics,
  })
);
