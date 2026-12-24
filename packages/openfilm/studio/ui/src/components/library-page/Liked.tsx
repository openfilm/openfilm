/**
 * 参考: the videos and pictures one saved to look at and learn from. They are a wall like one's own footage, the last
 * saved first, and none of them goes into a film. One pressed is its own page: the clip, why it was kept, how it is cut
 * (a bar for each shot, as long as the shot), the colours it is made of, and a film to make like it.
 */
import * as React from 'react';
import { Eye, FolderInput, FolderOpen, MoreHorizontal, Play, Sparkles, Star, StarOff, Trash2 } from 'lucide-react';
import { lookup, useT } from '@/i18n';
import { LIKED } from '@/lib/library-kept';
import { refPlace, REFS } from '@/lib/library-kinds';
import { libraryMeta } from '@/lib/library-meta';
import { whenOf } from '@/lib/library-shoots';
import { skillsOn } from '@/lib/library-skills';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { SAVED, savedActions, savedSources } from '@/lib/saved';
import { siteOf } from '@/lib/scenes';
import { useVideoPlayback } from '@/lib/video-playback';
import { shapeOf } from '@/lib/wall-layout';
import { renamedPath } from '@/lib/workspace-resources';
import { ContextMenu } from '../ContextMenu';
import { isTypingTarget } from '../typing-target';
import { Away } from './Away';
import { held } from './begin';
import { largeCell, useDesk, useStarred } from './desk';
import { cellShape, FileCell, stillOf } from './FileCell';
import { Blank, Frame, type Chip } from './Frame';
import { useHere } from './here';
import { InfoButton } from './Info';
import { KeptText } from './KeptText';
import { hush } from './listen';
import { chooseFiles, moveFiles, nameIn, trashFiles } from './own-files';
import page from './page.module.css';
import { partCell, showPart } from './parted';
import css from './roles.module.css';
import { openSkill } from './skill-dialog';
import { tellAgent } from './tell-agent';
import { bareName, fileThing, likedThing, opens, type Thing, type ThingOf } from './things';
import { Wall } from './Wall';
import { clock, fillIn, seconds } from './words';

type Liked = ThingOf<'liked'>;
const NONE: readonly Thing[] = [];

export function LikedPage({ at }: { at: string }) {
  const desk = useDesk();
  const wall = useLibraryWall();
  /* one that was just given another name is still the one in front until the library has been read again */
  const [named, setNamed] = React.useState<OwnFile | null>(null);
  const file = at ? wall.byPath.get(at) ?? (named?.path === at ? named : undefined) : undefined;
  React.useEffect(() => { if (named && wall.byPath.has(named.path)) setNamed(null); }, [named, wall.byPath]);
  const thing = file && likedThing(file);
  const gone = Boolean(at && wall.ready && !(thing && opens(thing)));
  React.useEffect(() => { if (gone) desk.go({ kind: 'files', at: REFS }); }, [gone, desk]);
  const rename = async (name: string) => {
    const to = file && renamedPath(file.path, `${name}${file.name.slice(bareName(file.name).length)}`, false);
    if (!file || !to) return;
    const answer = await savedActions.move(file.path, to).catch(() => 'failed');
    if (answer !== 'ok') { sayError(lookup(answer === 'taken' ? 'libraryPage.nameTaken' : 'libraryPage.failed')); return; }
    setNamed({ ...file, path: to, name: nameIn(to) });
    desk.go({ kind: 'files', at: refPlace(to) });
  };
  if (at && !gone && !wall.away) return thing ? <One key={`${file!.size}:${file!.mtimeMs}`} thing={thing} onName={(name) => void rename(name)} /> : <Frame at="ref:" title="" order={NONE}>{null}</Frame>;
  return <All />;
}

