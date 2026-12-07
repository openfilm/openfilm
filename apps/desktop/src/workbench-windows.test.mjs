import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BENCH_MIN, createBenchWindows, placeBenchWindow, readBenchWindows } from './workbench-windows.mjs';

test('a workbench of a project in one window; closed, it is the main window\'s again, where it was kept', () => {
  const benches = createBenchWindows();
  assert.deepEqual(benches.list(), []);
  benches.open({ projectId: 'A', workbench: 'cut' });
  benches.open({ projectId: 'A', page: 'A-tl', workbench: 'canvas' });
  benches.open({ projectId: 'A', workbench: 'cut' });
  assert.deepEqual(benches.list(), [{ projectId: 'A', page: 'A', workbench: 'cut' }, { projectId: 'A', page: 'A-tl', workbench: 'canvas' }], 'one window each, the last opened first');
  benches.moved('A', 'cut', { x: 10, y: 20, width: 900, height: 100 });
  assert.equal(benches.close('A', 'cut'), true);
  assert.equal(benches.close('A', 'cut'), false, 'closed already');
  assert.deepEqual(benches.list().map((w) => w.workbench), ['canvas']);
  assert.deepEqual(benches.open({ projectId: 'A', workbench: 'cut' }).bounds, { x: 10, y: 20, width: 900, height: BENCH_MIN.height }, 'opens where it was');
});

test('a project\'s tab closed or the project gone takes its windows; kept and read again as the app opens', () => {
  const benches = createBenchWindows();
  benches.open({ projectId: 'A', workbench: 'cut' });
  benches.open({ projectId: 'B', workbench: 'cut' });
  assert.deepEqual(benches.closeProjects(['A', 'C']), [{ projectId: 'A', workbench: 'cut' }]);
  const again = createBenchWindows({ saved: benches.saved() });
  assert.deepEqual(again.toRestore().map((w) => w.projectId), ['B'], 'only those open as it quit');
  assert.deepEqual(readBenchWindows([{ projectId: 'B', workbench: 'cut' }, { projectId: 'B', workbench: 'cut', open: true }, { projectId: '../x', workbench: 'cut' }, null, { projectId: 'C' }]),
    [{ projectId: 'B', page: 'B', workbench: 'cut', bounds: null, open: false }], 'once each; ids only');
  assert.deepEqual(readBenchWindows('nope'), []);
  /* any plugin's workbench, by the name its plugin gives it */
  assert.deepEqual(readBenchWindows([{ projectId: 'B', workbench: 'local/screening', open: true }, { projectId: 'B', workbench: 'bad\nname' }]).map((w) => w.workbench), ['local/screening']);
});

test('dropped: its top bar under the pointer, on the screen it was dropped on, whole', () => {
  const main = { x: 0, y: 0, width: 1400, height: 900 };
  const displays = [{ workArea: { x: 0, y: 25, width: 1440, height: 875 } }, { workArea: { x: 1440, y: 0, width: 1920, height: 1080 } }];
  assert.deepEqual(placeBenchWindow({ at: { x: 2000, y: 300 }, main, displays }), { x: 1880, y: 282, width: 1120, height: 765 });
  assert.deepEqual(placeBenchWindow({ at: { x: 3300, y: 1070 }, main, displays }), { x: 3360 - 1120, y: 1080 - 765, width: 1120, height: 765 }, 'kept on the screen');
  assert.deepEqual(placeBenchWindow({ main, displays }), { x: 48, y: 48, width: 1120, height: 765 }, 'beside the main window');
  assert.deepEqual(placeBenchWindow({ main, displays, taken: [{ x: 48, y: 48, width: 1120, height: 765 }, { x: 76, y: 76, width: 900, height: 700 }] }), { x: 104, y: 104, width: 1120, height: 765 }, 'down and right of those opened there');
  assert.deepEqual(placeBenchWindow({ kept: { x: 1500, y: 40, width: 800, height: 600 }, main, displays }), { x: 1500, y: 40, width: 800, height: 600 }, 'where it was');
  assert.deepEqual(placeBenchWindow({ kept: { x: 5000, y: 40, width: 800, height: 600 }, main, displays: [displays[0]] }), { x: 640, y: 40, width: 800, height: 600 }, 'a screen gone: on one still there');
});
