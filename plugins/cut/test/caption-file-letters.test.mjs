import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { readVtt } from 'openfilm/kernel/webvtt';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const WORDS = '你好，世界';
/* 你好，世界 as a Chinese Windows writes it (GBK), which Node reads but does not write */
const GBK = Buffer.from('c4e3bac3a3accac0bde7', 'hex');
const LEAD = '1\r\n00:00:01,000 --> 00:00:02,500\r\n';

test('a subtitle file brought in keeps its words whatever letters it is written in', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-caption-letters-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Letters');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={duration:8,width:640,height:360,frame(){}}</script>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [{ id: 'card', src: 'card.html', time: [0, 8] }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, locale: 'en-US', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('openfilm.language', 'en'));
    const said = async () => {
      const { doc } = readFilmFile(await readFile(join(root, 'film.html'), 'utf8'));
      const files = doc.tracks.flatMap((t) => (t.captions ? [t.captions.src] : []));
      return Object.fromEntries(await Promise.all(files.map(async (src) => [src, readVtt(await readFile(join(root, src), 'utf8')).cues.map((c) => c.text)])));
    };
    const until = async (count) => {
      for (let i = 0; i < 100 && Object.keys(await said()).length < count; i += 1) await page.waitForTimeout(100);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-block-id="card#0.0"]').waitFor();
    await page.getByRole('button', { name: 'Captions', exact: true }).click();
    await page.getByRole('tab', { name: 'Subtitle file', exact: true }).click();
    const files = [
      ['utf8', Buffer.from(`${LEAD}${WORDS}\r\n`)],
      ['gbk', Buffer.concat([Buffer.from(LEAD), GBK, Buffer.from('\r\n')])],
      ['utf16', Buffer.from(`\uFEFF${LEAD}${WORDS}\r\n`, 'utf16le')],
    ];
    for (const [i, [name, buffer]] of files.entries()) {
      await page.locator('[data-captions-maker] input[type=file]').setInputFiles({ name: `${name}.srt`, mimeType: 'application/x-subrip', buffer });
      await page.locator('[data-captions-go]').click();
      await until(i + 1);
    }
    assert.deepEqual(await said(), {
      'captions/utf8.vtt': [WORDS], 'captions/gbk.vtt': [WORDS], 'captions/utf16.vtt': [WORDS],
    });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
