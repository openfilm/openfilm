import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDraft, type Draft } from './library/social/model.ts';
import { deliveries, orderedJobs, outputOf, sameSelection, verifyBatch, type DeliveryJob, type FilmExports } from './library/social/projectDeliveries.ts';
import { frames, type Frame } from './library/social/versions.ts';

const presets: Record<string, Frame> = { reels: '9:16', youtube: '16:9', xiaohongshu: '3:4', instagram: '4:5', square: '1:1' };
const page: Pick<FilmExports, 'exportPreset' | 'presetFps'> = {
  exportPreset: id => presets[id] && { frame: presets[id], fps: id === 'youtube' ? 60 : 30 },
  presetFps: (preset, fps) => Math.min(preset.fps, fps),
};
const settings = { fill: 'contain', shortEdge: 720 } as const;
const groups = deliveries([{ id: 'first', frame: '9:16' }, { id: 'second', frame: '16:9' },
  { id: 'third', frame: '9:16' }], settings, 60, page);

test('one H.264 export per frame, preserving account order and preset frame-rate caps', () => {
  assert.deepEqual(groups.map(g => g.ids), [['first', 'third'], ['second']]);
  assert.deepEqual(groups[0].request, { kind: 'video', frame: '9:16', ...settings, codec: 'h264',
    quality: 'high', audio: true, fps: 30, label: '9:16 · 720p' });
  assert.equal(groups[1].request.fps, 60);
  const all = deliveries(frames.map(frame => ({ id: frame, frame })), { fill: 'cover', shortEdge: 1080 }, 24, page);
  assert.deepEqual(all.map(g => g.request.frame), frames);
  assert.ok(all.every(g => g.request.fps === 24 && g.request.fill === 'cover'));
  assert.throws(() => deliveries([{ id: 'id', frame: '9:16' }, { id: 'id', frame: '1:1' }], settings, 60, page));
  assert.throws(() => deliveries([{ id: 'id', frame: '9:16' }], settings, 60, { ...page, exportPreset: () => null }));
});

test('stale or ambiguous selections cannot receive completed jobs', () => {
  const draft = createDraft({ name: 'Cut', bytes: 14, modified: 123, duration: 3, stamp: 'a', path: '/test.mp4',
    jobId: 'export', projectId: 'from' }, [{ id: 'account', platform: 'youtube', label: 'Studio' }]);
  draft.targets[0].selected = true;
  const same = (mutate: (d: Draft) => void) => {
    const next = structuredClone(draft);
    mutate(next);
    return sameSelection(draft, next, ['account']);
  };
  assert.equal(same(() => {}), true);
  assert.equal(same(d => d.revision++), false);
  assert.equal(same(d => d.source.stamp = 'b'), false);
  assert.equal(same(d => d.source.projectId = 'to'), false);
  assert.equal(same(d => d.targets[0].status = 'checking'), false);
  assert.equal(same(d => d.targets[0].selected = false), false);
  assert.equal(same(d => d.targets[0].account.platform = 'douyin'), false);
  assert.equal(same(d => d.targets[0].placement = 'shorts'), false);
  assert.equal(same(d => d.targets[0].video = d.source), false);
  assert.equal(same(d => d.targets.push(d.targets[0])), false);
});

function done(id: string): DeliveryJob {
  return { project: 'alternate', id, outputs: ['/exports/' + id + '.mp4'], name: 'Alt', kind: 'video',
    status: 'done', progress: 1, finishedAt: 345 };
}
const vertical = done('v');
const wide = done('h');

test('read only the exact queued jobs of the selected timeline, even if displayed newest first', () => {
  assert.deepEqual(orderedJobs('alternate', ['v', 'h'], [wide, done('extra'), vertical]), [vertical, wide]);
  assert.throws(() => orderedJobs('main', ['v'], [vertical]));
  assert.throws(() => orderedJobs('alternate', ['h'], [vertical]));
  assert.throws(() => orderedJobs('alternate', ['v'], [vertical, vertical]));
  assert.throws(() => orderedJobs('alternate', ['v', 'v'], [vertical]));
  assert.throws(() => orderedJobs('alternate', ['v'], [{ ...vertical, kind: 'audio' }]));
});

const host: Parameters<typeof outputOf>[2] = {
  authorizeExport: async source => source,
  inspect: async path => ({ bytes: 20, duration: 3, modified: 123, stamp: 'verified',
    ...(path.endsWith('v.mp4') ? { width: 720, height: 1280 } : { width: 1280, height: 720 }) }),
};

test('receipts must match project, job, completion time and file before any native inspection', async () => {
  for (const change of [{ path: '/different' }, { projectId: 'main' }, { jobId: 'other' }, { finishedAt: 1 }]) {
    assert.equal(await outputOf(vertical, '9:16', {
      authorizeExport: async source => ({ ...source, ...change }),
      inspect: async () => assert.fail('never inspect an unapproved path'),
    }), undefined);
  }
  assert.equal(await outputOf(vertical, '9:16', { ...host, authorizeExport: async () => null }), undefined);
  assert.equal(await outputOf(vertical, '9:16', { ...host, inspect: async () => null }), undefined);
  assert.equal(await outputOf(vertical, '16:9', host), undefined);
});

test('a batch binds all accounts to verified outputs or none, with no partial updates', async () => {
  const verified = await verifyBatch(groups, [vertical, wide], host);
  assert.ok(verified);
  assert.equal(verified.size, 3);
  assert.equal(verified.get('first'), verified.get('third'));
  assert.equal(verified.get('first')?.stamp, 'verified');
  assert.equal(verified.get('second')?.name, 'h.mp4');
  assert.equal(verified.get('second')?.jobId, 'h');
  assert.equal(verified.get('second')?.projectId, 'alternate');
  assert.equal(await verifyBatch(groups, [vertical], host), undefined);
  assert.equal(await verifyBatch(groups, [wide, vertical], host), undefined);
  assert.equal(await verifyBatch(groups, [vertical, { ...wide, status: 'cancelled' }], host), undefined);
  assert.equal(await verifyBatch(groups, [vertical, { ...wide, status: 'failed' }], host), undefined);
  assert.equal(await verifyBatch(groups, [vertical, wide], { ...host, inspect: async () =>
    ({ bytes: 20, duration: 3, modified: 123, width: 360, height: 640 }) }), undefined);
});
