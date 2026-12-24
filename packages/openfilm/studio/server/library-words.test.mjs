// @ts-check
/* What is known of one of one's own files beside what it says itself (library-words.mjs `aboutFile`): what its picture
   shows, its colors, what is said in it, how it was made. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'of-about-'));
for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR', 'LIBRARY_CACHE']) process.env[`OPENFILM_${name}`] = join(home, name.toLowerCase());
const { aboutFile, librarySays } = await import('./library-words.mjs');
const { catalogListing } = await import('./asset-library.mjs');
const { libraryFacts } = await import('./library-facts.mjs');
const { noteMade } = await import('./media-made.mjs');
const { createProject } = await import('./projects.mjs');
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const saved = join(home, 'saved');

test('of a recording what is said in it, line by line; of a picture what it shows and its colors; of one a model made its words', { skip, timeout: 60_000 }, async () => {
  mkdirSync(join(saved, 'Talk'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=6', join(saved, 'Talk', 'owner.m4a')]);
  writeFileSync(join(saved, 'Talk', 'owner.vtt'), 'WEBVTT\n\n00:00.500 --> 00:02.000\nWe opened in May.\n\n00:02.500 --> 00:05.000\nThe first cup was free.\n');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2a62c8:size=320x240', '-frames:v', '1', '-update', '1', join(saved, 'Talk', 'sea.png')]);
  const { path: root } = await createProject('Film');
  mkdirSync(join(root, 'assets', 'image'), { recursive: true });
  copyFileSync(join(saved, 'Talk', 'sea.png'), join(root, 'assets', 'image', 'sea.png'));
  await noteMade(root, { verb: 'image', args: { prompt: 'a calm sea at noon' }, paths: [], via: 'fal', by: 'fal.ai', model: 'flux-2', files: ['assets/image/sea.png'], now: 1000 });
  const files = (await catalogListing('saved', 'all')).files;
  await libraryFacts(files, 10_000);
  const sea = files.find((file) => file.path === 'saved/Talk/sea.png');
  writeFileSync(join(saved, '.openfilm-seen.json'), JSON.stringify({ version: 1, files: { [String(sea?.path)]: { s: sea?.size, m: sea?.mtime, is: { ocean: 88, blue_sky: 61 } } } }));

  const talk = await aboutFile('saved/Talk/owner.m4a', 'en');
  assert.deepEqual(talk.lines, [{ at: 500, until: 2000, text: 'We opened in May.' }, { at: 2500, until: 5000, text: 'The first cup was free.' }]);
  assert.deepEqual([talk.shows, talk.made, talk.how], [[], [], null]);
  assert.deepEqual((await librarySays('first cup', 'en')).said.map(({ path, at }) => [path, at]), [['saved/Talk/owner.m4a', 2500]]);

  const picture = await aboutFile('saved/Talk/sea.png', 'zh-CN');
  assert.equal(picture.shows[0]?.id, 'ocean');
  assert.deepEqual(picture.made.map(([, , tone]) => tone), ['blue']);
  assert.deepEqual(picture.how, { words: 'a calm sea at noon', by: 'fal.ai', model: 'flux-2' });
  assert.deepEqual(picture.lines, []);
  assert.deepEqual(await aboutFile('saved/Talk/nowhere.png', 'en'), { shows: [], left: false, made: [], lines: [], how: null });
});
