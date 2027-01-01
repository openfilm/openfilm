import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptMedia, addedFiles, allowedMedia, copyBatches, droppedMedia, mediaFormats, mediaProblem, relativePath, sectionOf } from './library/media-pack-files.ts';
import { packDraftScope, packDraftSource } from './library/media-pack-edits.ts';

const file = (relative: string, modified = 1) => Object.assign(
  new File(['test'], relative.split('/').at(-1)!, { lastModified: modified }),
  { webkitRelativePath: relative.includes('/') ? relative : '' },
);

test('media picker accepts the boundaries for each format and rejects empty or unrecognised files', () => {
  const formats = ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'mov', 'webm', 'm4a', 'mp3', 'wav'];
  assert.deepEqual(acceptMedia.split(',').sort(), formats.map(ext => '.' + ext).sort());
  for (const { mb, ext } of mediaFormats) for (const suffix of ext) {
    const name = '文件.' + suffix.toUpperCase();
    const size = mb * 1024 * 1024;
    assert.equal(allowedMedia({ name, size }), true);
    assert.equal(allowedMedia({ name, size: size + 1 }), false);
    assert.equal(allowedMedia({ name, size: 0 }), false);
  }
  for (const name of ['jpg', '.jpg', 'image.jpg.zip', 'a.gif', 'doc.pdf']) assert.equal(allowedMedia(file(name)), false);
});

test('one subfolder is a section, hidden or deep paths are reported and repeated picks are not copied twice', () => {
  const paths = ['City/photo.jpg', 'City/Street/clip.mov', 'City/Street/Extra/rain.wav', 'City/.trash/save.png', 'City/notes.txt', '.draft.jpg'];
  const { files, skipped } = addedFiles([file(paths[0]!)], paths.map(name => file(name)));
  assert.deepEqual(files.map(sectionOf), ['', 'Street']);
  assert.deepEqual(skipped.map(it => it.path), paths.slice(2));
  assert.deepEqual(skipped.map(it => it.reason), ['folderDepth', 'hidden', 'format', 'hidden']);
  assert.equal(sectionOf(file('City/' + 'x'.repeat(41) + '/clip.mov')), null);
});

const directory = (name: string, ...children: unknown[]) => ({
  name, isDirectory: true, createReader: () => ({ readEntries: (done: (batch: unknown[]) => void) => done(children.splice(0, 1)) }),
});
const folderDrop = (root: ReturnType<typeof directory>) =>
  ({ items: [{ kind: 'file', webkitGetAsEntry: () => root, getAsFile: () => null }] }) as unknown as DataTransfer;

test('folder drops keep the file handles and read all batches, reporting unreadable and nested entries', async () => {
  const rain = file('rain.wav');
  const photos = directory('Streets', { name: 'rain.wav', file: (done: (f: File) => void) => done(rain) },
    directory('deeper'), { name: 'broken.jpg', file: (_: unknown, fail: () => void) => fail() });
  const root = directory('City', photos, { name: 'road.jpg', file: (done: (f: File) => void) => done(file('road.jpg')) });
  const batch = await droppedMedia(folderDrop(root));
  assert.ok(batch.files.includes(rain));
  assert.deepEqual(batch.files.map(relativePath).sort(), ['City/Streets/rain.wav', 'City/road.jpg']);
  assert.equal(sectionOf(rain), 'Streets');
  assert.deepEqual(batch.skipped.map(it => it.reason).sort(), ['folderDepth', 'unreadable']);
  assert.equal(mediaProblem({ name: 'a.mp4', durationMs: 60_001, size: 12 }), 'duration');
  assert.equal(mediaProblem({ name: 'a.wav', durationMs: 600_000, size: 12 }), null);
});

test('local audio drops read nested folders without importing hidden files or macOS metadata', async () => {
  const sound = (name: string) => ({ name, file: (done: (f: File) => void) => done(file(name)) });
  const root = directory('Sounds', directory('Outdoors', directory('Rain', sound('Light.WAV'))),
    directory('__MACOSX', sound('metadata.wav')), directory('.cache', sound('cached.wav')), sound('Thunder.mp3'));
  const batch = await droppedMedia(folderDrop(root), 'library');
  assert.deepEqual(batch.files.map(relativePath), ['Sounds/Outdoors/Rain/Light.WAV', 'Sounds/Thunder.mp3']);
});

test('new contributions and revisions from the same paths have separate drafts for each account', () => {
  const paths = ['saved/road.jpg'];
  const revision = packDraftScope('a', 'packs/ana-city', paths);
  assert.notEqual(revision, packDraftScope('a', 'media', paths));
  assert.equal(packDraftSource(revision, 'b'), null);
  assert.equal(packDraftSource(revision, null), null);
  assert.deepEqual(packDraftSource(revision, 'a'), { paths, sub: 'packs/ana-city' });
});

test('each copy request keeps its destination and has unambiguous retry names', () => {
  const files = [file('a.png'), file('b.png'), file('a.png', 2), file('City/Street/b.png')];
  const batches = copyBatches(files);
  assert.deepEqual(batches.flatMap(b => b.files), files);
  assert.deepEqual(batches.map(b => [b.section, b.files.length]), [['', 2], ['', 1], ['Street', 1]]);
  assert.deepEqual(copyBatches(Array.from({length: 42}, (_, i) => file(i + '.wav'))).map(batch => batch.files.length), [20, 20, 2]);
});