function All() {
  const t = useT();
  const desk = useDesk();
  const wall = useLibraryWall();
  const part = partCell.use().ref ?? '';
  const kinds = React.useMemo(() => new Set(wall.liked.map((file) => file.kind)), [wall.liked]);
  const chips: Chip[] = kinds.has('video') && kinds.has('image') ? [{ id: '', label: t('libraryPage.everything') }, { id: 'video', label: t('libraryPage.kind_video') }, { id: 'image', label: t('libraryPage.pictures') }] : [];
  const shown = chips.some((chip) => chip.id === part) ? part : '';
  const files = React.useMemo(() => wall.liked.filter((file) => !shown || file.kind === shown), [wall.liked, shown]);
  const things = React.useMemo(() => files.map(likedThing), [files]);
  useHere(files.length ? { all: wall.liked, shown: files, kind: shown === 'video' || shown === 'image' ? shown : '', onKind: (kind) => showPart('ref', kind) } : null);
  return (
    <Frame at={`ref:${shown}`} title={t('libraryKinds.ref')} say={t('libraryPage.refSay')} back={{ label: t('libraryKinds.files'), onBack: () => desk.go({ kind: 'files', at: '' }) }} order={things} chips={chips} chip={shown} onChip={(id) => showPart('ref', id)} tools={things.length && !desk.chat ? <InfoButton /> : undefined}>
      {wall.away ? <Away at={wall.away} />
        : !wall.ready ? (wall.error ? <Blank title={t('libraryPage.readFailed')}>{t('libraryPage.triesAgain')}</Blank> : null)
        : !things.length ? <Blank title={t('libraryPage.refNone')} actions={<button type="button" className={`${page.button} ${page.outlined}`} onClick={() => void chooseFiles(false, LIKED)}>{t('libraryPage.fromComputer')}</button>}>{t('libraryPage.refNoneNote')}</Blank>
        : <LikedWall things={things} />}
    </Frame>
  );
}
/** They stand as one's own footage does. `rows`: only so many. */
export function LikedWall({ things, rows }: { things: readonly Liked[]; rows?: number }) {
  const parts = React.useMemo(() => [{ id: 'liked', things, ...(rows ? { rows } : {}) }], [things, rows]);
  return <Wall parts={parts} shape={cellShape} draw={(thing, width) => <FileCell thing={thing} width={width} />} />;
}

/* ── one on its own ── */

/** What there is to learn from it (studio/server/library-liked.mjs). */
interface Look { length?: number; /** where each shot begins (ms), the first at 0 */ shots?: number[]; colors: string[]; /** the page it was saved from */ from?: string }
const looks = new Map<string, Look>();
function useLook(file: OwnFile): Look | null {
  const key = `${file.size}:${file.mtimeMs}`;
  const [look, setLook] = React.useState<Look | null>(() => looks.get(key) ?? null);
  const { path } = file;
  React.useEffect(() => {
    if (looks.has(key)) return undefined;
    const stop = new AbortController();
    fetch(`/api/saved/look?path=${encodeURIComponent(path)}`, { cache: 'no-store', signal: stop.signal })
      .then((response) => (response.ok ? response.json() as Promise<Look> : { colors: [] }))
      .then((read) => { looks.set(key, read); setLook(read); }, () => { if (!stop.signal.aborted) setLook({ colors: [] }); });
    return () => stop.abort();
  }, [key, path]);
  return look;
}

/* the sites whose names are the app's words, and those that are the same in every language */
const SAID = new Set(['douyin', 'rednote', 'bilibili', 'wechat', 'youtube', 'instagram']);
const SAME: Readonly<Record<string, string>> = { tiktok: 'TikTok', x: 'X' };
const siteName = (address: string, t: (key: string) => string): string => { const site = siteOf(address); return SAID.has(site) ? t(`appMenu.social.${site}`) : SAME[site] ?? site; };

function One({ thing, onName }: { thing: Liked; onName: (name: string) => void }) {
  const t = useT();
  const desk = useDesk();
  const { file } = thing;
  const look = useLook(file);
  const player = React.useRef<HTMLVideoElement>(null);
  const [now, setNow] = React.useState(-1);
  const why = React.useCallback((note: string) => libraryMeta.edit([file.path], { note }).catch(() => sayError(t('libraryPage.failed'))), [file.path, t]);
  const saved = fillIn(t('libraryPage.savedOn'), { when: whenOf(file.mtimeMs, file.mtimeMs, desk.lang, Date.now(), true) });
  const video = file.kind === 'video';
  return (
    <Frame at={`ref:${file.mtimeMs}:${file.size}`} title={thing.name} onTitle={onName} back={{ label: t('libraryPage.back'), onBack: desk.back }} more={<More thing={thing} />} order={NONE}>
      <div className={css.lookAt} data-library-liked={file.path}>
        {video ? <Clip thing={thing} player={player} shots={look?.shots} onNow={setNow} /> : <Still thing={thing} />}
        <div className={css.card}>
          <p className={css.saved}>{[look?.from ? siteName(look.from, t) : '', saved].filter(Boolean).join(' · ')}</p>
          <KeptText label={t('libraryPage.why')} value={file.note ?? ''} placeholder={t('libraryPage.whyHint')} onKeep={why} data={{ 'data-library-why': '' }} />
          {video ? <Rhythm look={look} now={now} onShot={(ms) => { const el = player.current; if (!el) return; el.currentTime = ms / 1000; void el.play().catch(() => {}); }} /> : null}
          <Colours look={look} />
          <p className={css.care}><Eye size={14} strokeWidth={1.8} />{t('libraryPage.refCare')}</p>
          <div className={css.doit}>
            <Follow thing={thing} />
            {look?.from ? <a className={`${page.button} ${page.outlined}`} style={{ height: 36 }} href={look.from} target="_blank" rel="noopener noreferrer" data-library-original="">{t(video ? 'libraryPage.seeVideo' : 'libraryPage.seePicture')}</a> : null}
          </div>
        </div>
      </div>
    </Frame>
  );
}

