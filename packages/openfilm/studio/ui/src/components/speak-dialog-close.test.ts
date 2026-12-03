import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* The voice dialog (library/SpeakDialog) closes by its × and Cancel only: a click beside it, or a selection dragged out
   of it (its click lands on the backdrop), lost what was written (people, 2026-12-01; River: "以后就叉掉才关闭"). */
test('the voice dialog is not closed by a click beside it, nor by Esc over what is written or an input method', () => {
  const dialog = readFileSync(new URL('./library/SpeakDialog.tsx', import.meta.url), 'utf8');
  const backdrop = /<div className="fixed inset-0[^"]*"[^>]*data-speak-backdrop=""[^>]*>/.exec(dialog)?.[0];
  assert.ok(backdrop, 'the backdrop is there');
  assert.doesNotMatch(backdrop, /onClick|onPointerDown|onMouseDown/);
  assert.match(dialog, /e\.isComposing \|\| e\.keyCode === 229\) return;/);
  assert.match(dialog, /if \(!making && !written\) onClose\(\);/);
});
