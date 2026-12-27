import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDGE_PLACES, edgeOfPixels, readableAddress } from './picture-edge.ts';

test('the edge is read by place: right, bottom, left, top', () => {
  const across = 64;
  const data = new Uint8ClampedArray(across * across * 4);
  for (let y = 0; y < across; y += 1) for (let x = 0; x < across; x += 1) data.set([x < across / 2 ? 200 : 20, y < across / 2 ? 200 : 20, 7, 255], (y * across + x) * 4);
  const edge = edgeOfPixels(data, across);
  assert.equal(edge.length, EDGE_PLACES * 3);
  assert.ok(edge.every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
  const at = (part: number) => edge.slice(Math.round(EDGE_PLACES * part) * 3, Math.round(EDGE_PLACES * part) * 3 + 3);
  assert.deepEqual(at(1 / 8), [20, 20, 7]);
  assert.deepEqual(at(3 / 8), [200, 20, 7]);
  assert.deepEqual(at(5 / 8), [200, 200, 7]);
  assert.deepEqual(at(7 / 8), [20, 200, 7]);
});

test('only the Community\'s own pictures are read from where they are kept', () => {
  assert.equal(readableAddress('https://openfilm.dev/library/community/v1/blobs/ab'), 'https://assets.openfilm.dev/library/community/v1/blobs/ab');
  assert.equal(readableAddress('https://img.example.test/openfilm.dev/library/community/x'), 'https://img.example.test/openfilm.dev/library/community/x');
});
