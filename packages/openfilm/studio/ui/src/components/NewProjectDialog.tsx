import * as React from 'react';
import { createPortal } from 'react-dom';
import { api, type Project } from '@/api';
import { useT } from '@/i18n';
import { Card, CardActions, CardButton } from './Card';

export function NewProjectDialog({ onCancel, onCreated }: {
  onCancel(): void;
  onCreated(project: Project): void;
}) {
  const t = useT();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const creating = React.useRef(false);
  const titleId = React.useId();
  const nameId = React.useId();
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  React.useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    input.current?.focus();
    return () => modal?.close();
  }, []);

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = name.trim();
    if (!title || creating.current) return;
    creating.current = true;
    setBusy(true);
    setFailed(false);
    let project: Project;
    try {
      project = await api.newProject(title);
    } catch {
      setFailed(true);
      setBusy(false);
      creating.current = false;
      return;
    }
    onCreated(project);
  }

  return createPortal(
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} data-desktop-overlay
      className="m-auto w-full max-w-[420px] rounded-[12px] bg-transparent p-0 backdrop:bg-black/45"
      onCancel={event => { event.preventDefault(); if (!creating.current) onCancel(); }}
      onKeyDown={event => {
        // Keep window shortcuts from acting behind the modal.
        event.stopPropagation();
      }}>
      <Card title={<span id={titleId}>{t('projects.newProject')}</span>}>
        <form className="mt-3" onSubmit={create} aria-busy={busy}>
          <label htmlFor={nameId} className="mb-1 block text-[12px] text-[var(--text-muted)]">
            {t('projects.newProjectName')}
          </label>
          <input ref={input} id={nameId} value={name} readOnly={busy} required
            onChange={event => { setName(event.currentTarget.value); setFailed(false); }}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]" />
          {failed && <p className="mt-2 text-[12px] text-[var(--err)]" role="alert">{t('projects.localProjectFailed')}</p>}
          <CardActions>
            <CardButton weight="quiet" disabled={busy} onClick={onCancel}>{t('confirm.cancel')}</CardButton>
            <CardButton type="submit" weight="primary" disabled={busy || !name.trim()}>{t('projects.createProject')}</CardButton>
          </CardActions>
        </form>
      </Card>
    </dialog>,
    document.body,
  );
}
