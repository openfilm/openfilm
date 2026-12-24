import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { showWorkbench } from 'openfilm/testing/show-workbench';
import { envNames } from '../../packages/openfilm/studio/server/keys.mjs';
import { listProviders } from '../../packages/openfilm/studio/server/providers/index.mjs';

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const screenshots = process.env.OPENFILM_AVATAR_SCREENSHOTS;

test('Avatar: generate with a built-in presenter and paired voice, send to Cut, retry and switch to a personal portrait', {
  timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-avatar-'));
  const home = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR'];
  const urls = ['OPENFILM_API_URL', 'OPENFILM_LIBRARY_URL', 'OPENFILM_ELEVENLABS_URL', 'OPENFILM_FAL_URL', 'OPENFILM_FAL_REST_URL'];
  const keys = listProviders().flatMap(envNames);
  const saved = new Map([...home.map((name) => `OPENFILM_${name}`), ...urls, ...keys].map((name) => [name, process.env[name]]));
  let studio, browser, service;
  try {
    for (const name of home) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    for (const name of keys) delete process.env[name];
    const root = join(process.env.OPENFILM_LIBRARY, 'Avatar');
    await mkdir(root, { recursive: true });
    const film = join(root, 'film.html');
    await writeFile(film, filmHtml({ stage: { w: 240, h: 320 }, tracks: [] }));
    const clips = async () => readFilmFile(await readFile(film, 'utf8')).doc.tracks.flatMap((track) => track.clips);
    const photo = join(scratch, 'portrait.png');
    const line = join(scratch, 'line.mp3');
    const take = join(scratch, 'take.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=240x320:rate=10:duration=5',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=5', '-frames:v', '1', photo, '-b:a', '128k', line, '-pix_fmt', 'yuv420p', take]);
    const audio = await readFile(line);
    const video = await readFile(take);

    /* Use the shipped presenters, voice library and real provider plugins. Only their remote calls are fixtures. */
    const calls = [];
    const expectCalls = (...expected) => assert.deepEqual(calls.splice(0), expected);
    let spoken, animated, rejectVideo = false;
    service = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const path = new URL(req.url, origin).pathname;
      const json = (value) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      const body = () => JSON.parse(Buffer.concat(chunks));
      const speech = path.match(/^\/v1\/text-to-speech\/([^/]+)\/with-timestamps$/);
      if (speech) {
        calls.push('tts');
        spoken = { voice: speech[1], text: body().text };
        return json({ audio_base64: audio.toString('base64') });
      }
      /* No upload storage: fal sends this short recording inline along with the photo. */
      if (path === '/storage/upload/initiate') return json({});
      if (path === '/bytedance/omnihuman/v2' || path === '/fal-ai/kling-video/ai-avatar/v2/pro') {
        calls.push('video');
        animated = { path, ...body() };
        return json({ status_url: `${origin}/status`, response_url: `${origin}/result` });
      }
      if (path === '/status') return json(rejectVideo ? { status: 'FAILED', error: 'render rejected' } : { status: 'COMPLETED' });
      if (path === '/result') return json({ video: { url: `${origin}/take.mp4` } });
      if (path === '/take.mp4') return res.writeHead(200, { 'content-type': 'video/mp4' }).end(video);
      res.writeHead(404).end('{}');
    });
    await new Promise((done) => service.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${service.address().port}`;
    for (const name of urls) process.env[name] = origin;
    process.env.ELEVENLABS_API_KEY = 'test-voice';
    process.env.FAL_KEY = 'test-video';
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const viewport = { width: 1440, height: 960 };
    const page = await browser.newPage({ viewport, locale: 'zh-CN', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      if (window.top === window) window.openfilmHost = { version: 1, name: 'Desktop test' };
      localStorage.setItem('openfilm.language', 'zh-CN');
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'avatar');
    const script = '今天来看看，怎么把家里闲置的小阳台，变成一个可以坐下来喝茶的小角落。';
    const words = page.locator('[data-avatar-script]');
    const voice = page.locator('[data-avatar-voice]');
    const voiceId = () => voice.getAttribute('value');
    const search = page.locator('[data-avatar-voice-search]');
    const generate = page.locator('[data-avatar-generate]');
    const consent = page.locator('[data-avatar-consent]');
    const send = page.locator('[data-avatar-send]');
    const presenters = page.locator('[data-avatar-presenter]');
    const more = page.locator('[data-avatar-more]');
    const ids = () => presenters.evaluateAll((items) => items.map((e) => e.dataset.avatarPresenter));
    const featured = ['shuyan', 'aheng', 'xiaolu'];
    const choose = (id) => page.locator(`[data-avatar-presenter="${id}"]`).click();
    await voice.waitFor();
    assert.deepEqual(await ids(), featured);
    assert.equal(await page.locator('[data-avatar-presenter="shuyan"]').getAttribute('aria-pressed'), 'true');
    const firstVoice = await voiceId();
    const firstExample = await words.inputValue();
    assert.match(firstExample, /书/);
    const portraits = presenters.locator('img');
    assert.equal(await portraits.count(), 3);
    await portraits.evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
    await page.locator('[data-studio-avatar] small').filter({ hasText: /fal\.ai/i }).first().waitFor();
    if (screenshots) await page.screenshot({ path: join(screenshots, 'avatar.png') });
    await page.setViewportSize({ width: 900, height: 720 });
    assert.ok(await generate.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight),
      'the main action fits on a short desktop display');
    if (screenshots) {
      await page.screenshot({ path: join(screenshots, 'avatar-narrow.png') });
      await page.setViewportSize({ width: 480, height: 880 });
      await page.screenshot({ path: join(screenshots, 'avatar-480.png') });
    }
    await page.setViewportSize(viewport);
    const expand = page.locator('[data-avatar-focus]');
    await expand.click();
    assert.ok(!await words.isVisible(), 'focus mode frees the workspace for the portrait');
    const scale = page.locator('.av-scale');
    assert.equal(await scale.innerText(), '150%');
    await page.getByRole('button', { name: '放大', exact: true }).click();
    assert.equal(await scale.innerText(), '175%');
    const image = page.locator('.av-screen img');
    const offset = () => image.evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42);
    const beforePan = await offset();
    await image.hover();
    await page.mouse.down();
    await page.mouse.move(700, 360);
    await page.mouse.up();
    assert.notEqual(await offset(), beforePan);
    await scale.click();
    assert.equal(await offset(), 0);
    await page.keyboard.press('Escape');
    await words.waitFor();
    await page.locator('[data-avatar-presenter="shuyan"]').press('ArrowDown');
    assert.equal(await page.locator('[data-avatar-presenter="aheng"]').getAttribute('aria-pressed'), 'true');
    await more.click();
    assert.equal(await more.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await ids(), [...featured, 'qiaoan', 'chenyuan', 'xiaoman', 'zhouye']);
    assert.equal(await portraits.count(), 7);
    await portraits.evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
    await choose('chenyuan');
    const originalVoice = await voiceId();
    await more.click();
    assert.deepEqual(await ids(), featured);
    assert.equal(await voiceId(), originalVoice, 'collapsing the gallery keeps the selected presenter');
    assert.match(await page.locator('.av-current').innerText(), /陈远/);
    await choose('xiaolu');
    assert.match(await words.inputValue(), /咖啡/);
    const coffeeVoice = await voiceId();
    await choose('aheng');
    assert.match(await words.inputValue(), /餐桌/);
    await words.clear();
    assert.ok(await generate.isDisabled(), 'no paid request for blank text');
    await words.fill(script);
    await choose('xiaolu');
    assert.equal(await words.inputValue(), script, 'switching presenters preserves the edited script');
    assert.equal(await voiceId(), coffeeVoice);
    await page.locator('[data-avatar-clear]').click();
    assert.equal(await words.inputValue(), '');
    await page.locator('[data-avatar-undo]').click();
    assert.equal(await words.inputValue(), script);
    await page.locator('[data-avatar-example]').click();
    assert.match(await words.inputValue(), /咖啡/);
    await page.locator('[data-avatar-undo]').click();
    assert.equal(await words.inputValue(), script, 'the draft survives trying an example');
    await voice.click();
    await search.fill('no-such-voice-000');
    assert.equal(await page.locator('[data-avatar-voice-option]').count(), 0);
    await search.press('Escape');
    await search.waitFor({ state: 'hidden' });
    assert.equal(await voiceId(), coffeeVoice);
    await voice.click();
    await search.fill(firstVoice);
    await search.press('Enter');
    assert.equal(await voiceId(), firstVoice);
    await choose('aheng');
    assert.equal(await voiceId(), firstVoice, 'a manually selected voice survives switching presenters');
    await page.getByRole('button', { name: '使用推荐音色' }).click();
    const selected = await voiceId();
    assert.equal(new Set([firstVoice, coffeeVoice, selected]).size, 3, 'the featured presenters have distinct voices');
    const { voices } = JSON.parse(await readFile(new URL('../../packages/openfilm/library/voices.json', import.meta.url), 'utf8'));
    for (const [id, gender] of [[firstVoice, 'f'], [coffeeVoice, 'f'], [selected, 'm']]) {
      const paired = voices.find((v) => v.provider === 'elevenlabs' && v.id === id);
      assert.equal(paired?.gender, gender);
      assert.match(paired.language, /^zh(?:-|$)/);
    }
    assert.ok(!await consent.isVisible(), 'built-in presenters do not require a personal portrait release');
    assert.deepEqual(calls, [], 'casting and editing the script are free');
    await generate.click();
    await send.waitFor();
    await page.waitForFunction(() => document.querySelector('[data-avatar-player]')?.duration > 0);
    if (screenshots) await page.screenshot({ path: join(screenshots, 'avatar-result.png') });
    const preview = await page.locator('[data-avatar-player]').getAttribute('src');
    expectCalls('tts', 'video');
    assert.deepEqual(spoken, { text: script, voice: selected });
    const portrait = await readFile(new URL('../../plugins/avatar/portraits/aheng.jpg', import.meta.url));
    assert.ok(animated.image_url === `data:image/jpeg;base64,${portrait.toString('base64')}`, 'the selected built-in portrait');
    assert.ok(animated.audio_url === `data:audio/mpeg;base64,${audio.toString('base64')}`, 'the generated speech');
    assert.deepEqual(await clips(), [], 'previewing the take leaves the timeline untouched');
    // The workbench can remain mounted while the shell switches to Cut.
    await send.evaluate(button => {
      for (const detail of [1, 2]) button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    });
    await page.locator('[data-work-mode="cut"]').waitFor();
    await page.locator('[data-block-id][data-block-kind="video"]').waitFor();
    for (let i = 0; i < 100 && !(await clips()).length; i++) await page.waitForTimeout(100);
    const added = await clips();
    assert.equal(added.length, 1);
    assert.match(added[0].src, /^assets\/video\/.+\.mp4$/);
    assert.ok((await readFile(join(root, added[0].src))).equals(video), 'the clip plays the generated file');

    /* A failed render of a revised script leaves the new recording available for a video-only retry. */
    await showWorkbench(page, 'avatar');
    await send.waitFor();
    assert.equal(await words.inputValue(), script);
    assert.equal(await page.locator('[data-avatar-player]').getAttribute('src'), preview);
    const revised = '今天为你带来一条新的城市影像故事。';
    await words.fill(revised);
    await send.waitFor({ state: 'detached' });
    rejectVideo = true;
    await generate.click();
    await page.locator('[data-studio-avatar] [role="alert"]').waitFor();
    rejectVideo = false;
    expectCalls('tts', 'video');
    assert.equal(spoken.text, revised);
    const failed = animated;
    await generate.click();
    await send.waitFor();
    expectCalls('video');
    assert.ok(animated.image_url === failed.image_url && animated.audio_url === failed.audio_url);

    /* A personal portrait can still be imported, auditioned and approved before video generation. */
    await page.locator('[data-avatar-photo]').setInputFiles(photo);
    await consent.waitFor();
    const introduction = 'Welcome to today’s show. Let’s start with a short introduction.';
    await words.fill(introduction);
    await page.locator('[data-avatar-speech]').click();
    await page.waitForFunction(() => document.querySelector('[data-avatar-audio]')?.duration > 0);
    expectCalls('tts');
    assert.equal(spoken.text, introduction);
    assert.ok(await generate.isDisabled(), 'the recording alone does not authorize use of the portrait');
    await consent.check();
    await words.fill('A different script.');
    assert.ok(await generate.isDisabled(), 'changing the words invalidates approval');
    await words.fill(introduction);
    await generate.click();
    await send.waitFor();
    expectCalls('video');
    const personal = animated;
    assert.ok(personal.image_url === `data:image/png;base64,${(await readFile(photo)).toString('base64')}`, 'the uploaded portrait');
    await page.locator('[data-avatar-photo]').setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: await readFile(photo) });
    await send.waitFor({ state: 'detached' });
    assert.ok(!await consent.isChecked());
    assert.ok(await generate.isDisabled());
    await consent.check();
    assert.ok(await generate.isEnabled());

    /* A different model needs approval too. A retake leaves the clip already sent to Cut alone. */
    const model = page.locator('[data-studio-avatar] [data-model-tag="video"]');
    if (!await model.isVisible()) await page.locator('[data-avatar-advanced] > summary').click();
    await model.click();
    const next = personal.path.includes('omnihuman') ? /Kling Avatar/ : /OmniHuman/;
    await page.locator('[data-popover-panel]').getByText(next).first().click();
    assert.ok(!await consent.isChecked());
    assert.ok(await generate.isDisabled());
    await consent.check();
    await generate.click();
    await send.waitFor();
    expectCalls('video');
    assert.notEqual(animated.path, personal.path);
    assert.ok(animated.audio_url === personal.audio_url, 'the new model reuses the same recording');

    /* A project recording drives a built-in presenter directly, without another speech request. */
    await choose('xiaolu');
    await page.locator('[data-avatar-use-audio]').click();
    const tracks = page.locator('[data-avatar-track]');
    await tracks.click();
    const recording = page.locator('[role="option"] .of-menu-sub').filter({ hasText: /^assets\/audio\// }).last();
    const track = await recording.innerText();
    await page.keyboard.press('Escape');
    const short = join(scratch, 'too-short.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-i', line, '-t', '0.8', short]);
    await page.locator('[data-avatar-import-audio]').setInputFiles(short);
    await page.locator('[data-studio-avatar] .av-error').waitFor();
    assert.ok(await generate.isDisabled(), 'a recording shorter than the model minimum cannot start a render');
    expectCalls();
    await tracks.click();
    await page.getByRole('option').getByText(track, { exact: true }).click();
    await generate.click();
    await send.waitFor();
    expectCalls('video');
    assert.ok(animated.audio_url === `data:audio/mpeg;base64,${(await readFile(join(root, track))).toString('base64')}`);
    const coffeePortrait = await readFile(new URL('../../plugins/avatar/portraits/xiaolu.jpg', import.meta.url));
    assert.ok(animated.image_url === `data:image/jpeg;base64,${coffeePortrait.toString('base64')}`, 'the built-in portrait replaces the personal one');
    await showWorkbench(page, 'cut');
    assert.deepEqual(await clips(), added);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    if (service) await new Promise((done) => service.close(done));
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
