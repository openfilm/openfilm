import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0;
const screenshots = process.env.OPENFILM_SOUND_SCREENSHOTS;

test('Sound in Cut: audition a mix across the film, apply once and undo once', {
  timeout: 120_000, skip: !ffmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-sound-studio-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR'].map(k => 'OPENFILM_' + k);
  const saved = new Map(names.map(k => [k, process.env[k]]));
  let studio, browser;
  try {
    for (const name of names) process.env[name] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, 'Field Notes');
    const film = join(root, 'film.html');
    await mkdir(join(root, 'assets', 'vo'), { recursive: true });
    await mkdir(join(root, 'assets', 'music'), { recursive: true });
    const voice = 'assets/vo/hello.wav', bed = 'assets/music/song.wav';
    /* Two separated utterances, under a continuous music bed with an in point. */
    const make = (path, graph) => execFileSync('ffmpeg', [
      '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', graph, '-ar', '48000', join(root, path),
    ], { windowsHide: true });
    make(voice, "sine=frequency=277:duration=9,volume='if(between(t,1,3)+between(t,5,7),0.45,0)':eval=frame");
    make(bed, 'sine=frequency=110:duration=14,volume=0.75');
    await writeFile(join(root, 'title.html'), '<!doctype html><body style="margin:0;height:100vh;display:grid;place-content:center;color:white;text-align:center;background:linear-gradient(140deg,#183841,#37594e)"><div style="font:64px Georgia">Field notes</div><script>window.film={duration:12,width:640,height:360,frame(){}}</script>');
    await writeFile(film, filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [{ id: 'picture', src: 'title.html', time: [0, 12] }] },
      { clips: [{ id: 'speech', src: voice, time: [0, 9], at: 1 }] },
      { clips: [{ id: 'music', src: bed, time: [2, 14] }] },
    ] }));
    const text = () => readFile(film, 'utf8');
    const clips = async () => readFilmFile(await text()).doc.tracks.flatMap(t => t.clips);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const shot = async (name) => {
      if (screenshots) await page.screenshot({ path: join(screenshots, name + '.png') });
    };
    const until = async (check, why) => {
      for (let i = 0; i < 100; i++) { if (await check()) return; await page.waitForTimeout(75); }
      assert.fail([why, ...errors].join('\n'));
    };
    await page.addInitScript(() => localStorage.setItem('openfilm.language', 'zh-CN'));
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
    await page.locator('[data-block-kind="music"]').first().waitFor();
    const tab = page.locator('[data-plugin-tab="sound:mix"]');
    await tab.click();
    const analyze = page.locator('[data-sound-analyze]');
    await analyze.waitFor();
    const before = await text(), initial = await clips();
    await shot('sound');
    assert.equal(await analyze.evaluate(el => getComputedStyle(el).display), 'flex', 'the panel stylesheet loaded');
    await analyze.click();
    const after = page.locator('[data-sound-after]'), play = page.locator('[data-sound-play]');
    await after.waitFor();
    await shot('sound-plan');
    if (screenshots) {
      await page.setViewportSize({ width: 1024, height: 720 });
      await shot('sound-compact');
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    const state = () => page.evaluate(async () => {
      const now = (await import('openfilm/workbench/cut')).cut.state();
      return { playing: now.playing, time: now.timeMs, selected: now.clips.length };
    });
    assert.equal((await state()).selected, 0);
    if (!(await state()).playing) await play.click();
    await until(async () => (await state()).playing, 'No playback started');
    const from = (await state()).time;
    await page.locator('[data-sound-before]').click();
    await until(async () => (await state()).time > from + 100, 'Original audio should continue playing');
    await after.click();
    await until(async () => (await state()).time > from + 250, 'Optimized audio should continue playing');
    const fine = page.locator('[data-sound-fine]');
    await fine.click();
    const clean = page.locator('[data-sound-panel] input[type="range"][max="100"]').first();
    const amount = Number(await clean.inputValue());
    await clean.press('ArrowRight');
    assert.equal(Number(await clean.inputValue()), amount + 1);
    assert.ok((await state()).playing, 'adjustments must not pause playback');
    await shot('sound-fine');
    await fine.click();
    assert.equal(await text(), before, 'listening never writes to the timeline');
    await play.click();
    await until(async () => !(await state()).playing, 'Playback did not pause');
    await page.locator('[data-sound-apply]').click();
    await until(async () => (await clips()).some(c => c.attrs?.['data-sound-role'] === 'music'), 'Mix was not applied');
    const mixed = await clips(), speech = mixed.find(c => c.id === 'speech'), song = mixed.find(c => c.id === 'music');
    const line = song.overrides.find(o => o.volume)?.volume;
    assert.equal(speech.attrs['data-sound-role'], 'voice');
    assert.ok(speech.overrides.some(o => o.voiceClean === (amount + 1) / 100), 'the chosen processing amount is saved');
    assert.ok(line.length >= 6 && line.some(([t, v]) => t >= 4 && t < 6 && v < 1), 'music ducked under speech in source seconds');
    assert.ok(line.some(([t, v]) => t > 6 && t < 8 && v === 1), 'music recovered in the gap');
    assert.deepEqual(mixed[0], initial[0]);
    await shot('sound-applied');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await until(async () => !(await clips()).some(c => c.attrs?.['data-sound-role']), 'One undo did not restore the mix');
    assert.deepEqual(await clips(), initial);
    await page.locator('[data-block-kind="music"]').first().click({ position: { x: 24, y: 9 } });
    await tab.waitFor({ state: 'visible' });
    await tab.click();
    assert.equal((await state()).selected, 1);
    await page.locator('[data-sound-scope]').click();
    await page.getByRole('option', { name: '选中时段', exact: true }).click();
    await analyze.click();
    await after.waitFor();
    await page.locator('.sm-close').click();
    assert.deepEqual(await clips(), initial, 'discarding an audition leaves the film intact');

    // Unlabelled camera sound needs an explicit choice before it can be treated as speech.
    const camera = join(process.env.OPENFILM_LIBRARY, 'Camera');
    await mkdir(join(camera, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:size=160x90:rate=12',
      '-i', join(root, voice), '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      join(camera, 'assets', 'camera.mp4')], { windowsHide: true });
    const cameraFile = join(camera, 'film.html');
    const source = filmHtml({ stage: { w: 160, h: 90 }, tracks: [
      { clips: [{ id: 'camera', src: 'assets/camera.mp4', time: [0, 4] }] },
    ] });
    await writeFile(cameraFile, source);
    const second = await openProject(camera);
    await page.goto(studio.origin + '/projects/' + second.id + '?key=' + studio.key);
    await tab.click();
    await analyze.click();
    const role = page.locator('[data-sound-role="camera"]');
    const choose = page.getByRole('button', { name: '按对白处理' });
    await choose.waitFor();
    assert.equal(await role.innerText(), '混合原声');
    await role.click();
    await page.getByRole('option', { name: '混合原声', selected: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('listbox').waitFor({ state: 'hidden' });
    assert.equal(await after.count(), 0, 'there is no comparison until the sound changes');
    await shot('sound-camera');
    await choose.click();
    await after.waitFor();
    assert.equal(await role.innerText(), '对白');
    assert.ok(await page.locator('[data-sound-apply]').isEnabled());
    await page.locator('.sm-close').click();
    assert.equal(await role.innerText(), '混合原声');
    assert.equal(await readFile(cameraFile, 'utf8'), source);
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
