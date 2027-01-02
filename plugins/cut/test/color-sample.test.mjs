import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editor, hasFfmpeg, near } from './patches-editor.mjs';

const options = { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' };
const shot = { id: 'red:one', src: 'photo.png', time: [0, 4],
  style: '--of-local: 0 30 37.5 50 7 8 10 0 0 -100 0' };

// Sample the centre of the red quarter through the same stage message as the inspector.
async function sample(page, purpose, x = 0.375) {
  return page.evaluate(({ purpose, x }) => new Promise((resolve, reject) => {
    const film = document.querySelector('iframe[title="film"]:not([data-loading]):not([data-leaving])').contentWindow;
    const seq = crypto.randomUUID();
    const timer = setTimeout(() => reject(new Error('stage timeout')), 5000);
    function receive(e) {
      if (e.source !== film || e.data?.seq !== seq) return;
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      const { dataBase64, ...meta } = e.data.result;
      if (meta.error) return reject(new Error(meta.error));
      const offset = (Math.floor(meta.height / 2) * meta.width + Math.floor(meta.width * x)) * 4;
      resolve({ ...meta, rgb: [...atob(dataBase64).slice(offset, offset + 3)].map(s => s.charCodeAt(0)) });
    }
    window.addEventListener('message', receive);
    film.postMessage({ source: 'openfilm-studio', type: 'stage', op: 'sampleColorFrame', seq, id: 'red:one', purpose, time: 1 }, '*');
  }), { purpose, x });
}

test('original and picker precede local correction, final and fixed reference include it', options, async t => {
  const e = await editor(t, [shot], 30);
  await e.pick(0);
  await e.at(1);
  const screen = await e.shows(p => p[1][0] < 10 && p[2][1] > 120, 'local correction only on red');
  const frames = await Promise.all(['original', 'picker', 'final', 'reference'].map(p => sample(e.page, p)));
  t.diagnostic(JSON.stringify({ screen, frames }));
  for (const frame of frames.slice(0, 2)) assert.ok(near(frame.rgb, [170, 60, 55]));
  for (const frame of frames.slice(2)) assert.ok(near(frame.rgb, screen[1]), `${frame.rgb} vs screen ${screen[1]}`);
  assert.deepEqual(frames.map(f => f.purpose), ['original', 'picker', 'final', 'reference']);
  assert.deepEqual(frames.map(f => f.processing.finish), [false, false, true, true]);
  assert.ok(frames.every(f => f.clipId === shot.id && f.time === 1));
  assert.deepEqual(e.errors, []);
});

test('the final sample follows a timed grade during a drag, on release, after undo and on reopen', options, async t => {
  const e = await editor(t, [{ id: shot.id, src: shot.src, time: shot.time }], 30);
  const { page } = e;
  await e.at(1);
  const before = await e.shows(p => near(p[0], [110, 110, 110]), 'untouched gray');
  await page.locator('[data-add-color-layer]').click();
  await page.locator('[data-add-color-step]').click();
  const slider = page.locator('[data-color-layer-step="exposure"] input[type=range]').first();
  const b = await slider.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.65, b.y + b.height / 2, { steps: 8 });
  const changed = await e.shows(p => p[0][0] > before[0][0] + 24, 'drag preview');
  await page.mouse.up();
  const check = async (label, want) => {
    const screen = await e.shows(p => near(p[0], want[0]), label);
    const final = await sample(page, 'final', 0.125);
    t.diagnostic(`${label}: screen ${screen[0]}, final ${final.rgb}`);
    assert.ok(near(final.rgb, screen[0]), `${label}: ${final.rgb} vs ${screen[0]}`);
  };
  await check('on release', changed);
  for (const purpose of ['original', 'picker']) assert.ok(near((await sample(page, purpose, 0.125)).rgb, before[0]));
  assert.ok(near((await sample(page, 'reference', 0.125)).rgb, changed[0]));
  await e.undo();
  await check('one undo', before);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await check('redo', changed);
  await page.reload();
  await page.locator('[data-color-layer]').waitFor();
  await e.at(1);
  await check('reopened', changed);
  assert.deepEqual(e.errors, []);
});

