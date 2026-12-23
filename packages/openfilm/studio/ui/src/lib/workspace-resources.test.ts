import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatClipDuration, mediaListingOf, mediaNameMatches, renameChangesKind, renamedPath, safeName, srcHitsAsset, usesStudioPoster, warmProjectMedia, type MediaSources } from './workspace-resources.ts';

test('skipping preview defers waveform warm-up, including the next file of a running scan', async (t) => {
  const files = ['assets/a.wav', 'assets/b.wav'].map((path) => ({ path, kind: 'audio', size: 1, mtime: 1 }));
  const listing = mediaListingOf({ files, folders: [], pages: [] });
  const sources: MediaSources = { file: (f) => f.path, wave: (f) => f.path };
  const requested: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requested.push(url);
    return Response.json({ peaks: [0.2] });
  });
  let paused = true;
  const warm = () => warmProjectMedia('recovering', listing, sources, () => paused);
  warm();
  await new Promise(setImmediate);
  assert.deepEqual(requested, []);
  paused = false;
  warm();
  paused = true;
  await new Promise(setImmediate);
  assert.deepEqual(requested, ['assets/a.wav']);
  paused = false;
  warm();
  await new Promise(setImmediate);
  assert.deepEqual(requested, ['assets/a.wav', 'assets/b.wav']);
});

test('names keep spaces and every script; only what file systems refuse goes (the server’s rule, files.mjs)', () => {
  assert.equal(safeName('镜头 01.mp4'), '镜头 01.mp4');
  assert.equal(safeName('Logos & Ünïcode'), 'Logos & Ünïcode');
  assert.equal(safeName('  a: b / c?.png '), 'a b c .png');
  assert.equal(safeName('.hidden'), 'hidden');
  assert.equal(safeName(' ... '), '');
});

test('a long name is not cut in the middle of a character', () => {
  const split = `${'a'.repeat(115)}😀${'b'.repeat(80)}.mp4`;
  const cut = safeName(split);
  assert.ok(cut.length <= 120);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(cut), 'no half a character');
  assert.equal(cut, `${'a'.repeat(115)}.mp4`);
  assert.equal(safeName(`${'x'.repeat(200)}.mp4`), `${'x'.repeat(116)}.mp4`);
});

test('a rename lands beside the old name and keeps the extension when none is typed', () => {
  assert.equal(renamedPath('assets/镜头01.mp4', '镜头 01', false), 'assets/镜头 01.mp4');
  assert.equal(renamedPath('assets/a.mp4', 'b.mov', false), 'assets/b.mov');
  assert.equal(renamedPath('assets/Logos', 'Logos & Ünïcode', true), 'assets/Logos & Ünïcode');
  assert.equal(renamedPath('assets/a.mp4', 'a', false), null);
  assert.equal(renamedPath('assets/a.mp4', '  ', false), null);
});

test('one duration format for every length', () => {
  assert.equal(formatClipDuration(5_000), '0:05');
  assert.equal(formatClipDuration(20_000), '0:20');
  assert.equal(formatClipDuration(85_400), '1:25');
  assert.equal(formatClipDuration(3_723_000), '1:02:03');
  assert.equal(formatClipDuration(300), '0:01');
  assert.equal(formatClipDuration(0), '');
});

test('a rename that would change what a file is, by its ending, is caught ahead of the server', () => {
  assert.equal(renameChangesKind('assets/red.png', 'assets/red.mp3'), true);
  assert.equal(renameChangesKind('assets/a.mp4', 'assets/a.wav'), true);
  assert.equal(renameChangesKind('assets/notes.txt', 'assets/notes.png'), true);
  assert.equal(renameChangesKind('assets/red.jpeg', 'assets/red.jpg'), false);
  assert.equal(renameChangesKind('assets/a.MP4', 'assets/clips/b.mov'), false);
});

test('the media search ignores case and runs of spaces', () => {
  assert.equal(mediaNameMatches('long  tone.mp3', 'long tone'), true);
  assert.equal(mediaNameMatches('long tone.mp3', 'LONG  tone'), true);
  assert.equal(mediaNameMatches('long tone.mp3', ' tone '), true);
  assert.equal(mediaNameMatches('longtone.mp3', 'long tone'), false);
  assert.equal(mediaNameMatches('anything', '   '), true);
});

