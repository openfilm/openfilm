/** Choose the sources for a media pack. Only the next page can submit files to the Community. */
import * as React from 'react';
import { Archive, ArrowRight, AudioLines, Check, FileImage, Film, FolderOpen, Image, LoaderCircle, LockKeyhole, Monitor, Music, Search, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { usePackText } from '@/i18n/media-packs';
import { useSpaceText } from '@/i18n/library-files';
import { askShare } from '@/lib/community-share';
import { type OwnFile, useLibraryWall } from '@/lib/library-wall';
import { ownPacks, packTitle, useOwnPacks } from '@/lib/own-packs';
import { importIntoSaved, savedActions, savedSources } from '@/lib/saved';
import { ImgOr } from '../library-page/ImgOr';
import { size as bytes } from './CommunityShare';
import { clock, fillIn } from '../library-page/words';
import { PublishDialog } from './PublishDialog';
import { acceptMedia, addedFiles, allowedMedia, copyBatches, droppedMedia, mediaFormats, mediaProblem, relativePath, sectionOf, type Skipped } from './media-pack-files';
import style from './MediaPackStart.module.css';

const icons = { image: Image, video: Film, audio: AudioLines };
export function FilePackSteps({ step }: { step: 1 | 2 | 3 }) {
  const word = usePackText();
  return <span className={style.steps} data-pack-step={step}>
    {(['pick', 'details', 'rights'] as const).map((key, i) =>
      <span key={key} aria-current={step === i + 1 ? 'step' : undefined} data-complete={step > i + 1 || undefined}>
        <b>{step > i + 1 ? <Check size={13} strokeWidth={2.4} aria-hidden /> : i + 1}</b>{word(key)}
      </span>)}
  </span>;
}

function Thumbnail({ file }: { file: OwnFile }) {
  return file.kind === 'audio' ? <Music size={22} aria-hidden /> :
    <ImgOr src={savedSources.poster?.(file) ?? savedSources.file(file)} loading="lazy" or={<FileImage size={18} />} />;
}

function LocalThumbnail({ file }: { file: File }) {
  const [src, setSrc] = React.useState('');
  React.useEffect(() => {
    if (!file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (src) return <ImgOr src={src} loading="lazy" or={<FileImage size={18} />} />;
  return file.type.startsWith('video/') ? <Film size={17} /> : <Music size={17} />;
}

export function FormatGuide() {
  const t = useT();
  const word = usePackText();
  return <div className={style.formats} data-pack-formats="">
    {mediaFormats.map(({ type, ext, mb }) => {
      const Icon = icons[type];
      return <div key={type}>
        <b><Icon size={15} strokeWidth={1.7} />{t(`media.filter_${type}`)}</b>
        <span>{ext.filter(e => e !== 'jpeg').join(' · ').toUpperCase()}</span>
        <span>≤ {mb} MB{type === 'video' ? ' · ≤ ' + word('seconds') : type === 'audio' ? ' · ≤ ' + word('minutes') : ''}</span>
        {type === 'image' ? <span>≤ 8192 × 8192 px</span> : type === 'video' ? <span>≤ 3840 × 2160 px</span> : null}
      </div>;
    })}
  </div>;
}

type Source = 'library' | 'computer' | 'existing';

export function MediaPackStart({ onClose, append }: {
  onClose: () => void;
  append?: { included: string[]; libraryOnly: boolean; add: (paths: string[], imported?: string) => void };
}) {
  const word = usePackText();
  const lang = useLanguage();
  const t = useT();
  const text = useSpaceText();
  const wall = useLibraryWall();
  const packs = useOwnPacks('media');
  const [source, setSource] = React.useState<Source>('library');
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState<'all' | keyof typeof icons>('all');
  const [limit, setLimit] = React.useState(60);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [pack, setPack] = React.useState('');
  const [name, setName] = React.useState('');
  const [over, setOver] = React.useState(false);
  const [local, setLocal] = React.useState<{ files: File[]; skipped: Skipped[] }>({ files: [], skipped: [] });
  const [reading, setReading] = React.useState(false);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [created, setCreated] = React.useState('');
  const done = React.useRef(new Set<File>());
  const folders = React.useRef(new Set<string>());
  const input = React.useRef<HTMLInputElement>(null);
  const folder = React.useRef<HTMLInputElement>(null);
  const busy = reading || progress !== null;
  const computer = !append?.libraryOnly;
  const files = React.useMemo(() => {
    const included = new Set(append?.included);
    return wall.files.filter(file => ['image', 'video', 'audio'].includes(file.kind) && !file.bundle && !included.has(file.path));
  }, [wall.files, append?.included]);
  const search = query.toLowerCase().trim();
  const { available, matching } = React.useMemo(() => {
    const available: OwnFile[] = [], unavailable: OwnFile[] = [];
    for (const file of files) {
      if ((filter !== 'all' && file.kind !== filter) || !file.path.toLowerCase().includes(search)) continue;
      (allowedMedia(file) ? available : unavailable).push(file);
    }
    return { available, matching: [...available, ...unavailable] };
  }, [files, filter, search]);
  const choices = files.filter(file => picked.has(file.path) && allowedMedia(file));

  const remaining = 200 - (append?.included.length ?? 0) - local.files.length - choices.length;
  const all = available.length > 0 && available.every(file => picked.has(file.path));
  const item = packs.find(one => one.path === pack);
  // Library and computer are sources for a single draft. A revision of a local pack stays separate.
  const existing = source === 'existing';
  const count = existing ? item?.count ?? 0 : choices.length + local.files.length;
  const tooMany = !existing && (count + (append?.included.length ?? 0) > 200 || new Set(local.files.map(sectionOf).filter(Boolean)).size > 40);
  const missingName = !existing && !!local.files.length && !name.trim();
  const valid = !tooMany && !missingName && count > 0;
  const add = (batch: File[], skipped: Skipped[] = []) => {
    if (!computer || busy || created || (!batch.length && !skipped.length)) return;
    setSource('computer');
    setFailed(false);
    const next = addedFiles(local.files, batch, skipped);
    setLocal(next);
    const first = next.files[0];
    if (!name.trim() && first) setName((relativePath(first).split('/')[0] || first.name.replace(/\.[^.]+$/, '')).slice(0, 60));
  };
  const drop = async (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    if (!computer || busy || created) return;
    setReading(true);
    setSource('computer');
    try {
      const batch = await droppedMedia(event.dataTransfer);
      add(batch.files, batch.skipped);
    } catch { add([], [{ path: '', reason: 'unreadable' }]); }
    finally { setReading(false); }
  };
  const change = (event: React.ChangeEvent<HTMLInputElement>) => {
    add([...(event.currentTarget.files ?? [])]);
    event.currentTarget.value = '';
  };
  const review = (paths: string[], imported?: string) => {
    onClose();
    if (append) append.add(paths, imported);
    else askShare(imported ? [imported, ...paths] : paths, 'media');
  };
  const go = async () => {
    if (!valid || busy) return;
    if (existing) return review([pack]);
    const selected = choices.map(file => file.path);
    if (!local.files.length) return review(selected);
    setProgress(done.current.size);
    setFailed(false);
    try {
      let path = created;
      if (!path) {
        const made = await ownPacks.create(name.trim(), 'media');
        if (!made) throw new Error();
        path = made.path;
        setCreated(path);
      }
      // Retrying must keep the same local pack without importing its files twice.
      for (const { section, files } of copyBatches(local.files.filter(file => !done.current.has(file)))) {
        const into = section ? path + '/' + section : path;
        if (section && !folders.current.has(section)) {
          if (await savedActions.newFolder(into) !== 'ok') throw new Error();
          folders.current.add(section);
        }
        const missed = new Set<string>();
        const landed = await importIntoSaved(files, into, () => {}, word('retry'), 'copy', { failed: file => missed.add(file.name) });
        if (landed.length + missed.size !== files.length) throw new Error();
        for (const file of files) if (!missed.has(file.name)) done.current.add(file);
        setProgress(done.current.size);
        if (missed.size) throw new Error();
      }
      review(selected, path);
    } catch { setFailed(true); setProgress(null); }
  };
  const countText = fillIn(word('selected'), { n: count });
  const total = choices.reduce((sum, file) => sum + file.size, 0) + local.files.reduce((sum, file) => sum + file.size, 0);
  const toggleFile = (path: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(path)) next.delete(path); else next.add(path);
    return next;
  });
  const removeLocal = (file: File) => {
    if (local.files.length === 1) { setCreated(''); folders.current.clear(); setName(''); }
    setLocal({ ...local, files: local.files.filter(it => it !== file) });
    setFailed(false);
  };
  const issues = tooMany ? word('tooMany') : missingName ? word('missingName') : '';
  return <PublishDialog title={append ? word('select') : word('contribute')} note={append ? (computer ? undefined : word('append')) : <FilePackSteps step={1} />} size="lg" data={{ 'data-media-start': '' }}
    onClose={onClose} busy={busy}
    foot={<div className={style.foot}>
      <div aria-live="polite">
        <strong data-error={!!issues || undefined}>{issues || (count ? countText + (!existing ? ' · ' + bytes(total) : '') : word('empty'))}</strong>
        <span><LockKeyhole size={12} aria-hidden /> {word('private')}</span>
      </div>
      <button type="button" className={style.next} data-pack-review="" disabled={busy || !valid} onClick={() => void go()}>
        {busy ? <><LoaderCircle size={15} className="animate-spin" />{reading ? t('assetDrawer.shareChecking') : progress + ' / ' + local.files.length}</> :
          <>{failed ? text('retry') : append ? word('select') : word('next') + ' · ' + word('details')}<ArrowRight size={15} /></>}
      </button>
    </div>}>
    <div className={style.layout} data-over={over || undefined}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); if (computer && !created && !busy) setOver(true); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={drop}>
      <div className={style.main}>
        {computer && <div className={style.options} role="group" aria-label={word('pick')}>
          {(['library', 'computer', 'existing'] as const).map(key => {
            const Icon = key === 'library' ? FolderOpen : key === 'computer' ? Monitor : Archive;
            const n = key === 'library' ? choices.length : key === 'computer' ? local.files.length : 0;
            return key === 'existing' && (append || !packs.length) ? null :
              <button key={key} type="button" disabled={busy || !!created} data-pack-source={key} aria-pressed={source === key}
                onClick={() => setSource(key)}><Icon size={15} aria-hidden />{word(key)}{n > 0 && <small>{n}</small>}</button>;
          })}
        </div>}
        {source === 'library' ? <>
          <div className={style.bar}>
            <div role="group" aria-label={word('pick')}>
              {(['all', 'image', 'video', 'audio'] as const).map(type =>
                <button key={type} type="button" aria-pressed={filter === type} data-pack-filter={type}
                  onClick={() => { setFilter(type); setLimit(60); }}>{t(`media.filter_${type}`)}</button>)}
            </div>
            <label><Search size={14} /><input type="search" placeholder={word('search')} aria-label={word('search')} value={query}
              onChange={e => { setQuery(e.target.value); setLimit(60); }} /></label>
            {available.length > 1 && (all || available.filter(file => !picked.has(file.path)).length <= remaining) &&
              <button type="button" onClick={() => {
                const next = new Set(picked);
                for (const file of available) {
                  if (all) next.delete(file.path); else next.add(file.path);
                }
                setPicked(next);
              }}>{t(all ? 'libraryPage.letAll' : 'libraryPage.pickAll')}</button>}
          </div>
          <div className={style.grid} key={filter + ':' + search}>
            {matching.slice(0, limit).map(file => {
              const reason = mediaProblem(file);
              const checked = picked.has(file.path);
              const message = reason ? word(reason) : !checked && remaining <= 0 ? word('tooMany') : '';
              return <button type="button" key={file.path} data-pack-source-file={file.path} disabled={!!message || busy} aria-pressed={checked}
                title={[file.path, message].filter(Boolean).join(' · ')} onClick={() => toggleFile(file.path)}>
                <span className={style.art}><Thumbnail file={file} />
                  {!reason && <span className={style.check}>{checked && <Check size={13} strokeWidth={3} />}</span>}
                  {!!file.durationMs && <span className={style.time}>{clock(file.durationMs)}</span>}
                </span>
                <b>{file.name}</b>
                <small>{reason ? <em>{word(reason)} · </em> : file.dir ? file.dir + ' · ' : ''}{bytes(file.size)}</small>
              </button>;
            })}
            {matching.length > limit && <button className={style.more} type="button" onClick={() => setLimit(limit + 60)}>{word('more')}</button>}
            {!matching.length && <p>{wall.error || wall.away ? text('failed') : !wall.ready ? t('assetDrawer.shareChecking') : query || filter !== 'all' ? t('communityAssets.noMatch') : append ? word('noMore') : word('none')}</p>}
          </div>
        </> : existing ? <div className={style.list}>
          {packs.map(one => <button key={one.id} type="button" data-publish-own-pack={one.id} aria-pressed={pack === one.path} disabled={!one.count} onClick={() => setPack(one.path)}>
            <FolderOpen size={18} /><span><b>{packTitle(one, lang)}</b><small>{fillIn(t('works.items'), { n: one.count })}</small></span>
            <span className={style.check}>{pack === one.path && <Check size={13} strokeWidth={3} />}</span>
          </button>)}
        </div> : <>
          <div className={style.drop} data-publish-drop="">
            <Upload size={26} strokeWidth={1.6} /><b>{word('drop')}</b>
            <div><button type="button" disabled={!!created || busy} onClick={() => input.current?.click()}>{t('publish.pickFiles')}</button>
            <button type="button" disabled={!!created || busy} onClick={() => folder.current?.click()}>{t('publish.pickFolder')}</button></div>
            <small>{word('levels')}</small>
            <input hidden data-pack-files="" type="file" multiple accept={acceptMedia} ref={input} onChange={change} />
            <input hidden data-pack-folder="" type="file" multiple ref={folder} {...{ webkitdirectory: '' }} onChange={change} />
          </div>
          {local.skipped.length > 0 && <details data-pack-skipped="" className={style.problem}><summary>{fillIn(word('rejected'), { n: local.skipped.length })}</summary>{local.skipped.map(({ path, reason }, i) => <div key={i}>{[path, word(reason)].filter(Boolean).join(' · ')}</div>)}</details>}
          {failed && <p role="alert" className={style.problem}>{word('retry')}</p>}
        </>}
        {computer && <p className={style.explain}>{word(existing ? 'existingNote' : source === 'computer' ? 'localCopy' : 'mixed')}</p>}
      </div>
      <aside>
        {!existing && count > 0 && <>
          <div className={style.picked}>
            <h3>{countText}</h3>
            <button type="button" disabled={busy || !!created} onClick={() => {
              setLocal({ files: [], skipped: [] }); setName(''); setFailed(false); setPicked(new Set());
            }}>{word('clear')}</button>
          </div>
          {local.files.length > 0 && <div className={style.name}>
            <label>{word('localName')}<input value={name} aria-label={word('packName')} placeholder={word('packExample')} maxLength={60} disabled={!!created || busy} onChange={e => setName(e.target.value)} /></label>
            <small>{word('localHint')}</small>
          </div>}
          <div className={style.list} data-pack-selected="">
            {choices.map(file => <div key={file.path}>
              <span className={style.thumb}><Thumbnail file={file} /></span>
              <span title={file.path}><b>{file.name}</b><small>{word('library')} · {bytes(file.size)}</small></span>
              <button type="button" aria-label={word('remove') + ' ' + file.name} disabled={busy}
                onClick={() => toggleFile(file.path)}><X size={15} /></button>
            </div>)}
            {local.files.map((file, i) => <div key={i}>
              <span className={style.thumb}><LocalThumbnail file={file} /></span>
              <span title={relativePath(file) || file.name}><b>{relativePath(file) || file.name}</b><small>{word('computer')} · {bytes(file.size)}</small></span>
              {done.current.has(file) ? <Check size={15} /> : <button type="button" aria-label={word('remove') + ' ' + file.name} disabled={busy}
                onClick={() => removeLocal(file)}><X size={15} /></button>}
            </div>)}
          </div>
        </>}
        {existing || !count ? <>
          <h3>{word('requirements')}</h3><p>{word('limits')}</p><FormatGuide />
        </> : <details className={style.limits}><summary>{word('requirements')}</summary><p>{word('limits')}</p><FormatGuide /></details>}
      </aside>
    </div>
  </PublishDialog>;
}
