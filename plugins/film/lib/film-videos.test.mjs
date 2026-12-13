import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmVideoParts, mediaOnlyTimeline, pageCutFrames } from './film-videos.mjs';

const root = join(tmpdir(), 'selection-project');
const source = join(root, 'source.mov');
const ordinary = '<video src="source.mov#t=30,46" at="120"></video>';

function played(timeline, renderRanges) {
  return filmVideoParts(root, 'film.html', {
    timeline: '<section>' + timeline + '</section>',
    renderRanges,
  }).get(source);
}

test('the range proxy planner keeps just the played part of an ordinary forward clip', () => {
  assert.deepEqual(played(ordinary, [[118, 123]]), [[30, 33]]);
  assert.deepEqual(played(ordinary, [[123, 124], [135, 140]]), [[33, 34], [45, 46]]);
  assert.equal(played(ordinary, [[136, 140]]), undefined);
});

test('full exports keep the authored source span', () => {
  assert.deepEqual(played(ordinary), [[30, 46]]);
  assert.deepEqual(played(ordinary, []), [[30, 46]]);
  assert.deepEqual(played(ordinary.replace('<video', '<video speed="2"')), [[30, 46]]);
  assert.deepEqual(played(ordinary.replace('<video', '<video reverse')), [[30, 46]]);
});

test('full renders keep an untrimmed source and range renders accumulate its uses', () => {
  const open = '<video src="source.mov" at="200"></video>';
  assert.equal(played(ordinary + open), null);
  assert.deepEqual(played(ordinary + open, [[118, 123], [200, 203]]),
    process.platform === 'darwin' ? [[30, 33], [0, 3]] : null);
  const later = '<video src="source.mov#t=70,90" at="200"></video>';
  assert.deepEqual(played(ordinary + later, [[118, 123], [202, 204]]), [[30, 33], [72, 74]]);
});

test('Mac selection maps slow, fast, reverse and disjoint cuts from timeline time into source time', { skip: process.platform !== 'darwin' }, () => {
  const clip = (attrs) => ordinary.replace('<video', '<video ' + attrs);
  assert.deepEqual(played(clip('speed="2"'), [[121, 123], [125, 131]]), [[32, 36], [40, 46]]);
  assert.deepEqual(played(clip('speed="0.5"'), [[118, 124]]), [[30, 32]]);
  const result = played(clip('reverse speed="2"'), [[121, 123], [127, 129]]);
  assert.deepEqual(result, [[40 - 0.0021, 44 - 0.0021], [30, 32 - 0.0021]]);
});

test('non-Mac selection keeps the full speed and reverse spans', { skip: process.platform === 'darwin' }, () => {
  assert.deepEqual(played(ordinary.replace('<video', '<video speed="2"'), [[118, 123]]), [[30, 46]]);
  assert.deepEqual(played(ordinary.replace('<video', '<video reverse'), [[118, 123]]), [[30, 46]]);
});

test('Mac selection preserves reverse last frame and source uses at adjacent rate changes', { skip: process.platform !== 'darwin' }, () => {
  const mixed = '<video src="source.mov#t=2,12" at="0" speed="2"></video>'
    + '<video src="source.mov#t=450,455" at="5" speed="0.5" reverse></video>';
  assert.deepEqual(played(mixed, [[4, 6], [14, 20]]), [[10, 12], [454.5 - 0.0021, 455 - 0.0021], [450, 450.5 - 0.0021]]);
  assert.deepEqual(played(mixed, [[5, 6], [5, 6]]), [[454.5 - 0.0021, 455 - 0.0021], [454.5 - 0.0021, 455 - 0.0021]]);
  assert.equal(played(mixed, [[15, 18]]), undefined);
  assert.deepEqual(played(mixed, []), [[2, 12], [450, 455]]);
  assert.equal(played(mixed + '<video reverse src="source.mov" at="15"></video>', [[4, 16]]), null);
});

test('Mac forward selections limit untrimmed files and open-ended in points without bounding full exports', { skip: process.platform !== 'darwin' }, () => {
  const video = '<video src="source.mov" at="3"></video>';
  assert.deepEqual(played(video, [[1, 6], [10, 15]]), [[0, 3], [7, 12]]);
  const trimmed = video.replace('source.mov', 'source.mov#t=5');
  assert.deepEqual(played(trimmed, [[1, 6], [10, 15]]), [[5, 8], [12, 17]]);
  for (const timeline of [video, trimmed]) {
    assert.equal(played(timeline, []), null);
    assert.equal(played(timeline, [[5, Infinity]]), null);
    assert.equal(played(timeline.replace('<video', '<video reverse'), [[5, 6]]), null);
    assert.equal(played(timeline.replace('<video', '<video speed="2"'), [[5, 6]]), null);
  }
});

test('only immutable media timelines can skip the copy reserved for page video requests', () => {
  const film = '<meta name="viewport" content="width=640,height=360"><section>' + ordinary + '</section>';
  assert.equal(mediaOnlyTimeline(film), true);
  assert.equal(mediaOnlyTimeline(film + '<section><iframe src="extra.html#t=0,12"></iframe></section>'), false);
  assert.equal(mediaOnlyTimeline(undefined), false);
  assert.equal(mediaOnlyTimeline('invalid'), false);
});

test('a page spanning a hard cut can restart prediction, only at authored picture boundaries', () => {
  const page = '<section><iframe src="card.html#t=0,2"></iframe></section>';
  const pair = '<section><video src="a.mov#t=1,1.25"></video><video src="b.mov#t=0,1" at="0.25"></video></section>';
  const cuts = text => pageCutFrames(root, 'film.html', text, 24);
  assert.deepEqual(cuts(page + pair), [6]);
  assert.deepEqual(cuts(pair), []);
  assert.deepEqual(cuts(page.replace('#t=0,2', '#t=0,0.25') + pair), []);
  assert.deepEqual(cuts(page + pair.replace('at="0.25"', 'at="0.26"')), []);
  assert.deepEqual(cuts(page + pair.replace('at="0.25"', 'at="0.2"')), []);
  assert.deepEqual(cuts(page + pair.replace('1.25', '1.249').replace('0.25', '0.249')), []);
  assert.deepEqual(cuts(page + pair + pair), [6]);
  assert.deepEqual(cuts(page + pair + pair.replace('1.25', '1.5').replace('0.25', '0.5')), [6]);
});

test('first use follows the timeline rather than track order, even for an untrimmed file', () => {
  const firstUse = new Map();
  const timeline = '<section><video src="source.mov" at="9"></video></section>' +
    '<section><video src="source.mov#t=3,4" at="0.55"></video>' +
    '<video src="other.mp4#t=0,1" at="15"></video></section>';
  const parts = filmVideoParts(root, 'film.html', { timeline, firstUse, renderRanges: [] });
  assert.equal(parts.get(source), null);
  assert.equal(firstUse.get(source), 0.55);
  assert.equal(firstUse.get(join(root, 'other.mp4')), 15);
});
