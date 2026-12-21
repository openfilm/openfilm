/**
 * Collections: a maker's films in the order they play, as YouTube's playlists (River, 2026-12-06, with a screenshot of
 * a playlist beside a video, asking how our collections should look, then "Build it" on the design):
 *
 *   CollectionPanel   beside a film one holds, over what to watch next: its title, whose, which of how many, going
 *                     round and shuffled as switches, then its films numbered, the one playing marked and kept in sight;
 *                     folded to its head and the next film's name. The film's page plays the next when one ends
 *                     (UpNextCountdown, five seconds, cancelled or played at once).
 *   CollectionCard    in a grid: its first film's picture with two edges stacked above it and how many films it holds,
 *                     its title, whose, and the way to all of it.
 *   CollectionPage    all of it: at the left its picture, title, whose, how many and when changed, its description,
 *                     Play all and Shuffle; at the right its films numbered (one under the other where it is narrow).
 *   CollectionEditor  made or changed by its maker: its title, description and films (their own, in the order they
 *                     play: moved up or down, taken out, added from the rest). Closed by its × only, by Esc while
 *                     nothing would be lost.
 *   StudioCollections 创作者中心's section of them; AddToCollection, a film's place in one as it is published.
 *
 * A film's parts are its chapters; a collection puts whole films one after another, so it has no parts of a film.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, ListVideo, Loader2, Pencil, Play, Plus, Repeat, Shuffle, Trash2, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { publicationDay } from '@/lib/community-date';
import { byOpenFilm, makerName } from '@/lib/library';
import { usePublicMaker, useMyName } from '@/lib/community-profiles';
import { wordIn } from '@/lib/community-words';
import { showPluginsLine, openCollection } from '@/lib/plugins-window';
import { lengthOf, useFilms, type FilmExample } from '@/lib/film-pages';
import { warmStream } from '@/lib/film-stream';
import {
  COLLECTION_LIMITS, collectionsApi, entryOfFilm, nextIn, playCollection, setPlayingHow, useCollections, useMyCollections,
  type FilmCollection, type Playing,
} from '@/lib/film-collections';
import { MenuSelect } from '../MenuSelect';
import { ShareButton } from '../ShareButton';
import { collectionUrl } from '@/lib/work-links';
import { ConfirmDialog } from '../ConfirmDialog';
import { FilmThumb } from './FilmCard';
import { ago } from './CommunitySocial';
import styles from './FilmCollections.module.css';

/** A maker's name as the Community's pages say it. */
function useMakerShown(owner: string): string {
  const profile = usePublicMaker(owner);
  return profile?.displayName || (byOpenFilm(owner) ? 'OpenFilm' : makerName(owner));
}

/** The films a collection names, in an order, those the Community lists here. */
function filmsIn(order: readonly string[], films: readonly FilmExample[]): Array<{ entry: string; film: FilmExample }> {
  const byEntry = new Map(films.map((f) => [entryOfFilm(f), f]));
  return order.flatMap((entry) => { const film = byEntry.get(entry); return film ? [{ entry, film }] : []; });
}

/** How many films, in words. */
function useCount(): (n: number) => string {
  const t = useT();
  return (n) => t(n === 1 ? 'collection.filmsOne' : 'collection.films').replace('{n}', String(n));
}

/* ───────────────────────── beside a film ───────────────────────── */

