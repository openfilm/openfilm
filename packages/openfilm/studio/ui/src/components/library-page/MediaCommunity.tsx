/** Community media packs are browsed in Files. A saved pack becomes a folder in the active library. */
import * as React from 'react';
import { ArrowDownWideNarrow, AudioLines, Check, ChevronDown, ChevronRight, Download, FolderOpen, History, Images, Layers, LoaderCircle, Maximize2, Play, Plus, SquareCheck, X } from 'lucide-react';
import { useLanguage, useT, type Language } from '@/i18n';
import { useSpaceText } from '@/i18n/library-files';
import { usePackText } from '@/i18n/media-packs';
import { withAccount } from '@/lib/sign-in-gate';
import { showPluginsLine } from '@/lib/plugins-window';
import { wordIn } from '@/lib/community-words';
import { currentSpace } from '@/lib/file-spaces';
import { useLibraryPlace } from '@/lib/library-place';
import { isMediaPack, libraryUrl, makerName, nameOf, posterUrl, readIndex, savePack, useLibraryIndex, type LibraryIndex, type LibraryItem, type LibraryPack } from '@/lib/library';
import { COMMUNITY, folderPlace, packPlace, showLibrarySpot } from '@/lib/library-kinds';
import { relOf } from '@/lib/library-places';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryWall } from '@/lib/library-wall';
import { refreshSaved } from '@/lib/saved';
import { ContextMenu } from '../ContextMenu';
import { AssetViewer } from '../viewer/AssetViewer';
import { FormatGuide, MediaPackStart } from '../library/MediaPackStart';
import { ContributionGuide } from './ContributionGuide';
import artwork from './media-contribution.svg';
import { cell } from './cell';
import { queryCell, searchIn, useDesk } from './desk';
import { Blank, Frame } from './Frame';
import { ImgOr } from './ImgOr';
import { PackDestinations } from './PackDestinations';
import { Waiting } from './Waiting';
import { clock, fillIn } from './words';
import css from './community.module.css';
import page from './page.module.css';

const NONE: readonly [] = [];
const TYPES = ['all', 'image', 'video', 'audio'] as const;
const SORTS = ['latestPacks', 'byPackName', 'byPackSize'] as const;
type Sort = typeof SORTS[number];
interface Pack {
  source: LibraryPack;
  title: string;
  author: string;
  about: string;
  items: LibraryItem[];
  covers: LibraryItem[];
  search: string;
}
const fileWords = (item: LibraryItem, lang: Language) => [nameOf(item.name, lang), ...(item.tags ?? [])].join(' ').toLocaleLowerCase();

/** Walk the catalog once, preserving the order the creator picked for each pack. */
function mediaPacks(library: LibraryIndex | null, lang: Language): Pack[] {
  if (!library) return [];
  const files = new Map(library.items.filter(it => it.kind === 'file' && it.cat === 'media').map(it => [it.id, it]));
  const result: Pack[] = [];
  for (const source of library.packs ?? []) {
    if (source.retired || !isMediaPack(source)) continue;
    const items = (source.items ?? []).flatMap(id => files.get(id) ?? []);
    if (!items.length) continue;
    const title = wordIn(source.words, 'title', lang, nameOf(source.name, lang));
    const about = wordIn(source.words, 'about', lang, source.about ?? '');
    const author = makerName(source.by ?? 'OpenFilm');
    const sections = source.sections ?? [];
    const search = [title, about, author, ...sections.map(s => nameOf(s.name, lang)), ...items.map(it => fileWords(it, lang))].join(' ').toLocaleLowerCase();
    // Give each subject on a mixed pack's cover a chance, even if its first few files are similar.
    const images = items.filter(it => it.media !== 'audio');
    const first = sections.flatMap(s => images.find(it => s.items.includes(it.id)) ?? []);
    const spread = [0, 1, 2].map(i => images[Math.floor(i * images.length / 3)]!);
    const covers = images.length ? [...new Set([...first, ...spread])].slice(0, 3) : items.slice(0, 1);
    result.push({ source, items, covers, title, author, about, search });
  }
  return result;
}

