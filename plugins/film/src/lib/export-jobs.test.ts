import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appleEncoderIssue, type ExportCapabilities, endedHeadline, exportAgain, formatBytes, formatFilmTime, startExports, type ExportJob, type ExportJobStatus } from './export-jobs.ts';
import { emptyView } from './keepsake-frame.ts';
import { filmProgress, finishedJobs, listenForKeepsakes } from './keepsake-live.ts';
import type { Evidence } from './keepsake-book.ts';

test('the dialog\'s times: tenths only where the time is not a whole second', () => {
  assert.equal(formatFilmTime(7500), '0:07.5');
  assert.equal(formatFilmTime(11_500), '0:11.5');
  assert.equal(formatFilmTime(12_000), '0:12');
  assert.equal(formatFilmTime(4000), '0:04');
  assert.equal(formatFilmTime(3333), '0:03.3');
  assert.equal(formatFilmTime(59_960), '1:00');
  assert.equal(formatFilmTime(3_725_400), '1:02:05.4');
});

const job = (status: ExportJobStatus) => ({ status }) as ExportJob;
const words = (key: string) => key.replace('plugin.film.exportTray.', '');
const headline = (...statuses: ExportJobStatus[]) => endedHeadline(statuses.map(job), words);

test('the tray says how the exports ended: cancelled is not finished, and a mix says each part', () => {
  assert.deepEqual(headline('done', 'done'), { tone: 'ok', text: 'finished' });
  assert.deepEqual(headline('cancelled'), { tone: 'muted', text: 'cancelledOne' });
  assert.deepEqual(headline('cancelled', 'cancelled'), { tone: 'muted', text: 'cancelledAll' });
  assert.deepEqual(headline('failed'), { tone: 'err', text: 'failedOne' });
  assert.deepEqual(headline('failed', 'failed'), { tone: 'err', text: 'failedAll' });
  assert.deepEqual(headline('done', 'cancelled', 'cancelled'), { tone: 'ok', text: 'countDone, countCancelled' });
  assert.deepEqual(headline('cancelled', 'failed'), { tone: 'err', text: 'countCancelled, countFailed' });
  assert.deepEqual(headline('done', 'cancelled', 'failed'), { tone: 'err', text: 'countDone, countCancelled, countFailed' });
});

test('a size just under a megabyte or a gigabyte is named in the unit it rounds to', () => {
  assert.equal(formatBytes(1024 * 1024 - 1), '1.0 MB');
  assert.equal(formatBytes(1024 ** 3 - 1), '1.00 GB');
  assert.equal(formatBytes(50 * 1024), '50 KB');
});

test('a successful retry counts its own queued revision once, within the original sign-in only', async t => {
  const storage = new Map<string, string>();
  const local = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) };
  Object.defineProperties(globalThis, {
    window: { value: new EventTarget(), configurable: true }, localStorage: { value: local, configurable: true },
  });
  let owner: string | null = 'first';
  let changed = () => {};
  listenForKeepsakes({ scope: () => owner, watch: fn => { changed = fn; return () => {}; }, offer: async () => false });
  const switchTo = (name: string | null) => { owner = name; changed(); };
  t.after(() => { switchTo(null); Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'localStorage'); });
  const project = 'work';
  const doc = (reverse: boolean) => ({ tracks: [{ clips: [{ id: 'v', src: 'v.mp4', at: 0, time: [0, 4] as [number, number], reverse }] }] });
  const init = () => filmProgress(project, f => f.update(emptyView, doc(false)));
  const facts = (kind: string) => {
    let all: Evidence[] = [];
    filmProgress(project, f => { all = f.book.pending() ?? []; });
    return all.filter(f => f.kind === kind);
  };
  const ask = { kind: 'video', codec: 'h264', audio: true, fps: 30, frame: '16:9' } as const;
  const result = (id: string, status: ExportJobStatus) => ({
    id, project, status, kind: 'video', timelineCaptured: true, outputs: ['v.mp4'], bytes: 100, finishedAt: 10,
  }) as ExportJob;
  let reply: unknown;
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply));
  init();
  reply = { exports: [result('a', 'waiting'), result('other', 'waiting')] };
  await startExports(project, [ask, ask]);
  finishedJobs([result('a', 'failed'), result('other', 'failed')]);
  assert.equal(facts('package').length, 0);
  reply = { export: result('b', 'waiting') };
  await exportAgain(project, 'a');
  finishedJobs([result('b', 'failed'), result('a', 'failed')]);
  assert.equal(facts('package').length, 0);
  filmProgress(project, f => f.commit(doc(false), doc(true), [], 'do'));
  reply = { export: result('c', 'waiting') };
  await Promise.all([exportAgain(project, 'b'), exportAgain(project, 'b')]);
  filmProgress(project, f => f.server(doc(false)));
  finishedJobs([result('c', 'done')]);
  assert.equal(facts('retained')[0]?.data.reversed, 1);
  assert.equal(facts('package').length, 1);
  reply = { export: result('c', 'done') };
  await exportAgain(project, 'b');
  finishedJobs([result('c', 'done')]);
  assert.equal(facts('package').length, 1);
  reply = { export: result('d', 'done') };
  const delayed = exportAgain(project, 'other');
  switchTo('second');
  init();
  await delayed;
  await exportAgain(project, 'other');
  finishedJobs([result('d', 'done')]);
  assert.equal(facts('package').length, 0);
  switchTo('first');
  init();
  await exportAgain(project, 'other');
  finishedJobs([result('d', 'done')]);
  assert.equal(facts('package').length, 1);
});

test('Apple-only needs supported hardware, allows an average and refuses peak-limited sizes or covers', () => {
  const can = { appleHardwareOnly: true, h264: true, hevc: true, hevcBitrate: false } as ExportCapabilities;
  for (const codec of ['h264', 'hevc'] as const) {
    assert.equal(appleEncoderIssue(can, codec, null, false), null);
    assert.equal(appleEncoderIssue(can, codec, 'bitrate', false), null);
    assert.equal(appleEncoderIssue(can, codec, 'size', false), 'appleLimits');
    assert.equal(appleEncoderIssue(can, codec, null, true), 'appleLimits');
    assert.equal(appleEncoderIssue({ ...can, appleHardwareOnly: false }, codec, null, false), 'appleUnavailable');
  }
  assert.equal(appleEncoderIssue({ ...can, appleHevc: false }, 'hevc', null, false), 'appleUnavailable');
  assert.equal(appleEncoderIssue(can, 'vp9', null, false), 'appleUnavailable');
  assert.equal(appleEncoderIssue(null, 'h264', null, false), 'appleUnavailable');
});
