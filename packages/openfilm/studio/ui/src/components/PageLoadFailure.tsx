import { useLayoutEffect, useRef } from 'react';
import { useT } from '@/i18n';

/** Keep a failed dialog over its editor, and a failed page inside its pane. */
export function PageLoadFailure({ retry, onClose, pageReady = false }: { retry: () => void; onClose?: () => void; pageReady?: boolean }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const title = t('communityHome.pageFailed');
  const again = <button type="button" className="side-page-quiet" onClick={retry}>{t('projects.fetch.retry')}</button>;
  if (onClose) return (
    <dialog ref={dialog} aria-label={title} onCancel={onClose}
      className="m-auto rounded-xl bg-[var(--bg-raised)] p-6 text-[var(--text)] shadow-lg backdrop:bg-[var(--dialog-shade)]">
      <p>{title}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="side-page-quiet" onClick={onClose}>{t('confirm.cancel')}</button>
        {again}
      </div>
    </dialog>
  );
  return (
    <div role="alert" data-page-ready={pageReady ? 'error' : undefined} className="flex h-full flex-1 flex-col items-center justify-center gap-4 px-6 text-center text-[var(--text-muted)]">
      <p>{title}</p>
      {again}
    </div>
  );
}
