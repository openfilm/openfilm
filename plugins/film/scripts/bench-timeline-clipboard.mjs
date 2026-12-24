// node plugins/film/scripts/bench-timeline-clipboard.mjs [baseline checkout]
// Measure clipboard construction, revalidation and placement planning only.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Load both editor builds with Node's TypeScript loader. The editor's
// bundler project owns these sources separately from the server scripts.
const editor = new URL("../src/lib/", import.meta.url);
const load = (directory) => import(new URL("timeline-clipboard.ts", directory).href);
const current = await load(editor);
const { editModelOf } = await import(new URL("timeline-edit.ts", editor).href);
const previous = process.argv[2] && await load(
  pathToFileURL(resolve(process.argv[2], "plugins/film/src/lib") + "/")
);
const rows = Array.from({ length: 10 }, (_, docIndex) => ({
  docIndex, lane: "doc-" + docIndex,
  blocks: Array.from({ length: 500 }, (_, i) => {
    const clipId = docIndex + "-" + i;
    return {
      clipId, id: "b-" + clipId, src: clipId + ".mp4", loc: `film.html#${docIndex}.${i}`,
      startMs: i * 200, endMs: i * 200 + 100,
      anchor: { move: "at", resize: "end", trimFrom: 0, parentStartMs: 0 },
      sourceDurMs: 60000,
    };
  }),
}));
const model = editModelOf(rows);
const items = rows.flatMap((r) => r.blocks).reverse();
const time = (f) => {
  const start = performance.now();
  const value = f();
  return [value, +(performance.now() - start).toFixed(3)];
};
function run(lib) {
  const [copied, copy] = time(() => lib.clipboardItemsOf(items, rows));
  const sourceTracks = lib.clipboardTracksOf(rows);
  const [checked, refresh] = time(() => lib.clipboardNow(copied, rows));
  const [ops, plan] = time(() =>
    lib.pasteEdit(checked.items, rows, model, 120000, null, { mode: "place", sourceTracks })
  );
  assert.equal(checked.missing, 0);
  assert.equal(ops.length, items.length);
  return { result: { copied, checked, ops }, ms: { copy, refresh, plan } };
}
const expected = run(previous || current).result;
assert.deepEqual(run(current).result, expected);
const results = { current: [], ...(previous && { previous: [] }) };
for (let i = 0; i < 7; i++) {
  const builds = Object.keys(results);
  if (i % 2 === 0) builds.reverse();
  for (const build of builds) {
    const { result, ms } = run(build === "current" ? current : previous);
    assert.deepEqual(result, expected);
    results[build].push(ms);
  }
}
console.log(JSON.stringify(results));
