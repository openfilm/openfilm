/**
 * An example film's page, as the Community shows it (library/ExamplePage): its preview, what it is and what to do with
 * it. One is copied into a new project to change, or, over a film, it or a part of it (a segment, or a stretch dragged
 * on its strip) is pointed at in its chat for the agent to follow (`onReference`), its canvas laid down on the film's,
 * or how it was made asked. Also who published it (`Publisher`).
 */
import React from 'react';
import { BadgeCheck, Clapperboard, ExternalLink, Flag, MessageCircleQuestion, Play, Workflow } from 'lucide-react';
import { useT } from '@/i18n';
import { sourcesApi, type Example } from '@/lib/project-sources';
import { readCanvasDoc, type CanvasDoc } from '@/lib/canvas';
import { byOpenFilm, makerName } from '@/lib/library';
import { exampleEntry, useSocial } from '@/lib/community-social';
import { showPluginsLine } from '@/lib/plugins-window';
import { Facts, WorkTabs } from './library/Store';
import { ReportButton } from './library/ReportDialog';
import { CommentsSection, OwnWorkActions, SaidIn, SocialActions } from './library/CommunitySocial';
import { useMyName } from '@/lib/community-profiles';

/* an example's canvas, only looked at: the board's code is loaded when one is shown */
const CanvasPreview = React.lazy(() => import('./canvas/CanvasView').then((m) => ({ default: m.CanvasPreview })));

/** A part of an example picked to point at: none for the whole film. */
export type ExamplePart = { from: number; to: number; segment?: string } | null;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** A poster that plays the preview while the pointer is on it; a clapperboard when there is neither. */
function Picture({ example, playing, fit = 'cover' }: { example: Example; playing: boolean; fit?: 'cover' | 'contain' }) {
  const [failed, setFailed] = React.useState(false);
  const fitClass = fit === 'contain' ? 'object-contain' : 'object-cover';
  return (
    <>
      {example.poster && !failed ? <img src={example.poster} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} className={`absolute inset-0 h-full w-full ${fitClass}`} />
        : <span className="absolute inset-0 flex items-center justify-center bg-[linear-gradient(135deg,var(--bg-field),var(--bg-pressed))] text-[var(--text-faint)]"><Clapperboard size={24} strokeWidth={1.5} /></span>}
      {playing && example.video ? <video src={example.video} autoPlay muted loop playsInline className={`absolute inset-0 h-full w-full ${fitClass}`} /> : null}
    </>
  );
}

/**
 * An example on its own, laid out as every work's page is (Figma's resource page, YouTube's watch page): the film
 * large with its sound (or its canvas, the steps it was made with), its parts on a strip under it (one picked by a
 * click, a stretch by dragging across them; none: the whole film); its head: its name, whose (their page), its kind
 * and length, and what to do with it (copy it into a new project; over a film, point at it in its chat, lay its
 * canvas down, ask how it was made; like and save it, or manage one's own); then its parts as tabs: its description
 * (its 简介, then its 说明, `description`: the README.md it was shared with) beside its facts, and what people said.
 */
