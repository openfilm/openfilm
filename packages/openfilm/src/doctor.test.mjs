import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tidy } from './doctor.mjs';

test('only the home folder and what is in it read ~', () => {
  assert.equal(tidy('/srv/ann', '/srv/ann'), '~');
  assert.equal(tidy('/srv/ann/films', '/srv/ann'), '~/films');
  assert.equal(tidy('D:\\ann\\films', 'D:\\ann'), '~\\films');
  assert.equal(tidy('/srv/ann-data/films', '/srv/ann'), '/srv/ann-data/films');
  assert.equal(tidy('/mnt/films', '/srv/ann'), '/mnt/films');
});
