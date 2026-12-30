// Two shots keep their own grades. One time range above them carries every step through the cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { runColorFilterAction } from '@openfilm/film/color-ledger-actions';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { colorGet, colorFilterApply } from '../../plugins/cut/color-actions.mjs';

const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const shots = process.env.OPENFILM_COLOR_SCREENSHOTS;

async function studioProject(t, name) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-timed-color-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR', 'AGENT', 'HOST_NOTES'].map(k => 'OPENFILM_' + k);
  const saved = new Map(names.map(k => [k, process.env[k]]));
  let studio, browser, page;
  t.after(async () => {
    if (!t.passed && page && shots) await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {});
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  for (const name of names) process.env[name] = join(scratch, name.toLowerCase());
  delete process.env.OPENFILM_HOST_NOTES;
  delete process.env.OPENFILM_AGENT;
  const root = join(process.env.OPENFILM_LIBRARY, name), film = join(root, 'film.html');
  await mkdir(join(root, 'assets'), { recursive: true });
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ executablePath: process.env.OPENFILM_TEST_CHROME, headless: true, args: ['--use-angle=swiftshader'] });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN', reducedMotion: 'reduce' });
  page.setDefaultTimeout(12_000);
  await page.addInitScript(() => { if (location.protocol === 'http:') localStorage.setItem('openfilm.language', 'zh'); });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const navigate = async () => {
    const project = await openProject(root);
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
  };
  return { root, film, page, errors, navigate };
}

