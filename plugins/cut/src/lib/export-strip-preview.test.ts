import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripOrder, stripPreview } from './export-strip-preview.ts';
import { stripCell } from '@openfilm/film/page';

const src = 'assets/一 帧.mp4';
const clip = { src, kind: 'video' as const, startMs: 100, endMs: 600, inMs: 1000 };
const main = { main: true, blocks: [clip] };
const media = '/api/projects/p/media?what=';
const path = '&path=' + encodeURIComponent(src);
const strip = { url: media + 'strip-picture' + path + '&v=4&part=all', cols: 8, rows: 1, w: 90, h: 160,
  times: [990, 1100, 1300, 1500, 1800, 2000] };
const single = media + 'frame' + path + '&ms=1190&w=160&v=4';
function preview({ tracks = [main], version = 4, sheet = strip, urls = [single], missing = false } = {}) {
  return stripPreview('p', tracks, new Map([[src, version]]), new Map([[src, sheet]]),
    new Map(urls.map(url => [url, url])), new Map(missing ? [[src, 'missing']] : []));
}

test('only loaded source shots inside this exact clip and overview cell are candidates', () => {
  const at = preview()!;
  assert.equal(at(200, 100, 300), stripCell(strip, 1));
  assert.equal(at(290, 200, 400), single, 'a closer loaded single wins');
  assert.equal(at(120, 50, 180), undefined, '990 is outside the in point and 1100 is outside the cell');
  assert.equal(at(570, 500, 700), undefined, '1500 is the exclusive out point');
  assert.equal(at(600, 500, 700), undefined);
  assert.equal(at(100, 100, 200), undefined, 'cell end is exclusive');
  assert.equal(at(290, 330, 410), undefined);
});

test('trimmed, fast and reversed clips use source time, including at a cut', () => {
  const fast = { ...clip, speed: 2 };
  const before = { ...clip, startMs: 0, endMs: 100 };
  const at = preview({ tracks: [{ ...main, blocks: [before, fast] }] })!;
  assert.equal(at(500, 450, 550), stripCell(strip, 4));
  const reversed = preview({ tracks: [{ ...main, blocks: [{ ...fast, reverse: true }] }] })!;
  assert.equal(reversed(200, 170, 270), stripCell(strip, 4));
  assert.equal(reversed(100, 90, 120), undefined, 'reverse starts before the upper source edge');
  assert.equal(reversed(450, 410, 470), stripCell(strip, 2));
  const sparse = preview({ tracks: [{ ...main, blocks: [{ ...clip, endMs: 9000 }] }] })!;
  assert.equal(sparse(3000, 0, 9000), undefined, 'an old shot cannot stand for a distant moment');
});

test('a cell spanning a cut never borrows from the other trim of the same file', () => {
  const left = { ...clip, endMs: 300, speed: 0.5 };
  const right = { ...clip, startMs: 300, inMs: 1800, reverse: true };
  const sheet = { ...strip, times: [1090, 1100, 1799, 2000, 2100] };
  const at = preview({ tracks: [{ ...main, blocks: [left, right] }], sheet })!;
  assert.equal(at(299, 220, 500), stripCell(sheet, 0), 'slow clip ends before source 1100');
  assert.equal(at(300, 220, 500), stripCell(sheet, 3), 'first frame of reverse clip is below source 2100');
  assert.equal(at(300, 220, 360), undefined, 'neither adjacent trim nor out-point can fill a narrow cell');
  assert.equal(at(599, 500, 700), undefined, '1799 is past the reverse clip’s last frame');
});

test('hidden, missing, disabled, overlapping and off-track shots cannot fill the export strip', () => {
  assert.equal(preview({ tracks: [{ ...main, hidden: true }] }), undefined);
  assert.equal(preview({ tracks: [{ ...main, main: false }] }), undefined);
  assert.equal(preview({ missing: true }), undefined);
  assert.equal(preview({ tracks: [{ ...main, blocks: [{ ...clip, off: true }] }] }), undefined);
  assert.equal(preview({ tracks: [{ ...main, blocks: [{ ...clip, disabled: true }] }] }), undefined);
  assert.equal(preview({ tracks: [main, main] })!(200, 100, 300), undefined);
});

test('a held shot cannot cross projects, versions or paths and no original file URL is used', () => {
  assert.equal(preview({ version: 5 })!(290, 0, 600), undefined);
  for (const change of [url => url.replace('/p/', '/other/'), url => url.replace('.mp4', '2.mp4')]) {
    const at = preview({ sheet: { ...strip, url: change(strip.url) }, urls: [change(single), src] })!;
    assert.equal(at(290, 0, 600), undefined);
  }
});

test('prioritize empty cells, then refine every preview in order of distance to the cursor', () => {
  const shots = new Map([[200, 'x'], [400, 'y']]);
  assert.deepEqual(stripOrder([100, 200, 300, 400], 205, shots), [300, 100, 200, 400]);
  assert.deepEqual(stripOrder([100, 200, 300, 400], 205, new Map()), [200, 300, 100, 400]);
});
