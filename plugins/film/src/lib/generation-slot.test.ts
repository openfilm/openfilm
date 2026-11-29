import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ResourceDragItem } from 'openfilm/studio';
import { generationPlaceholder, generationSlot } from './generation-slot.ts';
import type { TimelineTrack } from './timeline-layout.ts';

/** A thing being made, as the editor's generation names it (asset-generation's generationFile). */
const generationFile = (kind: 'image' | 'sound', id: string, name: string, seconds: number): ResourceDragItem => kind === 'image'
  ? { path: `assets/image/${id}.png`, kind: 'image', name, durationMs: seconds * 1000 }
  : { path: `assets/audio/sfx/${id}.wav`, kind: 'audio', name, durationMs: seconds * 1000 };

const row = (index: number, role: 'video' | 'audio', blocks: TimelineTrack['blocks'] = [], locked = false): TimelineTrack => ({
  lane: `doc-${index}`, docIndex: index, kind: role === 'audio' ? 'audio' : 'visual', role, index: 1, name: null, blocks, locked,
});

test('generated clips reserve the next interval on the targeted track', () => {
  const footage = { id: 'existing', clipId: 'existing', kind: 'video' as const, title: 'Shot', startMs: 0, endMs: 3000 };
  const tracks = [row(0, 'video', [footage]), row(1, 'video')];
  const file = generationFile('image', 'job', 'Image', 4);
  const slot = generationSlot(tracks, file, 0, 1000)!;
  assert.equal(slot.atMs, 3000);
  assert.deepEqual(slot.target, { lane: 'doc-0', insertTrackAt: null });
  assert.deepEqual(slot.anchors, ['existing']);
  assert.equal(generationPlaceholder(file, 'job', slot)?.endMs, 7000);
  assert.equal(generationSlot([row(0, 'video', [], true)], file, 0, 0), null);
  assert.deepEqual(generationSlot(tracks, generationFile('sound', 'audio', 'Click', 1), 0, 1000)?.target,
    { lane: null, insertTrackAt: 1 });
});

