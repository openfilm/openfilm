import React from 'react';
import { app } from '../app-bridge';
import { readDrafts, storeDraft, type ComposerDraft, type DraftBook } from './composer-drafts';
import type { DesktopAttachment } from './desktop-attachments';

export function useDraftBook(projectId: string) {
  const [book, setBook] = React.useState<DraftBook>();
  React.useEffect(() => {
    let cancelled = false;
    const empty = { last: null, drafts: [] };
    const load = app.chat.loadDrafts?.(projectId) ?? Promise.resolve(empty);
    void load.then(readDrafts).catch(() => readDrafts({ ...empty, failed: true })).then(next => {
      if (!cancelled) setBook(next);
    });
    return () => { cancelled = true; };
  }, [projectId]);
  return book;
}

/** Send the edit to the main process immediately. It can coalesce disk writes even after
 * a project tab closes, and flush any outstanding changes when the app quits. */
export function useComposerDrafts(projectId: string, book: DraftBook, sessionId: string, draft: ComposerDraft, attachments: DesktopAttachment[]) {
  const [rows] = React.useState(() => new Map(book.rows));
  const [failed, setFailed] = React.useState(Boolean(book.failed));
  React.useEffect(() => app.chat.onDraftError?.(id => { if (id === projectId) setFailed(true); }), [projectId]);
  const save = React.useCallback((id: string, value: unknown, current: boolean) => {
    void app.chat.saveDraft?.(projectId, id, value, current).then(ok => { if (!ok) setFailed(true); }, () => setFailed(true));
  }, [projectId]);

  const previousFiles = React.useRef(attachments);
  const selected = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const filled = draft.text.trim() || draft.quotes.length;
    if (filled) {
      rows.set(sessionId, draft);
      save(sessionId, storeDraft(draft, attachments), true);
    } else if (rows.delete(sessionId)) save(sessionId, null, true);
    else if (sessionId !== selected.current) save(sessionId, undefined, true);
    selected.current = sessionId;

    // A paste, path check or thumbnail can finish after its conversation leaves the screen.
    if (previousFiles.current !== attachments) {
      const before = new Set(previousFiles.current);
      const changed = new Set(attachments.filter(file => !before.has(file)).map(file => file.id));
      previousFiles.current = attachments;
      if (changed.size) for (const [id, other] of rows) {
        if (id !== sessionId && other.references.some(ref => changed.has(ref.id))) save(id, storeDraft(other, attachments), false);
      }
    }
  }, [draft, attachments, sessionId, rows, save]);
  const remove = (id: string) => {
    rows.delete(id);
    save(id, null, false);
  };
  const restore = (id: string, value: ComposerDraft, files: DesktopAttachment[]) => {
    rows.set(id, value);
    save(id, storeDraft(value, files), false);
  };
  return { rows, remove, restore, failed, dismiss: () => setFailed(false) };
}
