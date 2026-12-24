/**
 * The Community's sub-stores (River, 2026-12-07: each kind a sub-store of its own, free to have a style of its own):
 * each kind's front page, laid out as people choose that kind, on one skeleton (picked, by use, the most used, all).
 * Every part has a least number of things to show: with fewer it is not drawn, and what it would hold is in All.
 *
 *   CreatorsFront people: a maker is chosen by who they are and what they made, so each is a small page of theirs
 *                 (their background, picture, words, a few works) to follow from where it is; Admin's maker large;
 *                 by what they make (worked out from their works)
 * (The assets' front, a gallery, is library/CommunityAssets AssetsGallery. The plugins and the skills are plain lists
 * while there are few of them: River, 2026-12-07: back to their first version, as there are too few for a store yet.)
 *
 * What there is and what each does is the Community pane's (library/PluginsPane), handed in as what is shown. A store's
 * search and Publish are its page's own (StoreTools), never the window's bar.
 */
import * as React from 'react';
import { BookOpen, ChevronRight, UserRoundPlus, Sparkles, Upload } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName } from '@/lib/library';
import { usePublicMaker } from '@/lib/community-profiles';
import { backgroundCss, backgroundOf } from '@/lib/profile-backgrounds';
import { FollowButton } from './ArticlePage';
import { MakerMark, type CreatorKind } from './CommunityHome';
import { StoreBar } from './StoreBar';
import { MakerPicture } from './WorkPage';
import { CommunityPageHead } from '../CommunityFrame';
import { Own, opener } from './CommunityViews';
import home from './CommunityHome.module.css';
import styles from './CommunityStores.module.css';

/** A store's page: its name large with what it is, then its parts. */
export function StorePage({ title, note, aside, data, children }: { title: string; note?: string | undefined; aside?: React.ReactNode; data: string; children: React.ReactNode }) {
  return (
    <div className={`${home.page} ${styles.page}`} data-community-scroll="" data-community-store={data}>
      <div className={home.column}>
        <CommunityPageHead title={title} note={note} aside={aside} />
        {children}
      </div>
    </div>
  );
}

/** A part of a store: its name, a word after it, the way to all of it at the right. */
export function StoreBlock({ title, note, all, data, children }: { title: string; note?: string | undefined; all?: { label: string; run: () => void } | undefined; data: string; children: React.ReactNode }) {
  return (
    <section className={styles.block} data-store-block={data}>
      <header className={styles.blockHead}>
        <h2>{title}</h2>
        {note ? <span>{note}</span> : null}
        {all ? <button type="button" className={styles.all} onClick={all.run}>{all.label}<ChevronRight size={14} aria-hidden /></button> : null}
      </header>
      {children}
    </section>
  );
}

/** The way to make one of a store's kind, at its foot: what it takes, the guide and Publish. */
export function MakeBand({ icon, title, text, docs, publish }: { icon: React.ReactNode; title: string; text: string; docs: { label: string; run: () => void }; publish: { label: string; run: () => void } }) {
  return (
    <section className={styles.make} data-store-make="">
      <span className={styles.makeMark}>{icon}</span>
      <div className="min-w-0"><b>{title}</b><span>{text}</span></div>
      <div className={styles.makeActions}>
        <button type="button" className={styles.quiet} onClick={docs.run}><BookOpen size={14} aria-hidden />{docs.label}</button>
        <button type="button" className={styles.quiet} onClick={publish.run}><Upload size={14} aria-hidden />{publish.label}</button>
      </div>
    </section>
  );
}

/* ---------- creators: people ---------- */

/** One of a maker's works on their card: its picture (a film, a pack, a post), else its mark in a row (a skill, a plugin). */
export interface MakerWork { key: string; title: string; meta: string; picture?: React.ReactNode; icon?: React.ReactNode; corner?: string | null; onOpen: () => void }
/** A maker as the creators' store shows them: whose (their page's words are read by name), what they make, some works. */
export interface MakerShown {
  name: string; count: number;
  /** the sorts of work they made, the most first */
  kinds: ReadonlyArray<{ kind: CreatorKind; n: number }>;
  /** their works, those with a picture first */
  works: readonly MakerWork[];
}

