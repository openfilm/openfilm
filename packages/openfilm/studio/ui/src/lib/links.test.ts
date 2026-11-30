import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimantOf, linkOfCommand, matchesPattern, parseLink, routeLink, timeOf } from './links.ts';
import type { StudioCommand } from './host';

test('a link is a path in the project and what in it; an address, a path from the root or out of the project is none', () => {
  assert.deepEqual(parseLink('reel.html#s3'), { path: 'reel.html', fragment: 's3' });
  assert.deepEqual(parseLink(' ./reel.html#t=12.5 '), { path: 'reel.html', fragment: 't=12.5' });
  assert.deepEqual(parseLink('assets/a.mp4'), { path: 'assets/a.mp4', fragment: null });
  assert.deepEqual(parseLink('assets/a%20b.mp4#'), { path: 'assets/a b.mp4', fragment: null });
  assert.deepEqual(parseLink('.openfilm/board.json#n%201'), { path: '.openfilm/board.json', fragment: 'n 1' });
  /* a % that is not an escape is the path's own */
  assert.deepEqual(parseLink('assets/100%.mp4'), { path: 'assets/100%.mp4', fragment: null });
  for (const none of ['', '  ', '#s3', 'https://openfilm.dev/reel.html#s3', 'mailto:a@b.c', '/etc/passwd', '\\\\share\\a.mp4', '../other/reel.html', 'assets/../../x', 'C:/reel.html', 'a\nb']) {
    assert.equal(parseLink(none), null, JSON.stringify(none));
  }
});

test('#t= is a moment or a stretch that ends after it starts', () => {
  assert.deepEqual(timeOf('t=12.5'), { at: 12.5 });
  assert.deepEqual(timeOf('t=3,6'), { start: 3, end: 6 });
  assert.equal(timeOf('t=6,3'), null);
  assert.equal(timeOf('t=-1'), null);
  assert.equal(timeOf('t=abc'), null);
  assert.equal(timeOf('s3'), null);
  assert.equal(timeOf(null), null);
});

test('a pattern names whole paths: * in a name, ** across folders, ? one character', () => {
  assert.equal(matchesPattern('reel.html', 'reel.html'), true);
  assert.equal(matchesPattern('reel.html', 'scenes/reel.html'), false);
  assert.equal(matchesPattern('.openfilm/boards/*.json', '.openfilm/boards/b.json'), true);
  assert.equal(matchesPattern('.openfilm/boards/*.json', '.openfilm/boards/x/b.json'), false);
  assert.equal(matchesPattern('**/*.cube', 'grade.cube'), true);
  assert.equal(matchesPattern('**/*.cube', 'assets/looks/grade.cube'), true);
  assert.equal(matchesPattern('assets/**', 'assets/a/b.mp4'), true);
  assert.equal(matchesPattern('take?.mp4', 'take1.mp4'), true);
  assert.equal(matchesPattern('take?.mp4', 'take12.mp4'), false);
  /* what a regular expression would read is read as it is written */
  assert.equal(matchesPattern('a+b(1).json', 'a+b(1).json'), true);
  assert.equal(matchesPattern('a.json', 'abjson'), false);
});

const CLAIMS: Array<[string, string[]]> = [['edit', ['reel.html']], ['canvas', ['.openfilm/board.json', '.openfilm/boards/*.json']], ['color', ['**/*.cube']], ['looks', ['assets/looks/*.cube']]];
const ON = ['edit', 'canvas', 'color', 'looks'];

test('the workbench that shows a file is the one on whose pattern names it most closely', () => {
  assert.equal(claimantOf('reel.html', CLAIMS, ON), 'edit');
  assert.equal(claimantOf('.openfilm/boards/b.json', CLAIMS, ON), 'canvas');
  assert.equal(claimantOf('assets/grade.cube', CLAIMS, ON), 'color');
  assert.equal(claimantOf('assets/looks/warm.cube', CLAIMS, ON), 'looks');
  assert.equal(claimantOf('assets/looks/warm.cube', CLAIMS, ['edit', 'color']), 'color');
  assert.equal(claimantOf('reel.html', CLAIMS, ['canvas']), null);
  assert.equal(claimantOf('assets/a.mp4', CLAIMS, ON), null);
  /* a tie: the first that said it */
  assert.equal(claimantOf('reel.html', [['edit', ['reel.html']], ['other', ['reel.html']]], ['edit', 'other']), 'edit');
});

test('a link goes to the workbench that shows its file, told the link; a file no workbench shows goes to the library', () => {
  assert.deepEqual(routeLink('./reel.html#t=3,6', CLAIMS, ON), { workbench: 'edit', link: 'reel.html#t=3,6' });
  assert.deepEqual(routeLink('.openfilm/board.json#n1', CLAIMS, ON), { workbench: 'canvas', link: '.openfilm/board.json#n1' });
  assert.deepEqual(routeLink('assets/a.mp4', CLAIMS, ON), { file: 'assets/a.mp4' });
  assert.deepEqual(routeLink('reel.html#s3', CLAIMS, ['canvas']), { file: 'reel.html' });
  assert.equal(routeLink('https://openfilm.dev', CLAIMS, ON), null);
});


test('a file is its path as a link; no other command names a thing a link names', () => {
  assert.equal(linkOfCommand({ type: 'show-file', path: 'assets/a #1.mp4' }), 'assets/a %231.mp4');
  assert.deepEqual(parseLink('assets/a %231.mp4'), { path: 'assets/a #1.mp4', fragment: null });
  assert.equal(linkOfCommand({ type: 'settings', section: 'providers' }), null);
});
