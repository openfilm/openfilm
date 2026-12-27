import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const binaries = ['ffmpeg', 'ffprobe'].every(cmd => spawnSync(cmd, ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0);

test('audition a noisy take, adjust, compare, apply and restore without overwriting the recording', {
  timeout: 100_000, skip: !binaries && 'no FFmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-studio-repair-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR'].map(k => 'OPENFILM_' + k);
  const saved = new Map(names.map(k => [k, process.env[k]]));
  let studio, browser;
  try {
    for (const name of names) process.env[name] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, '采访');
    const film = join(root, 'film.html'), src = 'assets/现场访谈.wav';
    await mkdir(join(root, 'assets'), { recursive: true });
    const voice = fileURLToPath(new URL('../../packages/openfilm/library/pairs/mizai-dayi.mp3', import.meta.url));
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', voice, '-f', 'lavfi', '-i',
      'anoisesrc=r=48000:a=0.042:c=white:seed=100:d=7', '-filter_complex',
      '[0:a]adelay=480:all=1[words];[words][1:a]amix=inputs=2:normalize=0,aresample=48000',
      '-ac', '1', join(root, src)], { windowsHide: true });
    const original = await readFile(join(root, src));
    await writeFile(film, filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [{ id: 'interview', src, time: [0, 7] }] },
    ] }));
    const initial = await readFile(film, 'utf8');
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const theme = process.env.OPENFILM_TEST_SOUND_THEME ?? 'dark';
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 14_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let requests = 0;
    page.on('request', r => { if (r.url().endsWith('/repair-preview')) requests++; });
    await page.addInitScript(theme => {
      localStorage.setItem('openfilm.language', 'zh-CN');
      localStorage.setItem('openfilm.theme', theme);
    }, theme);
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
    await page.locator('[data-block-id]').first().click({ position: { x: 30, y: 9 } });
    await page.getByRole('tab', { name: '声音', exact: true }).click().catch(() => {});
    const row = page.locator('[data-section="speech"] [data-repair]');
    const on = row.getByRole('switch', { name: 'AI 人声修复' });
    await on.scrollIntoViewIfNeeded();
    assert.equal(await on.getAttribute('aria-checked'), 'false');
    /* on: a passage at the playhead is repaired and heard, and what else there is to set is shown */
    await on.click();
    const pause = row.getByRole('button', { name: '暂停' }), listen = row.getByRole('button', { name: '试听' });
    await pause.waitFor();
    assert.equal(requests, 1);
    const channel = name => row.getByRole('radio', { name, exact: true });
    for (const name of ['原声', '去掉的', '修复后']) {
      await channel(name).click();
      assert.equal(await channel(name).getAttribute('aria-checked'), 'true');
    }
    await pause.waitFor();
    const strength = row.getByRole('slider', { name: '强度' });
    await strength.focus();
    await strength.press('ArrowRight');
    assert.equal(await strength.getAttribute('aria-valuenow') ?? await strength.inputValue(), '81');
    await page.waitForTimeout(500);
    assert.equal(requests, 1, 'how strongly the voice is taken out is mixed locally');
    await pause.click();
    await listen.waitFor();
    const apply = row.locator('[data-repair-apply]');
    await row.getByRole('radio', { name: '户外' }).click();
    for (let i = 0; i < 200 && requests < 2; i++) await page.waitForTimeout(50);
    await page.waitForFunction(() => document.querySelector('[data-repair-apply]')?.disabled === false);
    assert.equal(requests, 2, 'the new wind filter is rendered once');
    await row.getByRole('button', { name: '细调' }).click();
    await row.getByRole('slider', { name: '修复削波' }).waitFor();
    assert.equal(await readFile(film, 'utf8'), initial, 'listening writes nothing');
    assert.deepEqual(await readdir(join(root, 'assets')), ['现场访谈.wav']);
    await apply.click();
    await apply.waitFor({ state: 'detached' });
    const clip = async () => readFilmFile(await readFile(film, 'utf8')).doc.tracks[0].clips[0];
    // Cut paints its optimistic edit before the server finishes the atomic file replacement.
    const persisted = async expected => {
      for (let i = 0; i < 100; i++) {
        if (!!(await clip()).overrides?.some(o => o.audioRepair) === expected) return;
        await page.waitForTimeout(50);
      }
      assert.fail('The saved film did not follow the inspector');
    };
    await persisted(true);
    const savedClip = await clip();
    const repair = savedClip.overrides.find(o => o.audioRepair)?.audioRepair;
    assert.equal(savedClip.src, src);
    assert.equal(repair.settings.wind, 78);
    assert.equal(repair.settings.denoise, 90);
    assert.deepEqual(await readFile(join(root, src)), original);
    assert.notDeepEqual(await readFile(join(root, repair.src)), original);
    assert.equal(await on.getAttribute('aria-checked'), 'true');
    await on.click();
    await persisted(false);
    assert.equal(await on.getAttribute('aria-checked'), 'false');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await persisted(true);
    await page.waitForFunction(() => document.querySelector('[data-repair] [role="switch"]')?.getAttribute('aria-checked') === 'true');
    assert.deepEqual((await clip()).overrides.find(o => o.audioRepair)?.audioRepair, repair);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