function More({ thing }: { thing: Liked }) {
  const t = useT();
  const desk = useDesk();
  const starred = useStarred(thing);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={trigger} type="button" className={page.icon} aria-label={t('libraryKinds.more')} title={t('libraryKinds.more')} aria-haspopup="menu" aria-expanded={Boolean(at)} data-library-liked-more=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 6 }); }}><MoreHorizontal size={16} strokeWidth={1.8} /></button>
    {at ? <ContextMenu x={at.x} y={at.y} trigger={trigger} onClose={() => setAt(null)} items={[
      { id: 'star', icon: starred ? <StarOff size={14} /> : <Star size={14} />, label: t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star'), onSelect: () => desk.star([thing]) },
      { id: 'back', icon: <FolderInput size={14} />, label: t('libraryPage.toMine'), onSelect: () => void moveFiles([thing.file], SAVED, t('libraryKinds.files')) },
      { id: 'reveal', icon: <FolderOpen size={14} />, label: t('exportTray.reveal'), onSelect: () => savedActions.reveal(thing.file.path) },
      { id: 'line', separator: true },
      { id: 'trash', icon: <Trash2 size={14} />, danger: true, label: t('libraryPage.trash'), onSelect: () => trashFiles([thing.file]) },
    ]} /> : null}
  </>;
}

/** Its shape, as large as the page has room for: high ones stand next to what is said of them, wide ones take the width. */
const boxOf = (file: OwnFile, usual: number) => { const shape = file.w && file.h ? file.w / file.h : shapeOf(file.w, file.h, usual); return { aspectRatio: String(shape), '--wide': `calc(min(66vh, 620px) * ${shape.toFixed(4)})` } as React.CSSProperties; };

function Still({ thing }: { thing: Liked }) {
  const t = useT();
  return <button type="button" className={css.seen} data-still="" style={boxOf(thing.file, 4 / 3)} aria-label={t('libraryPage.enlarge')} onClick={() => largeCell.set({ list: [thing], at: 0 })}><img src={stillOf(thing.file, 1280)} alt="" draggable={false} /></button>;
}

/** The clip: a press plays it and stops it, its foot goes to any moment, the arrows to the shot before and after. */
function Clip({ thing, player, shots, onNow }: { thing: Liked; player: React.RefObject<HTMLVideoElement | null>; shots: readonly number[] | undefined; onNow: (ms: number) => void }) {
  const t = useT();
  const { file } = thing;
  const playback = useVideoPlayback(file, savedSources);
  const [plays, setPlays] = React.useState(false);
  const [at, setAt] = React.useState(0);
  const toggle = React.useCallback(() => { const el = player.current; if (!el) return; if (el.paused) void el.play().catch(() => {}); else el.pause(); }, [player]);
  /* where it is, sixty times a second while it plays, so that the bars go with it */
  React.useEffect(() => {
    if (!plays) return undefined;
    let frame = 0;
    const tick = () => { const el = player.current; if (el?.duration) { setAt(el.currentTime / el.duration); onNow(el.currentTime * 1000); } frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [plays, player, onNow]);
  React.useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const el = player.current;
      if (!el || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target) || largeCell.get() || document.querySelector('[role="dialog"], .of-menu')) return;
      if (event.key === ' ') { if ((event.target as Element | null)?.closest?.('button, a')) return; toggle(); }
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const ms = el.currentTime * 1000;
        const starts = shots ?? [];
        /* back is to where this shot begins, and from its very beginning to the one before */
        const to = event.key === 'ArrowRight' ? starts.find((one) => one > ms + 40) : starts.filter((one) => one < ms - 400).at(-1) ?? 0;
        if (to === undefined) return;
        el.currentTime = to / 1000;
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [player, shots, toggle]);
  const words = playback.message(t);
  return (
    <div className={css.seen} style={boxOf(file, 16 / 9)} data-plays={plays || undefined} onClick={toggle} onDoubleClick={() => { player.current?.pause(); largeCell.set({ list: [thing], at: 0, from: player.current?.currentTime ?? 0 }); }}>
      {playback.src ? <video ref={player} src={playback.src} poster={stillOf(file, 1280)} playsInline preload="metadata" onPlay={() => { hush(); setPlays(true); }} onPause={() => setPlays(false)} onEnded={() => setPlays(false)}
        onSeeked={(event) => { const el = event.currentTarget; if (el.duration) { setAt(el.currentTime / el.duration); onNow(el.currentTime * 1000); } }} onError={playback.onError} /> : <img src={stillOf(file, 1280)} alt="" draggable={false} />}
      {words ? <span className={css.unseen}>{words}</span>
        : plays ? null : <button type="button" className={css.play} aria-label={t('assetDrawer.play')} data-library-play="" onClick={(event) => { event.stopPropagation(); toggle(); }}><Play size={24} fill="currentColor" strokeWidth={0} /></button>}
      {playback.src && !words ? (
        <div className={css.run} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => {
            const bar = event.currentTarget;
            const go = (x: number) => { const el = player.current; const box = bar.getBoundingClientRect(); if (el?.duration) el.currentTime = Math.min(1, Math.max(0, (x - box.left) / box.width)) * el.duration; };
            go(event.clientX);
            bar.setPointerCapture(event.pointerId);
            const move = (e: PointerEvent) => go(e.clientX);
            const up = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); };
            bar.addEventListener('pointermove', move);
            bar.addEventListener('pointerup', up);
          }}>
          <span><i style={{ width: `${at * 100}%` }} /></span>
          <small>{clock(at * (file.durationMs ?? 0))} / {clock(file.durationMs ?? 0)}</small>
        </div>
      ) : null}
    </div>
  );
}