/* An added subscription is not a folder. Only offer Open for a copy we have actually saved in this space. */
const copies = cell<ReadonlyMap<string, string>>(new Map(), true);
function Save({ pack, selecting }: { pack: Pack; selecting: boolean }) {
  const words = useSpaceText();
  const lang = useLanguage();
  const key = `${currentSpace().active.id}/${pack.source.id}`;
  const path = copies.use().get(key);
  const { dirs } = useLibraryWall();
  const saving = path === '';
  const folder = path && dirs.includes(relOf(path)) ? path : '';
  const label = words(saving ? 'packSaving' : folder ? 'packFolder' : 'savePack');
  const Mark = saving ? LoaderCircle : folder ? FolderOpen : Download;
  const open = (saved: string) => {
    if (currentSpace().includes(saved)) showLibrarySpot({ kind: 'files', at: folderPlace(relOf(saved)) }, 'page');
  };
  const save = async () => {
    if (folder) return open(folder);
    if (copies.get().get(key) === '') return;
    copies.set(new Map(copies.get()).set(key, ''));
    try {
      const saved = await savePack(pack.source.id, lang);
      copies.set(new Map(copies.get()).set(key, saved));
      if (currentSpace().includes(saved)) say(fillIn(words('packSaved'), { name: saved.split('/').at(-1)! }), {
        also: { label: words('packFolder'), run: () => open(saved) },
      });
    } catch {
      const next = new Map(copies.get());
      next.delete(key);
      copies.set(next);
      sayError(words('packFailed'));
    } finally { refreshSaved(); }
  };
  return <button type="button" className={`${page.button} ${page.full}`} data-pack-save={pack.source.id}
    disabled={saving || selecting} title={label} aria-label={`${label} · ${pack.title}`} onClick={() => void save()}>
    <Mark size={15} strokeWidth={1.7} aria-hidden className={saving ? css.busy : undefined} />{label}
  </button>;
}

function Picture({ item }: { item: LibraryItem }) {
  if (item.media === 'audio') return <span className={css.sound}><AudioLines size={30} strokeWidth={1.4} /></span>;
  return <ImgOr src={posterUrl(item)} loading="lazy" decoding="async" or={<Images size={22} strokeWidth={1.4} />} />;
}

function Cover({ pack }: { pack: Pack }) {
  const { source, items, covers: tiles } = pack;
  const mosaic = <span className={css.mosaic} data-tiles={tiles.length}>
    {tiles.map(it => <span key={it.id}><Picture item={it} /></span>)}
  </span>;
  return <span className={css.cover} aria-hidden>
    {source.cover ? <ImgOr src={libraryUrl(source.cover)} loading="lazy" decoding="async" or={mosaic} /> : mosaic}
    <span className={css.count}><Layers size={13} strokeWidth={1.8} />{items.length.toLocaleString()}</span>
  </span>;
}

function SortBy({ sort, onSort }: { sort: Sort; onSort: (value: Sort) => void }) {
  const words = useSpaceText();
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" className={css.sort} aria-haspopup="menu" aria-expanded={!!menu}
      onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 5 }); }}>
      <ArrowDownWideNarrow size={15} strokeWidth={1.7} aria-hidden /><span>{words(sort)}</span><ChevronDown size={12} aria-hidden />
    </button>
    {menu && <ContextMenu {...menu} align="end" trigger={trigger} items={SORTS.map(id => ({ id, label: words(id), checked: sort === id, onSelect: () => onSort(id) }))} onClose={() => setMenu(null)} />}
  </>;
}

