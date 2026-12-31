import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAT_DEFAULT, CHAT_MIN, placeOnDisplays, readWindowState, writeWindowState } from './window-state.mjs';

test('a first launch has the defaults; a saved state comes back; odd values are made sensible', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-window-'));
  assert.deepEqual(readWindowState(dir), { bounds: null, maximized: false, chatWidth: CHAT_DEFAULT, chatOpen: true, tabs: null, language: null, windows: [], guide: 0, sparePort: null });
  const tabs = { tabs: [{ projectId: 'a', title: 'Launch' }, { projectId: null, title: '' }], active: 1 };
  writeWindowState(dir, { bounds: { x: 10, y: 20, width: 1400, height: 900 }, maximized: false, chatWidth: 500, chatOpen: false, tabs, language: 'zh-CN' });
  assert.deepEqual(readWindowState(dir), { bounds: { x: 10, y: 20, width: 1400, height: 900 }, maximized: false, chatWidth: 500, chatOpen: false, tabs, language: 'zh-CN', windows: [], guide: 1, sparePort: null });
  writeWindowState(dir, { tabs: { ...tabs, offSidebar: ['b', null, '', 4, 'c'] } });
  assert.deepEqual(readWindowState(dir).tabs.offSidebar, ['b', 'c']);
  writeFileSync(join(dir, 'window.json'), JSON.stringify({ bounds: { x: 0, y: 0, width: 10, height: 'tall' }, chatWidth: 12, tabs: 'many', language: 7 }));
  assert.deepEqual(readWindowState(dir), { bounds: null, maximized: false, chatWidth: CHAT_MIN, chatOpen: true, tabs: null, language: null, windows: [], guide: 1, sparePort: null });
});

test('the welcome gone through and the spare port are kept; a file from before they were is of someone who has used the app', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-window-'));
  const of = (raw) => { writeWindowState(dir, raw); const { guide, sparePort } = readWindowState(dir); return [guide, sparePort]; };
  assert.deepEqual(of({ guide: 0, sparePort: 4787 }), [0, 4787], 'begun and left: it goes on next time');
  assert.deepEqual(of({ guide: 2, sparePort: 52000 }), [2, 52000]);
  assert.deepEqual(of({ chatOpen: true }), [1, null]);
  assert.deepEqual(of({ guide: 'yes', sparePort: 80 }), [1, null]);
  writeFileSync(join(dir, 'window.json'), '{"guide"');
  assert.equal(readWindowState(dir).guide, 0);
});

test('a window off every display comes back centered, keeping its size', () => {
  const displays = [{ workArea: { x: 0, y: 25, width: 1512, height: 920 } }];
  const fallback = { x: 100, y: 100, width: 1280, height: 800 };
  assert.deepEqual(placeOnDisplays({ x: 50, y: 60, width: 1300, height: 800 }, displays, fallback), { x: 50, y: 60, width: 1300, height: 800 });
  assert.deepEqual(placeOnDisplays({ x: 4000, y: 60, width: 1300, height: 820 }, displays, fallback), { x: 100, y: 100, width: 1300, height: 820 });
});
