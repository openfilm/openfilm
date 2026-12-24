import * as React from 'react';
import { createPortal } from 'react-dom';
import { filmApi, type FilmTimeline } from '@openfilm/film/page';
import type { ProjectRecord } from 'openfilm/studio';
import { useT } from 'openfilm/studio/react';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';

/** A tab to copy (a drop also specifies where), or an import to this project. */
export type TimelineCopy = { timeline: FilmTimeline; targetId?: string } | { timeline?: never; targetId?: never };

/* one of a list, picked: a menu would open under this dialog, which is over the whole page */
const ROW = 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--bg-hover)] has-checked:bg-[var(--bg-selected)]';

export function TimelineCopyDialog({ request, mainId, labelOf, onCancel, onCopy }: {
  request: TimelineCopy;
  mainId: string;
  labelOf: (timeline: FilmTimeline) => string;
  onCancel: () => void;
  onCopy: (other: ProjectRecord, source: FilmTimeline, name: string) => Promise<void>;
}) {
  const t = useT();
  const word = (key: string) => t('plugin.cut.timelines.' + key);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const search = React.useRef<HTMLInputElement>(null);
  const [projects, setProjects] = React.useState<ProjectRecord[] | null>(null);
  const [query, setQuery] = React.useState('');
  const [selected, setSelected] = React.useState(request.targetId ?? '');
  const [choices, setChoices] = React.useState<FilmTimeline[]>([]);
  const [chosen, setChosen] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const needle = query.trim().toLowerCase();
  const rows = projects?.filter(p => p.id !== mainId && !p.missing &&
    (p.name.toLowerCase().includes(needle) || p.path.toLowerCase().includes(needle)));
  const other = rows?.find(p => p.id === selected);
  const source = request.timeline ?? choices.find(item => item.id === chosen);
  const title = word(request.timeline ? 'copyTitle' : 'importTitle');
  const loadFailed = word('loadFailed');
  const noTimelines = word('noTimelines');

  React.useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    search.current?.focus();
    return () => el.close();
  }, []);
  React.useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/projects', { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.projects)) throw new Error(data.error || loadFailed);
      setProjects(data.projects);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message || loadFailed); });
    return () => controller.abort();
  }, [loadFailed]);
  React.useLayoutEffect(() => {
    dialog.current?.querySelector('input:checked')?.scrollIntoView({ block: 'nearest' });
  }, [other]);
  React.useEffect(() => {
    if (!other || request.timeline) return;
    let live = true;
    void filmApi.timelines(other.id).then(items => {
      if (!live) return;
      if (!items.length) setError(noTimelines);
      setChoices(items);
      setChosen(items[0]?.id ?? '');
    }, e => { if (live) setError(e.message || loadFailed); });
    return () => { live = false; };
  }, [other, request.timeline, loadFailed, noTimelines]);

  const select = (id: string) => {
    if (selected === id) return;
    setSelected(id);
    setChoices([]);
    setChosen('');
    setError('');
  };
  const apply = async () => {
    if (!other || !source || busy) return;
    setBusy(true);
    setError('');
    const owner = request.timeline ? projects?.find(p => p.id === mainId) : other;
    try { await onCopy(other, source, source.name || owner?.name || labelOf(source)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };

  return createPortal(
    <dialog ref={dialog} aria-label={title} className="m-auto w-[min(440px,94vw)] rounded-xl border-0 bg-transparent p-0 text-[12px] text-[var(--text)] backdrop:bg-black/45"
      onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); if (!busy) onCancel(); }}>
      <Card title={title} onClose={busy ? undefined : onCancel}
        body={request.timeline ? word('copyHint').replace('{name}', labelOf(request.timeline)) : word('importHint')}>
        <fieldset className="mt-3 min-w-0" disabled={busy}>
          <legend>{word(request.timeline ? 'targetProject' : 'sourceProject')}</legend>
          <input ref={search} type="search" aria-label={word('searchProjects')} placeholder={word('searchProjects')} value={query}
            className="my-1.5 h-8 w-full rounded-md bg-[var(--bg-field)] px-2 ring-1 ring-inset ring-[var(--border)] focus:ring-[var(--accent)]"
            onChange={e => { setQuery(e.target.value); select(''); }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && rows?.length) select(rows[0].id); }} />
          <div className="max-h-[32vh] overflow-auto">
            {rows?.map(p => (
              <label key={p.id} className={ROW}>
                <input type="radio" name="timeline-project" value={p.id} checked={p.id === selected} onChange={() => select(p.id)} />
                <span className="min-w-0 break-all">{p.name}<span className="block text-[11px] text-[var(--text-muted)]">{p.path}</span></span>
              </label>
            ))}
            {!rows?.length && !error && <p role="status" className="py-2 text-[var(--text-muted)]">{word(rows ? 'noProjects' : 'loadingProjects')}</p>}
          </div>
          {!request.timeline && other && (choices.length ?
            <div role="radiogroup" aria-label={word('sourceTimeline')} className="mt-3">
              {word('sourceTimeline')}
              <div className="mt-1 max-h-[20vh] overflow-auto">
                {choices.map(item => (
                  <label key={item.id} className={ROW}>
                    <input type="radio" name="timeline-source" value={item.id} checked={item.id === chosen} onChange={() => { setChosen(item.id); setError(''); }} />
                    <span className="min-w-0 break-words">{labelOf(item)}</span>
                  </label>
                ))}
              </div>
            </div> : !error && <p role="status">{word('reading')}</p>)}
        </fieldset>
        {error && <p role="alert" className="mt-2 break-words text-[var(--err)]">{error}</p>}
        <CardActions>
          <CardButton weight="quiet" disabled={busy} onClick={onCancel}>{t('plugin.cut.confirm.cancel')}</CardButton>
          <CardButton weight="primary" disabled={busy || !other || !source} onClick={apply}>
            {word(busy ? 'copying' : request.timeline ? 'copyApply' : 'importApply')}
          </CardButton>
        </CardActions>
      </Card>
    </dialog>, document.body);
}