/** A collection beside a film it holds (FilmPage's column), as YouTube's playlist beside a video. */
export function CollectionPanel({ collection, order, film, films, now }: {
  collection: FilmCollection; order: readonly string[]; film: FilmExample; films: readonly FilmExample[]; now: Playing | null;
}) {
  const t = useT();
  const language = useLanguage();
  const maker = useMakerShown(collection.owner);
  const [open, setOpen] = React.useState(true);
  const list = filmsIn(order, films);
  const current = entryOfFilm(film);
  const at = list.findIndex((x) => x.entry === current);
  const mine = now?.id === collection.id ? now : null;
  const loop = mine?.loop ?? false, shuffle = mine?.shuffle ?? false;
  const next = nextIn(list.map((x) => x.entry), current, loop);
  const nextFilm = next ? list.find((x) => x.entry === next)?.film : undefined;
  const listRef = React.useRef<HTMLOListElement>(null);
  /* the one playing kept in sight, the list slid and not the page */
  React.useEffect(() => {
    const box = listRef.current, row = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (box && row) box.scrollTop = row.offsetTop - box.offsetTop - 8;
  }, [current, open]);
  return (
    <section className={styles.panel} data-open={open || undefined} data-collection-panel={collection.id}>
      <header className={styles.panelHead}>
        <div className={styles.panelWords}>
          <h2><button type="button" onClick={() => openCollection(collection.id)} data-collection-open="">{collection.title}</button></h2>
          <p>
            <button type="button" onClick={() => showPluginsLine(`author:${collection.owner}`)}>{maker}</button>
            <span aria-hidden> · </span>
            <span data-collection-position="">{at >= 0 ? `${at + 1}/${list.length}` : list.length}</span>
          </p>
          {!open && nextFilm ? <p className={styles.panelNext}>{t('collection.next').replace('{title}', wordIn(nextFilm.words, 'title', language, nextFilm.title))}</p> : null}
        </div>
        <button type="button" className={styles.round} onClick={() => setOpen(!open)} aria-expanded={open} aria-label={t(open ? 'collection.collapse' : 'collection.expand')} title={t(open ? 'collection.collapse' : 'collection.expand')} data-collection-fold="">
          {open ? <ChevronUp size={20} aria-hidden /> : <ChevronDown size={20} aria-hidden />}
        </button>
      </header>
      {open ? (
        <>
          <div className={styles.switches}>
            <button type="button" className={styles.round} aria-pressed={loop} onClick={() => setPlayingHow(collection, [...order], { loop: !loop }, current)} title={t('collection.loop')} aria-label={t('collection.loop')} data-collection-loop={loop ? 'on' : 'off'}>
              <Repeat size={18} aria-hidden />
            </button>
            <button type="button" className={styles.round} aria-pressed={shuffle} onClick={() => setPlayingHow(collection, [...order], { shuffle: !shuffle }, current)} title={t('collection.shuffle')} aria-label={t('collection.shuffle')} data-collection-shuffle={shuffle ? 'on' : 'off'}>
              <Shuffle size={18} aria-hidden />
            </button>
          </div>
          <ol ref={listRef} className={styles.panelList}>
            {list.map(({ entry, film: f }, i) => (
              <li key={entry}>
                <button type="button" className={styles.panelRow} aria-current={entry === current} onClick={() => (entry === current ? undefined : playCollection(collection, entry))} data-collection-film={f.id}>
                  <span className={styles.number}>{entry === current ? <Play size={11} fill="currentColor" aria-label={t('collection.playing')} /> : i + 1}</span>
                  <span className={styles.panelPicture}><FilmThumb film={f} radius={8} /></span>
                  <span className={styles.rowWords}>
                    <b>{wordIn(f.words, 'title', language, f.title)}</b>
                    <small>{maker}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </section>
  );
}

/**
 * The next film of the collection playing, over the film that just ended: in five seconds it plays, unless cancelled
 * (or played at once), as YouTube's "Up next".
 */
export function UpNextCountdown({ film, onPlay, onCancel }: { film: FilmExample; onPlay: () => void; onCancel: () => void }) {
  const t = useT();
  const language = useLanguage();
  const maker = useMakerShown(film.owner ?? '');
  const [left, setLeft] = React.useState(5);
  const play = React.useRef(onPlay);
  play.current = onPlay;
  React.useEffect(() => {
    const tick = window.setInterval(() => setLeft((n) => n - 1), 1000);
    return () => window.clearInterval(tick);
  }, []);
  React.useEffect(() => { if (left <= 0) play.current(); }, [left]);
  /* its start read in the five seconds, so it plays at once when they are up (lib/film-stream) */
  React.useEffect(() => { warmStream(film.playback?.master, true); }, [film.playback?.master]);
  return (
    <div className={styles.countdown} role="dialog" aria-label={t('collection.upNextIn').replace('{n}', String(Math.max(0, left)))} data-collection-countdown="">
      <div className={styles.countdownBox}>
        <p className={styles.countdownWhen}>{t('collection.upNextIn').replace('{n}', String(Math.max(0, left)))}</p>
        <div className={styles.countdownFilm}>
          <span className={styles.countdownPicture}><FilmThumb film={film} radius={8} /></span>
          <span className={styles.rowWords}><b>{wordIn(film.words, 'title', language, film.title)}</b><small>{maker}</small></span>
        </div>
        <div className={styles.countdownActs}>
          <button type="button" className={styles.ghostPill} onClick={onCancel} data-collection-cancel="">{t('collection.cancel')}</button>
          <button type="button" className={styles.whitePill} onClick={onPlay} data-collection-play-now=""><Play size={15} fill="currentColor" aria-hidden />{t('collection.playNow')}</button>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────── in a grid ───────────────────────── */

/** A collection in a grid, as YouTube's playlist card: its first film's picture stacked, how many, its title, whose. */
export function CollectionCard({ collection, films, own = false }: { collection: FilmCollection; films: readonly FilmExample[]; own?: boolean }) {
  const t = useT();
  const count = useCount();
  const maker = useMakerShown(collection.owner);
  const list = filmsIn(collection.films, films);
  const first = list[0]?.film;
  return (
    <div className={styles.card} data-collection-card={collection.id}>
      <button type="button" className={styles.cardPicture} onClick={() => openCollection(collection.id)} aria-label={collection.title}>
        <span className={styles.edges} aria-hidden><i /><i /></span>
        <span className={styles.cardCover}>
          {first ? <FilmThumb film={first} radius={12} /> : <span className={styles.blank} />}
          <span className={styles.cardCount}><ListVideo size={14} aria-hidden />{count(collection.films.length)}</span>
          <span className={styles.cardPlay} onClick={(e) => { e.stopPropagation(); playCollection(collection); }} role="presentation">
            <Play size={16} fill="currentColor" aria-hidden />{t('collection.playAll')}
          </span>
        </span>
      </button>
      <span className={styles.cardWords}>
        <button type="button" className={styles.cardTitle} onClick={() => openCollection(collection.id)}>{collection.title}</button>
        {own ? null : <button type="button" className={styles.cardMaker} onClick={() => showPluginsLine(`author:${collection.owner}`)}>{maker}</button>}
        <button type="button" className={styles.cardAll} onClick={() => openCollection(collection.id)}>{t('collection.viewFull')}</button>
      </span>
    </div>
  );
}

/* ───────────────────────── its own page ───────────────────────── */

/** A collection's page: about it at the left, its films at the right. */
export function CollectionPage({ id }: { id: string }) {
  const t = useT();
  const language = useLanguage();
  const count = useCount();
  const everyone = useCollections();
  const me = useMyName();
  const own = useMyCollections();
  const films = useFilms() ?? [];
  const listed = everyone.find((c) => c.id === id);
  /* one of the person's own not listed yet (no film of it listed) is theirs to see and change */
  const mineToo = own.read && own.read !== 'failed' ? own.read.collections.find((c) => c.id === id) : undefined;
  const collection = mineToo ?? listed;
  const maker = useMakerShown(collection?.owner ?? '');
  const [editing, setEditing] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  if (!collection) {
    return (
      <div className={styles.page} data-collection-page={id}>
        <div className={styles.gone}>{own.read === null || !everyone.length ? <Loader2 className={styles.spin} size={22} aria-hidden /> : t('collection.gone')}</div>
      </div>
    );
  }
  const list = filmsIn(collection.films, films);
  const first = list[0]?.film;
  const length = list.reduce((sum, x) => sum + (x.film.duration ?? 0), 0);
  const mine = Boolean(me && me === collection.owner);
  const tint = first?.look?.color;
  return (
    <div className={styles.page} data-collection-page={id}>
      <div className={styles.pageLayout}>
        <aside className={styles.about} style={tint ? ({ '--tint': tint } as React.CSSProperties) : undefined}>
          <button type="button" className={styles.aboutCover} onClick={() => playCollection(collection)} disabled={!list.length} aria-label={t('collection.playAll')}>
            {first ? <FilmThumb film={first} radius={12} /> : <span className={styles.blank} />}
            {list.length ? <span className={styles.aboutPlay}><Play size={16} fill="currentColor" aria-hidden />{t('collection.playAll')}</span> : null}
          </button>
          <h1>{collection.title}</h1>
          <button type="button" className={styles.aboutMaker} onClick={() => showPluginsLine(`author:${collection.owner}`)}>{maker}</button>
          <p className={styles.aboutFacts}>
            <span>{count(collection.films.length)}</span>
            {length ? <span>{lengthOf(length)}</span> : null}
            {collection.updated ? <span>{t('collection.updated').replace('{when}', ago(collection.updated, language))}</span> : null}
          </p>
          {collection.description ? <p className={styles.aboutText}>{collection.description}</p> : null}
          <div className={styles.aboutActs}>
            <button type="button" className={styles.whitePill} onClick={() => playCollection(collection, undefined, { shuffle: false })} disabled={!list.length} data-collection-play-all=""><Play size={16} fill="currentColor" aria-hidden />{t('collection.playAll')}</button>
            <button type="button" className={styles.fieldPill} onClick={() => playCollection(collection, undefined, { shuffle: true })} disabled={!list.length} data-collection-shuffle-all=""><Shuffle size={16} aria-hidden />{t('collection.shuffle')}</button>
          </div>
          <div className={styles.aboutOwn}>
            {mine ? (
              <>
                <button type="button" className={styles.fieldPill} onClick={() => setEditing(true)} data-collection-edit=""><Pencil size={15} aria-hidden />{t('collection.edit')}</button>
                <button type="button" className={`${styles.round} ${styles.fieldRound}`} onClick={() => setRemoving(true)} aria-label={t('collection.delete')} title={t('collection.delete')} data-collection-delete=""><Trash2 size={16} aria-hidden /></button>
              </>
            ) : null}
            {/* its address on openfilm.dev, for anyone to open */}
            <ShareButton url={collectionUrl(collection.id)} title={collection.title} size="lg" data="collection" />
          </div>
        </aside>
        <ol className={styles.pageList}>
          {list.length ? list.map(({ entry, film }, i) => (
            <li key={entry}>
              <button type="button" className={styles.pageRow} onClick={() => playCollection(collection, entry)} data-collection-film={film.id}>
                <span className={styles.number}>{i + 1}</span>
                <span className={styles.pagePicture}><FilmThumb film={film} radius={8} /></span>
                <span className={styles.rowWords}>
                  <b>{wordIn(film.words, 'title', language, film.title)}</b>
                  <small>{[maker, publicationDay(film.at, language)].filter(Boolean).join(' · ')}</small>
                </span>
              </button>
            </li>
          )) : <li className={styles.none}>{t(mine ? 'collection.noneListedMine' : 'collection.noneListed')}</li>}
        </ol>
      </div>
      {editing ? <CollectionEditor collection={collection} films={films} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog open={removing} danger title={t('collection.deleteAsk').replace('{title}', collection.title)} description={t('collection.deleteNote')}
        confirmLabel={t('collection.delete')} cancelLabel={t('collection.cancel')} initialFocus="cancel"
        onCancel={() => setRemoving(false)}
        onConfirm={() => { setRemoving(false); void collectionsApi.remove(collection.id).then(() => showPluginsLine('studio', 'collections'), () => {}); }} />
    </div>
  );
}

/* ───────────────────────── made and changed ───────────────────────── */

/**
 * A collection made (`collection` none) or changed by its maker: its title, its description, its films in the order
 * they play, from their own (those the Community lists, and those it holds already).
 */
export function CollectionEditor({ collection, films, first, onClose, onSaved }: {
  collection?: FilmCollection | undefined; films: readonly FilmExample[];
  /** a film to start a new one with (Publish's "new collection") */
  first?: string | undefined;
  onClose: () => void; onSaved?: ((saved: FilmCollection) => void) | undefined;
}) {
  const t = useT();
  const language = useLanguage();
  const me = useMyName();
  const [title, setTitle] = React.useState(collection?.title ?? '');
  const [description, setDescription] = React.useState(collection?.description ?? '');
  const [chosen, setChosen] = React.useState<string[]>(collection?.films ?? (first ? [first] : []));
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const changed = title !== (collection?.title ?? '') || description !== (collection?.description ?? '') || chosen.join() !== (collection?.films ?? (first ? [first] : [])).join();
  const mineListed = films.filter((f) => me && f.owner?.toLowerCase() === me);
  const byEntry = new Map(mineListed.map((f) => [entryOfFilm(f), f]));
  const rest = mineListed.filter((f) => !chosen.includes(entryOfFilm(f)));
  const close = React.useRef(onClose);
  close.current = onClose;
  /* Esc closes it while nothing would be lost */
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !changed && !busy) { e.preventDefault(); e.stopImmediatePropagation(); close.current(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [changed, busy]);
  const move = (i: number, by: number) => setChosen((list) => {
    const next = [...list];
    const [one] = next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + by)), 0, one!);
    return next;
  });
  const save = async () => {
    setBusy(true); setProblem(null);
    try {
      const saved = await collectionsApi.save(collection?.id ?? null, { title: title.trim(), description: description.trim(), films: chosen });
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setProblem(t('collection.failed').replace('{why}', e instanceof Error ? e.message : String(e)));
      setBusy(false);
    }
  };
  const name = (entry: string) => {
    const f = byEntry.get(entry);
    return f ? wordIn(f.words, 'title', language, f.title) : entry.slice(entry.indexOf('/') + 1);
  };
  return createPortal(
    <div className={styles.shade} data-collection-editor={collection?.id ?? 'new'}>
      <div role="dialog" aria-modal="true" aria-label={t(collection ? 'collection.editTitle' : 'collection.new')} className={styles.dialog}>
        <header className={styles.dialogHead}>
          <h2>{t(collection ? 'collection.editTitle' : 'collection.new')}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label={t('collection.cancel')} disabled={busy}><X size={18} aria-hidden /></button>
        </header>
        <div className={styles.dialogBody}>
          <label className={styles.field}>
            <span>{t('collection.title')}</span>
            <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, COLLECTION_LIMITS.title))} placeholder={t('collection.titleHint')} autoFocus data-collection-title-input="" />
            <small>{title.length}/{COLLECTION_LIMITS.title}</small>
          </label>
          <label className={styles.field}>
            <span>{t('collection.description')}</span>
            <textarea value={description} rows={3} onChange={(e) => setDescription(e.target.value.slice(0, COLLECTION_LIMITS.description))} placeholder={t('collection.descriptionHint')} />
            <small>{description.length}/{COLLECTION_LIMITS.description}</small>
          </label>
          <div className={styles.field}>
            <span>{t('collection.pickFilms')}</span>
            <p className={styles.fieldNote}>{t('collection.pickNote')}</p>
            {chosen.length ? (
              <ol className={styles.chosen}>
                {chosen.map((entry, i) => {
                  const f = byEntry.get(entry);
                  return (
                    <li key={entry} data-collection-chosen={entry}>
                      <span className={styles.number}>{i + 1}</span>
                      <span className={styles.chosenPicture}>{f ? <FilmThumb film={f} radius={6} /> : <span className={styles.blank} />}</span>
                      <span className={styles.rowWords}><b>{name(entry)}</b>{f ? null : <small>{t('collection.inReview')}</small>}</span>
                      <span className={styles.chosenActs}>
                        <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t('collection.moveUp')} title={t('collection.moveUp')}><ArrowUp size={15} aria-hidden /></button>
                        <button type="button" onClick={() => move(i, 1)} disabled={i === chosen.length - 1} aria-label={t('collection.moveDown')} title={t('collection.moveDown')}><ArrowDown size={15} aria-hidden /></button>
                        <button type="button" onClick={() => setChosen(chosen.filter((x) => x !== entry))} aria-label={t('collection.takeOut')} title={t('collection.takeOut')}><X size={15} aria-hidden /></button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : null}
            {rest.length ? (
              <ul className={styles.addable}>
                {rest.map((f) => (
                  <li key={f.id}>
                    <button type="button" onClick={() => setChosen([...chosen, entryOfFilm(f)])} disabled={chosen.length >= COLLECTION_LIMITS.films} data-collection-add={f.id}>
                      <span className={styles.chosenPicture}><FilmThumb film={f} radius={6} /></span>
                      <span className={styles.rowWords}><b>{wordIn(f.words, 'title', language, f.title)}</b></span>
                      <Plus size={16} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : !mineListed.length && !chosen.length ? <p className={styles.fieldNote}>{t('collection.noFilms')}</p> : null}
          </div>
          {problem ? <p role="alert" className={styles.problem}>{problem}</p> : null}
        </div>
        <footer className={styles.dialogFoot}>
          <button type="button" className={styles.quiet} onClick={onClose} disabled={busy}>{t('collection.cancel')}</button>
          <button type="button" className={styles.primary} onClick={() => void save()} disabled={busy || !title.trim()} data-collection-save="">
            {busy ? <Loader2 className={styles.spin} size={15} aria-hidden /> : null}{t(collection ? 'collection.save' : 'collection.create')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/* a new collection asked for from 创作者中心's head (NewCollectionButton), made in its section (StudioCollections) */
let making = false;
const makingHearers = new Set<() => void>();
const setMaking = (on: boolean) => { making = on; for (const fn of [...makingHearers]) fn(); };
const useMaking = () => React.useSyncExternalStore((fn) => { makingHearers.add(fn); return () => { makingHearers.delete(fn); }; }, () => making);

/** 创作者中心's way to a new collection, at its section's head. */
export function NewCollectionButton() {
  const t = useT();
  return <button type="button" className={styles.whitePill} onClick={() => setMaking(true)} data-studio-collection-new=""><Plus size={16} aria-hidden />{t('collection.new')}</button>;
}

/** 创作者中心's collections: each of the person's with how many films and when changed, to open, change or delete; a new one. */
export function StudioCollections() {
  const making = useMaking();
  const onMade = () => setMaking(false);
  React.useEffect(() => () => setMaking(false), []);
  const t = useT();
  const language = useLanguage();
  const count = useCount();
  const { read, again } = useMyCollections();
  const films = useFilms() ?? [];
  const [editing, setEditing] = React.useState<FilmCollection | null>(null);
  const [removing, setRemoving] = React.useState<FilmCollection | null>(null);
  if (read === null) return <div className={styles.studioEmpty}><Loader2 className={styles.spin} size={20} aria-hidden /></div>;
  const list = read === 'failed' ? [] : read.collections;
  return (
    <div className={styles.studio} data-studio-collections="">
      {list.length ? (
        <ul className={styles.studioList}>
          {list.map((c) => {
            const first = filmsIn(c.films, films)[0]?.film;
            return (
              <li key={c.id} className={styles.studioRow} data-studio-collection={c.id}>
                <button type="button" className={styles.studioPicture} onClick={() => openCollection(c.id)} aria-label={c.title}>
                  <span className={styles.edges} aria-hidden><i /><i /></span>
                  <span className={styles.cardCover}>{first ? <FilmThumb film={first} radius={8} /> : <span className={styles.blank} />}<span className={styles.cardCount}><ListVideo size={13} aria-hidden />{c.films.length}</span></span>
                </button>
                <span className={styles.rowWords}>
                  <b><button type="button" onClick={() => openCollection(c.id)}>{c.title}</button></b>
                  <small>{[count(c.films.length), t('collection.updated').replace('{when}', ago(c.updated || c.at, language))].join(' · ')}</small>
                  {c.description ? <span className={styles.studioText}>{c.description}</span> : null}
                </span>
                <span className={styles.studioActs}>
                  <button type="button" className={styles.fieldPill} onClick={() => setEditing(c)} data-studio-collection-edit=""><Pencil size={14} aria-hidden />{t('collection.edit')}</button>
                  <button type="button" className={`${styles.round} ${styles.fieldRound}`} onClick={() => setRemoving(c)} aria-label={t('collection.delete')} title={t('collection.delete')}><Trash2 size={15} aria-hidden /></button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={styles.studioEmpty} data-studio-collections-empty="">
          <ListVideo size={28} strokeWidth={1.5} aria-hidden />
          <p>{t('collection.studioEmpty')}</p>
          <button type="button" className={styles.whitePill} onClick={() => setMaking(true)}><Plus size={16} aria-hidden />{t('collection.new')}</button>
        </div>
      )}
      {making || editing ? <CollectionEditor collection={editing ?? undefined} films={films} onClose={() => { setEditing(null); if (making) onMade(); }} onSaved={() => again()} /> : null}
      <ConfirmDialog open={Boolean(removing)} danger title={t('collection.deleteAsk').replace('{title}', removing?.title ?? '')} description={t('collection.deleteNote')}
        confirmLabel={t('collection.delete')} cancelLabel={t('collection.cancel')} initialFocus="cancel"
        onCancel={() => setRemoving(null)}
        onConfirm={() => { const c = removing; setRemoving(null); if (c) void collectionsApi.remove(c.id).then(again, again); }} />
    </div>
  );
}

/**
 * Which collection a film goes in as it is published (FilmPublishPage): none, one of the person's, or a new one named
 * here. `value`: a collection's id, '' none, `new:<title>` a new one.
 */
export function AddToCollection({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  const { read } = useMyCollections();
  const list = read && read !== 'failed' ? read.collections : [];
  const making = value.startsWith('new:');
  /* one kept in a draft (#712) and not among theirs: deleted since, so none once theirs are read (putInCollection then
     puts it nowhere); while they are read, or could not be, "…" rather than its id */
  const unknown = Boolean(value) && !making && !list.some((c) => c.id === value);
  const reading = unknown && (read === null || read === 'failed');
  /* the app's own menu (MenuSelect), as every choice in the app is made; a new one named in a field beside it */
  return (
    <div className={styles.addTo} data-publish-collection="" data-making={making || undefined}>
      <MenuSelect label={t('collection.addTo')} size="md" value={making ? 'new' : unknown && !reading ? '' : value} onPick={(v) => onChange(v === 'new' ? 'new:' : v)}
        groups={[
          { choices: [{ value: '', label: t('collection.addNone') }] },
          ...(list.length ? [{ choices: list.map((c) => ({ value: c.id, label: c.title })) }] : []),
          ...(reading ? [{ choices: [{ value, label: '…', disabled: true }] }] : []),
          { choices: [{ value: 'new', label: `${t('collection.new')}…` }] },
        ]} />
      {making ? (
        <input value={value.slice(4)} onChange={(e) => onChange(`new:${e.target.value.slice(0, COLLECTION_LIMITS.title)}`)} placeholder={t('collection.titleHint')} aria-label={t('collection.title')} autoFocus={!value.slice(4)} />
      ) : null}
    </div>
  );
}

/** A film just published put in the collection chosen for it (AddToCollection's value): none when '' or a new one unnamed. */
export async function putInCollection(value: string, entry: string): Promise<void> {
  if (!value) return;
  if (value.startsWith('new:')) {
    const title = value.slice(4).trim();
    if (title) await collectionsApi.save(null, { title, films: [entry] });
    return;
  }
  const c = (await collectionsApi.mine()).collections.find((x) => x.id === value);
  if (c && !c.films.includes(entry)) await collectionsApi.save(c.id, { films: [...c.films, entry] });
}

/** Collections in a grid (the Films page's 合集, a search's): `className` a place's own grid, as wide as its films' cards (a maker's page). */
export function CollectionGrid({ collections, own = false, className }: { collections: readonly FilmCollection[]; own?: boolean; className?: string }) {
  const films = useFilms() ?? [];
  return <div className={className ?? styles.grid}>{collections.map((c) => <CollectionCard key={c.id} collection={c} films={films} own={own} />)}</div>;
}