test('a page put in a folder of the media pane is a page still, named as pages are; another file is "other"', () => {
  const listing = mediaListingOf({
    files: [
      { path: 'assets/test/02-cards.html', kind: 'page', size: 1100, mtime: 1 },
      { path: 'assets/test/brief.pdf', kind: 'other', size: 9, mtime: 1 },
    ],
    folders: ['assets/test'],
    pages: [],
  });
  assert.deepEqual(listing.files.map((f) => [f.name, f.kind, f.dir]), [['02-cards', 'mg', 'test'], ['brief.pdf', 'other', 'test']]);
});

test('links to media kept elsewhere ride on their files and folders', () => {
  const listing = mediaListingOf({
    files: [{ path: 'assets/nas/take.mp4', kind: 'video', size: 9, mtime: 1 }, { path: 'assets/off.png', kind: 'image', size: 0, mtime: 1 }],
    folders: ['assets/nas'],
    pages: [],
    links: { 'assets/nas': { to: '/Volumes/NAS/shoot' }, 'assets/off.png': { to: '/Volumes/NAS/off.png', missing: true } },
  });
  assert.deepEqual(listing.linkedDirs, { nas: { to: '/Volumes/NAS/shoot' } });
  assert.deepEqual(listing.files.map((f) => f.link ?? null), [{ to: '/Volumes/NAS/shoot/take.mp4' }, { to: '/Volumes/NAS/off.png', missing: true }]);
});

test('last-seen descendants inherit the disconnected directory status and original location', () => {
  const listing = mediaListingOf({
    files: [{ path: 'saved/Camera/Day 1/frame.png', kind: 'image', size: 90, mtime: 1 }],
    folders: ['saved/Camera', 'saved/Camera/Day 1'], pages: [],
    links: { 'saved/Camera': { to: '/Volumes/Footage/Camera', missing: true } },
  }, undefined, undefined, 'saved');
  assert.deepEqual(listing.files[0]?.link, { to: '/Volumes/Footage/Camera/Day 1/frame.png', missing: true });
});

test('a clip with a fragment in its src still hits its file', () => {
  assert.equal(srcHitsAsset('scenes/intro.html#t=0,3', 'assets/scenes/intro.html'), true);
  assert.equal(srcHitsAsset('scenes/intro.html', 'assets/scenes/intro.html'), true);
  assert.equal(srcHitsAsset('scenes/other.html#t=0,3', 'assets/scenes/intro.html'), false);
});

test('a timeline lists its project\'s media and other files from its project\'s folders', () => {
  const raw = {
    assets: '../../assets',
    files: [{ path: '../../assets/data/a.mp4', kind: 'video', size: 1, mtime: 1 }],
    folders: ['../../assets/data'],
    pages: [],
    others: [{ path: '../../README.md', kind: 'other', size: 2, mtime: 2 }, { path: '../../output/x.png', kind: 'image', size: 3, mtime: 3 }],
    otherFolders: ['../../output'],
  };
  const listing = mediaListingOf(raw, undefined, undefined, raw.assets);
  assert.deepEqual(listing.dirs, ['data']);
  assert.deepEqual(listing.files.map((f) => [f.path, f.dir]), [['../../assets/data/a.mp4', 'data']]);
  assert.deepEqual(listing.others?.map((f) => [f.path, f.name, f.dir, f.kind]), [['../../README.md', 'README.md', '', 'other'], ['../../output/x.png', 'x.png', 'output', 'image']]);
  assert.deepEqual(listing.otherDirs, ['output']);
});

test('a video and a Mac HEIC photo take the Studio poster; another picture shows itself', () => {
  const file = (kind, path) => ({ path, name: path, dir: '', size: 9, kind, mtimeMs: 1 });
  assert.equal(usesStudioPoster(file('video', 'assets/a.mp4')), true);
  assert.equal(usesStudioPoster(file('image', 'assets/a.png')), false);
  assert.equal(usesStudioPoster(file('image', 'assets/IMG_0001.HEIC')), process.platform === 'darwin');
});
