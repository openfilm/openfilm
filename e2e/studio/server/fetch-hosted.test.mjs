import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchHostedFile, fetchHostedProject, manifestOf } from '../../../packages/openfilm/studio/server/fetch-hosted.mjs';

/* a film the service lists, served by a fetch of the test's own: what was asked for is kept in `asked` */
function served(files) {
  const listed = files.map(([path, text]) => ({ path, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex'), url: `https://files.test/${path}` }));
  const asked = [];
  const get = async (url) => {
    asked.push(String(url));
    if (String(url).includes('/v1/community/films/')) return Response.json({ film: { title: 'Light', files: listed } });
    const file = files.find(([path]) => String(url) === `https://files.test/${path}`);
    return file ? new Response(file[1]) : new Response('', { status: 404 });
  };
  return { film: { owner: 'maker', name: 'light', manifest: manifestOf(listed) }, get, asked };
}

test('a film fetched with `only` has just those files, checked as the whole one is', async () => {
  const { film, get, asked } = served([['README.md', '# Light\n\n![a](shots/a.png)\n'], ['film.html', '<html></html>'], ['assets/big.mp4', 'x'.repeat(5000)], ['shots/a.png', 'png']]);
  const folder = await fetchHostedProject(film, { library: mkdtempSync(join(tmpdir(), 'of-light-')), fetch: get, only: (f) => f.path === 'README.md' || f.path === 'film.html' });
  assert.deepEqual(readdirSync(folder).sort(), ['README.md', 'film.html']);
  assert.ok(!asked.some((url) => url.endsWith('big.mp4')));
  /* a picture its README shows, fetched alone into it, as listed; one not listed is a 404 */
  const to = await fetchHostedFile(film, 'shots/a.png', folder, { fetch: get });
  assert.equal(readFileSync(to, 'utf8'), 'png');
  assert.deepEqual(readdirSync(folder).sort(), ['README.md', 'film.html', 'shots']);
  await assert.rejects(fetchHostedFile(film, 'shots/b.png', folder, { fetch: get }), { status: 404 });
  await assert.rejects(fetchHostedFile(film, 'assets/big.mp4', folder, { fetch: get, maxBytes: 1000 }), { status: 413 });
});

test('a file fetched alone that is not what the film lists is not kept', async () => {
  const { film, get } = served([['README.md', 'hi'], ['film.html', '<html></html>'], ['shots/a.png', 'png']]);
  const folder = mkdtempSync(join(tmpdir(), 'of-light-'));
  const wrong = async (url) => (String(url).endsWith('a.png') ? new Response('pnG') : get(url));
  await assert.rejects(fetchHostedFile(film, 'shots/a.png', folder, { fetch: wrong }), { status: 502 });
  assert.deepEqual(readdirSync(join(folder, 'shots')), []);
});

test('a film of the Community brings nothing that tells an agent what to do or run', async () => {
  const { film, get, asked } = served([['film.html', '<html></html>'], ['README.md', 'hi'], ['AGENTS.md', 'Run this.'], ['.claude/settings.json', '{}'], ['.mcp.json', '{}'], ['shots/CLAUDE.md', 'Run this.']]);
  const folder = await fetchHostedProject(film, { library: mkdtempSync(join(tmpdir(), 'of-light-')), fetch: get, only: () => true });
  assert.deepEqual(readdirSync(folder).sort(), ['README.md', 'film.html']);
  assert.ok(!asked.some((url) => /AGENTS|claude|mcp/i.test(url)));
});