const many = (n: number, language: string) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** How many works and followers, as a maker's page says them. */
function MakerCounts({ count, followers }: { count: number; followers: number | undefined }) {
  const t = useT();
  const language = useLanguage();
  /* the number in bold: where `{n}` is, or the 1 a phrase for one writes out */
  const said = (key: string, n: number) => {
    const text = t(key);
    return (text.includes('{n}') ? text.replace('{n}', `\u0000${many(n, language)}\u0000`) : text.replace(/1/, '\u00001\u0000')).split('\u0000');
  };
  const part = (words: string[]) => <span>{words.map((w, i) => (i === 1 ? <b key={i}>{w}</b> : w))}</span>;
  return (
    <span className={styles.makerCounts}>
      {part(said(count === 1 ? 'communityHome.worksOne' : 'communityHome.worksMany', count))}
      {followers == null ? null : part(said(followers === 1 ? 'communityHome.followersOne' : 'communityHome.followersMany', followers))}
    </span>
  );
}

/** A work with a picture: the picture, its corner (a film's length), and under it its name and what it is. */
function WorkThumb({ work, words = false }: { work: MakerWork; words?: boolean }) {
  return (
    <span className={styles.workThumb} {...opener(work.onOpen)} data-maker-work={work.key} aria-label={work.title} title={work.title}>
      <span className={styles.workPicture}>{work.picture}{work.corner ? <i>{work.corner}</i> : null}</span>
      {words ? <><b>{work.title}</b><small>{work.meta}</small></> : null}
    </span>
  );
}

/** A work as a row: its mark (or a small picture), its name, what it is. */
function WorkRow({ work }: { work: MakerWork }) {
  return (
    <span className={styles.workRow} {...opener(work.onOpen)} data-maker-work={work.key}>
      <span className={styles.workRowMark}>{work.icon ?? work.picture}</span>
      <span className="min-w-0"><b>{work.title}</b><small>{work.meta}</small></span>
    </span>
  );
}

/** The maker Admin put forward: their background across the top, their picture large, who they are, follow; works beside. */
function MakerSpot({ maker, pill, say, onMaker }: { maker: MakerShown; pill: string; say: (text: string) => void; onMaker: (name: string) => void }) {
  const t = useT();
  const profile = usePublicMaker(maker.name);
  const handle = profile?.name ?? maker.name;
  const bio = profile?.bio || profile?.headline || (byOpenFilm(handle) ? t('communityHome.officialBio') : '');
  const pictures = maker.works.filter((w) => w.picture).slice(0, 2);
  const row = maker.works.find((w) => !pictures.includes(w));
  return (
    <article className={styles.spotMaker} {...opener(() => onMaker(handle))} data-maker-spot={handle} aria-label={profile?.displayName || makerName(handle)}>
      <div className={styles.spotSelf}>
        <span className={styles.makerBand} style={backgroundCss(backgroundOf(handle, profile?.banner))} aria-hidden />
        <span className={styles.pill}><Sparkles size={12} aria-hidden />{pill}</span>
        <div className={styles.spotIdentity}>
          <span className={styles.makerFace}><MakerPicture name={handle} size={84} avatar={profile?.avatar ?? null} fallback={<MakerMark name={handle} size={84} />} /></span>
          <Own className={styles.makerFollow}><FollowButton name={handle} say={say} solid /></Own>
        </div>
        <b className={styles.spotName}>{profile?.displayName || makerName(handle)}</b>
        <small className={styles.makerHandle}>@{handle}</small>
        {bio ? <p className={styles.spotBio}>{bio}</p> : null}
        <MakerCounts count={maker.count} followers={profile?.followers} />
      </div>
      {pictures.length || row ? (
        <div className={styles.spotWorks}>
          <span className={styles.kick}>{t('stores.theirWorks')}</span>
          {pictures.length ? <div className={styles.spotPictures}>{pictures.map((w) => <WorkThumb key={w.key} work={w} words />)}</div> : null}
          {row ? <WorkRow work={row} /> : null}
        </div>
      ) : null}
    </article>
  );
}

