/**
 * Publishing a pack of one's own (Publish ▾ 素材 › a kind, a pack's or files' 分享到社区 in the Library, a draft or a new
 * version from 作品管理): a page laid out as the pack's page will read, as films, articles, plugins and skills are
 * published (FilmPublishPage, ArticleWritePage, CodePublishPage, whose bar and settings panel it shares), in place of the
 * three-step window it was.
 *
 * Its name and the line about it, written in place; its things in a grid as its page shows them, each named in place;
 * its sections (the pack's folders) as chips over them, one made, a thing moved into one from its menu; files dropped on
 * the page or picked from this computer brought into it (into the section shown); one of its pictures or videos chosen as
 * its cover (none chosen: its first, as before; a sticker pack's card shows its stickers, music and sounds none); one
 * left out of what goes. What the Community would refuse is said on the thing, with why, and so is one its kind does
 * not take (a sticker is a PNG or WebP picture, music and sounds are audio). At the right: its kind (guessed from what it
 * holds), its tags, where it comes from, its licence (CC0, or CC BY 4.0 for one's own), what changed (shared again), the
 * checks, the person's word, Publish. Published, the page says what happens next, with the way to 作品管理.
 *
 * Its words are kept on this computer as they are written (CommunityShare useDraft `media:<paths>`, which 作品管理 lists
 * as a draft) until it is published.
 */
import * as React from 'react';
import { AlertTriangle, AudioLines, Check, FolderPlus, ImagePlus, Loader2, MoreHorizontal, Plus, Settings2, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { packPublishLine, shareApi, type ShareProblem, type ShareSource, type Shareable } from '@/lib/community-share';
import { namesFor, wordsOf } from '@/lib/community-share-names';
import { askSignIn } from '@/lib/sign-in-gate';
import { usePublicMaker } from '@/lib/community-profiles';
import { showPluginsLine } from '@/lib/plugins-window';
import { packTitle, useOwnPacks } from '@/lib/own-packs';
import { importIntoSaved, pickFromComputer, savedActions, useSavedRevision } from '@/lib/saved';
import { makerName } from '@/lib/library';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { PROBLEM, useDraft, useSaid, useSharing, useWho } from './CommunityShare';
import { LockedRows, PublishGo, PublishSteps, lockedWhile } from './PublishProgress';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import page from './ArticleWritePage.module.css';
import styles from './PackPublishPage.module.css';

/** What a person can publish (the Community's media kinds): pictures and videos, stickers, music, sounds. */
const KINDS = ['media', 'sticker', 'music', 'sound'] as const;
type Kind = (typeof KINDS)[number];
/** The most one share holds (the Community's own limit, studio/server community-share SHARE_MAX_ITEMS). */
const MAX_ITEMS = 200;
/** A sticker's picture at most this (the Community's: studio/server community-share THING_MAX_BYTES). */
const STICKER_MAX_BYTES = 8 * 1024 * 1024;
type License = 'CC0-1.0' | 'CC-BY-4.0';

/** A pack being published, as this computer keeps it until it is (`packTitle`: as 作品管理 reads a draft's name). */
interface PackDraft {
  packTitle: string; about: string;
  /** each thing's name as the person wrote it, by its path */
  titles: Record<string, string>;
  /** the things left out of what goes, by path */
  left: string[];
  /** the thing its cover is drawn from (none: its first picture or video) */
  cover: string | null;
  kind: Kind | ''; tags: string; source: 'own' | 'ai' | 'cc0'; from: string; notes: string;
  /** its licence: CC0, or CC BY 4.0 (its own only: a CC0 work from elsewhere stays CC0) */
  license: License;
}

/** Autosizing words, as the article page's head: a title or a line. */
function Words({ value, onChange, placeholder, className, max }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; max: number }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  return (
    <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} maxLength={max} spellCheck
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
  );
}

const enc = encodeURIComponent;
const baseName = (path: string) => path.split('/').pop() ?? path;

