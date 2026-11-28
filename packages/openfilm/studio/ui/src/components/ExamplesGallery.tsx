/**
 * An example film's page, as the Community shows it (library/ExamplePage): its preview, what it is and what to do with
 * it. One is copied into a new project to change, or, over a film, it or a part of it (a segment, or a stretch dragged
 * on its strip) is pointed at in its chat for the agent to follow (`onReference`), its canvas laid down on the film's,
 * or how it was made asked. Also who published it (`Publisher`).
 */
import React from 'react';
import { AtSign, BadgeCheck, Clapperboard, CopyPlus, ExternalLink, Flag, Heart, LayoutGrid, MessageCircleQuestion, Scale, ShieldCheck, Timer, Workflow } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { sourcesApi, type Example, type ExampleKept } from '@/lib/project-sources';
import { usePlugins } from '@/lib/plugins';
import { byOpenFilm, makerName } from '@/lib/library';
import { exampleEntry, useSocial } from '@/lib/community-social';
import { showPluginsLine } from '@/lib/plugins-window';
import { WorkTabs } from './library/Store';
import { ReportDialog } from './library/ReportDialog';
import { CommentsSection, SaidIn } from './library/CommunitySocial';
import { compactCount, MediaStage, QuietLink, ShareRow, SideBlock, SideRows, WorkButton, WorkMaker, WorkMore, WorkPage, WorkSocial } from './library/WorkPage';
import { MakerMark } from './library/CommunityHome';
import type { ContextMenuEntry } from './ContextMenu';
import { workUrl } from '@/lib/work-links';
import { useMyName } from '@/lib/community-profiles';
import { FilePreview, previewTag, previewerOf } from './surfaces';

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
 * An example on its own, laid out as every work's page is (library/WorkPage, Figma's resource page): at the left its
 * name, its kind and length, whose (their page) and what to do with it (copy it into a new project; over a film, ask
 * how it was made, point at it in its chat, take what a plugin kept of it into the project; like and save it, or
 * manage one's own); at the right the film with its sound (or what a plugin kept of it: a board it was made on, drawn
 * by that plugin), its parts on a strip under it (one picked by a
 * click, a stretch by dragging across them; none: the whole film); then its description (its 简介, then its 说明,
 * `description`: the README.md it was shared with) and what people said, as tabs, beside its details.
 */
