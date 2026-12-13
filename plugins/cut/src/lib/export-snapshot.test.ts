import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportSnapshotAt, startExportSnapshot } from './export-snapshot.ts';

const src = 'data:image/jpeg;base64,/9j/2Q==';
const state = { projectId: 'a', revision: 'r1', files: 10, ms: 1000 / 30 };
function viewer() {
  const rect = { left: 12, top: 16, width: 320, height: 180, right: 332, bottom: 196 };
  const box = { getBoundingClientRect: () => ({ ...rect }), childElementCount: 1, closest: () => null };
  const doc = { defaultView: { innerWidth: 1000, innerHeight: 720 }, elementsFromPoint: () => [box] };
  const frame = {
    parentElement: box, matches: () => false, ownerDocument: doc,
    closest: () => ({ getBoundingClientRect: () => ({ left: 10, top: 10, right: 480, bottom: 300 }) }),
  } as unknown as HTMLIFrameElement;
  return { frame, rect, box, doc };
}

test('only a ready viewer picture at this exact project, revision, media version and frame can stand in', async () => {
  const { frame } = viewer();
  const take = startExportSnapshot(frame, state, async (box) => {
    assert.deepEqual(box, { x: 12, y: 16, width: 320, height: 180 });
    return src;
  })!;
  await Promise.resolve();
  const picture = take(frame);
  assert.equal(exportSnapshotAt(picture, 'a', 'r1', 10, state.ms), src);
  assert.equal(exportSnapshotAt(picture, 'b', 'r1', 10, state.ms), undefined);
  assert.equal(exportSnapshotAt(picture, 'a', 'r2', 10, state.ms), undefined);
  assert.equal(exportSnapshotAt(picture, 'a', 'r1', 11, state.ms), undefined);
  assert.equal(exportSnapshotAt(picture, 'a', 'r1', 10, Math.round(state.ms)), undefined);
});

test('a pending capture never delays opening, and changed or obscured viewers cannot supply a picture', async () => {
  const { frame, rect, box, doc } = viewer();
  const capture = async () => src;
  const take = startExportSnapshot(frame, state, capture)!;
  assert.equal(take(frame), null);
  await Promise.resolve();
  assert.equal(take(null), null);
  assert.equal(take(viewer().frame), null);
  rect.width--;
  assert.equal(take(frame), null);
  rect.left = 0;
  assert.equal(startExportSnapshot(frame, state, capture), null);
  rect.left = 12;
  box.childElementCount = 2;
  assert.equal(startExportSnapshot(frame, state, capture), null);
  box.childElementCount = 1;
  doc.elementsFromPoint = () => [{ ...box }, box];
  assert.equal(startExportSnapshot(frame, state, capture), null);
});
