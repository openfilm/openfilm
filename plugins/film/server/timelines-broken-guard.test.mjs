import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { copyTimeline } from './timeline-copy.mjs';
import { createTimeline, makeMainTimeline, publishTimeline } from './timelines.mjs';

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const film = (src, sub = '') => filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c1', src, time: [0, 4] }] }] });
const GOOD_MAIN = film('assets/a.mp4');
const GOOD_SUB = film('../../assets/a.mp4');
const BROKEN = '<!doctype html>\n<html><body>\n<section>\n<clip src="../../assets/a.mp4"></clip>\n</section>\n</body></html>';

function project(t, { mainText = GOOD_MAIN, subText = GOOD_SUB } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-tl-guard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'timelines/T'), { recursive: true });
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'film.html'), mainText);
  writeFileSync(join(dir, 'timelines/T/film.html'), subText);
  return dir;
}

test('createTimeline refuses a broken source with 422 and leaves no folder or index entry behind', async (t) => {
  const root = project(t, { mainText: BROKEN });
  const before = readdirSync(join(root, 'timelines'));
  await assert.rejects(createTimeline(root, { name: 'CopyOfBadMain', from: '' }), (e) => e.status === 422 && /cannot be read/.test(e.message));
  assert.deepEqual(readdirSync(join(root, 'timelines')), before, 'no partial folder created');
  assert.equal(existsSync(join(root, '.openfilm/timelines.json')), false, 'index untouched');
});

test('a blank timeline made while main film.html is broken uses a clean head and still parses', async (t) => {
  const root = project(t, { mainText: BROKEN });
  const made = await createTimeline(root, { name: 'FreshBlank' });
  const text = readFileSync(join(root, made, 'film.html'), 'utf8');
  assert.ok(!text.includes('<clip'), 'broken markup not carried into the blank head');
  assert.ok(readFilmFile(text).doc, 'new blank timeline parses');
});

test('makeMainTimeline refuses when either film is broken and changes neither bytes nor state on disk', async (t) => {
  const root = project(t, { mainText: BROKEN });
  const settings = '{"fps":60}';
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  writeFileSync(join(root, '.openfilm/settings.json'), settings);
  const m0 = sha(join(root, 'film.html'));
  const s0 = sha(join(root, 'timelines/T/film.html'));
  await assert.rejects(makeMainTimeline(root, 'timelines/T'), (e) => e.status === 422);
  assert.equal(sha(join(root, 'film.html')), m0);
  assert.equal(sha(join(root, 'timelines/T/film.html')), s0);
  assert.equal(readFileSync(join(root, '.openfilm/settings.json'), 'utf8'), settings);

  // Healthy films still swap and keep paths pointing at the same media.
  writeFileSync(join(root, 'film.html'), GOOD_MAIN);
  await makeMainTimeline(root, 'timelines/T');
  assert.ok(readFilmFile(readFileSync(join(root, 'film.html'), 'utf8')).doc);
  assert.ok(readFilmFile(readFileSync(join(root, 'timelines/T/film.html'), 'utf8')).doc);
});

test('publishTimeline and copyTimeline refuse a broken source film instead of making a broken tab', async (t) => {
  const source = project(t, { mainText: BROKEN });
  const target = project(t);
  await assert.rejects(copyTimeline(target, source, '', 'ImportedBad'), (e) => e.status === 422);
  assert.deepEqual(readdirSync(join(target, 'timelines')), ['T'], 'no imported folder or staged leftovers kept');

  const staged = join(target, '.openfilm/stage-test');
  mkdirSync(staged, { recursive: true });
  await assert.rejects(publishTimeline(target, 'DirectBad', staged, BROKEN), (e) => e.status === 422);
  assert.deepEqual(readdirSync(join(target, 'timelines')), ['T']);
});
