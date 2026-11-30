import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beforeMark, braceBlocks, spacedRest, trimEnds } from './text-scan.mjs';

/* the same strings each time: small alphabets of what each expression turns on, in every order */
let seed = 20261130;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const made = (/** @type {string[]} */ pieces, max = 14) => {
  let s = '';
  for (let n = Math.floor(random() * max); n > 0; n -= 1) s += pieces[Math.floor(random() * pieces.length)];
  return s;
};
const LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029);

test('each reads what the regular expression it stands for reads', () => {
  for (let i = 0; i < 3000; i += 1) {
    const dashes = made(['-', 'a', ' ', '-']);
    assert.equal(trimEnds(dashes, (c) => c === '-'), dashes.replace(/^-+|-+$/g, ''), JSON.stringify(dashes));
    const path = made(['#', '?', 'a', '/', '\n', '\r', LS, PS]);
    assert.equal(beforeMark(path, '#'), path.replace(/#.*$/, ''), JSON.stringify(path));
    assert.equal(beforeMark(path, '#?'), path.replace(/[#?].*$/, ''), JSON.stringify(path));
    const body = made(['{', '}', 'a', ' ', ','], 18);
    assert.deepEqual(braceBlocks(body), [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1], m[2]]), JSON.stringify(body));
    assert.deepEqual(braceBlocks(body, true), [...body.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => [m[1], m[2]]), JSON.stringify(body));
    const spaced = made([' ', '\t', '\n', '\r', 'a', 'b', LS]);
    const from = Math.floor(random() * (spaced.length + 1));
    const rest = /\s+(.+)$/y;
    rest.lastIndex = from;
    assert.equal(spacedRest(spaced, from), rest.exec(spaced)?.[1], JSON.stringify([spaced, from]));
  }
});

test('a text made to be slow (long runs the expressions went back over from each character) is read at once', () => {
  const started = performance.now();
  assert.equal(trimEnds(`a${'-'.repeat(100_000)}a`, (c) => c === '-').length, 100_002);
  assert.equal(beforeMark(`${'#'.repeat(100_000)}\nx`, '#?'), `${'#'.repeat(100_000)}\nx`);
  assert.deepEqual(braceBlocks('z'.repeat(100_000)), []);
  assert.deepEqual(braceBlocks('{{'.repeat(100_000)), []);
  assert.deepEqual(braceBlocks('a{'.repeat(100_000), true), []);
  assert.equal(spacedRest(`${' '.repeat(100_000)}\nx\n`, 0), undefined);
  assert.ok(performance.now() - started < 2000, `read in ${Math.round(performance.now() - started)} ms`);
});