test('scope and health measure the blackened quarter on screen, without asking the AI measurement endpoint', options, async t => {
  const e = await editor(t, [shot], 30);
  const { page } = e;
  let requests = 0;
  page.on('request', r => { if (r.url().endsWith('/color-measure')) requests++; });
  await e.pick(0);
  await e.at(1);
  await e.open('Color', 'Basic');
  const screen = await e.shows(p => p[1][0] < 10 && p[2][1] > 120, 'corrected red');
  await page.locator('[data-health-view="json"]').click();
  await page.locator('[data-health-action="measure"]').click();
  await page.locator('[data-health-json]').filter({ hasText: 'crushedPct' }).or(page.locator('[data-health-error]')).first().waitFor({ timeout: 6000 });
  const metrics = JSON.parse(await page.locator('[data-health-json]').innerText());
  const trace = await page.locator('[data-scope-mini="waveform"]').evaluate(canvas => {
    const x = Math.round(20 + (canvas.width - 24) * 0.375);
    const column = canvas.getContext('2d').getImageData(x, 0, 1, canvas.height).data;
    return Array.from({ length: canvas.height }, (_, y) => y).filter(y => column[y * 4 + 1] > 130 && column[y * 4] < 100);
  });
  t.diagnostic(JSON.stringify({ screen, trace, metrics, requests }));
  assert.ok(trace.some(y => y > 112), `expected a black waveform trace, got rows ${trace}`);
  assert.equal(requests, 0);
  assert.equal(metrics.clipId, shot.id);
  assert.equal(metrics.time, 1);
  assert.equal(metrics.measurePoint, 'final');
  assert.ok(metrics.crushedPct > 24 && metrics.crushedPct < 26);
  assert.deepEqual(e.errors, []);
});

test('seeking during a pin drops the old reply, then the new reference survives a seek', options, async t => {
  const e = await editor(t, [shot], 30);
  const { page } = e;
  // Register before Preview. A later listener on the same window can run after Preview already consumed the reply.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.addEventListener('message', function hold(event) {
      const { source, type, result } = event.data ?? {};
      if (source !== 'openfilm-film' || type !== 'stage' || result?.purpose !== 'reference' ||
          result.clipId !== 'red:one' || result.time !== 1 || !result.dataBase64 ||
          event.source !== document.querySelector('iframe[title="film"]:not([data-loading]):not([data-leaving])')?.contentWindow) return;
      event.stopImmediatePropagation();
      window.removeEventListener('message', hold, true);
      window.releasePin = () => window.dispatchEvent(new MessageEvent('message', { data: event.data, origin: event.origin, source: event.source }));
    }, true);
  });
  await page.reload();
  await page.locator('[data-timeline] [data-block-id]').first().waitFor();
  await e.pick(0);
  await e.open('Color', 'Basic');
  const seek = async seconds => {
    await e.at(seconds);
    await page.waitForFunction(s => document.querySelector('[data-timeline] [role="slider"]')?.getAttribute('aria-valuenow') === String(s * 1000) &&
      document.querySelector('[data-viewer-timecode]')?.textContent?.includes(`00:00:0${s}:00`), seconds);
  };
  await seek(1);
  const pin = page.locator('[data-match-action="pin"]');
  const thumb = page.locator('[data-match-thumb]');
  await pin.click();
  await page.waitForFunction(() => !!window.releasePin);
  await seek(2);
  assert.ok(await pin.isDisabled(), 'capture must still be pending before release');
  assert.equal(await thumb.count(), 0, 'the first reply was genuinely held');
  await page.evaluate(() => window.releasePin());
  await e.until(() => pin.isEnabled(), 'pin completed');
  assert.equal(await thumb.count(), 0, 'old result must not replace the reference');
  await pin.click();
  const fixed = await thumb.getAttribute('src');
  assert.equal(await thumb.getAttribute('title'), 'red:one · 2.000s');
  await seek(3);
  assert.equal(await thumb.getAttribute('src'), fixed);
  assert.equal(await thumb.getAttribute('title'), 'red:one · 2.000s');
  assert.deepEqual(e.errors, []);
});

test('final and reference include the clip CSS after the local correction, picker stays before it', options, async t => {
  const e = await editor(t, [{ ...shot, style: `${shot.style}; filter: invert(1)` }], 30);
  await e.pick(0);
  await e.at(1);
  const screen = await e.shows(p => p[1].every(n => n > 245) && p[0][0] < 155, 'CSS inverts the dark patch');
  const frames = await Promise.all(['picker', 'final', 'reference'].map(p => sample(e.page, p)));
  t.diagnostic(JSON.stringify({ screen, frames }));
  assert.ok(near(frames[0].rgb, [170, 60, 55]));
  for (const frame of frames.slice(1)) assert.ok(near(frame.rgb, screen[1]), `${frame.rgb} vs screen ${screen[1]}`);
});

