// A mask that goes with what is under it: put over something that moves in the footage and followed from the playhead to
// both ends of the clip, as keyframes in one step; what is shown is that thing at every moment. Only what is asked to
// follow does. Lost, it says where and goes there; stopped, nothing is written; and where nothing stands out it says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { maskOf, valueAt } from '@openfilm/film/page';
import { hasFfmpeg, editor } from './patches-editor.mjs';

/** The thing's middle at a second of the video, % of the picture. */
const GOES = { x: '100+70*t', y: '110+44*sin(1.6*t)' };
const middle = (t) => [((156 + 70 * t) / 640) * 100, ((166 + 44 * Math.sin(1.6 * t)) / 360) * 100];

/** What film.html says, but for the empty style block an undone keyframe leaves. */
const said = (html) => html.replace(/\s*<style>\s*<\/style>/, '');

/** The mask page with a rectangle over the thing as it is at `s`. */
async function overThing(e, s, place = middle) {
  const { inspector } = e;
  await e.pick(0);
  await e.open('Picture', 'Mask');
  await e.at(s);
  await inspector.locator('[data-mask-shape="rect"] button').click();
  await e.until(async () => /mask-image/.test(await e.style()), 'a mask');
  const [x, y] = place(s);
  for (const [name, value] of [['Mask center X', x], ['Mask center Y', y], ['Mask width', (100 / 640) * 100], ['Mask height', (100 / 360) * 100]]) {
    const field = inspector.locator('[data-section="mask-shape"]').getByRole('textbox', { name, exact: true });
    await field.click(); await field.fill(String(Math.round(value * 100) / 100)); await field.press('Enter');
  }
  await e.until(async () => Math.abs((await e.maskNow()).x - x) < 0.1 && Math.abs((await e.maskNow()).h - (100 / 360) * 100) < 0.1, 'over the thing');
}
async function open(t, clips, moving = GOES) {
  const e = await editor(t, clips, 25, { moving });
  e.maskNow = async () => {
    const css = new Map((await e.style()).split(/;\s*(?=[a-z-]+\s*:)/).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
    return maskOf(css.get('mask-image'), css.get('mask-composite'), { w: 640, h: 360 });
  };
  e.motionNow = async (n = 0) => (await e.rows())[n].motion;
  e.follow = () => e.inspector.locator('[data-follow-start]').click();
  return e;
}

test('a mask over something goes with it to both ends of the clip, one step to undo; what is not asked for stays', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await open(t, [{ id: 'one', src: 'moving.mp4', time: [0, 4] }]);
  const { inspector, until, text } = e;
  await overThing(e, 2);
  const before = await text();
  /* its size and its turn are not to follow */
  for (const name of ['Size', 'Rotation']) await inspector.locator('[data-section="mask-follow"]').getByRole('switch', { name, exact: true }).click();
  await e.follow();
  const motion = await until(async () => { const m = await e.motionNow(); return m['mask-x']?.length > 1 && m; }, 'its keyframes');
  assert.deepEqual(Object.keys(motion).sort(), ['mask-x', 'mask-y']);
  for (const s of [0, 0.6, 1.4, 2, 2.8, 3.5, 3.96]) {
    const [x, y] = middle(s);
    assert.ok(Math.abs(valueAt('mask-x', motion['mask-x'], s) - x) < 0.5 && Math.abs(valueAt('mask-y', motion['mask-y'], s) - y) < 0.8,
      `at ${s}: ${valueAt('mask-x', motion['mask-x'], s)}, ${valueAt('mask-y', motion['mask-y'], s)} and not ${x}, ${y}`);
  }
  assert.ok(motion['mask-x'].length < 40, `${motion['mask-x'].length} keyframes`);
  assert.equal(await inspector.locator('[data-follow-said]').count(), 0, 'nothing to say when it went to the end');
  /* what is shown is the thing, wherever it is: light where it is, nothing beside it */
  const alone = async (s) => {
    await e.at(s);
    const [x, y] = middle(s), beside = x > 50 ? x - 22 : x + 22;
    await until(async () => { const [dark, ...in_] = await e.colors([[beside / 100, y / 100], ...[-5, -2, 1, 4].map((d) => [(x + d) / 100, y / 100])]); if (dark[0] > 8 || Math.max(...in_.map((c) => c[0])) < 60) throw new Error(JSON.stringify([dark, in_])); return true; }, `the thing alone at ${s}`);
  };
  for (const s of [0, 1, 3.6]) await alone(s);
  await e.undo();
  await until(async () => said(await text()) === said(before), 'one step back');

  /* all of it: its size and its turn too, which this thing does not change */
  for (const name of ['Size', 'Rotation']) await inspector.locator('[data-section="mask-follow"]').getByRole('switch', { name, exact: true }).click();
  await e.at(2);
  await e.follow();
  const whole = await until(async () => { const m = await e.motionNow(); return m['mask-rotate']?.length > 1 && m; }, 'all of its keyframes');
  assert.deepEqual(Object.keys(whole).sort(), ['mask-h', 'mask-rotate', 'mask-w', 'mask-x', 'mask-y']);
  for (const s of [0, 1.5, 3.9]) assert.ok(Math.abs(valueAt('mask-w', whole['mask-w'], s) - 15.63) < 0.5 && Math.abs(valueAt('mask-rotate', whole['mask-rotate'], s)) < 1, `at ${s}`);
  assert.deepEqual(e.errors, []);
});

