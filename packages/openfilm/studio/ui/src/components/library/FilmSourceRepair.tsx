import * as React from 'react';
import { Check, FilePlus2, FolderOpen, Link2, Loader2 } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { filmCollection } from '@/lib/film-collect';
import { usePart } from '@/studio/parts';
import { MenuSelect } from '../MenuSelect';
import styles from './FilmPublishPage.module.css';

type Selection = { entry: string; files: Map<string, File> };
const leaf = (name: string) => name.split(/[\\/]/).pop() ?? '';
const suffix = (name: string) => /\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase();
const safe = (path: string) => !/[\\:\0]/.test(path) && path.split('/').every(p => p && !p.startsWith('.') && p !== 'node_modules');

/** The project only gets bytes the person picked and confirmed. A missing page dependency has a fixed
 * address in the page (possibly built at runtime), so restore it there instead of rewriting its script. */
export function FilmSourceRepair({ project, from, page, onRead, onVideo }: {
  project: string; from: string; page: string; onRead: () => void; onVideo?: () => void;
}) {
  const t = useT();
  const film = usePart('community.film');
  const repair = film?.repair;
  const [selection, setSelection] = React.useState<Selection | null>(null);
  const [choices, setChoices] = React.useState<string[] | null>(null);
  const [target, setTarget] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const input = React.useRef<HTMLInputElement>(null);
  const folder = React.useRef<HTMLInputElement>(null);
  const direct = page === film?.file;
  const name = leaf(from);
  const ext = suffix(name);
  const canCollect = ext && (direct ? repair : safe(from) && /\.(?:png|jpe?g|webp|gif|avif|svg|mp[34]|m4[av]|mov|webm|ogg|wav|aac|flac|woff2?|ttf|otf|vtt|srt|html?|css|m?js|json)$/i.test(from));
  const clear = () => { setSelection(null); setChoices(null); setTarget(''); setError(''); };
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); } catch { setError(t('filmPublish.repairFailed')); }
    finally { setBusy(false); }
  };
  const locate = () => run(async () => {
    clear();
    const { files, pages, others, links } = await api.files(project);
    const paths = [...files, ...pages, ...(others ?? [])].map(f => f.path)
      .filter(p => safe(p) && p !== from && p !== film?.file && !links?.[p] && suffix(p) === ext)
      .sort((a, b) => Number(leaf(b) === name) - Number(leaf(a) === name) || a.localeCompare(b));
    setChoices(paths);
    setTarget(paths[0] ?? '');
  });
  const pick = (files: File[], bundle: boolean) => run(async () => {
    if (!files.length) return;
    clear();
    const file = files[0]!;
    const picked = bundle ? await filmCollection(files, name)
      : suffix(file.name) === ext && safe(file.name) ? { entry: file.name, files: new Map([[file.name, file]]) } : null;
    if (!picked || [...picked.files].some(([path, item]) => !safe(path) || !item.size)) {
      setError(t('filmPublish.repairChoose').replace('{file}', () => name));
      return;
    }
    setSelection(picked);
  });
  const confirm = () => run(async () => {
    let to = target;
    if (selection) {
      /* A page and its files keep their relative layout, isolated from any earlier copy with the same name. */
      const base = 'assets/collected/' + (/\.html?$/i.test(selection.entry) ? crypto.randomUUID() + '/' : '');
      for (const [path, file] of selection.files) {
        const at = direct ? base + path : from;
        if (!safe(at)) throw new Error('Invalid collection');
        /* Publish needs a self-contained timeline. Ordinary imports go to its enclosing project's assets/. */
        const res = await fetch('/api/projects/' + encodeURIComponent(project) + '/files?local=1&path=' + encodeURIComponent(at), { method: 'PUT', body: file });
        if (!res.ok) throw new Error('Import failed');
        const saved = await res.json() as { path: string; unreadable?: string };
        if (saved.unreadable || (saved.path !== at && (!direct || selection.files.size > 1))) throw new Error('File not restored');
        if (path === selection.entry) to = saved.path;
      }
    }
    if (direct && repair) await repair(project, from, to);
    clear();
    onRead();
  });

  return <div className={styles.repair} data-film-repair="" aria-busy={busy}>
    <div className={styles.statusTools}>
      {canCollect ? <>
        <input type="file" hidden ref={input} accept={ext} onChange={e => { void pick(Array.from(e.target.files ?? []), false); e.target.value = ''; }} />
        <button type="button" disabled={busy} onClick={() => input.current?.click()}><FilePlus2 size={14} />{t('filmPublish.collect')}</button>
        {direct && /\.html?$/i.test(name) ? <>
          <input type="file" hidden ref={folder} {...{ webkitdirectory: '' }} onChange={e => { void pick(Array.from(e.target.files ?? []), true); e.target.value = ''; }} />
          <button type="button" disabled={busy} onClick={() => folder.current?.click()}><FolderOpen size={14} />{t('filmPublish.collectFolder')}</button>
        </> : null}
      </> : null}
      {direct && repair ? <button type="button" disabled={busy} onClick={() => void locate()} data-film-relink=""><Link2 size={14} />{t('filmPublish.relocate')}</button> : null}
      {onVideo ? <button type="button" disabled={busy} onClick={onVideo} data-film-video-fallback="">{t('filmPublish.onlyVideo')}</button> : null}
      {busy ? <Loader2 className={styles.spin} size={14} /> : null}
    </div>
    {choices && !choices.length ? <p className={styles.statusText}>{t('filmPublish.noMatch')}</p> : null}
    {choices?.length ? <MenuSelect label={t('filmPublish.relocate')} size="md" menuWidth="content" disabled={busy} value={target} onPick={setTarget} data-film-relink-to=""
      groups={[{ choices: choices.map(path => ({ value: path, label: path })) }]} /> : null}
    {selection ? <>
      <p className={styles.statusText}>{t('filmPublish.collectNote')}</p>
      <ul>{Array.from(selection.files.keys(), path => <li key={path}>{path}</li>)}</ul>
    </> : null}
    {selection || target ? <div className={styles.statusTools}>
      <button type="button" disabled={busy} data-film-repair-confirm="" onClick={() => void confirm()}><Check size={14} />{t('filmPublish.repairConfirm')}</button>
      <button type="button" disabled={busy} onClick={clear}>{t('confirm.cancel')}</button>
    </div> : null}
    {error ? <p role="alert" className={styles.warn}>{error}</p> : null}
  </div>;
}
