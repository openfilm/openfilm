import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soundVersions } from './sound-versions.ts';

test('a timeline sound takes its version from the file in this project, including shared media in a part', () => {
  const path = 'assets/声 1#50%.wav';
  const served = '/p/first/assets/%E5%A3%B0%201%2350%25.wav';
  const times = new Map([[path, 42], ['assets/a%20b.wav', 7], ['assets/a b.wav', 8]]);
  const folder = 'https://studio.test/p/first/';
  const version = soundVersions(folder, times);
  assert.equal(version(served), 42);
  assert.equal(version(path), 42);
  assert.equal(version('/p/first/assets/a%2520b.wav'), 7);
  assert.equal(version('/p/first/assets/a%20b.wav'), 8);
  assert.equal(version('/p/first2/assets/a%20b.wav'), undefined);
  assert.equal(version('/p/first/assets/%FF.wav'), undefined);
  assert.equal(soundVersions('', times)(served), undefined);
  assert.equal(soundVersions(folder, new Map([[path, 43]]))(served), 43);
  const shared = soundVersions(`${folder}parts/intro/`, new Map([[`../../${path}`, 12]]), '../../assets');
  assert.equal(shared(served), 12);
  assert.equal(shared(served.replace('/first/', '/second/')), undefined);
});
