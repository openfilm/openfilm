import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { lazyPage } from './lazy-page.ts';

test('a failed page import stays local until a manual retry, then the page is shared', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  let attempts = 0;
  let retry!: () => void;
  const Page = lazyPage(async () => {
    if (++attempts < 3) throw new TypeError('offline');
    return ({ name }: { name: string }) => createElement('b', null, name);
  }, ({ name }, again) => {
    retry = again;
    return createElement('span', null, name);
  });
  const draw = async (name: string) => new Response(await renderToReadableStream(
    createElement('main', null, 'editor', createElement(Page, { name })),
  )).text();
  assert.equal(attempts, 0);
  assert.equal(await draw('first'), '<main>editor<span>first</span></main>');
  assert.equal(await draw('second'), '<main>editor<span>second</span></main>');
  assert.equal(attempts, 1);
  retry();
  assert.equal(await draw('again'), '<main>editor<span>again</span></main>');
  assert.equal(attempts, 2);
  retry();
  assert.equal(await draw('latest'), '<main>editor<b>latest</b></main>');
  assert.equal(await draw('another'), '<main>editor<b>another</b></main>');
  assert.equal(attempts, 3);
  assert.equal(logged.mock.callCount(), 2);
});

test('a project can show its opening screen without suspending the page tree', async () => {
  const Page = lazyPage(async () => () => createElement('b', null, 'ready'), () => 'failed', () => 'opening');
  const stream = await renderToReadableStream(createElement(Page));
  assert.equal(await new Response(stream).text(), 'opening');
});

test('a page render error still reaches React after the import succeeds', async () => {
  const bug = new Error('render failed');
  const Page = lazyPage(async () => () => { throw bug; }, () => 'offline');
  await assert.rejects(renderToReadableStream(createElement(Page), { onError: () => {} }), bug);
});
