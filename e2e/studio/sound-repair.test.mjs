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
  const shots = process.env.OPENFILM_SOUND_SCREENSHOTS;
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
    const page = await browser.newPage({ viewport: { width: 1440, height: shots ? 1110 : 865 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    page.setDefaultTimeout(14_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let requests = 0;
    page.on('request', r => { if (r.url().endsWith('/repair-preview')) requests++; });
    await page.addInitScript(theme => {
      localStorage.setItem('openfilm.language', 'zh-CN');
      localStorage.setItem('openfilm.theme', theme);
    }, theme);
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
    await page.locator('[data-plugin-tab="sound:mix"]').click();
    await page.locator('[data-sound-repair-mode]').click();
    const panel = page.locator('[data-repair-panel]');
    const shot = async name => {
      if (shots) await page.locator('[data-inspector-workspace]').filter({ has: panel })
        .screenshot({ path: join(shots, 'repair-' + name + '-' + theme + '.png') });
    };
    await panel.locator('[data-repair-preview]').waitFor();
    const recording = panel.locator('[data-repair-source]');
    await recording.click();
    await page.getByRole('option', { selected: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('listbox').waitFor({ state: 'hidden' });
    await shot('empty');
    await panel.locator('[data-repair-preview]').click();
    const slider = panel.locator('.sm-monitor input');
    await slider.waitFor();
    assert.ok(await panel.locator('.sm-ab').evaluate(group => {
      const positions = [...group.querySelectorAll('[data-repair-channel]')].map(b => b.getBoundingClientRect().y);
      return positions.length === 3 && new Set(positions).size === 1;
    }), 'all three monitors should fit on one row');
    await page.waitForFunction(() => document.querySelector('[data-repair-panel] .sm-monitor input')?.valueAsNumber > 0.1);
    await panel.getByRole('button', { name: '循环试听' }).click();
    const start = Number(await slider.inputValue());
    for (const channel of ['originalSound', 'residual', 'cleanedSound']) {
      const button = panel.locator('[data-repair-channel="' + channel + '"]');
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
    }
    const strength = panel.getByRole('slider', { name: 'AI 人声提取' });
    await strength.press('ArrowRight');
    assert.equal(await strength.inputValue(), '81');
    assert.equal(requests, 1, 'neural strength is mixed locally');
    assert.ok(Number(await slider.inputValue()) > start, 'comparison continues on the same clock');
    await strength.blur();
    await shot('listen');
    const apply = panel.locator('[data-repair-apply]');
    await panel.locator('[data-repair-preset="outdoor"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-repair-apply]')?.disabled);
    assert.equal(requests, 2, 'the new wind filter is rendered once');
    await panel.locator('[data-repair-fine]').click();
    await shot('fine');
    await page.setViewportSize({ width: 1024, height: 720 });
    await panel.getByRole('slider', { name: '修复削波' }).scrollIntoViewIfNeeded();
    await panel.locator('.sr-mini').waitFor();
    assert.ok(await panel.locator('.sm-ab').evaluate(group => {
      const rect = group.getBoundingClientRect();
      return document.elementFromPoint(rect.x + 14, rect.y + 14)?.closest('.sm-ab') === group;
    }), 'the compact playback controls remain usable while fine tuning');
    await page.setViewportSize({ width: 1440, height: shots ? 1110 : 865 });
    assert.equal(await readFile(film, 'utf8'), initial);
    assert.deepEqual(await readdir(join(root, 'assets')), ['现场访谈.wav']);
    await apply.click();
    await panel.locator('[data-repair-restore]').waitFor();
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
    await shot('applied');
    await panel.locator('[data-repair-restore]').click();
    await panel.locator('[data-repair-restore]').waitFor({ state: 'hidden' });
    await persisted(false);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await panel.locator('[data-repair-restore]').waitFor();
    await persisted(true);
    assert.deepEqual((await clip()).overrides.find(o => o.audioRepair)?.audioRepair, repair);
    await page.locator('[data-sound-mix-mode]').click();
    const analysis = page.waitForRequest(r => r.url().endsWith('/analyze'));
    await page.locator('[data-sound-analyze]').click();
    await page.locator('[data-sound-play]').waitFor();
    assert.equal((await analysis).postDataJSON().src, repair.src);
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