test('of a clip that starts later in its file, plays faster and backwards, each keyframe is where the thing is then', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await open(t, [{ id: 'one', src: 'moving.mp4', time: [0.4, 3.6], speed: 1.6, reverse: true }]);
  const place = (s) => middle(3.6 - s * 1.6);
  await overThing(e, 1, place);
  await e.follow();
  const motion = await e.until(async () => { const m = await e.motionNow(); return m['mask-x']?.length > 1 && m; }, 'its keyframes');
  for (const s of [0, 0.5, 1, 1.5, 1.96]) {
    const [x, y] = place(s);
    assert.ok(Math.abs(valueAt('mask-x', motion['mask-x'], s) - x) < 0.9 && Math.abs(valueAt('mask-y', motion['mask-y'], s) - y) < 1.2, `at ${s}: ${valueAt('mask-x', motion['mask-x'], s)} and not ${x}`);
  }
  assert.ok(motion['mask-x'].at(-1).t <= 2.001);
  assert.deepEqual(e.errors, []);
});

test('lost on the way, what was found stays and it says where to go on from; over nothing that stands out, it says so', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  /* out of the picture on the right before three seconds */
  const e = await open(t, [{ id: 'one', src: 'moving.mp4', time: [0, 4] }, { id: 'two', src: 'shot.mp4', at: 4, time: [0, 2] }], { x: '260+140*t', y: '124' });
  const { inspector, until } = e, out = (s) => [((316 + 140 * s) / 640) * 100, 50];
  await overThing(e, 0.4, out);
  await e.follow();
  const lost = inspector.locator('[data-follow-said="lost"]');
  await lost.waitFor();
  const motion = await e.motionNow();
  assert.ok(Math.abs(valueAt('mask-x', motion['mask-x'], 1.6) - out(1.6)[0]) < 0.8);
  const end = motion['mask-x'].at(-1).t;
  assert.ok(end > 1.8 && end < 3, String(end));
  await lost.getByRole('button').click();
  /* the row says where the mask is there */
  const last = valueAt('mask-x', motion['mask-x'], end);
  await until(async () => Math.abs(parseFloat(await inspector.locator('[data-section="mask-shape"]').getByRole('textbox', { name: 'Mask center X', exact: true }).inputValue()) - last) < 0.2, 'the playhead there');

  /* four plain patches: in the middle of one there is nothing to follow */
  await e.pick(1);
  await e.at(4.6);
  await inspector.locator('[data-mask-shape="ellipse"] button').click();
  await until(async () => /mask-image/.test(await e.style(1)), 'a mask on the other');
  for (const [name, value] of [['Mask center X', 12], ['Mask width', 8], ['Mask height', 10]]) {
    const field = inspector.locator('[data-section="mask-shape"]').getByRole('textbox', { name, exact: true });
    await field.click(); await field.fill(String(value)); await field.press('Enter');
  }
  await until(async () => Number.parseFloat(await inspector.locator('[data-section="mask-shape"]').getByRole('textbox', { name: 'Mask height', exact: true }).inputValue()) === 10, 'over one patch');
  await e.page.waitForTimeout(400);
  const before = await e.text();
  await e.follow();
  await inspector.locator('[data-follow-said="plain"]').waitFor();
  assert.equal(await e.text(), before);
  assert.deepEqual(e.errors, []);
});