test('shot grades stay in the inspector and a timed grade spans the cut, trims, moves and reopens', { timeout: 120_000, skip: !ffmpeg && 'no ffmpeg' }, async t => {
  const { root, film, page, errors, navigate } = await studioProject(t, 'Two shots');
  const ids = ['first', 'second'];
  for (const [i, id] of ids.entries()) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=0x${i ? '777777' : '555555'}:s=320x180:r=4:d=4`, '-c:v', 'libx264', '-threads', '1', join(root, 'assets', `${id}.mp4`)]);
  await writeFile(film, filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: ids.map((id, i) => ({ id, src: `assets/${id}.mp4`, at: i * 4, time: [0, 4] })) }] }));
  const manual = await runColorFilterAction(root, { action: { kind: 'add', origin: 'user', label: 'Exposure', clipIds: ids, baseParams: { adjust: { exposure: 0.25 } } } });
  assert.ok(manual.ok, manual.error);
  assert.equal(manual.origin, 'user');
  process.env.OPENFILM_AGENT = 'app:conv-timed-color';
  const baseRev = (await colorGet({ clipId: 'first' }, { project: root })).data.stateRev;
  const ai = await colorFilterApply({ kind: 'add', clipId: 'first', baseRev, label: 'Contrast', baseParams: { adjust: { contrast: 6 } }, amount: 1 }, { project: root });
  assert.ok(ai.ok, JSON.stringify(ai.lines));
  delete process.env.OPENFILM_AGENT;
  const doc = async () => readFilmFile(await readFile(film, 'utf8')).doc;
  const original = await doc();
  assert.equal(original.colorLayers, undefined);
  const ledger = () => readFile(join(root, '.openfilm/color-events.jsonl'), 'utf8');
  const oldEvents = await ledger();
  const has = async (check, why) => {
    let layers;
    for (let i = 0; i < 120; i++) {
      layers = (await doc()).colorLayers ?? [];
      if (check(layers)) return layers;
      await page.waitForTimeout(50);
    }
    assert.fail([why, JSON.stringify(layers), ...errors].join('\n'));
  };
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
  const add = page.locator('[data-add-color-layer]'), panel = page.locator('[data-color-layer-inspector]');
  const bars = page.locator('[data-color-layer]'), marker = page.locator('[data-shot-grade="first"]');
  const step = key => panel.locator(`[data-color-layer-step="${key}"]`);
  const open = async () => {
    await navigate();
    await page.locator('[data-color-filter-head-state="on"]').waitFor();
    await marker.waitFor();
    assert.equal(await page.locator('[data-shot-grade]').count(), 2);
    assert.equal(await page.locator('[data-color-filter-dot],[data-color-filter-pill]').count(), 0);
    assert.equal(await marker.innerText(), '校色');
    assert.equal(await add.count(), 1);
  };
  await open();
  assert.deepEqual(await marker.evaluate(el => {
    const clip = el.closest('[data-block-id]').getBoundingClientRect(), mark = el.getBoundingClientRect();
    return [clip.bottom - mark.bottom, mark.height, getComputedStyle(el).backgroundColor, getComputedStyle(el.querySelector('svg')).color];
  }), [4, 12, 'rgb(37, 88, 98)', 'rgb(152, 245, 220)']);
  assert.equal(await bars.count(), 0);
  await add.click();
  await panel.waitFor();
  const [first] = await has(ls => ls.length === 1, 'new layer was not saved');
  assert.deepEqual([first.startMs, first.endMs, first.steps], [0, 8000, []]);
  const bar = page.locator(`[data-color-layer="${first.id}"]`);
  const number = async (key, value, index = 0) => {
    const input = step(key).locator('input[data-insp-field]').nth(index);
    await input.fill(String(value));
    await input.press('Enter');
  };
  for (const [key, n] of [['exposure', 1], ['contrast', 25], ['temperature', 60]]) {
    await panel.locator('select').selectOption(key);
    await panel.locator('[data-add-color-step]').click();
    await number(key, n);
    await has(ls => ls[0]?.steps.some(s => s.key === key && s.value === n), `missing ${key}`);
  }
  assert.equal(await bars.count(), 1);
  const [full] = await has(ls => ls[0]?.steps.length === 3, 'missing steps');
  assert.deepEqual(full.steps.map(s => [s.key, s.origin]), [['exposure', 'user'], ['contrast', 'user'], ['temperature', 'user']]);
  await shot('full-range');
  const toggle = step('contrast').locator('button[aria-pressed]');
  await toggle.click();
  await has(ls => ls[0].steps[1].enabled === false, 'disable');
  await toggle.click();
  await has(ls => ls[0].steps[1].enabled === true, 'enable');
  const contrast = step('contrast');
  const strength = contrast.locator('input[data-insp-field]').nth(1);
  assert.equal(await strength.inputValue(), '100');
  assert.equal(await contrast.locator('input[type=range]').nth(1).getAttribute('min'), '0');
  await strength.fill('55');
  await strength.press('Escape');
  await has(ls => (ls[0].steps[1].amount ?? 1) === 1, 'cancel strength');
  await number('contrast', 70, 1);
  await has(ls => ls[0].steps[1].amount === 0.7, 'strength');
  await step('contrast').getByRole('button', { name: /上移|Move up/ }).click();
  await has(ls => ls[0].steps[0].key === 'contrast', 'move step');
  await step('contrast').getByRole('button', { name: /下移|Move down/ }).click();
  await has(ls => ls[0].steps[0].key === 'exposure', 'move back');
  await step('temperature').getByRole('button', { name: /删除步骤|Remove step/ }).click();
  await has(ls => ls[0].steps.length === 2, 'delete step');
  const undo = () => page.keyboard.press('ControlOrMeta+z');
  const redo = () => page.keyboard.press('ControlOrMeta+Shift+z');
  await undo();
  await has(ls => ls[0].steps[2]?.value === 60, 'undo step deletion');
  const width = (await bar.boundingBox()).width;
  const drag = async (item, side, seconds) => {
    const handle = side ? item.locator(`[data-color-edge="${side}"]`) : item;
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + seconds * width / 8, y, { steps: 8 });
    await page.mouse.up();
  };
  const interval = (start, end) => has(ls => ls[0]?.startMs === start && ls[0]?.endMs === end, `expected ${start}–${end}`);
  await drag(bar, 'start', 1);
  await interval(1000, 8000);
  await drag(bar, 'end', -1);
  const [trimmed] = await interval(1000, 7000);
  await drag(bar, null, -1);
  await interval(0, 6000);
  await undo();
  await interval(1000, 7000);
  await redo();
  await interval(0, 6000);
  await undo();
  await interval(1000, 7000);
  await add.click();
  const [, added] = await has(ls => ls.length === 2, 'second layer');
  const second = page.locator(`[data-color-layer="${added.id}"]`);
  const rowY = async () => Promise.all([bar, second].map(async b => (await b.boundingBox()).y));
  const [y1, y2] = await rowY();
  assert.ok(y2 < y1, 'new overlapping grades go above the previous grade');
  await shot('overlap');
  await drag(second, 'start', 7);
  await has(ls => ls[1]?.startMs === 7000, 'trim second to meet the first');
  const [y3, y4] = await rowY();
  assert.equal(y3, y4, 'adjacent grades share one row');
  await panel.getByRole('button', { name: /删除调色层|Remove color layer/ }).click();
  await has(ls => ls.length === 1, 'remove layer');
  await open();
  await bar.click();
  await panel.waitFor();
  assert.deepEqual((await doc()).colorLayers, [trimmed]);
  assert.deepEqual((await doc()).tracks, original.tracks);
  assert.equal(await ledger(), oldEvents);
  assert.equal(await panel.locator('[data-color-layer-step]').count(), 3);
  await shot('reopened');
  const picture = page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first();
  const player = page.locator('[data-project-player]');
  await player.getByRole('button', { name: /^(播放|Play)$/ }).click();
  for (const second of [0, 2, 3, 4, 6, 7]) {
    await page.waitForFunction(s => {
      const code = document.querySelector('[data-viewer-timecode]')?.textContent?.split(' / ')[0];
      return code?.startsWith(`00:00:0${s}:`) && Number(code.slice(-2)) >= 6;
    }, second);
    const rect = await picture.boundingBox();
    const png = await page.screenshot({ clip: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: 8, height: 8 } });
    const code = await player.locator('[data-viewer-timecode]').textContent();
    assert.ok(code.startsWith(`00:00:0${second}:`), `missed playback sample at ${second}s`);
    const rgb = [...execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: png }).subarray(0, 3)];
    t.diagnostic(`${code} RGB ${rgb}`);
    assert.ok(rgb[0] > 80, 'decoded shot is visible');
    assert.equal(rgb[0] - rgb[2] > 5, second > 0 && second < 7, `warmth at ${code}`);
    if (second === 4) await shot('playing');
  }
  await player.getByRole('button', { name: /^(暂停|Pause)$/ }).click();
  await page.keyboard.press('Home');
  await marker.click();
  const card = page.locator('[data-workspace-inspector] [data-color-filter-card][data-filter-clip="first"]');
  await card.waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(await card.locator('[data-color-step]').count(), 2);
  for (const kind of ['ai', 'user']) {
    const badge = card.locator(`[data-color-step] [data-color-filter-badge="${kind}"]`);
    await badge.waitFor();
    await badge.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.ok(await badge.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }), `${kind} badge is outside the visible inspector`);
  }
  await shot('shot-grade');
  await card.locator('[data-color-step] button[title="Contrast"]').click();
  await card.locator('[data-color-filter-param-editable="1"]').first().click();
  await card.locator('[data-color-filter-param-inc]').click();
  for (let i = 0; i < 100 && (await ledger()) === oldEvents; i++) await page.waitForTimeout(60);
  assert.notEqual(await ledger(), oldEvents, 'shot adjustment made no ledger change');
  await card.locator('[data-color-filter-badge="ai-edited"]').waitFor();
  const savedFirst = (await colorGet({ clipId: 'first' }, { project: root })).data.ledger.filters;
  assert.ok(savedFirst.some(f => f.origin === 'agent' && f.editedByPerson && f.baseParams.adjust.contrast > 6));
  assert.deepEqual((await doc()).tracks[0].clips[1], original.tracks[0].clips[1]);
  assert.deepEqual((await doc()).colorLayers, [trimmed]);
  assert.deepEqual(errors, []);
});

test('the playhead crosses all 12 pixels of the eighth shot grade and both trim edges stay usable', {
  timeout: 100_000, skip: !ffmpeg && 'no ffmpeg',
}, async t => {
  const { root, film, page, errors, navigate } = await studioProject(t, 'Timeline');
  const clips = [];
  let start = 0;
  for (const [i, length] of [2, 8, 11, 10, 7, 10, 7, 14, 2, 9].entries()) {
    const id = String(i + 1).padStart(2, '0'), src = `assets/${id}.mp4`;
    const audio = i === 5 ? ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac'] : [];
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=12:d=2,hue=h=${i * 31}`, ...audio, '-c:v', 'libx264', '-threads', '1', join(root, src)]);
    clips.push({ id: `s${id}`, src, at: start / 10, time: [0, length / 10] });
    start += length;
  }
  const steps = [{ id: 'light', key: 'exposure', value: 0.2, origin: 'user' }, { id: 'tone', key: 'contrast', value: 8, origin: 'user' }, { id: 'warm', key: 'temperature', value: 20, origin: 'user' }];
  const colorLayers = [{ id: 'base', startMs: 0, endMs: 8000, steps }, { id: 'over', startMs: 4100, endMs: 7200, steps: [{ id: 'sat', key: 'saturation', value: -10, origin: 'user' }] }];
  await writeFile(film, filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }], colorLayers }));
  const clipIds = ['s01', 's02', 's05', 's06', 's07', 's08', 's09', 's10'];
  const added = await runColorFilterAction(root, { action: { kind: 'add', origin: 'user', label: 'Contrast', clipIds, baseParams: { adjust: { contrast: 6 } } } });
  assert.ok(added.ok, added.error);
  const read = async () => readFilmFile(await readFile(film, 'utf8')).doc;
  const initial = await read();
  assert.deepEqual(initial.colorLayers, colorLayers);
  await navigate();
  const marker = id => page.locator(`[data-shot-grade="${id}"]`);
  const block = id => marker(id).locator('xpath=ancestor::*[@data-block-id]');
  await page.locator('[data-color-filter-head-state="on"]').waitFor();
  await block('s08').locator('[data-thumb-cell], img').first().waitFor({ timeout: 25_000 });
  await block('s06').locator('[data-audio-band="on"]').waitFor();
  assert.deepEqual(await page.locator('[data-shot-grade]').evaluateAll(els => els.map(el => el.dataset.shotGrade).sort()), clipIds);
  const base = await page.locator('[data-color-layer="base"]').boundingBox();
  const over = await page.locator('[data-color-layer="over"]').boundingBox();
  assert.ok(over.y < base.y && over.x > base.x && over.x < base.x + base.width);
  const sizes = await page.locator('[data-shot-grade]').evaluateAll(els => els.map(el => {
    const box = el.getBoundingClientRect(), svg = el.querySelector('svg').getBoundingClientRect();
    const clip = el.closest('[data-block-id]'), rect = clip.getBoundingClientRect();
    return { id: el.dataset.shotGrade, width: box.width, height: box.height, caption: el.innerText, offset: rect.bottom - box.bottom,
      centered: Math.abs(box.x + box.width / 2 - svg.x - svg.width / 2) < 1, icon: svg.width,
      edges: [box.x + 1, box.right - 1].map(x => document.elementFromPoint(x, box.y + 6)?.closest('[data-trim]')?.dataset.trim) };
  }));
  t.diagnostic(`Graded widths: ${sizes.map(s => `${s.id}=${s.width}`).join(', ')}`);
  assert.ok(sizes.some(s => s.width < 44) && sizes.some(s => s.width >= 44));
  for (const s of sizes) {
    assert.deepEqual([s.height, s.offset, s.icon, s.caption], [12, 4, 10, s.width < 44 ? '' : '校色'], s.id);
    if (s.width < 44) assert.ok(s.centered);
    assert.deepEqual(s.edges, ['start', 'end'], s.id);
  }
  const wide = block('s08');
  assert.match(await wide.locator('[data-pin]').innerText(), /08\.mp4\s*1\.4s/);
  await marker('s08').click();
  await page.locator('[data-color-filter-card][data-filter-clip="s08"]').waitFor();
  const mark = await marker('s08').boundingBox();
  const thumb = await wide.locator('[data-thumb-cell], img').first().boundingBox();
  assert.ok(thumb.height > 0 && thumb.y + thumb.height <= mark.y);
  const sound = block('s06');
  await sound.hover();
  const volume = await sound.locator('[data-volume-line]').boundingBox();
  assert.ok(volume.y + volume.height <= (await marker('s06').boundingBox()).y);
  const knob = page.locator('[data-zoom-bleed] span[role="presentation"]');
  const head = await knob.boundingBox();
  const region = { x: 0, y: Math.floor(head.y - 38), width: 1600, height: 1000 - Math.floor(head.y - 38) };
  const before = await page.screenshot({ clip: region });
  await page.mouse.move(head.x + head.width / 2, head.y + 8);
  await page.mouse.down();
  await page.mouse.move(mark.x + mark.width * 0.43, head.y + 8, { steps: 12 });
  await page.mouse.up();
  await page.mouse.move(24, 50);
  await page.waitForFunction(() => document.querySelector('[data-viewer-timecode]')?.textContent.startsWith('00:00:06:'));
  const line = await page.locator('[data-zoom-bleed] > div > div').boundingBox();
  assert.ok(line.x > mark.x + 44 && line.x < mark.x + mark.width - 10);
  const png = await page.screenshot({ clip: region, path: shots && join(shots, 'timeline-08.png') });
  const sample = image => {
    const data = execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: image, maxBuffer: region.width * region.height * 3 });
    const rgb = (x, y) => [...data.subarray(3 * (y * region.width + x), 3 * (y * region.width + x + 1))];
    const x = Math.round(line.x), y = Math.round(mark.y) - region.y;
    // The translated playhead can cover three antialiased columns. Sample untouched paint on both sides.
    return [x - 3, x - 1, x, x + 1, x + 3].map(col => Array.from({ length: 12 }, (_, dy) => rgb(col, y + dy)));
  };
  const crossed = columns => columns.slice(1, 4).some(col => col.every(([r, g, b]) => r > 115 && g > 130 && b > 135));
  assert.ok(!crossed(sample(before)), 'the same footer without the playhead must fail the crossing check');
  const columns = sample(png);
  t.diagnostic(`Playhead x=${line.x}, footer y=${mark.y}, RGB across the line: ${JSON.stringify(columns.map(c => c[6]))}`);
  assert.ok(crossed(columns), `gap in playhead: ${JSON.stringify(columns)}`);
  for (const side of [columns[0], columns[4]]) assert.ok(side.every(([r, g, b]) => r === 37 && g === 88 && b === 98), 'teal beside the playhead');
  if (shots) await page.screenshot({ clip: { x: Math.round(line.x) - 616, y: region.y + 4, width: 804, height: 274 }, path: join(shots, 'playhead-08.png') });
  for (const edge of ['end', 'start']) {
    const x = edge === 'end' ? mark.x + mark.width - 2 : mark.x + 2;
    await page.mouse.move(x, mark.y + 6);
    await page.mouse.down();
    await page.mouse.move(x + (edge === 'end' ? -38 : 38), mark.y + 6, { steps: 8 });
    if (shots) await page.screenshot({ clip: region, path: join(shots, `trim-${edge}.png`) });
    await page.mouse.up();
    const current = async () => (await read()).tracks[0].clips.find(c => c.id === 's08');
    for (let n = 0; n < 100 && (await current()).time.join() === '0,1.4'; n++) await page.waitForTimeout(40);
    const [from, to] = (await current()).time;
    assert.ok(edge === 'end' ? from === 0 && to < 1.4 : from > 0 && to === 1.4, `${edge} trim: ${from}, ${to}`);
    assert.deepEqual((await read()).colorLayers, colorLayers);
    await page.keyboard.press('ControlOrMeta+z');
    for (let n = 0; n < 100 && (await current()).time.join() !== '0,1.4'; n++) await page.waitForTimeout(40);
    assert.deepEqual((await read()).tracks, initial.tracks);
  }
  const earlier = await block('s02').boundingBox();
  await page.mouse.move(mark.x + 24, mark.y - 12);
  await page.mouse.down();
  // The body of the target replaces it. Its left edge inserts before it.
  await page.mouse.move(earlier.x + 4, mark.y - 12, { steps: 16 });
  await page.locator('[data-insert-point="200"]').waitFor({ timeout: 3000 });
  await page.mouse.up();
  const moved = async () => (await read()).tracks[0].clips.find(c => c.id === 's08');
  for (let n = 0; n < 100 && (await moved())?.at === 5.5; n++) await page.waitForTimeout(40);
  const shot = await moved();
  assert.equal(shot?.at, 0.2, 'eighth shot inserted between the first two shots');
  assert.deepEqual((await read()).tracks[0].clips.map(c => c.id), ['s01', 's08', 's02', 's03', 's04', 's05', 's06', 's07', 's09', 's10']);
  assert.equal(shot.style, initial.tracks[0].clips[7].style);
  assert.ok(shot.style.includes(added.layerPath));
  assert.ok((await marker('s08').boundingBox()).x < earlier.x + earlier.width + 5);
  assert.deepEqual((await read()).colorLayers, colorLayers);
  await page.keyboard.press('ControlOrMeta+z');
  for (let n = 0; n < 100 && (await moved())?.at !== 5.5; n++) await page.waitForTimeout(40);
  assert.deepEqual((await read()).tracks, initial.tracks);
  await page.locator('[data-timeline] input.tl-zoom').press('Home');
  await page.waitForFunction(() => document.querySelector('[data-timeline] input.tl-zoom')?.value === '0');
  const tiny = page.locator('[data-block-kind="video"][data-block-title="01.mp4"]');
  const tinyWidth = (await tiny.boundingBox()).width;
  t.diagnostic(`Minimum zoom first clip: ${tinyWidth}px`);
  assert.ok(tinyWidth < 27);
  assert.equal(await tiny.locator('[data-shot-grade="s01"] svg').count(), 1, 'grade at minimum zoom');
  assert.equal(await marker('s01').innerText(), '');
  const icon = await marker('s01').locator('svg').boundingBox();
  assert.ok(tinyWidth <= 8 && icon.width > 0 && icon.width <= tinyWidth);
  if (shots) await page.screenshot({ clip: region, path: join(shots, 'minimum-zoom.png') });
  assert.deepEqual(errors, []);
});