function Contents({ pack, query }: { pack: Pack; query: string }) {
  const lang = useLanguage();
  const t = useT();
  const words = useSpaceText();
  const [preview, setPreview] = React.useState<string | null>(null);
  const [section, setSection] = React.useState('');
  const [picked, setPicked] = React.useState<Set<string> | null>(null);
  const [busy, setBusy] = React.useState(false);
  const anchor = React.useRef('');
  const grid = React.useRef<HTMLDivElement>(null);
  const sections = pack.source.sections ?? [];
  const selected = sections.find(s => s.id === section);
  const matches = sections.filter(s => nameOf(s.name, lang).toLocaleLowerCase().includes(query));
  const all = !query || [pack.title, pack.author].some(text => text.toLocaleLowerCase().includes(query));
  const files = pack.items.filter(it => (!selected || selected.items.includes(it.id))
    && (all || fileWords(it, lang).includes(query) || matches.some(s => s.items.includes(it.id))));
  const at = files.findIndex(it => it.id === preview);
  // Keep choices across sections and searches. Select all only affects the visible results.
  const chosen = pack.items.filter(item => picked?.has(item.id));
  const allPicked = files.length > 0 && files.every(item => picked?.has(item.id));
  const checkVisible = (on: boolean) => {
    const next = new Set(picked);
    for (const item of files) {
      if (on) next.add(item.id); else next.delete(item.id);
    }
    anchor.current = '';
    setPicked(next);
  };
  const toggle = (index: number, range: boolean) => {
    const next = new Set(picked);
    const id = files[index]!.id;
    const start = range && picked ? files.findIndex(item => item.id === anchor.current) : -1;
    if (start >= 0) {
      for (const item of files.slice(Math.min(start, index), Math.max(start, index) + 1)) next.add(item.id);
    } else {
      if (next.has(id)) next.delete(id); else next.add(id);
      anchor.current = id;
    }
    setPicked(next);
  };
  const cancel = () => { anchor.current = ''; setPicked(null); };
  const total = fillIn(t(pack.items.length === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: pack.items.length.toLocaleString() });
  return <div data-own-keys="" onKeyDown={event => {
    if (preview || event.defaultPrevented || busy) return;
    if (event.key === 'Escape' && picked) { event.preventDefault(); cancel(); }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); checkVisible(true); }
  }}>
    <section className={css.detail} data-community-pack={pack.source.id}>
      <Cover pack={pack} />
      <div className={css.intro}>
        <h2>{pack.title}</h2>
        <p className={css.by}>{[pack.author, total].join('  ·  ')}</p>
        <License pack={pack} />
        {pack.about && <p>{pack.about}</p>}
        <Save pack={pack} selecting={!!picked} />
      </div>
    </section>
    <div className={css.tools}>
      {sections.length > 0 && <div className={css.filters}><div role="group" aria-label={t('communityAssets.sections')}>
        <button type="button" aria-pressed={!selected} onClick={() => setSection('')}>{t('media.filter_all')}</button>
        {sections.map(s => <button key={s.id} type="button" data-pack-section={s.id} aria-pressed={selected === s} onClick={() => setSection(s.id)}>{nameOf(s.name, lang)}</button>)}
      </div></div>}
      <div className={css.actions}>
        {!picked ? <button type="button" className={page.button} data-pack-select="" disabled={!files.length}
          onClick={() => { setPicked(new Set()); grid.current?.focus({ preventScroll: true }); }}>
          <SquareCheck size={15} strokeWidth={1.7} aria-hidden />{words('selectMedia')}
        </button> : <>
          <span role="status">{fillIn(t('libraryPage.pickedN'), { n: chosen.length.toLocaleString() })}</span>
          <button type="button" className={page.button} disabled={busy || !files.length} onClick={() => checkVisible(!allPicked)}>
            {t(allPicked ? 'libraryPage.letAll' : 'libraryPage.pickAll')}
          </button>
        </>}
        <PackDestinations selecting={!!picked} items={chosen} busy={busy} onBusy={setBusy}
          onDone={failed => { if (failed.size) setPicked(failed); else cancel(); }} />
        {picked && <button type="button" className={page.button} disabled={busy} data-pack-cancel="" title={t('libraryPage.pickNone')}
          aria-label={words('cancel')} onClick={cancel}><X size={16} aria-hidden /></button>}
      </div>
    </div>
    {files.length ? <div ref={grid} tabIndex={-1} className={css.files} data-selecting={picked ? '' : undefined}>{files.map((item, index) => {
      const name = nameOf(item.name, lang);
      const checked = !!picked?.has(item.id);
      return <div key={item.id} className={css.tile}>
        <button className={css.file} type="button" data-pack-file={item.id} title={name} disabled={busy}
          onKeyDown={event => {
            if (event.key !== ' ' || event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
            event.preventDefault();
            if (!event.repeat) setPreview(item.id);
          }}
          onClick={event => picked || event.metaKey || event.ctrlKey || event.shiftKey ? toggle(index, event.shiftKey) : setPreview(item.id)}>
          <span className={css.preview}>
            <Picture item={item} />
            {item.media !== 'image' && <span className={css.count}>{item.media === 'video' ? <Play size={11} fill="currentColor" /> : <AudioLines size={12} />}{clock(item.durationMs ?? 0)}</span>}
          </span>
          <span>{name}</span>
        </button>
        <button type="button" role="checkbox" className={css.check} data-pack-pick={item.id} aria-checked={checked}
          disabled={busy} aria-label={name} onClick={event => toggle(index, event.shiftKey)}>
          <span>{checked && <Check size={13} strokeWidth={3} aria-hidden />}</span>
        </button>
        {picked && <button type="button" className={css.enlarge} aria-label={words('preview') + ' · ' + name}
          title={words('preview')} onClick={() => setPreview(item.id)}><Maximize2 size={14} aria-hidden /></button>}
      </div>;
    })}</div> : <Blank title={t('communityAssets.noMatch')} />}
    {at >= 0 && <AssetViewer quickLook list={files.map(item => ({ kind: 'item', item }))} lang={lang} at={at}
      onAt={next => setPreview(files[next]!.id)} onClose={() => setPreview(null)} about={() => pack.author} />}
  </div>;
}

