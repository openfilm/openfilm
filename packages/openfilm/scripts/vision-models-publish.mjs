#!/usr/bin/env node
// @ts-check
/**
 * The models of film effects (src/vision-models.mjs), ready to upload: each from its publisher, checked against its
 * pinned size and sha256, laid out as OpenFilm's host serves them (src/vision-assets.mjs visionModelUrls).
 *
 *   node scripts/vision-models-publish.mjs <folder>     writes <folder>/models/vision/<sha256>/<name>
 *
 * What is there already is checked, not fetched again. Uploading the folder's `models/` to the host's `library/` is the
 * hosting's own step; upload a new model before the version that asks for it is out, and leave the ones of earlier
 * versions there.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { downloadModel } from '../src/model-download.mjs';
import { VISION_MODELS } from '../src/vision-models.mjs';

const folder = process.argv[2];
if (!folder) { console.error('node scripts/vision-models-publish.mjs <folder>'); process.exit(1); }
const sum = async (/** @type {string} */ file) => { const hash = createHash('sha256'); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest('hex'); };
const results = await Promise.allSettled(Object.entries(VISION_MODELS).map(async ([name, { url, bytes, sha256 }]) => {
  const to = join(folder, 'models', 'vision', sha256, name);
  if (existsSync(to) && await sum(to) === sha256) { console.log(`here  ${name}`); return; }
  await downloadModel({ urls: [url], to, bytes, sha256 });
  console.log(`came  ${name}  ${(bytes / 1e6).toFixed(1)} MB`);
}));
for (const r of results) if (r.status === 'rejected') { console.error(r.reason.message); process.exitCode = 1; }