test('a graded clip with a punctuation id retains its original and pre-local pixels, switching clips clears the readings', options, async t => {
  const e = await editor(t, [shot, { id: 'plain', src: 'photo.png', at: 4, time: [0, 4] }], 30);
  const { page } = e;
  await e.pick(0);
  await e.at(1);
  await e.open('Color', 'Basic');
  await e.type('color-exposure', 1);
  const screen = await e.shows(p => p[0][0] > 135 && p[1][0] < 10, 'bright grade before local correction');
  const frames = await Promise.all(['original', 'picker', 'final'].map(p => sample(page, p)));
  t.diagnostic(JSON.stringify({ screen, frames }));
  assert.ok(near(frames[0].rgb, [170, 60, 55]));
  assert.ok(frames[1].rgb[0] > 190 && (frames[1].processing.grade || frames[1].processing.lut));
  assert.ok(near(frames[2].rgb, screen[1]));
  await page.locator('[data-health-view="json"]').click();
  const metrics = async () => JSON.parse(await page.locator('[data-health-json]').innerText());
  await e.until(async () => (await metrics())?.clipId === shot.id, 'initial reading');
  await e.at(5);
  await page.locator('[data-health-error]').waitFor();
  assert.equal(await metrics(), null);
  await e.pick(1);
  await e.open('Color', 'Basic');
  await page.locator('[data-health-view="json"]').click();
  await e.until(async () => (await metrics())?.clipId === 'plain', 'new reading');
  assert.equal((await metrics()).crushedPct, 0);
  assert.deepEqual(e.errors, []);
});

test('video samples identify the decoded source time and keep live LUT pixels out of the original', options, async t => {
  const e = await editor(t, [{ id: shot.id, src: 'shot.mp4', time: [1, 4] }]);
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(1);
  const plain = await e.shows(p => p[1][0] > 155 && p[1][0] < 190, 'decoded red');
  await e.type('color-exposure', 1);
  const screen = await e.shows(p => p[1][0] > plain[1][0] + 35, 'live graded red');
  const frames = await Promise.all(['original', 'picker', 'final'].map(p => sample(e.page, p)));
  t.diagnostic(JSON.stringify({ plain, screen, frames }));
  assert.ok(frames.every(f => Math.abs(f.currentTime - 2) < 0.04));
  assert.ok(near(frames[0].rgb, plain[1], 10));
  assert.equal(frames[0].processing.lut, false);
  for (const frame of frames.slice(1)) {
    assert.equal(frame.processing.lut, true);
    assert.ok(near(frame.rgb, screen[1]), `${frame.rgb} vs screen ${screen[1]}`);
  }
  assert.deepEqual(e.errors, []);
});

test('paused video red hue final samples match every patch on the real screen', options, async t => {
  const e = await editor(t, [{ id: shot.id, src: 'shot.mp4', time: [0, 4] }]);
  await e.pick(0);
  await e.open('Color', 'HSL');
  await e.at(1);
  const places = [0.125, 0.375, 0.625, 0.875];
  await e.until(async () => Math.abs((await sample(e.page, 'final')).currentTime - 1) < 0.04, 'decoded at the playhead');
  const plain = await e.shows(p => p[1][0] > p[1][1] + 60, 'decoded four-patch video');
  const before = await Promise.all(places.map(x => sample(e.page, 'final', x)));
  for (const [i, frame] of before.entries()) {
    assert.ok(near(frame.rgb, plain[i], 3), `ungraded patch ${i}: ${frame.rgb} vs real screen ${plain[i]}`);
  }
  const reference = await sample(e.page, 'reference');
  assert.ok(near(reference.rgb, plain[1], 3), `ungraded reference: ${reference.rgb} vs ${plain[1]}`);
  await e.type('color-red-hue', 100);
  await e.until(async () => {
    const frame = await sample(e.page, 'final', 0.125);
    return frame.processing.lut && !frame.baking && Math.abs(frame.currentTime - 1) < 0.04;
  }, 'stable live LUT sample');
  const screen = await e.until(async () => {
    const actual = await e.patches();
    const frame = await sample(e.page, 'final', 0.125);
    if (!near(frame.rgb, actual[0], 3)) throw new Error(`${frame.rgb} vs ${actual[0]}`);
    return actual;
  }, 'graded pixels on the real screen');
  const frames = await Promise.all(places.map(x => sample(e.page, 'final', x)));
  const rgb = frames.map(frame => frame.rgb);
  t.diagnostic(JSON.stringify({ plain, screen, rgb, processing: frames.map(frame => frame.processing) }));
  assert.notDeepEqual(rgb[1], plain[1], 'red hue changed the red patch');
  assert.ok(plain[1][0] - screen[1][0] > 8, `red hue must lower the real-screen red channel by more than 8: ${plain[1]} -> ${screen[1]}`);
  for (const [i, frame] of frames.entries()) {
    assert.ok(near(frame.rgb, screen[i], 3), `patch ${i}: ${frame.rgb} vs real screen ${screen[i]}`);
  }
  assert.deepEqual(e.errors, []);
});