/** With more shots than this a gap between each would be most of what is seen: every other one is a shade lighter instead. */
const GAPS = 60;
/** How it is cut: a bar for each shot, as wide as it is long. One pressed plays from there. */
function Rhythm({ look, now, onShot }: { look: Look | null; now: number; onShot: (ms: number) => void }) {
  const t = useT();
  const { shots, length = 0 } = look ?? {};
  if (look && (!shots || !length)) return null;
  const ends = shots?.map((_, i) => shots[i + 1] ?? length) ?? [];
  const at = shots && now >= 0 ? shots.findLastIndex((one) => one <= now + 20) : -1;
  return (
    <div data-library-rhythm={shots?.length ?? ''}>
      <span className={css.label}>{t('libraryPage.rhythm')}</span>
      <div className={css.beat} data-close={(shots?.length ?? 0) > GAPS || undefined} data-coming={shots ? undefined : ''}>
        {shots?.map((from, i) => <button key={from} type="button" tabIndex={-1} style={{ flexGrow: ends[i]! - from }} data-now={i === at || undefined} title={fillIn(t('libraryPage.shotN'), { n: i + 1, s: seconds(ends[i]! - from, t) })} onClick={() => onShot(from)} />)}
      </div>
      <small className={css.told}>{!shots ? t('libraryPage.countingShots') : shots.length === 1 ? t('libraryPage.oneShot') : fillIn(t('libraryPage.shots'), { n: shots.length, s: seconds(length / shots.length, t) })}</small>
    </div>
  );
}

/** The five colours it is made of. One pressed is copied, to be used elsewhere. */
function Colours({ look }: { look: Look | null }) {
  const t = useT();
  if (look && !look.colors.length) return null;
  const copy = (hex: string) => navigator.clipboard.writeText(hex).then(() => say(fillIn(t('libraryPage.copied'), { words: hex })), () => sayError(t('libraryPage.failed')));
  return (
    <div>
      <span className={css.label}>{t('libraryPage.colours')}</span>
      <div className={css.inks} data-coming={look ? undefined : ''}>{look?.colors.map((hex) => <button key={hex} type="button" style={{ background: hex }} aria-label={fillIn(t('libraryPage.copyColour'), { words: hex.toUpperCase() })} title={hex.toUpperCase()} onClick={() => void copy(hex.toUpperCase())} />)}</div>
    </div>
  );
}

/** A film like it: of a clip in the window that makes one like a video, of a picture where one talks to the agent, with it in hand. */
export function Follow({ thing }: { thing: Liked }) {
  const t = useT();
  const desk = useDesk();
  const { file } = thing;
  const go = async () => {
    const own = fileThing(file);
    const card = file.kind === 'video' ? skillsOn(new Date(), desk.lang, t).find(({ scene }) => scene.id === 'follow-video') : undefined;
    if (card) { await openSkill(card, [own]); return; }
    tellAgent(desk, fillIn(t(file.note ? 'libraryPage.sayLikeWhy' : 'libraryPage.sayLike'), { why: file.note ?? '' }), true, await held([own]));
  };
  return <button type="button" className={`${page.button} ${page.full}`} style={{ height: 36 }} data-library-follow="" onClick={() => void go()}><Sparkles size={14} />{t('libraryPage.follow')}</button>;
}
