import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRINGS, chooseMaterialFiles, materialFiles } from './material-files.ts';

function entry(name: string, webkitRelativePath = '') {
  return { name, webkitRelativePath } as File;
}

test('a folder imports audio at any depth, skipping hidden files and reporting unsupported formats', () => {
  const music = entry('First.MP3', 'Set/First.MP3');
  const sound = entry('Second.Wav', 'Set/effects/Second.Wav');
  const files = [music, sound, entry('wave.ogg', 'Set/.cache/wave.ogg'), entry('._First.MP3', 'Set/._First.MP3'),
    entry('extra.wav', 'Set\\__MACOSX\\extra.wav'), entry('cover.png', 'Set/cover.png')];
  for (const kind of ['music', 'sound'] as const) {
    assert.deepEqual(materialFiles(files, BRINGS[kind]!.fits), { good: [music, sound], left: ['cover.png'] });
  }
});

test('local audio imports recognize the same formats as the library even without a MIME type', () => {
  const files = ['mp3', 'm4a', 'WAV', 'aac', 'flac', 'ogg', 'opus', 'aif', 'aiff', 'caf', 'qta', 'OGA', 'aifc', 'weba'].map(ext => entry('音效.' + ext));
  for (const kind of ['sound', 'music'] as const) {
    assert.deepEqual(materialFiles([...files, entry('wav'), entry('clip.mp4')], BRINGS[kind]!.fits), { good: files, left: ['wav', 'clip.mp4'] });
  }
});

test('each material kind keeps its own formats and text has no file import', () => {
  for (const [kind, name] of Object.entries({ sticker: 'a.webp', filter: 'b.CUBE', template: 't.htm', effect: 'e.html', transition: 'p.HTML' })) {
    const file = entry(name, 'Set/sub/' + name);
    assert.deepEqual(materialFiles([file, entry('not.wav')], BRINGS[kind]!.fits), { good: [file], left: ['not.wav'] });
  }
  assert.equal(BRINGS.text, undefined);
});

test('picking the same file after success, cancellation and failure opens a fresh dialog', async () => {
  const file = entry('sample.wav');
  const picker = () => ({
    value: 'sample.wav',
    files: [file],
    showPicker() { this.onchange(); },
  } as unknown as HTMLInputElement);
  const first = picker();
  assert.deepEqual(await chooseMaterialFiles(false, first), [file]);
  assert.equal(first.value, '');
  const cancel = picker();
  cancel.showPicker = () => cancel.oncancel!(new Event('cancel'));
  assert.equal(await chooseMaterialFiles(false, cancel), null);
  const failure = picker();
  failure.showPicker = () => { throw new Error('blocked'); };
  await assert.rejects(chooseMaterialFiles(false, failure), /blocked/);
  assert.deepEqual(await chooseMaterialFiles(false, picker()), [file]);
});

test('folder selection requires directory support and falls back to click when showPicker is missing', async () => {
  assert.equal(await chooseMaterialFiles(true, {} as HTMLInputElement), 'no-dialog');
  const picker = { files: [], webkitdirectory: false, click() { this.onchange(); } } as unknown as HTMLInputElement;
  assert.deepEqual(await chooseMaterialFiles(true, picker), []);
  assert.equal(picker.webkitdirectory, true);
  assert.equal(picker.multiple, true);
});
