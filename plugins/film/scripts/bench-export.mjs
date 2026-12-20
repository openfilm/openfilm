// Run once per revision, using a local copy of the project and a fresh output directory.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readFilmFile } from '../lib/film-doc.mjs';
import { render } from '../lib/render.mjs';

if (!process.argv[2]) throw new Error('Expected a local project copy');
const project = resolve(process.argv[2]);
const { doc } = readFilmFile(readFileSync(join(project, 'film.html'), 'utf8'));
if (!doc) throw new Error('Invalid film.html');
const scale = Number(process.argv[3] ?? 1);
if (![1, 2].includes(scale)) throw new Error('Expected a scale of 1 or 2');
const dir = mkdtempSync(join(tmpdir(), 'openfilm-export-'));
console.log('Outputs:', dir);
const samples = [];
for (let i = 0; i < 4; i++) {
  const phases = [];
  const out = join(dir, i ? 'run-' + i + '.mp4' : 'warmup.mp4');
  const start = performance.now();
  const at = () => Math.round(performance.now() - start);
  const result = await render([project], { out, scale, fps: 30, onPhase: (name) => phases.push([name, at()]) });
  const { encoder, composed, drawing, gpu } = result;
  const sample = { ms: at(), encoder, composed, drawing, renderer: gpu?.renderer, phases };
  console.log(i ? 'run ' + i : 'warmup', JSON.stringify(sample));
  samples.push(sample);
  writeFileSync(join(dir, 'measurements.json'), JSON.stringify({ stage: doc.stage, scale, tracks: doc.tracks.length, samples }, null, 2));
}
console.log('Warm median (ms)', samples.slice(1).map((s) => s.ms).sort((a, b) => a - b)[1]);