test('steadied, a clip is followed in the picture it shows, and one kept in two pieces as the one clip it is', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  /* the camera shakes: all of the picture goes up and down in it, which steadying takes out */
  const style = '--of-stabilize: 100';
  const e = await open(t, [{ id: 'one', src: 'moving.mp4', time: [0, 1.6], style }, { id: 'rest', src: 'moving.mp4', at: 1.6, time: [1.6, 4], style }], { x: '100+70*t', y: '110', shake: '10*sin(9*t)' });
  const { page, inspector, until } = e;
  await e.pick(0, 1);
  await e.open('Picture', 'Mask');
  await e.at(1);
  await inspector.locator('[data-mask-shape="ellipse"] button').click();
  await until(async () => /mask-image/.test(await e.style(1)), 'a mask on both');
  /* the copy each piece plays, as the picture is asked for it: the thing is the light one in it */
  const film = () => page.frames().find((f) => f.url().includes('/film.html') && f !== page.mainFrame());
  const placeAt = async (n, s) => {
    const id = ['one', 'rest'][n];
    const key = await until(async () => film().evaluate((id) => /of-grade=([0-9a-f]{12})/.exec(document.querySelector(`video[data-clip="${id}"], video#${id}`)?.currentSrc ?? '')?.[1], id), `the copy of ${id}`);
    const frame = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(s), '-i', join(e.root, '.openfilm', 'cache', 'seek', `${key}.mp4`), '-frames:v', '1', '-vf', 'scale=640:360', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
    let n_ = 0, x = 0, y = 0;
    for (let i = 0; i < frame.length; i += 1) if (frame[i] > 125) { n_ += 1; x += i % 640; y += Math.floor(i / 640); }
    return [(x / n_ / 640) * 100, (y / n_ / 360) * 100, n_];
  };
  const [x, y] = await placeAt(0, 1);
  for (const [name, value] of [['Mask center X', x], ['Mask center Y', y], ['Mask width', 14], ['Mask height', 25]]) {
    const field = inspector.locator('[data-section="mask-shape"]').getByRole('textbox', { name, exact: true });
    await field.click(); await field.fill(String(Math.round(value * 100) / 100)); await field.press('Enter');
  }
  await until(async () => Math.abs((await e.maskNow()).y - y) < 0.1 && Math.abs((await e.maskNow()).h - 25) < 0.1, 'over the thing');
  const before = await e.text();
  await e.follow();
  const [head, rest] = await until(async () => { const m = [await e.motionNow(0), await e.motionNow(1)]; return m[0]['mask-x']?.length > 1 && m[1]['mask-x']?.length > 1 && m; }, 'keyframes on both');
  await e.at(3);
  for (const [n, motion, times] of [[0, head, [0.1, 0.6, 1.4]], [1, rest, [1.8, 2.6, 3.5]]]) for (const s of times) {
    const [px, py] = await placeAt(n, s), at = s - n * 1.6;
    const mx = valueAt('mask-x', motion['mask-x'], at), my = valueAt('mask-y', motion['mask-y'], at);
    /* each piece is steadied by itself, so the picture steps a little where they meet, and the second's mask by as much */
    assert.ok(Math.abs(mx - px) < 0.9 && Math.abs(my - py) < (n ? 2.5 : 1.4), `piece ${n} at ${s}: ${mx}, ${my} and not ${px}, ${py}`);
  }
  await e.undo();
  await until(async () => said(await e.text()) === said(before), 'one step back for both');
  assert.deepEqual(e.errors, []);
});
