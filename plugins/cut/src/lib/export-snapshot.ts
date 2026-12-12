/** A temporary picture for the opening animation only. Never enter the rendered frame cache. */
export interface ExportSnapshot {
  projectId: string;
  revision: string;
  files: number;
  ms: number;
  src: string;
}

type Capture = (box: { x: number; y: number; width: number; height: number }) => Promise<string | null>;

/** Start on pointer down. Only a capture finished before the click can be used, so the
 * dialog never waits for it and can't appear in its own picture. */
export function startExportSnapshot(frame: HTMLIFrameElement, state: Omit<ExportSnapshot, 'src'>, capture: Capture) {
  // The iframe bleeds past the picture edges. Its parent is the actual clipped picture.
  const box = frame.parentElement;
  const viewer = frame.closest('[data-viewer-picture]');
  const screen = frame.ownerDocument.defaultView;
  if (!screen || !viewer || !box || box.childElementCount !== 1 || frame.matches('[data-loading],[data-leaving]')) return null;
  const r = box.getBoundingClientRect(), pane = viewer.getBoundingClientRect();
  if (r.width < 16 || r.height < 16 || r.left < Math.max(0, pane.left) || r.top < Math.max(0, pane.top)
    || r.right > Math.min(screen.innerWidth, pane.right) || r.bottom > Math.min(screen.innerHeight, pane.bottom)) return null;
  // Refuse a cropped or covered viewer. The desktop hides selection handles during capture.
  for (const x of [r.left + 2, r.left + r.width / 2, r.right - 2]) {
    for (const y of [r.top + 2, r.top + r.height / 2, r.bottom - 2]) {
      const front = frame.ownerDocument.elementsFromPoint(x, y).find((el) => !el.closest('[data-capture-hide]'));
      if (front !== box) return null;
    }
  }
  let ready: string | null = null;
  const pressed = performance.now();
  void capture({ x: r.left, y: r.top, width: r.width, height: r.height }).then((src) => { ready = src; }, () => {});
  return (current: HTMLIFrameElement | null): ExportSnapshot | null => {
    if (current !== frame || !ready?.startsWith('data:image/jpeg;base64,') || performance.now() - pressed > 750) return null;
    const at = box.getBoundingClientRect();
    if (at.left !== r.left || at.top !== r.top || at.width !== r.width || at.height !== r.height) return null;
    return { ...state, src: ready };
  };
}

export function exportSnapshotAt(snapshot: ExportSnapshot | null | undefined, project: string,
  revision: string | null | undefined, files: number | undefined, ms: number) {
  return snapshot && snapshot.projectId === project && snapshot.revision === revision && snapshot.files === files
    && Math.abs(snapshot.ms - ms) < 1e-3 ? snapshot.src : undefined;
}
