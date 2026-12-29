import * as React from 'react';
import { Archive, Check, ChevronsUpDown, Pencil, Plus, Search, X } from 'lucide-react';
import { changeSpace, reloadSpaces, useFileSpaces } from '@/lib/file-spaces';
import { spaceLocation } from '@/lib/file-space-scope';
import { useSpaceText } from '@/i18n/library-files';
import { InlineName } from '../InlineName';
import { useSpaceNaming } from './space-naming';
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

/** ＋ in the sidebar: a new file library, named over the page. */
export function NewFileLibrary({ className, onCreated }: { className: string; onCreated: () => void }) {
  const button = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const t = useSpaceText();
  return <>
    <button type="button" ref={button} className={className} title={t('create')} aria-label={t('create')} data-create-library=""
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(true)}>
      <Plus size={15} strokeWidth={1.7} aria-hidden />
    </button>
    {open && <SwitchSpace id={id} anchor={button.current!} close={() => setOpen(false)} onCreated={onCreated} />}
  </>;
}

/** Which library, and a new one. `onCreated`: a new one is all it was opened for. */
function SwitchSpace({ id, anchor, close, onCreated }: { id: string; anchor: HTMLElement; close: () => void; onCreated?: () => void }) {
  const { scope, failed } = useFileSpaces();
  const t = useSpaceText();
  const { nameOf: label, taken, refusal, rename, renaming, error, setError } = useSpaceNaming();
  const dialog = React.useRef<HTMLDialogElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const [term, setTerm] = React.useState('');
  const [making, setMaking] = React.useState(Boolean(onCreated));
  /* the one whose name is being edited in its row */
  const [naming, setNaming] = React.useState<string | null>(null);
  const [name, setName] = React.useState('');
  const [working, setWorking] = React.useState(false);
  const busy = working || renaming;
  const filtered = scope.spaces.filter(space => (label(space) + ' ' + spaceLocation(space)).toLowerCase().includes(term.trim().toLowerCase()));
  const make = (on: boolean) => {
    if (!on && onCreated) { close(); return; }
    setError('');
    setName('');
    setMaking(on);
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
  React.useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, [making]);
  /** Go to a library (`id`), or make the one named. */
  const run = async (id?: string) => {
    if (busy) return;
    if (id === scope.active.id) { close(); return; }
    if (!id && !name.trim()) return;
    const wrong = id ? null : taken(name);
    if (wrong) { setError(wrong); return; }
    setWorking(true);
    setError('');
    try {
      await changeSpace(id ? { action: 'switch', id } : { action: 'create', name: name.trim().normalize() });
      close();
      if (!id) onCreated?.();
    } catch (e) {
      setError(id ? t('failed') : refusal(e));
      setWorking(false);
    }
  };
  return <dialog id={id} ref={dialog} data-space-dialog="" data-keep-picked="" role="dialog" aria-modal="true" aria-label={t(making ? 'create' : 'spaces')}
    className={css.menu} onCancel={event => { event.preventDefault(); if (!busy) making ? make(false) : close(); }}
    onPointerDown={event => { if (event.target === event.currentTarget && !busy) close(); }}>
    <div className={css.paper}>
      {making ? <form className={css.editor} onSubmit={event => { event.preventDefault(); void run(); }}>
        <h2>{t('create')}</h2>
        <input ref={input} data-space-name="" aria-label={t('name')} value={name} placeholder={t('name')} maxLength={80}
          onChange={event => { setError(''); setName(event.target.value); }} />
        <p>{t('details')}</p>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={() => make(false)}>{t('cancel')}</button>
          <button type="submit" data-space-submit="" disabled={!name.trim() || busy}>{t('confirm')}</button>
        </footer>
      </form> : <>
        <div className={css.search}><Search size={16} aria-hidden />
          <input ref={input} value={term} placeholder={t('search')} aria-label={t('search')} onChange={event => setTerm(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && filtered.length === 1) void run(filtered[0]!.id); }} />
          <button type="button" aria-label={t('cancel')} disabled={busy} onClick={close}><X size={16} /></button>
        </div>
        <div className={css.options}>
          {failed ? <button type="button" className={css.add} onClick={() => void reloadSpaces()}>{t('failed')} · {t('retry')}</button> :
            filtered.length ? filtered.map(space => naming === space.id ? <div key={space.id} className={css.naming}>
              {icon}<InlineName value={label(space)} label={t('name')} maxLength={80} check={next => taken(next, space.id)}
                onCancel={() => setNaming(null)} onDone={next => { setNaming(null); void rename(space.id, next); }} />
            </div> : <div key={space.id} className={css.item}>
              <button type="button" className={css.space} data-space-id={space.id} aria-current={space.id === scope.active.id || undefined}
                title={space.location} disabled={busy} onClick={() => void run(space.id)}>
                {icon}<span><b>{label(space)}</b><small>{spaceLocation(space)}</small></span>
                {space.id === scope.active.id ? <Check size={16} aria-hidden /> : null}
              </button>
              <button type="button" className={css.rename} data-space-rename={space.id} title={t('rename')} aria-label={t('rename') + ' · ' + label(space)} disabled={busy} onClick={() => { setError(''); setNaming(space.id); }}><Pencil size={14} /></button>
            </div>) : <p>{t('empty')}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
        <button type="button" className={css.add} data-space-create="" disabled={busy || failed} onClick={() => make(true)}><Plus size={16} />{t('create')}</button>
      </>}
    </div>
  </dialog>;
}