export function ExampleDetail({ example, onStart, onReference, onUseCanvas, onExplain, categoryLabel, className = 'px-6 pb-10', description }: {
  example: Example; onStart: (example: Example) => void;
  /** its 说明, under its 简介 on the description tab: the README.md it was shared with (or, from before, its notes) */
  description?: React.ReactNode;
  /** the room round it (none in the Community's page, which has its own column) */
  className?: string;
  onReference?: (example: Example, part: ExamplePart) => void; categoryLabel: (c: string) => string;
  onUseCanvas?: (example: Example) => void; onExplain?: (example: Example, canvas: boolean) => void;
}) {
  const t = useT();
  /* its canvas, the steps it was made with: read with its folder (undefined: not yet; null: it has none) */
  const [board, setBoard] = React.useState<CanvasDoc | null | undefined>(undefined);
  const [view, setView] = React.useState<'film' | 'canvas'>('film');
  const [tab, setTab] = React.useState<'about' | 'comments'>('about');
  React.useEffect(() => {
    let live = true;
    setBoard(undefined);
    setView('film');
    setTab('about');
    sourcesApi.exampleCanvas(example.id).then((raw) => { if (live) setBoard(raw ? readCanvasDoc(raw) : null); }, () => { if (live) setBoard(null); });
    return () => { live = false; };
  }, [example.id]);
  const fileUrl = React.useCallback((path: string) => `/api/examples/${encodeURIComponent(example.id)}/files/${path.split('/').map(encodeURIComponent).join('/')}`, [example.id]);
  /* a film shared from OpenFilm has no preview of its own in the index: the film it renders to, kept in its folder, plays instead */
  const [rendered, setRendered] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    setRendered(null);
    if (!example.video && example.shared) sourcesApi.exampleVideo(example.id).then((url) => { if (live) setRendered(url); }, () => {});
    return () => { live = false; };
  }, [example.id, example.video, example.shared]);
  const playable = example.video ?? rendered;
  const showCanvas = view === 'canvas' && board;
  const video = React.useRef<HTMLVideoElement>(null);
  const [part, setPart] = React.useState<ExamplePart>(null);
  const duration = example.duration ?? example.segments.at(-1)?.to ?? 0;
  const [drag, setDrag] = React.useState<number | null>(null);
  const strip = React.useRef<HTMLDivElement>(null);
  const timeAt = (clientX: number) => {
    const box = strip.current?.getBoundingClientRect();
    return box && duration ? Math.max(0, Math.min(duration, ((clientX - box.left) / box.width) * duration)) : 0;
  };
  const seek = (s: number) => { if (video.current) { video.current.currentTime = s; void video.current.play().catch(() => {}); } };
  const pick = (next: ExamplePart) => { setPart(next); if (next) seek(next.from); };
  /* one the Community lists (each has an owner there): liked, saved and talked about there */
  const entry = example.owner ? exampleEntry({ id: example.id, owner: example.owner, ...(example.shared ? { shared: true as const } : {}) }) : null;
  const social = useSocial();
  /* the person's own film: theirs to manage, not to like */
  const myName = useMyName();
  const own = Boolean(myName && example.owner?.toLowerCase() === myName.toLowerCase());
  const quiet = 'inline-flex h-9 items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--text)_18%,transparent)] px-3.5 text-[13px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50';
  const kind = example.category ? categoryLabel(example.category) : null;
  /* reported to the Community's reviewers from here (ReportDialog); one from a repository is looked at there */
  const report = example.shared && entry
    ? <ReportButton entry={entry} className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-faint)] hover:text-[var(--text)]"><Flag size={13} aria-hidden />{t('gallery.report')}</ReportButton>
    : <a href={example.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-faint)] hover:text-[var(--text)]"><ExternalLink size={13} aria-hidden />{t('gallery.viewSource')}</a>;

  return (
    <div className={`${className} max-w-[1160px]`} data-film-page={example.id}>
      {board ? (
        <div className="mb-2 flex gap-1" role="tablist">
          {(['film', 'canvas'] as const).map((which) => (
            <button key={which} type="button" role="tab" aria-selected={view === which} onClick={() => setView(which)}
              className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] transition ${view === which ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
              {which === 'film' ? <Clapperboard size={13} /> : <Workflow size={13} />}{t(`gallery.${which}`)}
            </button>
          ))}
        </div>
      ) : null}
      {showCanvas ? (
        <div className="relative aspect-video overflow-hidden rounded-[14px] bg-[var(--bg-panel)] ring-1 ring-[var(--border)]">
          <React.Suspense fallback={null}><CanvasPreview doc={board} fileUrl={fileUrl} /></React.Suspense>
        </div>
      ) : (
        <div className="relative aspect-video overflow-hidden rounded-[14px] bg-black ring-1 ring-[var(--border)]">
          {playable ? <video ref={video} src={playable} poster={example.poster ?? undefined} controls playsInline className="absolute inset-0 h-full w-full object-contain" />
            : <Picture example={example} playing={false} fit="contain" />}
        </div>
      )}
      {showCanvas ? <p className="mt-1.5 text-[11.5px] text-[var(--text-faint)]">{t('gallery.canvasHint')}</p> : null}
      {duration && !showCanvas && example.segments.length ? (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-[var(--text-faint)]">
            <span>{t('gallery.parts')}</span>
            <span>{part ? `${clock(part.from)}–${clock(part.to)}` : t('gallery.whole')}</span>
          </div>
          <div ref={strip}
            onMouseDown={(e) => { if (e.button === 0) { setDrag(timeAt(e.clientX)); setPart(null); } }}
            onMouseMove={(e) => { if (drag != null) { const at = timeAt(e.clientX); if (Math.abs(at - drag) > duration / 200) setPart({ from: Math.min(drag, at), to: Math.max(drag, at) }); } }}
            onMouseUp={() => { if (drag != null && part) seek(part.from); setDrag(null); }}
            onMouseLeave={() => setDrag(null)}
            className="relative flex h-9 cursor-crosshair select-none overflow-hidden rounded-[8px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]">
            {example.segments.map((g) => (
              <button key={`${g.from}-${g.title}`} type="button" title={g.title}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => pick({ from: g.from, to: g.to, segment: g.title })}
                style={{ left: `${(g.from / duration) * 100}%`, width: `${((g.to - g.from) / duration) * 100}%` }}
                className={`absolute inset-y-1 truncate rounded-[5px] border-l-2 border-[var(--bg-panel)] px-1.5 text-left text-[11px] transition ${part?.segment === g.title ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'}`}>
                {g.title}
              </button>
            ))}
            {part && !part.segment ? (
              <div className="pointer-events-none absolute inset-y-0 rounded-[4px] ring-2 ring-inset ring-[var(--text)]"
                style={{ left: `${(part.from / duration) * 100}%`, width: `${((part.to - part.from) / duration) * 100}%`, background: 'color-mix(in srgb, var(--text) 18%, transparent)' }} />
            ) : null}
          </div>
          <p className="mt-1.5 text-[11.5px] text-[var(--text-faint)]">{t('gallery.partsHint')}</p>
        </div>
      ) : null}
      {/* its head: its name, whose, its kind and length; what to do with it at its right */}
      <header className="mt-5 flex flex-wrap items-start justify-between gap-x-8 gap-y-4" data-film-head="">
        <div className="min-w-0 flex-[1_1_360px]">
          <h2 className="text-[24px] font-bold leading-[1.25] tracking-[-0.02em] text-[var(--text)]"><SaidIn words={example.words} field="title" text={example.title} /></h2>
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[var(--text-muted)]">
            {example.owner ? (
              <button type="button" onClick={() => showPluginsLine(`author:${(example.owner ?? '').toLowerCase()}`)} className="inline-flex items-center gap-1 font-semibold text-[var(--text)] hover:underline" data-film-maker="">
                {makerName(example.owner)}{byOpenFilm(example.owner) ? <BadgeCheck size={14} strokeWidth={2} aria-label="OpenFilm" className="text-[var(--accent)]" /> : null}
              </button>
            ) : null}
            {kind ? <><span aria-hidden>·</span><span>{kind}</span></> : null}
            {example.duration ? <><span aria-hidden>·</span><span className="tabular-nums">{clock(example.duration)}</span></> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-film-actions="">
          <button type="button" onClick={() => onStart(example)} title={t('gallery.startHow')}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--text)] px-4 text-[13.5px] font-semibold text-[var(--bg-raised)] transition hover:opacity-90" data-film-start="">
            <Play size={13} fill="currentColor" aria-hidden />{t('gallery.start')}
          </button>
          {onReference ? <button type="button" className={quiet} title={t('gallery.referenceHow')} onClick={() => onReference(example, part)}>{part ? t('gallery.referencePart') : t('gallery.reference')}</button> : null}
          {board && onUseCanvas ? <button type="button" className={quiet} onClick={() => onUseCanvas(example)}><Workflow size={14} aria-hidden />{t('gallery.useCanvas')}</button> : null}
          {onExplain ? <button type="button" className={quiet} disabled={board === undefined} onClick={() => onExplain(example, Boolean(board))}><MessageCircleQuestion size={14} aria-hidden />{t('gallery.explain')}</button> : null}
          {entry ? (own ? <OwnWorkActions entry={entry} /> : <SocialActions entry={entry} comments={false} />) : null}
        </div>
      </header>
      {/* its description and what people said, apart (Figma's About | Comments) */}
      {entry ? <WorkTabs tabs={[{ id: 'about' as const, label: t('gallery.aboutTab'), count: null }, { id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }]} at={tab} onAt={setTab} />
        : <div className="mt-6 border-t border-[var(--frame-line,var(--border))]" />}
      {tab === 'comments' && entry ? <CommentsSection entry={entry} inTab /> : (
        <div className="mt-6 grid gap-x-12 gap-y-8 min-[1080px]:grid-cols-[minmax(0,1fr)_240px]" data-film-about="">
          <div className="min-w-0">
            {example.description ? <p className="max-w-[720px] whitespace-pre-line text-[15px] leading-[1.7] text-[var(--text)]"><SaidIn words={example.words} field="description" text={example.description} /></p> : null}
            {description}
          </div>
          <aside className="flex min-w-0 flex-col gap-5 self-start">
            <Facts title={t('assetDrawer.factsTitle')} items={[
              example.owner ? { key: 'maker', name: t('assetDrawer.factMaker'), value: makerName(example.owner) } : null,
              kind ? { key: 'kind', name: t('assetDrawer.factKind'), value: kind } : null,
              example.duration ? { key: 'length', name: t('desktopNavigation.libDuration'), value: clock(example.duration) } : null,
              example.segments.length ? { key: 'parts', name: t('gallery.parts'), value: example.segments.length.toLocaleString() } : null,
              example.shared ? { key: 'license', name: t('assetDrawer.factLicense'), value: 'CC BY 4.0' } : null,
            ]} />
            <p className="text-[12.5px] leading-[18px] text-[var(--text-faint)]">{t('gallery.startHow')}</p>
            {report}
          </aside>
        </div>
      )}
    </div>
  );
}

/** Who published an example: OpenFilm with its tick, else the publisher's GitHub name. */
export function Publisher({ owner, className = '' }: { owner?: string; className?: string }) {
  if (!owner) return null;
  return (
    <div data-example-publisher="" className={`flex min-w-0 items-center gap-1 ${className}`}>
      <span className="truncate">{makerName(owner)}</span>
      {byOpenFilm(owner) ? <BadgeCheck size={12} strokeWidth={2} aria-label="OpenFilm" className="shrink-0" /> : null}
    </div>
  );
}