function License({ pack }: { pack: Pack }) {
  const word = usePackText();
  const t = useT();
  const first = pack.items[0]?.license;
  const license = pack.source.license || (first && pack.items.every(file => file.license === first) ? first : null);
  if (!license) return <span className={css.license}>{t('assetDrawer.licenseUnknown')}</span>;
  const note = license === 'CC0-1.0' ? word('free') : license === 'CC-BY-4.0' ? word('credit') : '';
  return <span className={css.license}>{[license.replaceAll('-', ' '), note].filter(Boolean).join(' · ')}</span>;
}

/** Let people sample the actual files before committing to a whole download. */
function PackRow({ pack, type, query, open, card }: { pack: Pack; type: string; query: string; open: () => void; card: boolean }) {
  const lang = useLanguage();
  const word = usePackText();
  const t = useT();
  const [preview, setPreview] = React.useState<string | null>(null);
  const matches = pack.items.filter(item => type === 'all' || item.media === type);
  const found = query && matches.filter(item => fileWords(item, lang).includes(query));
  const files = found && found.length ? found : matches;
  const remaining = files.length >= (card ? 7 : 9) && !pack.source.cover ? files.filter(file => !pack.covers.includes(file)) : files;
  const samples = card && remaining.length > 4
    ? [0, 1, 2, 3].map(i => remaining[Math.round(i * (remaining.length - 1) / 3)]!)
    : remaining.slice(0, 6);
  const at = files.findIndex(it => it.id === preview);
  const summary = TYPES.slice(1).flatMap(kind => {
    const count = pack.items.filter(it => it.media === kind).length;
    return count ? [t(`media.filter_${kind}`) + ' ' + count] : [];
  });
  return <article className={css.pack}>
    {card && <button type="button" tabIndex={-1} aria-label={pack.title} className={css.album} onClick={open}><Cover pack={pack} /></button>}
    <button type="button" data-media-pack={pack.source.id} className={css.lead} onClick={open}>
      {!card && <Cover pack={pack} />}
      <span className={css.copy}>
        <b>{pack.title}</b>
        <span className={css.author}>{pack.author} · {summary.join(' / ')}</span>
        {pack.about && <span className={css.about}>{pack.about}</span>}
        <License pack={pack} />
        <span className={css.view}>{word('open')} <ChevronRight size={14} /></span>
      </span>
    </button>
    {files.length > 0 && <div className={css.strip}>
      {samples.map(item => <button type="button" key={item.id} data-pack-sample={item.id}
        className={css.preview} title={nameOf(item.name, lang)} aria-label={nameOf(item.name, lang)} onClick={() => setPreview(item.id)}>
        <Picture item={item} />
        {item.media !== 'image' && <span className={css.count}>{item.media === 'video' ? <Play size={10} fill="currentColor" /> : <AudioLines size={12} />}
          {item.durationMs ? clock(item.durationMs) : null}</span>}
        <span className={css.peek}><Maximize2 size={15} /></span>
      </button>)}
    </div>}
    {at >= 0 && <AssetViewer quickLook list={files.map(item => ({ kind: 'item', item }))} lang={lang} at={at}
      onAt={next => setPreview(files[next]!.id)} onClose={() => setPreview(null)} about={() => pack.author} />}
  </article>;
}