/** A maker's small page: their background, picture, name, words (none written: none), counts, follow; three works. */
export function MakerCard({ maker, say, onMaker }: { maker: MakerShown; say: (text: string) => void; onMaker: (name: string) => void }) {
  const t = useT();
  const profile = usePublicMaker(maker.name);
  const handle = profile?.name ?? maker.name;
  const bio = profile?.bio || profile?.headline || (byOpenFilm(handle) ? t('communityHome.officialBio') : '');
  const pictures = maker.works.filter((w) => w.picture).slice(0, 3);
  const row = pictures.length ? null : maker.works[0];
  return (
    <article className={styles.maker} {...opener(() => onMaker(handle))} data-maker-card={handle} aria-label={profile?.displayName || makerName(handle)}>
      <span className={styles.makerBand} style={backgroundCss(backgroundOf(handle, profile?.banner))} aria-hidden />
      <div className={styles.makerTop}>
        <span className={styles.makerFace}><MakerPicture name={handle} size={60} avatar={profile?.avatar ?? null} fallback={<MakerMark name={handle} size={60} />} /></span>
        <Own className={styles.makerFollow}><FollowButton name={handle} say={say} /></Own>
      </div>
      <b className={styles.makerName}>{profile?.displayName || makerName(handle)}</b>
      <small className={styles.makerHandle}>@{handle}</small>
      <p className={styles.makerBio}>{bio}</p>
      <MakerCounts count={maker.count} followers={profile?.followers} />
      {pictures.length ? <div className={styles.makerWorks}>{pictures.map((w) => <WorkThumb key={w.key} work={w} />)}</div>
        : row ? <div className={styles.makerRowWrap}><WorkRow work={row} /></div> : null}
    </article>
  );
}

/** How many makers a page of the creators' store shows before Show more. */
const MAKERS_SHOWN = 24;

/**
 * The creators' front page. `spot`: Admin's maker (none: no spotlight); the tabs, by what makers make, each the sort
 * of work and how many make it, worked out from their works (one maker in as many tabs as they make sorts of work),
 * in the stores' bar with the search at its right (library/StoreBar, as the films'); search narrows to the names.
 */
export function CreatorsFront({ title, note, field, searchLabel, search, makers, spot, kindName, say, onMaker, make }: {
  title: string; note: string;
  /** the store's search (library/StoreSearch), at the bar's right */
  field?: React.ReactNode;
  /** its name, the tip of its mark when the bar is narrow */
  searchLabel?: string;
  /** what the store's search holds: makers' names narrowed to it */
  search: string;
  makers: readonly MakerShown[]; spot: MakerShown | null;
  kindName: (kind: CreatorKind) => string;
  say: (text: string) => void;
  onMaker: (name: string) => void;
  make: { title: string; text: string; docs: { label: string; run: () => void }; publish: { label: string; run: () => void } };
}) {
  const t = useT();
  const panel = React.useId();
  const [kind, setKind] = React.useState<CreatorKind | 'all'>('all');
  const [shown, setShown] = React.useState(MAKERS_SHOWN);
  const asked = search.trim().toLowerCase();
  const counts = new Map<CreatorKind, number>();
  for (const m of makers) for (const k of m.kinds) counts.set(k.kind, (counts.get(k.kind) ?? 0) + 1);
  const tabs = [{ key: 'all' as const, label: t('communityHome.creatorAll'), count: makers.length },
    ...[...counts].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, label: kindName(key), count }))];
  const listed = makers.filter((m) => (kind === 'all' || m.kinds.some((k) => k.kind === kind))
    && (!asked || m.name.includes(asked) || makerName(m.name).toLowerCase().includes(asked)));
  const spotOn = spot && kind === 'all' && !asked;
  /* in a kind's tab, those who make the most of it first */
  const ordered = kind === 'all' ? listed : [...listed].sort((a, b) => (b.kinds.find((k) => k.kind === kind)?.n ?? 0) - (a.kinds.find((k) => k.kind === kind)?.n ?? 0));
  const grid = ordered.filter((m) => !spotOn || m.name !== spot.name);
  return (
    <StorePage title={title} note={note} data="creators">
      {spotOn ? <MakerSpot maker={spot} pill={t('stores.makerPick')} say={say} onMaker={onMaker} /> : null}
      <StoreBar className={styles.makerTabs} label={title} chips={tabs} chosen={kind} panel={panel} onChip={(key) => { setKind(key); setShown(MAKERS_SHOWN); }}
        {...(field ? { search: field } : {})} {...(searchLabel ? { searchLabel } : {})} />
      <div id={panel} role="tabpanel" tabIndex={-1}>
        {grid.length ? <div className={styles.makers}>{grid.slice(0, shown).map((m) => <MakerCard key={m.name} maker={m} say={say} onMaker={onMaker} />)}</div>
          : <p className={styles.noneFound}>{t('stores.noneFound').replace('{q}', search.trim())}</p>}
        {grid.length > shown ? (
          <div className={styles.moreMakers}><button type="button" className={styles.quiet} onClick={() => setShown((n) => n + MAKERS_SHOWN)}>{t('communityHome.peopleMore')}</button></div>
        ) : null}
      </div>
      <MakeBand icon={<UserRoundPlus size={18} aria-hidden />} title={make.title} text={make.text} docs={make.docs} publish={make.publish} />
    </StorePage>
  );
}
