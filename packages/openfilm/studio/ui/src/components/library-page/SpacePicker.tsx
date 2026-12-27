import * as React from 'react';
import { Archive, Check, ChevronsUpDown, Pencil, Plus, Search, X } from 'lucide-react';
import { changeSpace, reloadSpaces, useFileSpaces } from '@/lib/file-spaces';
import { spaceLocation, type FileSpace } from '@/lib/file-space-scope';
import { useSpaceText } from '@/i18n/library-files';
import css from './spaces.module.css';

const icon = <span className={css.badge}><Archive size={15} strokeWidth={1.8} aria-hidden /></span>;

/** Mounted only while open so dialog keyboard handling belongs to the frontmost page. */
/** `compact`: on the line over things beside a film. */
export function SpacePicker({ compact = false }: { compact?: boolean }) {
  const { scope, failed } = useFileSpaces();
  const t = useSpaceText();
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  const button = React.useRef<HTMLButtonElement>(null);
  const name = scope.active.name || t('primary');
  return <>
    <button type="button" className={css.picker} data-space-picker="" data-compact={compact || undefined} ref={button} aria-haspopup="dialog" aria-controls={open ? panelId : undefined}
      aria-label={t('spaces') + ' · ' + name} title={name} aria-expanded={open} onClick={() => setOpen(true)}>
      {icon}<b>{failed ? t('failed') : name}</b><ChevronsUpDown size={14} aria-hidden />
    </button>
    {open && <SwitchSpace id={panelId} anchor={button.current!} close={() => setOpen(false)} />}
  </>;
}

type LibraryAction = { className: string; disabled?: boolean } & (
  | { library?: never; onCreated: () => void }
  | { library: FileSpace; onCreated?: never }
);

/** Edit from the sidebar without changing libraries or opening the project picker. */
export function FileLibraryAction({ className, library, disabled, onCreated }: LibraryAction) {
  const button = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const t = useSpaceText();
  return <>
    <button type="button" ref={button} className={className} disabled={disabled} title={t(library ? 'rename' : 'create')}
      aria-label={library ? t('rename') + ' · ' + (library.name || t('primary')) : t('create')}
      data-create-library={library ? undefined : ''} data-rename-library={library?.id}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(true)}>
      {library ? <Pencil size={13} strokeWidth={1.7} aria-hidden /> : <Plus size={15} strokeWidth={1.7} aria-hidden />}
    </button>
    {open && <SwitchSpace id={id} anchor={button.current!} close={() => setOpen(false)} initial={library ?? 'new'} onCreated={onCreated} />}
  </>;
}

function SwitchSpace({ id, anchor, close, initial = null, onCreated }: {
  id: string; anchor: HTMLElement; close: () => void; initial?: FileSpace | 'new' | null; onCreated?: () => void;
}) {
  const { scope, failed } = useFileSpaces();
  const t = useSpaceText();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const [term, setTerm] = React.useState('');
  const label = (space: FileSpace) => space.name || t('primary');
  const [draft, setDraft] = React.useState<FileSpace | 'new' | null>(initial);
  const [name, setName] = React.useState(() => initial && initial !== 'new' ? label(initial) : '');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const filtered = scope.spaces.filter(space => (label(space) + ' ' + spaceLocation(space)).toLowerCase().includes(term.trim().toLowerCase()));
  const edit = (space: FileSpace | 'new' | null) => {
    if (initial && !space) { close(); return; }
    setError('');
    setName(space && space !== 'new' ? label(space) : '');
    setDraft(space);
  };
  React.useLayoutEffect(() => {
    const box = dialog.current!;
    const place = () => {
      const pos = anchor.getBoundingClientRect();
      box.style.left = Math.max(10, Math.min(pos.left, window.innerWidth - box.offsetWidth - 10)) + 'px';
      box.style.top = Math.max(10, Math.min(pos.bottom + 4, window.innerHeight - box.offsetHeight - 10)) + 'px';
    };
    box.showModal();
    place();
    const observer = new ResizeObserver(place);
    observer.observe(box);
    window.addEventListener('resize', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); box.close(); };
  }, [anchor]);
  React.useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, [draft]);
  const run = async (id?: string) => {
    if (busy) return;
    if (id === scope.active.id) { close(); return; }
    if (!id && (!draft || !name.trim())) return;
    const title = name.trim().normalize();
    if (!id && scope.spaces.some(s => (draft === 'new' || s.id !== draft?.id) && label(s).normalize().toLowerCase() === title.toLowerCase())) {
      setError(t('duplicate')); return;
    }
    setBusy(true);
    setError('');
    try {
      if (id) await changeSpace({ action: 'switch', id });
      else if (draft === 'new') await changeSpace({ action: 'create', name: title });
      else if (draft) await changeSpace({ action: 'rename', id: draft.id, name: title });
      close();
      if (draft === 'new') onCreated?.();
    } catch (e) {
      setError(t(e instanceof Error && e.message === '400' ? 'invalid' : !id && e instanceof Error && e.message === '409' ? 'duplicate' : 'failed'));
      setBusy(false);
    }
  };
  return <dialog id={id} ref={dialog} data-space-dialog="" data-keep-picked="" role="dialog" aria-modal="true" aria-label={t(draft === 'new' ? 'create' : draft ? 'rename' : 'spaces')}
    className={css.menu} onCancel={event => { event.preventDefault(); if (!busy) draft ? edit(null) : close(); }}
    onPointerDown={event => { if (event.target === event.currentTarget && !busy) close(); }}>
    <div className={css.paper}>
      {draft ? <form className={css.editor} onSubmit={event => { event.preventDefault(); void run(); }}>
        <h2>{draft === 'new' ? t('create') : t('rename')}</h2>
        <input ref={input} data-space-name="" aria-label={t('name')} value={name} placeholder={t('name')} maxLength={80}
          onChange={event => { setError(''); setName(event.target.value); }} />
        {draft === 'new' ? <p>{t('details')}</p> : null}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={() => edit(null)}>{t('cancel')}</button>
          <button type="submit" data-space-submit="" disabled={!name.trim() || busy}>{t(draft === 'new' ? 'confirm' : 'save')}</button>
        </footer>
      </form> : <>
        <div className={css.search}><Search size={16} aria-hidden />
          <input ref={input} value={term} placeholder={t('search')} aria-label={t('search')} onChange={event => setTerm(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && filtered.length === 1) void run(filtered[0]!.id); }} />
          <button type="button" aria-label={t('cancel')} disabled={busy} onClick={close}><X size={16} /></button>
        </div>
        <div className={css.options}>
          {failed ? <button type="button" className={css.add} onClick={() => void reloadSpaces()}>{t('failed')} · {t('retry')}</button> :
            filtered.length ? filtered.map(space => <div key={space.id} className={css.item}>
              <button type="button" className={css.space} data-space-id={space.id} aria-current={space.id === scope.active.id || undefined}
                title={space.location} disabled={busy} onClick={() => void run(space.id)}>
                {icon}<span><b>{label(space)}</b><small>{spaceLocation(space)}</small></span>
                {space.id === scope.active.id ? <Check size={16} aria-hidden /> : null}
              </button>
              <button type="button" className={css.rename} data-space-rename={space.id} title={t('rename')} aria-label={t('rename') + ' · ' + label(space)} disabled={busy} onClick={() => edit(space)}><Pencil size={14} /></button>
            </div>) : <p>{t('empty')}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
        <button type="button" className={css.add} data-space-create="" disabled={busy || failed} onClick={() => edit('new')}><Plus size={16} />{t('create')}</button>
      </>}
    </div>
  </dialog>;
}
