/** Community media packs are browsed in Files. A saved pack becomes a folder in the active library. */
import * as React from 'react';
import { ArrowDownWideNarrow, AudioLines, Check, ChevronDown, Download, FolderOpen, Images, Layers, LoaderCircle, Maximize2, Play, Plus, SquareCheck, X } from 'lucide-react';
import { useLanguage, useT, type Language } from '@/i18n';
import { useSpaceText } from '@/i18n/library-files';
import { askPublishKind } from '@/lib/community-share';
import { wordIn } from '@/lib/community-words';
import { currentSpace } from '@/lib/file-spaces';
import { isMediaPack, libraryUrl, makerName, nameOf, posterUrl, readIndex, savePack, useLibraryIndex, type LibraryIndex, type LibraryItem, type LibraryPack } from '@/lib/library';
import { COMMUNITY, folderPlace, packPlace, showLibrarySpot } from '@/lib/library-kinds';
import { relOf } from '@/lib/library-places';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryWall } from '@/lib/library-wall';
import { refreshSaved } from '@/lib/saved';
import { ContextMenu } from '../ContextMenu';
import { AssetViewer } from '../viewer/AssetViewer';
import rain from '../chat-home/sample/pictures/rain.webp?url';
import coast from '../chat-home/sample/pictures/beach.webp?url';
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
    const covers = images.length ? [...new Set([...first, ...images])].slice(0, 3) : items.slice(0, 1);
    result.push({ source, items, covers, title, author, about, search });
  }
  return result;
}

/* An added subscription is not a folder. Only offer Open for a copy we have actually saved in this space. */
const copies = cell<ReadonlyMap<string, string>>(new Map(), true);
function Save({ pack, path, full = false, selecting = false }: { pack: Pack; path: string | undefined; full?: boolean; selecting?: boolean }) {
  const words = useSpaceText();
  const lang = useLanguage();
  const key = `${currentSpace().active.id}/${pack.source.id}`;
  const saving = path === '';
  const folder = path || '';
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
  return <button type="button" className={full ? `${page.button} ${page.full}` : css.save} data-pack-save={pack.source.id}
    disabled={saving || selecting} title={label} aria-label={`${label} · ${pack.title}`} onClick={() => void save()}>
    <Mark size={16} strokeWidth={1.7} aria-hidden className={saving ? css.busy : undefined} />{full && label}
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

function Contents({ pack, query, path }: { pack: Pack; query: string; path: string | undefined }) {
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
        <p className={css.by}>{[pack.author, total, pack.source.license].filter(Boolean).join('  ·  ')}</p>
        {pack.about && <p>{pack.about}</p>}
        <Save pack={pack} full path={path} selecting={!!picked} />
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
    {at >= 0 && <AssetViewer list={files.map(item => ({ kind: 'item', item }))} lang={lang} at={at}
      onAt={next => setPreview(files[next]!.id)} onClose={() => setPreview(null)} about={() => pack.author} />}
  </div>;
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
  const retry = async () => {
    setRetrying(true);
    const result = await readIndex(true);
    setFailed(!result);
    setRetrying(false);
  };
  const packs = React.useMemo(() => mediaPacks(index, lang), [index, lang]);
  const [type, setType] = React.useState<typeof TYPES[number]>('all');
  const [sort, setSort] = React.useState<Sort>('latestPacks');
  const typed = queryCell.use();
  const query = typed.trim().toLocaleLowerCase();
  const previous = React.useRef('');
  const back = () => searchIn('files', previous.current, COMMUNITY);
  const pack = id ? packs.find(p => p.source.id === id) : undefined;
  const { dirs } = useLibraryWall();
  const folders = React.useMemo(() => new Set(dirs), [dirs]);
  const saved = copies.use();
  const pathOf = (one: Pack) => {
    const path = saved.get(`${currentSpace().active.id}/${one.source.id}`);
    return path && !folders.has(relOf(path)) ? undefined : path;
  };
  const shown = packs.filter(p => (type === 'all' || p.items.some(it => it.media === type)) && p.search.includes(query));
  shown.sort((a, b) => sort === 'byPackName' ? a.title.localeCompare(b.title, lang, { numeric: true })
    : sort === 'byPackSize' ? b.items.length - a.items.length : (b.source.at ?? '').localeCompare(a.source.at ?? ''));
  const publish = <button type="button" className={page.folderAdd} data-publish-pack="" title={words('publishPack')} aria-label={words('publishPack')} onClick={() => askPublishKind('pack', 'media')}>
    <Plus size={15} strokeWidth={1.8} aria-hidden /><span>{words('publishPack')}</span>
  </button>;
  const title = words('communityPacks');
  return <Frame at={id ? packPlace(id) : `${COMMUNITY}/${type}/${sort}`} title={id && pack ? pack.title : title} order={NONE}
    back={id ? { label: title, words: title, onBack: back } : undefined} tools={!id && packs.length ? publish : undefined}>
    <div className={css.room} data-media-community="">
      {!index && !failed ? <Waiting /> : !packs.length && (!index || index.away) ? (
        <Blank title={words('packOffline')} actions={<button type="button" className={page.headAction} disabled={retrying} onClick={() => void retry()}>{words('retry')}</button>} />
      ) : pack ? <Contents key={pack.source.id} pack={pack} query={query} path={pathOf(pack)} />
        : id ? <Blank title={words('packGone')} />
        : !packs.length ? <div className={css.empty}>
          <div className={css.stack} aria-hidden><img src={rain} alt="" /><img src={coast} alt="" /></div>
          <h2>{words('packsEmpty')}</h2><p>{words('packsHint')}</p>{publish}
        </div> : <>
          <div className={css.filters}>
            <div role="group" aria-label={t('media.filter')}>
              {TYPES.map(key => <button key={key} type="button" data-pack-type={key} aria-pressed={type === key} onClick={() => setType(key)}>{t(`media.filter_${key}`)}</button>)}
            </div>
            <SortBy sort={sort} onSort={setSort} />
          </div>
          {shown.length ? <div className={css.grid}>{shown.map(one => (
            <article key={one.source.id} className={css.pack}>
              <button type="button" data-media-pack={one.source.id} title={one.title}
                onClick={() => { previous.current = typed; desk.go({ kind: 'files', at: packPlace(one.source.id) }); }}>
                <Cover pack={one} />
                <b>{one.title}</b>
                <small>{one.author}</small>
              </button>
              <Save pack={one} path={pathOf(one)} />
            </article>
          ))}</div> : <Blank title={t('communityAssets.noMatch')} actions={<button type="button" className={page.headAction} onClick={() => { queryCell.set(''); setType('all'); }}>{t('media.clearSearch')}</button>} />}
        </>}
    </div>
  </Frame>;
}
