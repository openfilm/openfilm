import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPages } from './pages.mjs';

test('the film origin serves each project at its address from a thread of its own, one from before a restart too', async () => {
  const a = mkdtempSync(join(tmpdir(), 'openfilm-pages-a-'));
  const b = mkdtempSync(join(tmpdir(), 'openfilm-pages-b-'));
  writeFileSync(join(a, 'note.txt'), 'from a');
  writeFileSync(join(b, 'note.txt'), 'from b');
  const projects = async () => [{ id: 'a', path: a }, { id: 'b', path: b }];
  const options = { port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test key', projects };
  const first = await startPages(options);
  const second = await startPages(options);
  try {
    const at = first.folderUrl({ id: 'a', path: a });
    const res = await fetch(`${at}note.txt`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'from a');
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://127.0.0.1:1');
    /* an address given out by another start of Studio (the same key): found through the projects there are */
    const before = new URL(first.folderUrl({ id: 'b', path: b })).pathname;
    assert.equal(await (await fetch(`${second.origin}${before}note.txt`)).text(), 'from b');
    assert.equal((await fetch(`${second.origin}/p/nothing/note.txt`)).status, 404, 'no project of that address');
  } finally {
    await first.close();
    await second.close();
  }
});

test('the film origin serves a reversed copy of the selected sound interval', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-reversed-sound-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-af', 'apad=pad_dur=1', join(root, 'tone.wav')]);
  const project = { id: 'sound', path: root };
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project] });
  try {
    const at = `${pages.folderUrl(project)}tone.wav?film-sound=1&film-sound-reverse=`;
    assert.equal((await fetch(at + '1.5,0.5')).status, 400);
    const response = await fetch(at + '0.5,1.5');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-film-sound-length'), '1');
    const file = join(root, 'copy.m4a');
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    const samples = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-ar', '8000', '-ac', '1', 'pipe:1']);
    const peak = (from, to) => {
      let largest = 0;
      for (let i = from * 8000; i < to * 8000; i++) largest = Math.max(largest, Math.abs(samples.readInt16LE(i * 2)));
      return largest;
    };
    assert.ok(peak(0.1, 0.4) < 100);
    assert.ok(peak(0.6, 0.9) > 1000);
  } finally {
    await pages.close();
    rmSync(root, { recursive: true, force: true });
  }
});
