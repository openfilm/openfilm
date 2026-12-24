import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comesAndGoes, diskOf, placeOf } from './library-away.ts';

test('a place on a disk that comes and goes is told by the name of the disk, or of the share', () => {
  for (const [path, disk] of [
    ['/Volumes/T7 Shield/Films/Saved', 'T7 Shield'], ['/Volumes/T7', 'T7'], ['/media/kim/CARD/DCIM', 'CARD'], ['/run/media/kim/CARD/DCIM', 'CARD'], ['/mnt/nas/video', 'nas'],
    ['\\\\studio-nas\\Footage\\2026', 'Footage'], ['E:\\Films\\Saved', 'E:'],
  ] as const) {
    assert.equal(diskOf(path), disk);
    assert.equal(comesAndGoes(path), true, path);
  }
  for (const path of ['/Users/me/Movies/Saved', '/home/me/Videos', 'C:\\Users\\me\\Videos']) { assert.equal(diskOf(path), ''); assert.equal(comesAndGoes(path), false, path); }
});

test('the folder something is in is said by its last two names, without the way there', () => {
  assert.equal(placeOf('/Users/me/Movies/OpenFilm/Saved'), 'Movies / OpenFilm');
  assert.equal(placeOf('/Volumes/T7/Films/Saved'), 'T7 / Films');
  assert.equal(placeOf('C:\\Users\\me\\Videos\\clip.mp4'), 'Videos');
  assert.equal(placeOf('/Users/me/clip.mp4'), '/');
});
