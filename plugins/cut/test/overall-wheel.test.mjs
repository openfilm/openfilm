import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustOf, primaryWheelsOf, wheelsOf } from 'openfilm/color';
import { editor, hasFfmpeg } from './patches-editor.mjs';

const shots = [{ id: 'one', src: 'photo.png', time: [0, 4] }, { id: 'two', src: 'photo.png', time: [4, 8] }];
const options = { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' };
const wheel = (e) => e.inspector.locator('[data-wheel]').filter({ hasText: 'Overall' });

async function drag(e, target, widths) {
  await target.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await target.boundingBox();
  const mouse = e.page.mouse;
  await mouse.move(x + width / 2, y + height / 2);
  await mouse.down();
  await mouse.move(x + width * (0.5 + widths), y + height / 2, { steps: 5 });
  await mouse.up();
}

test('moving the overall disc leaves each selected clip’s own exposure and keyframes alone', options, async (t) => {
  const e = await editor(t, shots, 30);
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(0);
  await e.mark('color-exposure').click();
  await e.until(async () => (await e.keys())['color-exposure']?.length, 'exposure keyed');
  await e.type('color-exposure', 4);
  await e.until(async () => (await e.keys())['color-exposure'][0][1] === 4, 'maximum exposure');
  await e.at(2);
  await e.type('color-exposure', -4);
  const stops = [[0, 4], [2, -4]];
  await e.until(async () => (await e.keys())['color-exposure']?.[1]?.[1] === -4, 'minimum exposure');
  await e.open('Color', 'Wheels');
  await drag(e, wheel(e).locator('div[title="Overall"]'), 0.22);
  await e.until(async () => adjustOf(await e.layer('one')).temperature !== 0, 'white balance changed');
  assert.deepEqual((await e.keys())['color-exposure'], stops);
  await e.pick(0, 1);
  await e.open('Color', 'Wheels');
  await drag(e, wheel(e).locator('div[title="Overall"]'), -0.24);
  await e.until(async () => adjustOf(await e.layer('two')).temperature !== 0, 'both discs moved');
  assert.deepEqual((await e.keys())['color-exposure'], stops);
  assert.equal(adjustOf(await e.layer('two')).exposure, 0);
  assert.deepEqual(e.errors, []);
});

test('the overall line preserves white balance keys between stops and other wheels retain their own limits', options, async (t) => {
  const e = await editor(t, shots, 30);
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(0);
  for (const part of ['color-temperature', 'color-tint']) {
    await e.mark(part).click();
    await e.until(async () => (await e.keys())[part]?.length, `${part} keyed`);
  }
  await e.at(2);
  for (const [part, value] of [['color-temperature', 31], ['color-tint', -27]]) {
    await e.type(part, value);
    await e.until(async () => (await e.keys())[part]?.[1]?.[1] === value, `${part} changed`);
  }
  await e.at(1);
  await e.open('Color', 'Wheels');
  await drag(e, wheel(e).locator('.cursor-ew-resize'), 1.1);
  await e.until(async () => adjustOf(await e.layer('one')).exposure === 4, 'maximum exposure');
  assert.deepEqual(await e.keys(), { 'color-temperature': [[0, 0], [2, 31]], 'color-tint': [[0, 0], [2, -27]] });
  for (const [name, read, min, max] of [['Gain', primaryWheelsOf, 0.01, 1.99], ['Shadows', wheelsOf, 0.2, 1.8]]) {
    if (name === 'Shadows') await e.inspector.getByText('Log', { exact: true }).click();
    const line = e.inspector.locator('[data-wheel]').filter({ hasText: name }).locator('.cursor-ew-resize');
    for (const [offset, limit] of [[-1.1, min], [2.1, max]]) {
      await drag(e, line, offset);
      await e.until(async () => read(await e.layer('one'))[name.toLowerCase()].m === limit, `${name} stays at ${limit}`);
    }
  }
  assert.deepEqual(e.errors, []);
});

test('the overall line reaches both EV limits without copying white balance between clips', options, async (t) => {
  const e = await editor(t, shots, 30);
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.type('color-temperature', 31);
  await e.until(async () => adjustOf(await e.layer('one')).temperature === 31, 'first temperature');
  await e.type('color-tint', -28);
  await e.until(async () => adjustOf(await e.layer('one')).tint === -28, 'first tint');
  await e.pick(0, 1);
  await e.open('Color', 'Wheels');
  const line = wheel(e).locator('.cursor-ew-resize');
  for (const ev of [-4, 4]) {
    await drag(e, line, ev < 0 ? -1.1 : 2.1);
    await e.until(async () => adjustOf(await e.layer('two')).exposure * ev > 0, 'exposure changed');
    for (const [id, temperature, tint] of [['one', 31, -28], ['two', 0, 0]]) {
      const a = adjustOf(await e.layer(id));
      assert.deepEqual([a.exposure, a.temperature, a.tint], [ev, temperature, tint]);
    }
  }
  assert.deepEqual(e.errors, []);
});