export function PackPublishPage({ paths }: { paths: string[] }) {
  const t = useT();
  const language = useLanguage();
  const said = useSaid();
  const you = useWho();
  const sharing = useSharing(said, { line: packPublishLine(paths) });
  const me = you.who?.profile?.name ?? null;
  const profile = usePublicMaker(me ?? '');
  const revision = useSavedRevision();
  const key = paths.join('\n');
  /* one folder (a pack of one's own, or a folder of the library): its files are its things, its folders its sections,
     files are brought into it; several files picked in the library are shared as they are */
  const folder = paths.length === 1 ? paths[0]! : null;
  const own = useOwnPacks().find((p) => p.path === folder) ?? null;

  /* what would go, as the Community would take it, read again whenever the library changes */
  const [found, setFound] = React.useState<{ items: Shareable[]; folder?: string; pack?: string } | null>(null);
  const [foundError, setFoundError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    void shareApi.check(paths).then((r) => { if (live) { setFound(r); setFoundError(null); } }, (e) => { if (live) setFoundError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [key, revision]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = useDraft<PackDraft>(`media:${key}`);
  const [d, setD] = React.useState<PackDraft>(() => ({ packTitle: '', about: '', titles: {}, left: [], cover: null, kind: '', tags: '', source: 'own', from: '', notes: '', license: 'CC0-1.0', ...draft.kept }));
  const set = (patch: Partial<PackDraft>) => setD((now) => ({ ...now, ...patch }));
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => { const id = window.setTimeout(() => { if (!sharing.done) { draft.keep(d); setSavedAt(Date.now()); } }, 400); return () => window.clearTimeout(id); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  /* its name, until the person writes one: its own pack's, else its folder's */
  React.useEffect(() => {
    const name = own ? packTitle(own, language) : found?.folder;
    if (name && !d.packTitle) set({ packTitle: name.slice(0, 60) });
  }, [own, found]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = found?.items ?? [];
  const good = all.filter((it) => !it.problem);
  const bad = all.filter((it) => it.problem);
  const going = good.filter((it) => !d.left.includes(it.path));
  const titleOf = (it: Shareable) => d.titles[it.path] ?? it.title;
  /* its kind: as chosen, else its own pack's, else what it holds says (sounds alone: music when one is long) */
  const guessed: Kind = good.length && good.every((it) => it.media === 'audio') ? (good.some((it) => it.durationMs > 30_000) ? 'music' : 'sound') : 'media';
  const kind: Kind = d.kind || ((KINDS as readonly string[]).includes(own?.kind ?? '') ? own!.kind as Kind : guessed);
  /* what its kind takes: pictures and videos; a sticker a PNG or WebP picture (see-through around it) of 8 MB at most;
     music and sounds audio (a WAV is made an M4A as it goes) */
  const fits = (it: Shareable) => (kind === 'sticker' ? it.media === 'image' && ['png', 'webp'].includes(it.ext) && it.bytes <= STICKER_MAX_BYTES
    : kind === 'music' || kind === 'sound' ? it.media === 'audio' : it.media === 'image' || it.media === 'video');
  /* the licence it goes under: CC BY 4.0 only for one's own (or a tool's) */
  const license: License = d.source === 'cc0' ? 'CC0-1.0' : d.license;
  const covered = kind === 'media';

  /* its sections: the folders its things are in, and those made here that hold nothing yet */
  const [made, setMade] = React.useState<string[]>([]);
  const parts = [...new Set([...all.map((it) => it.part ?? '').filter(Boolean), ...made])];
  const [part, setPart] = React.useState<string | null>(null);
  const shown = part === null ? all : all.filter((it) => (it.part ?? '') === part);
  const [naming, setNaming] = React.useState<string | null>(null);
  const makePart = async () => {
    const name = (naming ?? '').trim().replace(/[\\/:*?"<>|]/g, '').slice(0, 40);
    setNaming(null);
    if (!name || !folder || parts.includes(name)) return;
    if (await savedActions.newFolder(`${folder}/${name}`) === 'ok') { setMade((now) => [...now, name]); setPart(name); }
  };
  /* a thing moved into a section (or out of every one), its name and its place in the draft following it */
  const moveTo = async (it: Shareable, to: string) => {
    if (!folder) return;
    const next = `${folder}/${to ? `${to}/` : ''}${baseName(it.path)}`;
    if (next === it.path || await savedActions.move(it.path, next) !== 'ok') return;
    setD((now) => {
      const { [it.path]: title, ...titles } = now.titles;
      return { ...now, titles: title === undefined ? titles : { ...titles, [next]: title }, left: now.left.map((p) => (p === it.path ? next : p)), cover: now.cover === it.path ? next : now.cover };
    });
  };

  /* files brought in: dropped on the page, or picked in the system's window (into the section shown) */
  const [bringing, setBringing] = React.useState<string | null>(null);
  const [over, setOver] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const into = folder ? (part ? `${folder}/${part}` : folder) : null;
  const upload = async (files: File[]) => {
    if (!into || !files.length) return;
    setBringing(t('publish.newPackBringing'));
    await importIntoSaved(files, into, () => {}, t('publish.newPackFailed')).catch(() => {});
    setBringing(null);
  };
  const pick = async () => {
    if (!into) return;
    const got = await pickFromComputer(t('publish.newPackFiles'), false);
    if (got === 'no-dialog') { input.current?.click(); return; }
    if (!got.length) return;
    setBringing(t('publish.newPackBringing'));
    await savedActions.bring(got, into).catch(() => {});
    setBringing(null);
  };

  /* a thing's menu: its cover, its section, left out or going, shown where it is */
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const menuOf = (it: Shareable): ContextMenuEntry[] => {
    const left = d.left.includes(it.path);
    return [
      ...(covered && (it.media === 'image' || it.media === 'video') ? [{ id: 'cover', label: t('packPublish.setCover'), icon: <ImagePlus size={15} />, onSelect: () => set({ cover: it.path }) }] : []),
      ...(folder && (parts.length || it.part) ? [{
        id: 'move', label: t('packPublish.moveTo'), icon: <FolderPlus size={15} />, onSelect: () => {},
        submenu: [
          ...(it.part ? [{ id: 'move-none', label: t('packPublish.noSection'), onSelect: () => void moveTo(it, '') }] : []),
          ...parts.filter((p) => p !== it.part).map((p) => ({ id: `move-${p}`, label: p, onSelect: () => void moveTo(it, p) })),
        ],
      }] : []),
      { id: 'left', label: t(left ? 'packPublish.putBack' : 'packPublish.leaveOut'), icon: left ? <Plus size={15} /> : <X size={15} />, onSelect: () => set({ left: left ? d.left.filter((p) => p !== it.path) : [...d.left, it.path] }) },
      { id: 'rule-reveal', separator: true as const },
      { id: 'reveal', label: t('desktopNavigation.libReveal'), onSelect: () => savedActions.reveal(it.path) },
    ];
  };

  /* the checks before it goes, said as they are met */
  const about = d.about.trim();
  const title = d.packTitle.trim();
  const sourceOf = (): ShareSource | null => (d.source === 'own' ? { kind: 'own' }
    : d.source === 'ai' ? (d.from.trim().length >= 2 ? { kind: 'ai', tool: d.from.trim() } : null)
      : /^https:\/\/\S+$/.test(d.from.trim()) ? { kind: 'cc0', url: d.from.trim() } : null);
  const signedIn = Boolean(you.who?.signedIn);
  const named = going.every((it) => titleOf(it).trim());
  const checks: Array<{ ok: boolean; text: string }> = [
    { ok: Boolean(signedIn && me), text: t(signedIn ? (me ? 'articleEditor.checkYou' : 'articleEditor.checkName') : 'articleEditor.checkSignIn') },
    { ok: going.length > 0 && going.length <= MAX_ITEMS, text: going.length > MAX_ITEMS ? t('publish.checkTooMany').replace('{n}', String(MAX_ITEMS)) : t('publish.checkFiles').replace('{n}', String(going.length)) },
    { ok: going.length > 0 && named, text: t('packPublish.checkNames') },
    { ok: going.length > 0 && going.every(fits), text: t(`packPublish.check_${kind}`) },
    { ok: going.length < 2 || title.length > 0, text: t('publish.checkTitle') },
    { ok: about.length >= 10 && about.length <= 300, text: t('publish.checkAbout') },
    { ok: Boolean(sourceOf()), text: t('publish.checkSource') },
  ];
  const ready = checks.every((c) => c.ok);
  const [panel, setPanel] = React.useState(true);
  /* its share on its way or failed (found again as the page opened): the settings show its steps */
  React.useEffect(() => { if (sharing.busy || sharing.failed) setPanel(true); }, [sharing.busy, sharing.failed]);
  const [agreed, setAgreed] = React.useState(false);
  const signIn = () => askSignIn('publish', { then: () => { you.read(); setPanel(true); } });
  const shared = going.some((it) => it.shared);
  const publish = () => {
    /* on its way: the button shows how far, the settings the steps */
    if (sharing.busy) { setPanel(true); return; }
    if (you.who && !signedIn) { signIn(); return; }
    const src = sourceOf();
    if (!ready || !agreed || !src) { setPanel(true); return; }
    /* what each went out as before stays its name: shared again, the next version of the same work */
    const madeNames = namesFor(going.map((it) => ({ title: titleOf(it), media: it.media })));
    const taken = new Set(going.flatMap((it) => (it.shared ? [it.shared] : [])));
    const names = going.map((it, i) => it.shared ?? (taken.has(madeNames[i] ?? '') ? `${(madeNames[i] ?? 'media').slice(0, 33)}-${i + 2}` : madeNames[i] ?? ''));
    const pack = going.length > 1;
    const cover = covered && d.cover && going.some((it) => it.path === d.cover) ? d.cover : null;
    setPanel(true);
    sharing.start(shareApi.share({
      language, agreed: true, category: kind, ...(license === 'CC-BY-4.0' ? { license } : {}),
      items: going.map((it, i) => ({ path: it.path, name: names[i] ?? '', title: titleOf(it).trim(), about, tags: wordsOf(d.tags), source: src, ...(pack && it.part ? { part: it.part } : {}) })),
      ...(pack ? { pack: { name: found?.pack ?? namesFor([{ title, media: 'pack' }])[0] ?? '', title, about, ...(cover ? { cover } : {}) } } : {}),
      ...(shared && d.notes.trim() ? { notes: d.notes.trim() } : {}),
    }), () => draft.clear(), () => showPluginsLine('publish'));
  };

  /* sent: what happens next, and the way on */
  if (sharing.done) {
    return (
      <div className={page.page} data-community-scroll="" data-pack-publish="">
        <div className={styles.column}>
          <div className={styles.banner} data-pack-published="">
            <b>{t('packPublish.sent')}</b><span>{t('packPublish.sentText')}</span>
            <button type="button" onClick={() => showPluginsLine('publish')}>{t('studio.works')}</button>
          </div>
        </div>
      </div>
    );
  }

  const sending = sharing.busy;
  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  const square = kind === 'sticker';
  const picture = (it: Shareable) => (kind === 'sticker' && it.media === 'image' ? `/api/saved/file?path=${enc(it.path)}` : `/api/saved/media?what=poster&path=${enc(it.path)}`);
  return (
    <div className={page.page} data-community-scroll="" data-pack-publish="">
      <div className={page.bar}>
        <span className={page.state}>
          {sending ? null
            : bringing ? <><Loader2 size={13} className={page.spin} aria-hidden />{bringing}</>
              : savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}
        </span>
        <button type="button" className={`${page.tool} ${page.line}`} aria-pressed={panel} onClick={() => setPanel((p) => !p)}><Settings2 size={15} aria-hidden />{t('articleEditor.settings')}</button>
        <PublishGo sharing={sharing} className={page.go} onClick={publish} data={{ 'data-pack-publish-go': '' }} />
      </div>

      <div className={`${page.sheet} ${panel ? page.withPanel : ''}`}>
        <div className={styles.column} {...lockedWhile(sending)}
          onDragOver={(e) => { if (into && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
          onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }}
          onDrop={(e) => { if (!into) return; e.preventDefault(); setOver(false); void upload([...e.dataTransfer.files]); }}>
          {/* its name, the line about it, whose it is: its page's head */}
          <header className={styles.head}>
            <Words className={page.title} value={d.packTitle} onChange={(packTitle) => set({ packTitle })} placeholder={t('assetDrawer.sharePackTitle')} max={60} />
            <span className={styles.count}>{title.length} / 60</span>
            <Words className={page.about} value={d.about} onChange={(v) => set({ about: v })} placeholder={t('assetDrawer.sharePackAbout')} max={300} />
            <span className={styles.count} data-short={about.length < 10 || undefined}>{about.length} / 300</span>
            <div className={page.byline}>
              {me ? <MakerPicture name={me} size={36} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={36} />} /> : <span className={page.nobody} />}
              <span className={page.who}><b>{shownName}</b><small>{t(kind === 'media' ? 'communityHome.mediaKind' : `assetDrawer.cat_${kind}`)} · {t('assetDrawer.countItems').replace('{n}', String(going.length))}</small></span>
            </div>
          </header>

          {foundError ? <p role="alert" className={styles.warn}>{foundError}</p> : null}

          {/* its sections, over its things: as its page's chips; one made here */}
          <div className={styles.parts} role="tablist" aria-label={t('communityAssets.sections')}>
            {[null, ...parts].map((p) => (
              <button key={p ?? ''} type="button" role="tab" aria-selected={part === p} onClick={() => setPart(p)} data-pack-publish-part={p ?? ''}>
                {p ?? t('assetDrawer.all')}<small>{(p === null ? all : all.filter((it) => (it.part ?? '') === p)).length}</small>
              </button>
            ))}
            {folder ? (naming !== null ? (
              <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder={t('assetDrawer.newPartName')} maxLength={40} aria-label={t('assetDrawer.newPart')}
                onKeyDown={(e) => { if (e.key === 'Enter') void makePart(); if (e.key === 'Escape') setNaming(null); }} onBlur={() => void makePart()} />
            ) : <button type="button" className={styles.newPart} onClick={() => setNaming('')}><Plus size={14} aria-hidden />{t('assetDrawer.newPart')}</button>) : null}
          </div>

          {/* its things, each as its page will show it, named in place */}
          {!found && !foundError ? <p className={styles.muted}><Loader2 size={13} className={page.spin} aria-hidden /> {t('assetDrawer.shareChecking')}</p> : null}
          <div className={`${styles.grid} ${square ? styles.square : ''} ${over ? styles.over : ''}`} data-pack-publish-items={shown.length}>
            {shown.map((it) => {
              const left = d.left.includes(it.path);
              const cover = covered && (d.cover ? d.cover === it.path : going[0]?.path === it.path && (it.media === 'image' || it.media === 'video'));
              const unfit = !it.problem && !fits(it);
              return (
                <div key={it.path} className={styles.thing} data-left={left || undefined} data-problem={it.problem || undefined} data-pack-publish-item={it.path}>
                  <div className={styles.picture}>
                    {it.media === 'audio' ? <span className={styles.sound}><AudioLines size={26} aria-hidden /></span>
                      : it.media ? <img src={picture(it)} alt="" loading="lazy" draggable={false} /> : null}
                    {cover && !it.problem ? <span className={styles.coverMark}>{t('packPublish.cover')}</span> : null}
                    {left ? <span className={styles.leftMark}>{t('packPublish.left')}</span> : null}
                    {it.problem ? <span className={styles.problem}><AlertTriangle size={14} aria-hidden />{t(`assetDrawer.${PROBLEM[it.problem as ShareProblem]}`)}</span> : null}
                    {unfit && !left ? <span className={styles.problem} data-unfit=""><AlertTriangle size={14} aria-hidden />{t(`packPublish.unfit_${kind}`)}</span> : null}
                    {it.problem ? null : (
                      <button type="button" className={styles.more} aria-label={t('work.more')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, items: menuOf(it) }); }}>
                        <MoreHorizontal size={15} aria-hidden />
                      </button>
                    )}
                  </div>
                  <input value={titleOf(it)} onChange={(e) => set({ titles: { ...d.titles, [it.path]: e.target.value } })} maxLength={60} disabled={Boolean(it.problem) || left}
                    aria-label={t('assetDrawer.shareItemTitle')} placeholder={t('assetDrawer.shareItemTitle')} data-empty={!titleOf(it).trim() || undefined} />
                </div>
              );
            })}
            {into ? (
              <button type="button" className={styles.add} onClick={() => void pick()} data-pack-publish-add="">
                <Plus size={20} aria-hidden /><span>{t('packPublish.add')}</span>
              </button>
            ) : null}
          </div>
          <p className={styles.hint}>{t(`packPublish.hint_${kind}`)} {t('packPublish.limit').replace('{n}', String(MAX_ITEMS))}{bad.length ? ` ${t('publish.refused').replace('{n}', String(bad.length))}` : ''}</p>
          <input ref={input} type="file" multiple hidden onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void upload(files); }} />
        </div>

        {panel ? (
          <aside className={page.panel} aria-label={t('articleEditor.settings')}>
            <div className={page.panelHead}><h2>{t('articleEditor.settings')}</h2><button type="button" onClick={() => setPanel(false)} aria-label={t('articleEditor.close')}><X size={16} aria-hidden /></button></div>
            <PublishSteps sharing={sharing} onAgain={publish} />
            <LockedRows busy={sending}>
            <div className={page.field}><span>{t('packPublish.kind')}</span>
              <div className={page.seg}>{KINDS.map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => set({ kind: k })}>{t(k === 'media' ? 'communityHome.mediaKind' : `assetDrawer.cat_${k}`)}</button>)}</div></div>
            <label className={page.field}><span>{t('articleEditor.tags')}</span>
              <input value={d.tags} onChange={(e) => set({ tags: e.target.value })} placeholder={t('publish.tagsHint')} /></label>
            <div className={page.field}><span>{t('assetDrawer.shareSource')}</span>
              <div className={page.seg}>{(['own', 'ai', 'cc0'] as const).map((k) => <button key={k} type="button" aria-pressed={d.source === k} onClick={() => set({ source: k, from: '' })}>{t(`publish.source_${k}`)}</button>)}</div>
              {d.source !== 'own' ? <input value={d.from} onChange={(e) => set({ from: e.target.value })} maxLength={d.source === 'ai' ? 80 : 500} placeholder={t(d.source === 'ai' ? 'assetDrawer.shareSourceTool' : 'assetDrawer.shareSourceUrl')} /> : null}</div>
            <div className={page.field}><span>{t('articleEditor.license')}</span>
              <div className={page.seg}>{(['CC0-1.0', 'CC-BY-4.0'] as const).map((l) => (
                <button key={l} type="button" aria-pressed={license === l} disabled={l === 'CC-BY-4.0' && d.source === 'cc0'} onClick={() => set({ license: l })} data-pack-license={l}>{l === 'CC0-1.0' ? 'CC0' : 'CC BY 4.0'}</button>
              ))}</div>
              <p className={styles.license}>{t(license === 'CC0-1.0' ? 'packPublish.license' : 'packPublish.license_ccby')}{d.source === 'cc0' ? ` ${t('packPublish.cc0Stays')}` : ''}</p></div>
            {shared ? (
              <label className={page.field}><span>{t('publish.notes')}</span>
                <input value={d.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={t('publish.notesHint')} maxLength={500} /></label>
            ) : null}
            <div className={page.field}><span>{t('articleEditor.checks')}</span>
              <ul className={page.checks}>{checks.map((c) => <li key={c.text} data-ok={c.ok || undefined}>{c.ok ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}{c.text}</li>)}</ul></div>
            {you.who && !signedIn ? <button type="button" className={page.signIn} onClick={signIn}>{t('articleEditor.signIn')}</button> : null}
            <label className={page.agree}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{license === 'CC0-1.0' ? `${t('publish.rightsPack')} CC0 1.0` : `${t('packPublish.rightsCcby')} CC BY 4.0`}</span></label>
            {sharing.error && !sharing.failed ? <p role="alert" className={page.error}>{sharing.error}</p> : null}
            {!sending && !sharing.failed ? <button type="button" className={page.go} onClick={publish} disabled={!ready || !agreed}><Upload size={15} aria-hidden />{t('articleEditor.publish')}</button> : null}
            </LockedRows>
          </aside>
        ) : null}
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
