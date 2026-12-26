import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guarded, handedPage, PAGE_GUARD, PAGE_MAX_BYTES, pageProblem } from './own-page.mjs';

const page = (more = '') => `<!DOCTYPE html>\n<style>body { margin: 0; background: url(data:image/png;base64,AA) }</style><div id="a"></div>${more}<script>window.film = { duration: 1, frame(t) { a.style.opacity = t; } };</script>`;

test('a page with all it needs in it is one; it is put behind the guard once', () => {
  assert.equal(pageProblem(page()), null);
  const once = guarded(page());
  assert.ok(once.startsWith(PAGE_GUARD));
  assert.equal(once.match(/<!doctype/gi).length, 1);
  assert.equal(guarded(once), once);
  assert.ok(handedPage(page()).startsWith(once));
});

test('what draws no film, loads something, or is too large is told apart', () => {
  assert.equal(pageProblem('<p>hello</p>'), 'no-film');
  for (const more of ['<img src="cat.png">', '<script src=https://a.example/x.js></script>', '<link rel="stylesheet" href="x.css">', '<style>b { background: url("x.png") }</style>', '<style>@import "x.css";</style>',
    '<script type="module">import { a } from "./a.js";</script>', '<script type="module">import("./a.js")</script>']) assert.equal(pageProblem(page(more)), 'outside', more);
  assert.equal(pageProblem(page('<a href="#x"><svg><use href="#y"/></svg><img src="data:image/png;base64,AA"></a><p>important words from me</p>')), null);
  assert.equal(pageProblem(page(' '.repeat(PAGE_MAX_BYTES))), 'too-big');
});