export function MediaCommunity({ id }: { id: string }) {
  const lang = useLanguage();
  const words = useSpaceText();
  const t = useT();
  const desk = useDesk();
  const index = useLibraryIndex(true);
  const [failed, setFailed] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);
  React.useEffect(() => { if (!index) void readIndex().then(result => setFailed(!result)); }, [index]);
  React.useEffect(() => {
    // Catch up after reconnecting without asking the reader to refresh the catalog.
    const reconnect = () => { void readIndex(true, true).then(result => setFailed(!result)); };
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, []);
  const retry = async () => {
    setRetrying(true);
    const result = await readIndex(true, true);
    setFailed(!result);
    setRetrying(false);
  };
  const replacements = id ? index?.packReplacements?.[id] : undefined;
  const packs = React.useMemo(() => {
    const all = mediaPacks(index, lang);
    return replacements ? all.filter(p => replacements.includes(p.source.id)) : all;
  }, [index, lang, replacements]);
  const [type, setType] = React.useState<typeof TYPES[number]>('all');
  const [sort, setSort] = React.useState<Sort>('latestPacks');
  const typed = queryCell.use();
  const query = typed.trim().toLocaleLowerCase();
  const previous = React.useRef('');
  const back = () => searchIn('files', previous.current, COMMUNITY);
  const pack = id ? packs.find(p => p.source.id === id) : undefined;
  const shown = packs.filter(p => (type === 'all' || p.items.some(it => it.media === type)) && p.search.includes(query));
  shown.sort((a, b) => sort === 'byPackName' ? a.title.localeCompare(b.title, lang, { numeric: true })
    : sort === 'byPackSize' ? b.items.length - a.items.length : (b.source.at ?? '').localeCompare(a.source.at ?? ''));
  const word = usePackText();
  const [starting, setStarting] = React.useState(false);
  const embedded = useLibraryPlace() === 'film';
  const title = words('communityPacks');
  const publish = <button type="button" className={`${page.button} ${page.full}`} data-publish-pack=""
    onClick={() => withAccount('publish', () => setStarting(true))}><Plus size={15} strokeWidth={2} aria-hidden />{word('contribute')}</button>;
  const mine = <button type="button" className={css.mine} data-pack-mine="" onClick={() => showPluginsLine('publish', 'packs')}>
    <History size={14} aria-hidden />{word('mine')}<ChevronRight size={13} aria-hidden />
  </button>;
  const guide = !pack && (!id || replacements) && (
    <ContributionGuide title={word('share')} artwork={artwork} action={publish} secondary={mine} embedded={embedded} steps={[
      { title: word('pick'), description: word('selectHint'), extra: (
        <details className={css.requirements}>
          <summary>{word('requirements')}<ChevronDown size={13} aria-hidden /></summary>
          <FormatGuide />
        </details>
      ) },
      { title: word('details'), description: word('detailsHint') },
      { title: word('rights'), description: word('submitHint') },
    ]} />
  );
  return <>
    <Frame at={id ? packPlace(id) : `${COMMUNITY}/${type}/${sort}`} title={id && pack ? pack.title : title} order={NONE}
      back={id ? { label: title, words: title, onBack: back } : undefined}>
      <div className={css.room} data-media-community="">
        {embedded && guide}
        {starting && <MediaPackStart onClose={() => setStarting(false)} />}
        {!index && !failed ? <Waiting /> : pack ? <Contents key={pack.source.id} pack={pack} query={query} />
          : id && !replacements ? <Blank title={words('packGone')} actions={<button type="button" className={page.headAction} onClick={back}>{title}</button>} />
          : <div className={css.results}>
            <div className={css.filters}>
              <div role="group" aria-label={t('media.filter')}>
                {TYPES.map(key => <button key={key} type="button" data-pack-type={key} aria-pressed={type === key} onClick={() => setType(key)}>{t(`media.filter_${key}`)}</button>)}
              </div>
              {packs.length > 1 && <SortBy sort={sort} onSort={setSort} />}
            </div>
            {packs.length > 0 && <p className={css.note}>{word('browse')}</p>}
            {(!index || index.away || index.refreshFailed || failed) && <div className={css.offline} role="status" data-pack-offline="">{packs.length ? word('cached') : words('packOffline')}
              <button type="button" className={page.headAction} disabled={retrying} onClick={() => void retry()}>{words('retry')}</button></div>}
            {shown.length ? <div className={css.rows} data-collection={packs.length > 1 ? packs.length : undefined}>{shown.map(one => (
              <PackRow key={one.source.id} pack={one} type={type} query={query} card={packs.length > 1}
                open={() => { previous.current = typed; desk.go({ kind: 'files', at: packPlace(one.source.id) }); }} />
            ))}</div> : packs.length ? <Blank title={t('communityAssets.noMatch')} actions={<button type="button" className={page.headAction}
              onClick={() => { queryCell.set(''); setType('all'); }}>{t('media.clearSearch')}</button>} />
            : index && !index.away && !failed && !index.refreshFailed && <div className={css.empty}><Layers size={32} strokeWidth={1.4} /><h2>{words('packsEmpty')}</h2><p>{words('packsHint')}</p></div>}
          </div>}
      </div>
    </Frame>
    {!embedded && guide}
  </>;
}