test('the shortest track keeps its shot grade below the waveform and its volume handle', {
  timeout: 60_000, skip: !ffmpeg && 'no ffmpeg',
}, async t => {
  const { root, film, page, errors, navigate } = await studioProject(t, 'Short track');
  const src = 'assets/sound.mp4';
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=12:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', '-c:v', 'libx264', '-threads', '1', join(root, src)]);
  const tracks = ['overlay', 'main'].map(id => ({ clips: [{ id, src, time: [0, 2] }] }));
  await writeFile(film, filmHtml({ stage: { w: 320, h: 180 }, tracks }));
  const added = await runColorFilterAction(root, { action: { kind: 'add', origin: 'user', label: 'Contrast', clipIds: ['overlay'], baseParams: { adjust: { contrast: 6 } } } });
  assert.ok(added.ok, added.error);
  await navigate();
  const mark = page.locator('[data-shot-grade="overlay"]');
  const block = mark.locator('xpath=ancestor::*[@data-block-id]');
  await block.locator('[data-audio-band="on"] canvas').waitFor();
  const handle = page.locator('[data-lane-type="visual"]:not([data-main-track]) [data-track-resize]');
  const grip = await handle.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-block-kind="video"]')].some(el => el.getBoundingClientRect().height === 27));
  assert.equal(await mark.count(), 1, 'grade on a 28px sound-bearing picture track');
  assert.equal((await block.boundingBox()).height, 27, 'the graded clip itself must be on the shortest track');
  await block.hover();
  const footer = await mark.boundingBox(), wave = await block.locator('[data-audio-band="on"]').boundingBox();
  const volume = await block.locator('[data-volume-line]').boundingBox();
  assert.ok(footer.height >= 8 && wave.height >= 8 && wave.y + wave.height <= footer.y);
  assert.ok(volume.y >= wave.y && volume.y + volume.height <= footer.y);
  assert.match(await block.locator('[data-pin]').innerText(), /sound\.mp4/);
  await mark.click();
  await page.locator('[data-color-filter-card][data-filter-clip="overlay"]').waitFor();
  assert.deepEqual(errors, []);
});