export function ExampleDetail({ example, onStart, onReference, onUseKept, onExplain, categoryLabel, description, onBack }: {
  example: Example; onStart: (example: Example) => void;
  /** its 说明, under its 简介 on the description tab: the README.md it was shared with (or, from before, its notes) */
  description?: React.ReactNode;
  onReference?: (example: Example, part: ExamplePart) => void; categoryLabel: (c: string) => string;
  onUseKept?: (example: Example, kept: ExampleKept) => void; onExplain?: (example: Example, kept: readonly ExampleKept[]) => void;
  /** a way back, outside the desktop's Community page */
  onBack?: (() => void) | undefined;
}) {
  const t = useT();
  const language = useLanguage();
  /* what plugins kept of it beside its pages (a board it was made on): read with its folder (undefined: not yet), each
     drawn by the plugin on whose workbench shows that file (`FilePreview`), whose code is loaded as one is found */
  const [kept, setKept] = React.useState<readonly ExampleKept[] | undefined>(undefined);
  const plugins = usePlugins();
  const views = React.useMemo(() => (kept ?? []).flatMap((k) => {
    const element = previewerOf(plugins, k.path);
    const plugin = plugins.find((p) => p.id === k.plugin);
    return element ? [{ ...k, element, title: plugin?.title?.[language] ?? plugin?.title?.en ?? k.plugin }] : [];
  }), [kept, plugins, language]);
  /* 'film', or the plugin whose kept file is shown */
  const [view, setView] = React.useState<string>('film');
  const [tab, setTab] = React.useState<'about' | 'comments'>('about');
  const [reporting, setReporting] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    setKept(undefined);
    setView('film');
    setTab('about');
    sourcesApi.exampleKept(example.id).then((list) => { if (live) setKept(list); }, () => { if (live) setKept([]); });
    return () => { live = false; };
  }, [example.id]);
  React.useEffect(() => { for (const v of views) void previewTag(v.element).catch(() => {}); }, [views]);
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
  const shownKept = views.find((v) => v.plugin === view) ?? null;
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
  const kind = example.category ? categoryLabel(example.category) : null;
  const likes = entry ? social.counts[entry]?.likes ?? 0 : 0;
  /* reported to the Community's reviewers from here (ReportDialog); one from a repository is looked at there */
  const reportable = Boolean(example.shared && entry && !own);

  const start = (
    <WorkButton onClick={() => onStart(example)} title={t('gallery.startHow')} data-film-start="">
      <CopyPlus size={15} aria-hidden />{t('gallery.start')}
    </WorkButton>
  );
  const explain = onExplain ? <WorkButton kind="secondary" disabled={kept === undefined} onClick={() => onExplain(example, kept ?? [])}><MessageCircleQuestion size={15} aria-hidden />{t('gallery.explain')}</WorkButton> : null;
  const more: ContextMenuEntry[] = [
    ...(onReference ? [{ id: 'refer', label: part ? t('gallery.referencePart') : t('gallery.reference'), note: t('gallery.referenceHow'), icon: <AtSign size={15} />, onSelect: () => onReference(example, part) }] : []),
    ...(onUseKept ? views.map((v) => ({ id: `kept-${v.plugin}`, label: t('gallery.useKept').replace('{name}', v.title), icon: <Workflow size={15} />, onSelect: () => onUseKept(example, v) })) : []),
    ...(own && entry ? [{ id: 'manage', label: t('ownWork.manage'), icon: <LayoutGrid size={15} />, onSelect: () => showPluginsLine('publish', entry) }] : []),
    ...(!example.shared ? [{ id: 'source', label: t('gallery.viewSource'), icon: <ExternalLink size={15} />, onSelect: () => { window.open(example.url, '_blank', 'noreferrer'); } }] : []),
    ...(reportable ? [{ id: 'rule-report', separator: true as const }, { id: 'report', label: t('report.title'), icon: <Flag size={15} />, onSelect: () => setReporting(true) }] : []),
  ];
  const media = (
    <div data-film-player="">
      <MediaStage ratio="16 / 9">
        {shownKept ? <FilePreview path={shownKept.path} content={shownKept.content} fileUrl={fileUrl} />
          : playable ? <video ref={video} src={playable} poster={example.poster ?? undefined} controls playsInline className="absolute inset-0 h-full w-full bg-black object-contain" />
          : <Picture example={example} playing={false} fit="contain" />}
      </MediaStage>
      <div className="mt-3 flex min-h-[28px] flex-wrap items-center gap-x-3 gap-y-2">
        {views.length ? (
          <div className="flex gap-1" role="tablist">
            {[{ id: 'film', title: t('gallery.film') }, ...views.map((v) => ({ id: v.plugin, title: v.title }))].map((which) => (
              <button key={which.id} type="button" role="tab" aria-selected={view === which.id} onClick={() => setView(which.id)}
                className={`flex h-7 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition ${view === which.id ? 'bg-[var(--text)] text-[var(--bg-panel)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
                {which.id === 'film' ? <Clapperboard size={13} /> : <Workflow size={13} />}{which.title}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {duration && !shownKept && example.segments.length ? (
        <div className="mt-2">
          <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-[var(--text-faint)]">
            <span>{t('gallery.parts')} · {t('gallery.partsHint')}</span>
            <span className="tabular-nums">{part ? `${clock(part.from)}–${clock(part.to)}` : t('gallery.whole')}</span>
          </div>
          <div ref={strip}
            onMouseDown={(e) => { if (e.button === 0) { setDrag(timeAt(e.clientX)); setPart(null); } }}
            onMouseMove={(e) => { if (drag != null) { const at = timeAt(e.clientX); if (Math.abs(at - drag) > duration / 200) setPart({ from: Math.min(drag, at), to: Math.max(drag, at) }); } }}
            onMouseUp={() => { if (drag != null && part) seek(part.from); setDrag(null); }}
            onMouseLeave={() => setDrag(null)}
            className="relative flex h-9 cursor-crosshair select-none overflow-hidden rounded-[9px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]">
            {example.segments.map((g) => (
              <button key={`${g.from}-${g.title}`} type="button" title={g.title}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => pick({ from: g.from, to: g.to, segment: g.title })}
                style={{ left: `${(g.from / duration) * 100}%`, width: `${((g.to - g.from) / duration) * 100}%` }}
                className={`absolute inset-y-1 truncate rounded-[6px] border-l-2 border-[var(--bg-panel)] px-1.5 text-left text-[11px] transition ${part?.segment === g.title ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
                {g.title}
              </button>
            ))}
            {part && !part.segment ? (
              <div className="pointer-events-none absolute inset-y-0 rounded-[4px] ring-2 ring-inset ring-[var(--text)]"
                style={{ left: `${(part.from / duration) * 100}%`, width: `${((part.to - part.from) / duration) * 100}%`, background: 'color-mix(in srgb, var(--text) 18%, transparent)' }} />
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
  const name = example.title;
  return (
    <WorkPage data={{ 'data-film-page': example.id, 'data-community-example-page': example.id }} scrollKey={example.id} onBack={onBack}
      head={{
        name,
        title: <SaidIn words={example.words} field="title" text={example.title} />,
        facts: [
          kind ? { key: 'kind', icon: Clapperboard, text: kind } : null,
          example.duration ? { key: 'length', icon: Timer, text: clock(example.duration) } : null,
          likes ? { key: 'likes', icon: Heart, text: compactCount(likes, language) } : null,
        ],
        ...(example.owner ? { maker: <WorkMaker name={example.owner} mark={<MakerMark name={example.owner} size={24} />} onOpen={() => showPluginsLine(`author:${(example.owner ?? '').toLowerCase()}`)} /> } : {}),
        actions: <>{start}{explain}{entry && !own ? <WorkSocial entry={entry} /> : null}<WorkMore items={more} /></>,
        status: t('gallery.startHow'),
      }}
      media={media}
      bar={<>{start}{entry && !own ? <WorkSocial entry={entry} compact /> : null}</>}
      tabs={entry ? <WorkTabs tabs={[{ id: 'about' as const, label: t('gallery.aboutTab'), count: null }, { id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }]} at={tab} onAt={setTab} /> : undefined}
      side={
        <>
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              kind ? { key: 'kind', icon: Clapperboard, text: kind, note: t('work.kindFilm') } : null,
              example.duration ? { key: 'length', icon: Timer, text: clock(example.duration), note: example.segments.length ? t('work.parts').replace('{n}', String(example.segments.length)) : undefined } : null,
              example.owner && byOpenFilm(example.owner) ? { key: 'trust', icon: BadgeCheck, text: t('work.byOpenFilm') } : example.shared ? { key: 'trust', icon: ShieldCheck, text: t('work.reviewed'), note: t('work.reviewedNote') } : null,
              example.shared ? { key: 'license', icon: Scale, text: 'CC BY 4.0', note: t('work.licenseNote_film') } : null,
              !example.shared ? { key: 'source', icon: ExternalLink, text: <a href={example.url} target="_blank" rel="noreferrer">{t('gallery.viewSource')}</a> } : null,
            ]} />
          </SideBlock>
          {entry ? <SideBlock title={t('work.share')} data="share"><ShareRow url={workUrl(entry)} title={name} /></SideBlock> : null}
          {reportable ? <SideBlock data="report"><QuietLink onClick={() => setReporting(true)}><Flag size={13} aria-hidden />{t('report.title')}</QuietLink></SideBlock> : null}
        </>
      }>
      {tab === 'comments' && entry ? <CommentsSection entry={entry} inTab /> : (
        <div className="min-w-0 max-w-[760px]" data-film-about="">
          {example.description ? <p className="whitespace-pre-line text-[16px] leading-[1.7] text-[var(--text)]"><SaidIn words={example.words} field="description" text={example.description} /></p> : null}
          {description}
        </div>
      )}
      {reporting && entry ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
    </WorkPage>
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
