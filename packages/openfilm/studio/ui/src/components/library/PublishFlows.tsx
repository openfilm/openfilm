/**
 * Publishing to the Community, in one large window over 作品管理, as creator platforms do it (YouTube's upload dialog,
 * TikTok Studio, Figma's Publish): its steps across the top (content, details, publish), the step at the left, and at
 * the right how it will look in the Community and what is still missing. Started from the Community's Publish menu
 * (choosing what first: a pack of one's own or new files made a pack, a project, a skill) or from where the thing is
 * (a library folder's "Publish", a project's, a new version from 作品管理). What is written is kept as a draft on this
 * computer as it is written (packs), and the window says so. Once sent: what happens next, and back to 作品管理.
 *
 * Its pieces of work (who the person is, checking the files, sending them, the drafts) are library/CommunityShare's.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Boxes, Check, CircleAlert, FilePlus2, FolderOpen, Github, ImagePlus, Loader2, Plus, Puzzle, SquareTerminal, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { keepFilmName, namesFor, shareApi, sharedFilmName, wordsOf, type AskedShare, type FilmPart, type FilmProblem, type FilmShareable, type ShareProblem, type ShareSource, type Shareable } from '@/lib/community-share';
import { OWN_KINDS, packTitle, useOwnPacks } from '@/lib/own-packs';
import { importIntoSaved, pickFromComputer, savedActions } from '@/lib/saved';
import { api, type Project } from '@/api';
import { AREA, FIELD, FILM_KINDS, FILM_PROBLEM, PROBLEM, PublishBusy, YouStep, length, size, useDraft, useSaid, useSharing, useWho } from './CommunityShare';
import { MakerMark } from './CommunityHome';
import { ArticleBody, parseDoc } from './Article';
import { GuideBrief } from './PublishGuide';
import { usePart } from '@/studio/parts';
import { usePlugins } from '@/lib/plugins';
import { inLanguage } from '../SkillPage';

const LABEL = 'mb-1.5 block text-[13px] font-medium text-[var(--text)]';
const HINT = 'mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-faint)]';

/* —— the window —— */

/** The window: its title and steps across the top, the step, how it will look at the right, what to do at the foot. */
function Shell({ title, steps, step, onStep, onClose, closable = true, aside, footer, children, kind }: {
  title: string; steps?: readonly string[]; step?: number; onStep?: (step: number) => void; onClose: () => void; closable?: boolean;
  aside?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode; kind: string;
}) {
  const t = useT();
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && closable) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [closable, onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(0,0,0,0.55)] p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && closable) onClose(); }} data-publish-window={kind}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="flex h-[min(780px,90vh)] w-[min(1080px,94vw)] flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--bg-raised)] shadow-[0_24px_64px_rgba(0,0,0,0.5)]">
        <header className="flex h-14 shrink-0 items-center gap-4 border-b border-[var(--border)] px-5">
          <h2 className="min-w-0 truncate text-[16px] font-semibold text-[var(--text)]">{title}</h2>
          <span className="flex-1" />
          {steps && step !== undefined ? (
            <ol className="flex items-center gap-2" data-publish-steps={step}>
              {steps.map((name, i) => (
                <li key={name} className="flex items-center gap-2">
                  {i ? <span className={`h-px w-8 ${i <= step ? 'bg-[var(--text-muted)]' : 'bg-[var(--border)]'}`} aria-hidden /> : null}
                  <button type="button" disabled={i >= step || !onStep} onClick={() => onStep?.(i)} aria-current={i === step ? 'step' : undefined}
                    className={`flex items-center gap-2 text-[13px] ${i === step ? 'font-semibold text-[var(--text)]' : i < step ? 'text-[var(--text-muted)] hover:text-[var(--text)]' : 'text-[var(--text-faint)]'}`}>
                    <span className={`grid h-6 w-6 place-items-center rounded-full text-[12px] font-semibold ${i < step ? 'bg-[var(--text)] text-[var(--bg-raised)]' : i === step ? 'border-2 border-[var(--text)] text-[var(--text)]' : 'border border-[var(--border)] text-[var(--text-faint)]'}`}>
                      {i < step ? <Check size={13} strokeWidth={3} aria-hidden /> : i + 1}
                    </span>
                    {name}
                  </button>
                </li>
              ))}
            </ol>
          ) : null}
          <span className="flex-1" />
          <button type="button" onClick={onClose} disabled={!closable} aria-label={t('works.close')} className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)] disabled:opacity-40"><X size={18} aria-hidden /></button>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 py-7">{children}</div>
          {aside ? <aside className="hidden w-[320px] shrink-0 overflow-y-auto border-l border-[var(--border)] px-5 py-7 lg:block">{aside}</aside> : null}
        </div>
        {footer ? <footer className="flex h-16 shrink-0 items-center gap-3 border-t border-[var(--border)] px-5">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

/** How it will look in the Community (its card), and what is still missing before it can be published. */
function Aside({ cover, title, meta, about, checks }: {
  cover: React.ReactNode; title: string; meta: string; about: string; checks: Array<{ key: string; ok: boolean; text: string }>;
}) {
  const t = useT();
  const you = useMe();
  return (
    <div data-publish-preview="">
      <p className="mb-3 text-[12.5px] font-medium text-[var(--text-muted)]">{t('publish.preview')}</p>
      <div className="overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--bg-panel)]">
        <div className="relative aspect-video overflow-hidden bg-[var(--bg-field)]">{cover}</div>
        <div className="px-3.5 pb-3.5 pt-3">
          <p className={`truncate text-[14px] font-semibold ${title ? 'text-[var(--text)]' : 'text-[var(--text-faint)]'}`}>{title || t('publish.untitled')}</p>
          <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-faint)]">
            {you ? <MakerMark name={you} size={16} /> : null}<span className="truncate">{you ? `@${you} · ` : ''}{meta}</span>
          </p>
          {about ? <p className="mt-2 line-clamp-3 text-[12.5px] leading-relaxed text-[var(--text-muted)]">{about}</p> : null}
        </div>
      </div>
      <p className="mb-2 mt-6 text-[12.5px] font-medium text-[var(--text-muted)]">{t('publish.checklist')}</p>
      <ul className="flex flex-col gap-2" data-publish-checks="">
        {checks.map((c) => (
          <li key={c.key} className={`flex items-start gap-2 text-[13px] leading-snug ${c.ok ? 'text-[var(--text-muted)]' : 'text-[var(--text)]'}`} data-check={c.key} data-ok={c.ok ? '' : undefined}>
            <span className={`mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full ${c.ok ? 'bg-[#2fbf71] text-black' : 'border border-[var(--border)]'}`}>{c.ok ? <Check size={11} strokeWidth={3} aria-hidden /> : null}</span>
            {c.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* the person's @name, read once for the preview */
let myName: string | null = null;
function useMe(): string | null {
  const [name, setName] = React.useState(myName);
  React.useEffect(() => { if (!myName) void shareApi.profile().then((r) => { myName = r.profile?.name ?? null; setName(myName); }, () => {}); }, []);
  return name;
}

/** Signing in, or taking a name, before anything can be published (the window's whole body until then). */
function Gate({ you }: { you: ReturnType<typeof useWho> }) {
  const t = useT();
  if (!you.who) return <div className="grid h-full place-items-center">{you.error ? <p role="alert" className="text-[14px] text-[var(--warn)]">{you.error}</p> : <Loader2 size={18} className="animate-spin text-[var(--text-faint)]" aria-hidden />}</div>;
  if (!you.who.signedIn) {
    return (
      <div className="flex h-full flex-col items-center justify-center text-center" data-publish-gate="sign-in">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-[var(--bg-field)] text-[var(--text-muted)]"><Upload size={22} aria-hidden /></span>
        <h3 className="mt-4 text-[17px] font-semibold text-[var(--text)]">{t('publish.signInTitle')}</h3>
        <p className="mt-1.5 max-w-[360px] text-[14px] leading-relaxed text-[var(--text-muted)]">{t('assetDrawer.shareSignIn')}</p>
        <button type="button" disabled={you.signing} onClick={you.signIn} className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--text)] px-5 text-[14px] font-medium text-[var(--bg-raised)] disabled:opacity-50">
          {you.signing ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}{t(you.signing ? 'assetDrawer.shareSigningIn' : 'assetDrawer.shareSignInAction')}
        </button>
      </div>
    );
  }
  return <div className="mx-auto max-w-[560px]"><YouStep state={you} /></div>;
}

/** The end: sent, what happens next, and back to 作品管理. */
function Sent({ title, text, onDone }: { title: string; text: string; onDone: () => void }) {
  const t = useT();
  return (
    <div className="flex h-full flex-col items-center justify-center text-center" data-publish-sent="">
      <span className="grid h-16 w-16 place-items-center rounded-full bg-[color-mix(in_srgb,#2fbf71_18%,transparent)] text-[#2fbf71]"><Check size={28} strokeWidth={2.5} aria-hidden /></span>
      <h3 className="mt-5 text-[20px] font-semibold text-[var(--text)]">{title}</h3>
      <p className="mt-2 max-w-[420px] text-[14px] leading-relaxed text-[var(--text-muted)]">{text}</p>
      <button type="button" onClick={onDone} className="mt-6 inline-flex h-9 items-center rounded-full bg-[var(--text)] px-5 text-[14px] font-medium text-[var(--bg-raised)]">{t('publish.toWorks')}</button>
    </div>
  );
}

/** The foot's buttons: back a step, on a step, or publish. */
function Steps({ step, last, ready, busy, onBack, onNext, publishLabel }: { step: number; last: number; ready: boolean; busy: boolean; onBack: () => void; onNext: () => void; publishLabel: string }) {
  const t = useT();
  return (
    <>
      {step > 0 ? <button type="button" disabled={busy} onClick={onBack} className="h-9 rounded-full px-4 text-[14px] text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40">{t('publish.back')}</button> : null}
      <button type="button" disabled={!ready || busy} onClick={onNext} data-publish-next={step === last ? 'publish' : step}
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--text)] px-5 text-[14px] font-medium text-[var(--bg-raised)] disabled:opacity-40">
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : step === last ? <Upload size={14} aria-hidden /> : null}
        {step === last ? publishLabel : t('publish.next')}
      </button>
    </>
  );
}

/** How far the sending is, at the foot's left. */
function Progress({ sharing, idle }: { sharing: ReturnType<typeof useSharing>; idle: string }) {
  const t = useT();
  const { job, busy, error } = sharing;
  if (error) return <p role="alert" className="min-w-0 flex-1 truncate text-[13px] text-[var(--warn)]">{error}</p>;
  if (!busy) return <p className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--text-faint)]">{idle}</p>;
  /* a film's render being cut for streaming, before anything is sent (community-playback.mjs) */
  const encoding = (job as { encoding?: number } | null)?.encoding;
  if (job?.state === 'preparing' && typeof encoding === 'number') {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-3" data-share-progress="encoding">
        <span className="h-1.5 w-40 overflow-hidden rounded-full bg-[var(--bg-field)]"><span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.max(4, Math.round(encoding * 100))}%` }} /></span>
        <span className="truncate text-[13px] tabular-nums text-[var(--text-muted)]">{t('film.encoding').replace('{n}', String(Math.round(encoding * 100)))}</span>
      </div>
    );
  }
  const percent = job?.state === 'uploading' && job.total ? Math.min(100, Math.round((job.sent / job.total) * 100)) : null;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3" data-share-progress={job?.state ?? 'preparing'}>
      <span className="h-1.5 w-40 overflow-hidden rounded-full bg-[var(--bg-field)]"><span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${percent ?? 12}%` }} /></span>
      <span className="truncate text-[13px] tabular-nums text-[var(--text-muted)]">
        {job?.state === 'uploading' ? t('assetDrawer.shareUploading').replace('{percent}', String(percent ?? 0)) : t(job?.state === 'handing' ? 'assetDrawer.shareHanding' : 'assetDrawer.sharePreparing')}
      </span>
    </div>
  );
}

/** The rights the person gives, said in a box with the licence, ticked before publishing. */
function Rights({ agreed, onAgree, disabled, title, text, license }: { agreed: boolean; onAgree: (on: boolean) => void; disabled: boolean; title: string; text: string; license: { name: string; href: string } }) {
  return (
    <label className={`mt-6 flex cursor-pointer items-start gap-3 rounded-[12px] border px-4 py-3.5 transition ${agreed ? 'border-[var(--text-muted)]' : 'border-[var(--border)] hover:border-[var(--text-muted)]'}`} data-publish-rights="">
      <input type="checkbox" className="mt-1" checked={agreed} disabled={disabled} onChange={(e) => onAgree(e.target.checked)} />
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-[var(--text)]">{title}</span>
        <span className="mt-1 block text-[13px] leading-relaxed text-[var(--text-muted)]">{text} <a href={license.href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="underline underline-offset-2 hover:text-[var(--text)]">{license.name}</a></span>
      </span>
    </label>
  );
}

/** Tags typed one at a time: Enter or a comma makes one; each with its ×. Kept as the words they are. */
function TagInput({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  const t = useT();
  const tags = wordsOf(value);
  const [typed, setTyped] = React.useState('');
  const add = (word: string) => { const w = word.trim(); if (w && !tags.includes(w)) onChange([...tags, w].join(', ')); setTyped(''); };
  return (
    <div className={`${FIELD} flex h-auto min-h-9 flex-wrap items-center gap-1.5 py-1.5`} data-tag-input="">
      {tags.map((tag) => (
        <span key={tag} className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--bg-field)] pl-2.5 pr-1 text-[12.5px] text-[var(--text)]">
          {tag}<button type="button" aria-label={t('communityHome.removeLink')} onClick={() => onChange(tags.filter((x) => x !== tag).join(', '))} className="rounded-full p-0.5 text-[var(--text-faint)] hover:text-[var(--text)]"><X size={11} aria-hidden /></button>
        </span>
      ))}
      <input value={typed} onChange={(e) => { const v = e.target.value; if (/[,，]$/.test(v)) add(v.slice(0, -1)); else setTyped(v); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(typed); } else if (e.key === 'Backspace' && !typed && tags.length) onChange(tags.slice(0, -1).join(', ')); }}
        onBlur={() => add(typed)} placeholder={tags.length ? '' : placeholder} className="h-6 min-w-[120px] flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-faint)]" />
    </div>
  );
}

/** A count under a field: how much is written of how much it may be. */
const Counter = ({ n, max, min = 0 }: { n: number; max: number; min?: number }) => (
  <span className={`text-[12px] tabular-nums ${n > max || (n > 0 && n < min) ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`}>{n} / {max}</span>
);

/* —— a pack (or files) —— */

type PackWords = { titles: Record<string, string>; about: string; asPack: boolean; packTitle: string; source: 'own' | 'ai' | 'cc0'; from: string; tags: string; notes: string };

/**
 * Files of the library published, as a pack when there are several (a pack of one's own always): its files, each with
 * its name (its folders the pack's parts); then its name, words, tags and where it comes from; then its rights.
 */
/** The most one share of media holds (the Community's own limit): more is split into several packs. */
const PACK_MAX_ITEMS = 40;

export function PackPublish({ paths, onClose, onDone }: { paths: string[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const language = useLanguage();
  const said = useSaid();
  const you = useWho();
  const sharing = useSharing(said);
  const [found, setFound] = React.useState<{ items: Shareable[]; folder?: string; pack?: string } | null>(null);
  const [foundError, setFoundError] = React.useState<string | null>(null);
  const key = paths.join('\n');
  React.useEffect(() => {
    let live = true;
    setFound(null); setFoundError(null);
    void shareApi.check(paths).then((r) => { if (live) setFound(r); }, (e) => { if (live) setFoundError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const good = React.useMemo(() => (found?.items ?? []).filter((it) => !it.problem), [found]);
  const bad = (found?.items ?? []).filter((it) => it.problem);
  const draft = useDraft<PackWords>(`media:${key}`);
  const [w, setW] = React.useState<PackWords>(() => ({ titles: {}, about: '', asPack: true, packTitle: '', source: 'own', from: '', tags: '', notes: '', ...draft.kept }));
  React.useEffect(() => { if (found?.folder) setW((now) => (now.packTitle ? now : { ...now, packTitle: found.folder ?? '' })); }, [found]);
  React.useEffect(() => { draft.keep(w); }, [w]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (sharing.done) draft.clear(); }, [sharing.done]); // eslint-disable-line react-hooks/exhaustive-deps
  const [step, setStep] = React.useState(0);
  const [agreed, setAgreed] = React.useState(false);
  const titleOf = (it: Shareable) => w.titles[it.path] ?? it.title;
  const pack = good.length > 1 && w.asPack;
  const sourceOf = (): ShareSource | null => (w.source === 'own' ? { kind: 'own' }
    : w.source === 'ai' ? (w.from.trim().length >= 2 ? { kind: 'ai', tool: w.from.trim() } : null)
      : /^https:\/\/\S+$/.test(w.from.trim()) ? { kind: 'cc0', url: w.from.trim() } : null);
  const about = w.about.trim();
  /* the Community takes at most this many in one share (its own limit, studio/server community-share SHARE_MAX_ITEMS):
     said at the first step, not found out at the last */
  const over = good.length > PACK_MAX_ITEMS;
  const ok = {
    files: good.length > 0 && !over && good.every((it) => titleOf(it).trim()),
    title: !pack || w.packTitle.trim().length > 0,
    about: about.length >= 10 && about.length <= 300,
    source: Boolean(sourceOf()),
  };
  const shownTitle = pack ? w.packTitle.trim() : good[0] ? titleOf(good[0]).trim() : '';
  const share = () => {
    const src = sourceOf();
    if (!src || !you.who?.profile) return;
    /* what each went out as before (kept beside it) stays its name: shared again, the next version of the same work,
       whatever its title says now; a new one's from its title */
    const made = namesFor(good.map((it) => ({ title: titleOf(it), media: it.media })));
    const taken = new Set(good.flatMap((it) => (it.shared ? [it.shared] : [])));
    const names = good.map((it, i) => it.shared ?? (taken.has(made[i] ?? '') ? `${(made[i] ?? 'media').slice(0, 33)}-${i + 2}` : made[i] ?? ''));
    sharing.start(shareApi.share({
      language, agreed: true,
      items: good.map((it, i) => ({ path: it.path, name: names[i] ?? '', title: titleOf(it).trim(), about, tags: wordsOf(w.tags), source: src, ...(pack && it.part ? { part: it.part } : {}) })),
      ...(pack ? { pack: { name: found?.pack ?? namesFor([{ title: w.packTitle, media: 'pack' }])[0] ?? '', title: w.packTitle.trim(), about } } : {}),
      ...(w.notes.trim() ? { notes: w.notes.trim() } : {}),
    }));
  };
  const total = good.reduce((n, it) => n + it.bytes, 0);
  const steps = [t('publish.stepContent'), t('publish.stepDetails'), t('publish.stepPublish')];
  const ready = step === 0 ? ok.files : step === 1 ? ok.title && ok.about && ok.source : agreed && ok.files && ok.title && ok.about && ok.source;
  const first = good[0];
  const cover = first && first.media !== 'audio' ? <img src={`/api/saved/media?what=poster&path=${encodeURIComponent(first.path)}`} alt="" className="absolute inset-0 h-full w-full object-cover" />
    : <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><AudioLines size={28} aria-hidden /></span>;
  const signedIn = Boolean(you.who?.profile);
  return (
    <Shell kind="pack" title={t(pack || good.length !== 1 ? 'publish.titlePack' : 'publish.titleFile')} steps={signedIn && !sharing.done ? steps : undefined} step={step} onStep={setStep}
      onClose={onClose} closable={!sharing.busy}
      aside={signedIn && !sharing.done ? <Aside cover={cover} title={shownTitle} about={about}
        meta={pack ? `${t('works.kind_pack')} · ${t('works.items').replace('{n}', String(good.length))}` : t('works.kind_media')}
        checks={[
          { key: 'files', ok: ok.files, text: !found ? t('assetDrawer.shareChecking') : over ? t('publish.checkTooMany').replace('{n}', String(PACK_MAX_ITEMS)) : t('publish.checkFiles').replace('{n}', String(good.length)) },
          { key: 'title', ok: ok.title && Boolean(shownTitle), text: t('publish.checkTitle') },
          { key: 'about', ok: ok.about, text: t('publish.checkAbout') },
          { key: 'source', ok: ok.source, text: t('publish.checkSource') },
          { key: 'rights', ok: agreed, text: t('publish.checkRights') },
        ]} /> : undefined}
      footer={signedIn && !sharing.done ? <>
        <Progress sharing={sharing} idle={t('publish.draftKept')} />
        <Steps step={step} last={2} ready={ready} busy={sharing.busy} publishLabel={t('publish.publish')}
          onBack={() => setStep((s) => Math.max(0, s - 1))} onNext={() => (step === 2 ? share() : setStep((s) => s + 1))} />
      </> : undefined}>
      {!signedIn ? <Gate you={you} /> : sharing.done ? <Sent title={t('publish.sentTitle')} text={t('assetDrawer.shareDone')} onDone={onDone} /> : step === 0 ? (
        <section data-publish-step="content">
          <GuideBrief kind="assets" />
          <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.contentTitle')}</h3>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.contentNote')}</p>
          {foundError ? <p role="alert" className="mt-5 text-[14px] text-[var(--warn)]">{foundError}</p> : !found ? (
            <p className="mt-6 inline-flex items-center gap-2 text-[14px] text-[var(--text-muted)]"><Loader2 size={14} className="animate-spin" aria-hidden />{t('assetDrawer.shareChecking')}</p>
          ) : (
            <>
              {over ? (
                <p role="alert" className="mt-5 flex items-start gap-2 rounded-[12px] bg-[color-mix(in_srgb,var(--warn)_8%,transparent)] px-4 py-3 text-[13.5px] leading-relaxed text-[var(--text)]" data-share-too-many={good.length}>
                  <CircleAlert size={15} className="mt-[3px] shrink-0 text-[var(--warn)]" aria-hidden />{t('publish.tooMany').replace('{n}', good.length.toLocaleString()).replace('{max}', String(PACK_MAX_ITEMS))}
                </p>
              ) : null}
              {good.length > 1 ? (
                <label className="mt-5 flex items-center gap-2 text-[14px] text-[var(--text)]">
                  <input type="checkbox" checked={w.asPack} onChange={(e) => setW({ ...w, asPack: e.target.checked })} />{t('assetDrawer.sharePack').replace('{n}', String(good.length))}
                </label>
              ) : null}
              <ul className="mt-5 grid grid-cols-2 gap-4 xl:grid-cols-3">
                {good.map((it) => (
                  <li key={it.path} className="min-w-0" data-share-item={it.path}>
                    <span className="relative block aspect-video overflow-hidden rounded-[10px] bg-[var(--bg-field)]">
                      {it.media === 'audio' ? <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><AudioLines size={22} aria-hidden /></span>
                        : <img src={`/api/saved/media?what=poster&path=${encodeURIComponent(it.path)}`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />}
                      {it.part ? <span className="absolute left-2 top-2 max-w-[70%] truncate rounded-full bg-black/60 px-2 py-0.5 text-[11.5px] text-white" data-share-part={it.part}>{it.part}</span> : null}
                    </span>
                    <input value={titleOf(it)} onChange={(e) => setW({ ...w, titles: { ...w.titles, [it.path]: e.target.value } })} maxLength={60} aria-label={t('assetDrawer.shareItemTitle')} placeholder={t('assetDrawer.shareItemTitle')}
                      className={`${FIELD} mt-2 h-8 w-full text-[13.5px] ${titleOf(it).trim() ? '' : 'border-[var(--warn)]'}`} />
                    <span className="mt-1 block text-[12px] tabular-nums text-[var(--text-faint)]">{[length(it.durationMs), size(it.bytes)].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ul>
              {bad.length ? (
                <div className="mt-6 rounded-[12px] border border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color-mix(in_srgb,var(--warn)_7%,transparent)] px-4 py-3">
                  <p className="flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--text)]"><CircleAlert size={14} className="text-[var(--warn)]" aria-hidden />{t('publish.refused').replace('{n}', String(bad.length))}</p>
                  <ul className="mt-1.5 flex flex-col gap-0.5 text-[13px] text-[var(--text-muted)]">
                    {bad.map((it) => <li key={it.path} className="min-w-0 truncate" data-share-refused={it.path}>{it.path.split('/').pop()}: {t(`assetDrawer.${PROBLEM[it.problem as ShareProblem]}`)}</li>)}
                  </ul>
                </div>
              ) : null}
              {!good.length ? <p className="mt-5 text-[14px] text-[var(--text-muted)]">{t('assetDrawer.shareNone')}</p> : null}
            </>
          )}
        </section>
      ) : step === 1 ? (
        <section className="max-w-[640px]" data-publish-step="details">
          <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.detailsTitle')}</h3>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.detailsNote')}</p>
          {pack ? (
            <label className="mt-6 block"><span className={LABEL}>{t('publish.packName')}</span>
              <input value={w.packTitle} onChange={(e) => setW({ ...w, packTitle: e.target.value })} maxLength={60} placeholder={t('assetDrawer.sharePackTitle')} className={`${FIELD} w-full`} /></label>
          ) : null}
          <label className="mt-5 block">
            <span className={`${LABEL} flex items-baseline justify-between`}>{t('publish.about')}<Counter n={about.length} max={300} min={10} /></span>
            <textarea value={w.about} onChange={(e) => setW({ ...w, about: e.target.value })} maxLength={300} rows={4} placeholder={t(pack ? 'assetDrawer.sharePackAbout' : 'assetDrawer.shareAbout')} className={AREA} />
            <p className={HINT}>{t('publish.aboutHint')}</p>
          </label>
          <div className="mt-5"><span className={LABEL}>{t('publish.tags')}</span><TagInput value={w.tags} onChange={(tags) => setW({ ...w, tags })} placeholder={t('publish.tagsHint')} /></div>
          <div className="mt-5">
            <span className={LABEL}>{t('assetDrawer.shareSource')}</span>
            <div className="inline-flex rounded-full border border-[var(--border)] p-0.5" role="radiogroup">
              {(['own', 'ai', 'cc0'] as const).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={w.source === k} onClick={() => setW({ ...w, source: k, from: '' })}
                  className={`h-8 rounded-full px-3.5 text-[13px] transition ${w.source === k ? 'bg-[var(--text)] font-medium text-[var(--bg-raised)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>{t(`publish.source_${k}`)}</button>
              ))}
            </div>
            {w.source !== 'own' ? <input value={w.from} onChange={(e) => setW({ ...w, from: e.target.value })} maxLength={w.source === 'ai' ? 80 : 500} placeholder={t(w.source === 'ai' ? 'assetDrawer.shareSourceTool' : 'assetDrawer.shareSourceUrl')} className={`${FIELD} mt-2.5 w-full`} /> : null}
          </div>
          <label className="mt-5 block"><span className={LABEL}>{t('publish.notes')}</span>
            <textarea value={w.notes} onChange={(e) => setW({ ...w, notes: e.target.value })} maxLength={500} rows={2} placeholder={t('publish.notesHint')} className={AREA} /></label>
        </section>
      ) : (
        <section className="max-w-[640px]" data-publish-step="publish">
          <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.publishTitle')}</h3>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.publishNote')}</p>
          <ul className="mt-5 flex flex-col gap-2.5 text-[14px]">
            <li className="flex items-center gap-2 text-[var(--text)]"><Check size={15} className="text-[#2fbf71]" aria-hidden />{t('publish.summaryFiles').replace('{n}', String(good.length)).replace('{size}', size(total))}</li>
            {bad.length ? <li className="flex items-center gap-2 text-[var(--text-muted)]"><CircleAlert size={15} className="text-[var(--warn)]" aria-hidden />{t('publish.refused').replace('{n}', String(bad.length))}</li> : null}
            <li className="flex items-center gap-2 text-[var(--text)]"><Check size={15} className="text-[#2fbf71]" aria-hidden />{t('publish.summaryLanguages')}</li>
          </ul>
          <Rights agreed={agreed} onAgree={setAgreed} disabled={sharing.busy} title={t('publish.rightsTitle')} text={t('publish.rightsPack')} license={{ name: 'CC0 1.0', href: 'https://creativecommons.org/publicdomain/zero/1.0/' }} />
        </section>
      )}
    </Shell>
  );
}

/* —— a film —— */

/** A project published as a film others open as their own: what of it goes, then its name and words, then its rights. */
/* a picture the 说明 names, as a path in the project: `./`, `<…>` and %-escapes undone */
const inProject = (path: string) => { let p = path.replace(/^<|>$/g, '').replace(/^\.\//, ''); try { p = decodeURI(p); } catch { /* written plain */ } return p; };

/**
 * A film's 说明, the long part of its description, as GitHub has a repository's README beside its About: the README.md
 * at its project's top, written here in Markdown (or by the agent, or by hand, as any file of it), its pictures put in
 * the project's pictures/ folder. It is saved as it is left, over the file as it was read (one written meanwhile is read
 * again, and said), goes with the film always, and is read under its 简介 on its page in the Community.
 */
function FilmNotes({ projectId }: { projectId: string }) {
  const t = useT();
  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const [kept, setKept] = React.useState<{ path: string; text: string; rev: string | null } | null>(null);
  const [text, setText] = React.useState('');
  const [preview, setPreview] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const area = React.useRef<HTMLTextAreaElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const read = React.useCallback(() => fetch(`${base}/readme`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((r: { path: string; text: string; rev: string | null }) => { setKept(r); setText(r.text); }, () => setProblem(t('publish.readmeUnread'))), [base, t]);
  React.useEffect(() => { void read(); }, [read]);
  /* what is written now, for saving it as the window closes */
  const now = React.useRef({ kept, text });
  now.current = { kept, text };
  /* one save at a time (leaving the field and the step both save): each after the one before, from what it left */
  const saving = React.useRef<Promise<void>>(Promise.resolve());
  const save = React.useCallback(() => {
    const run = async () => {
      const { kept: was, text: next } = now.current;
      if (!was || next === was.text || (!was.rev && !next.trim())) return;
      const res = await fetch(`${base}/page`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: was.path, text: next, expect: was.rev }) }).catch(() => null);
      if (res?.ok) {
        const { rev } = await res.json() as { rev: string | null };
        const saved = { ...was, text: next, rev };
        now.current = { kept: saved, text: now.current.text };
        setKept(saved); setProblem(null);
        return;
      }
      /* written meanwhile (by the agent, or by hand): what is there now, read again */
      if (res?.status === 409) { setProblem(t('publish.readmeChanged')); void read(); return; }
      setProblem(t('publish.readmeUnsaved'));
    };
    saving.current = saving.current.then(run, run);
    return saving.current;
  }, [base, read, t]);
  React.useEffect(() => () => { void save(); }, [save]);
  /* pictures put in the project's pictures/ folder, each named in it where the cursor is */
  const insert = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const lines: string[] = [];
    for (const file of [...files].filter((f) => f.type.startsWith('image/')).slice(0, 12)) {
      const ending = (/\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] ?? 'jpg').toLowerCase();
      const stem = file.name.replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40) || 'picture';
      const res = await fetch(`${base}/files?path=${encodeURIComponent(`pictures/${stem}.${ending}`)}`, { method: 'PUT', body: file }).catch(() => null);
      if (res?.ok) { const { path } = await res.json() as { path: string }; lines.push(`![](${path.includes(' ') ? `<${path}>` : path})`); }
      else setProblem(t('publish.readmeUnsaved'));
    }
    setBusy(false);
    if (!lines.length) return;
    const el = area.current;
    const at = el ? el.selectionEnd : text.length;
    const add = `${at && !text.slice(0, at).endsWith('\n') ? '\n\n' : ''}${lines.join('\n\n')}\n`;
    setText(text.slice(0, at) + add + text.slice(at));
  };
  const blocks = React.useMemo(() => (preview ? parseDoc(text).blocks : []), [preview, text]);
  const tab = (on: boolean) => `rounded-md px-2.5 py-1 text-[13px] ${on ? 'bg-[var(--bg-field)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`;
  return (
    <div className="mt-6" data-film-readme={kept?.path ?? ''}>
      <span className={`${LABEL} flex items-baseline justify-between`}>{t('publish.readmeTitle')}<span className="text-[12px] font-normal text-[var(--text-faint)]">{t('publish.readmeOptional')}</span></span>
      <div className="mb-1.5 flex items-center gap-1">
        <button type="button" onClick={() => setPreview(false)} aria-pressed={!preview} className={tab(!preview)}>{t('publish.readmeWrite')}</button>
        <button type="button" onClick={() => { void save(); setPreview(true); }} aria-pressed={preview} className={tab(preview)}>{t('publish.readmePreview')}</button>
        <span className="flex-1" />
        <button type="button" onClick={() => input.current?.click()} disabled={busy || preview || !kept}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] text-[var(--text-muted)] hover:bg-[var(--bg-field)] hover:text-[var(--text)] disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <ImagePlus size={14} aria-hidden />}{t('publish.readmePicture')}
        </button>
        <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { const files = e.currentTarget.files; void insert(files); e.currentTarget.value = ''; }} />
      </div>
      {preview ? (
        <div className="min-h-[220px] rounded-[8px] border border-[var(--border)] px-5 py-4">
          {text.trim() ? <ArticleBody blocks={blocks} picture={(path) => (/^[a-z][\w+.-]*:/i.test(path) ? null : `${base}/media?path=${encodeURIComponent(inProject(path))}&what=poster`)} />
            : <p className="text-[13px] text-[var(--text-faint)]">{t('publish.readmeEmpty')}</p>}
        </div>
      ) : (
        <textarea ref={area} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} disabled={!kept} maxLength={50_000} rows={12}
          placeholder={t('publish.readmePlaceholder')} aria-label={t('publish.readmeTitle')} className={`${AREA} font-mono text-[13px] leading-[20px]`} />
      )}
      <p className={HINT}>{t('publish.readmeHint')}</p>
      {problem ? <p role="status" className="mt-1.5 text-[12.5px] text-[var(--warn)]">{problem}</p> : null}
    </div>
  );
}

export function FilmPublish({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: () => void }) {
  /* the film library's: what of the project would go, its render made, it shared (studio/parts `community.film`) */
  const filmShare = usePart('community.film');
  const t = useT();
  const language = useLanguage();
  const plain = useSaid();
  const said = (code: string | null | undefined, message: string) => (code && FILM_PROBLEM[code] ? t(`assetDrawer.${FILM_PROBLEM[code]}`).replace('{file}', () => message.split(' ')[0] ?? '') : plain(code, message));
  const you = useWho();
  const sharing = useSharing(said);
  const [film, setFilm] = React.useState<FilmShareable | null>(null);
  const [filmError, setFilmError] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState('');
  const [about, setAbout] = React.useState('');
  const [kind, setKind] = React.useState('');
  const [notes, setNotes] = React.useState('');
  /* the parts chosen beside the edit, which always goes */
  const [chosen, setChosen] = React.useState<Record<string, boolean>>({});
  const [step, setStep] = React.useState(0);
  const [agreed, setAgreed] = React.useState(false);
  /* shared before: under the name kept in the project, else (from before that was kept there) on this computer */
  const sharedName = (film: FilmShareable | null) => film?.shared?.name ?? sharedFilmName(projectId);
  /* read again once a render is made here */
  const [read, setRead] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    if (!read) setFilm(null);
    setFilmError(null);
    if (!filmShare) { setFilmError(t('publish.renderStopped')); return () => {}; }
    void filmShare.read(projectId).then((r) => { if (live) { setFilm(r); setTitle((now) => now || r.title.slice(0, 80)); } }, (e) => { if (live) setFilmError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [projectId, read, filmShare, t]);
  /* its render, made here when it has none or the film changed since: its page in the Community plays it */
  const [rendering, setRendering] = React.useState<{ progress: number } | null>(null);
  const [renderError, setRenderError] = React.useState<string | null>(null);
  const makeRender = async () => {
    if (!filmShare) return;
    setRenderError(null); setRendering({ progress: 0 });
    try {
      await filmShare.render(projectId, (progress) => setRendering({ progress: Math.max(0, Math.min(1, progress)) }));
      setRendering(null); setRead((n) => n + 1);
    } catch (e) { setRendering(null); setRenderError((e as { code?: string }).code === 'stopped' ? t('publish.renderStopped') : e instanceof Error ? e.message : String(e)); }
  };
  const parts: FilmPart[] = film ? film.parts.filter((part) => part.always || chosen[part.id]).map((part) => part.id) : [];
  /* its files besides its render (which has a gigabyte of its own): what the bar and the limit count */
  const chosenTotal = film ? film.parts.filter((part) => parts.includes(part.id)).reduce((n, part) => ({ files: n.files + part.files, bytes: n.bytes + part.bytes }), { files: 0, bytes: 0 }) : { files: 0, bytes: 0 };
  const renderBytes = film?.render?.bytes ?? 0;
  const total = { files: chosenTotal.files, bytes: Math.max(0, chosenTotal.bytes - renderBytes) };
  const renderMax = (film?.limits as { renderBytes?: number } | undefined)?.renderBytes ?? Infinity;
  const over = Boolean(film) && (total.bytes > (film?.limits.bytes ?? Infinity) || total.files > (film?.limits.files ?? Infinity) || renderBytes > renderMax);
  /* a film goes with its render, the film its Community page plays: without one, there would be nothing to watch */
  const ok = { content: Boolean(film) && !film?.problem && !over && Boolean(film?.render) && !rendering, title: title.trim().length > 0, about: about.trim().length >= 10 && about.trim().length <= 300 };
  const share = () => {
    if (!film || !you.who?.profile) return;
    const name = sharedName(film) ?? namesFor([{ title, media: 'film' }])[0] ?? '';
    if (!filmShare) return;
    sharing.start(filmShare.share(projectId, { language, agreed: true, name, title: title.trim(), about: about.trim(), ...(kind ? { category: kind } : {}), parts, ...(notes.trim() ? { notes: notes.trim() } : {}) }), () => keepFilmName(projectId, name));
  };
  const steps = [t('publish.stepContent'), t('publish.stepDetails'), t('publish.stepPublish')];
  const ready = step === 0 ? ok.content : step === 1 ? ok.title && ok.about : agreed && ok.content && ok.title && ok.about;
  const poster = <img src={`/api/projects/${encodeURIComponent(projectId)}/poster`} alt="" className="absolute inset-0 h-full w-full object-cover" />;
  const signedIn = Boolean(you.who?.profile);
  /* a part's words: the film library's for its own, else the plugin's whose part it is, by its name */
  const plugins = usePlugins();
  const labelOf = (id: FilmPart) => {
    const own = filmShare?.label?.(id);
    if (own) return own;
    const plugin = plugins.find((p) => p.id === id);
    const name = (plugin && inLanguage(plugin.title, language)) ?? id;
    return { title: name, note: t('assetDrawer.shareFilmPartNote_plugin').split('{plugin}').join(name) };
  };
  const part = (held: { id: FilmPart; always?: boolean; files: number; bytes: number }) => {
    const id = held.id;
    const label = labelOf(id);
    const on = held.always || Boolean(chosen[id]);
    return (
      <label key={id} className={`flex items-start gap-3 rounded-[12px] border px-4 py-3 transition ${on ? 'border-[var(--text-muted)]' : 'border-[var(--border)] hover:border-[var(--text-muted)]'} ${held.always ? '' : 'cursor-pointer'}`} data-film-part={id}>
        <input type="checkbox" className="mt-1" checked={on} disabled={held.always} onChange={(e) => { if (!held.always) setChosen((now) => ({ ...now, [id]: e.target.checked })); }} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-[14px] font-medium text-[var(--text)]">{label.title}</span>
            <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--text-faint)]">{held.always ? '' : '+'}{t('assetDrawer.shareFilmCount').replace('{n}', held.files.toLocaleString()).replace('{size}', size(held.bytes))}</span>
          </span>
          <span className="mt-0.5 block text-[13px] text-[var(--text-muted)]">{label.note}</span>
        </span>
      </label>
    );
  };
  return (
    <Shell kind="film" title={t('publish.titleFilm')} steps={signedIn && !sharing.done ? steps : undefined} step={step} onStep={setStep} onClose={onClose} closable={!sharing.busy}
      aside={signedIn && !sharing.done ? <Aside cover={poster} title={title.trim()} about={about.trim()} meta={kind ? t(`gallery.cat.${kind}`) : t('works.kind_film')}
        checks={[
          { key: 'content', ok: Boolean(film) && !film?.problem && !over, text: film ? t('publish.checkFilm') : t('assetDrawer.shareFilmChecking') },
          { key: 'render', ok: Boolean(film?.render) && !rendering, text: t('publish.checkRender') },
          { key: 'title', ok: ok.title, text: t('publish.checkTitle') },
          { key: 'about', ok: ok.about, text: t('publish.checkAbout') },
          { key: 'rights', ok: agreed, text: t('publish.checkRights') },
        ]} /> : undefined}
      footer={signedIn && !sharing.done ? <>
        <Progress sharing={sharing} idle={t('assetDrawer.shareFilmNever')} />
        <Steps step={step} last={2} ready={ready} busy={sharing.busy} publishLabel={t('publish.publish')}
          onBack={() => setStep((s) => Math.max(0, s - 1))} onNext={() => (step === 2 ? share() : setStep((s) => s + 1))} />
      </> : undefined}>
      {!signedIn ? <Gate you={you} /> : sharing.done ? <Sent title={t('publish.sentTitle')} text={t('assetDrawer.shareFilmDone')} onDone={onDone} /> : step === 0 ? (
        <section className="max-w-[680px]" data-publish-step="content">
          <GuideBrief kind="film" />
          <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.filmContentTitle')}</h3>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('assetDrawer.shareFilmNote')}</p>
          {filmError ? <p role="alert" className="mt-5 text-[14px] text-[var(--warn)]">{filmError}</p> : !film ? (
            <p className="mt-6 inline-flex items-center gap-2 text-[14px] text-[var(--text-muted)]"><Loader2 size={14} className="animate-spin" aria-hidden />{t('assetDrawer.shareFilmChecking')}</p>
          ) : film.problem ? (
            <p role="alert" className="mt-5 rounded-[12px] bg-[color-mix(in_srgb,var(--warn)_8%,transparent)] px-4 py-3 text-[14px] text-[var(--text)]" data-film-problem={film.problem}>{t(`assetDrawer.${FILM_PROBLEM[film.problem as FilmProblem]}`).replace('{file}', () => film.file ?? '')}</p>
          ) : (
            <>
              {/* its render: the film its Community page plays, made here when it has none or the film changed since */}
              <div className={`mt-5 flex items-center gap-3 rounded-[12px] border px-4 py-3 ${film.render && !film.render.stale ? 'border-[var(--border)]' : 'border-[color-mix(in_srgb,var(--warn)_45%,transparent)] bg-[color-mix(in_srgb,var(--warn)_6%,transparent)]'}`} data-film-render={rendering ? 'making' : film.render ? (film.render.stale ? 'stale' : 'ready') : 'none'}>
                {rendering ? <Loader2 size={16} className="shrink-0 animate-spin text-[var(--text-muted)]" aria-hidden />
                  : film.render && !film.render.stale ? <Check size={16} className="shrink-0 text-[#2fbf71]" aria-hidden /> : <CircleAlert size={16} className="shrink-0 text-[var(--warn)]" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium text-[var(--text)]">{t('publish.renderTitle')}</span>
                  <span className="mt-0.5 block text-[13px] text-[var(--text-muted)]">
                    {rendering ? t('publish.renderRunning').replace('{n}', String(Math.round(rendering.progress * 100)))
                      : renderError ? t('publish.renderFailed').replace('{why}', renderError)
                        : film.render ? (film.render.stale ? t('publish.renderStale') : t('publish.renderReady')).replace('{size}', size(film.render.bytes)).replace('{date}', new Date(film.render.at).toLocaleString(language, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))
                          : t('publish.renderNone')}
                  </span>
                  {rendering ? <span className="mt-2 block h-1 overflow-hidden rounded-full bg-[var(--bg-field)]"><span className="block h-full rounded-full bg-[var(--text-muted)] transition-[width]" style={{ width: `${Math.round(rendering.progress * 100)}%` }} /></span> : null}
                </span>
                {rendering ? null : (
                  <button type="button" onClick={() => void makeRender()} data-film-render-make=""
                    className={film.render && !film.render.stale ? 'h-8 shrink-0 rounded-full px-3 text-[13px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]' : 'h-8 shrink-0 rounded-full bg-[var(--text)] px-3.5 text-[13px] font-semibold text-[var(--bg-raised)] hover:opacity-90'}>
                    {t(film.render ? 'publish.renderAgain' : 'publish.renderMake')}
                  </button>
                )}
              </div>
              <div className="mt-2.5 flex flex-col gap-2.5">{film.parts.map(part)}</div>
              {film.left.length ? (
                <div className="mt-4 rounded-[12px] border border-[var(--border)] px-4 py-3" data-film-left={film.left.length}>
                  <p className="text-[13px] font-medium text-[var(--text)]">{t('publish.filmLeft').replace('{n}', String(film.left.length))}</p>
                  <ul className="mt-1 flex flex-col gap-0.5 text-[12.5px] text-[var(--text-muted)]">
                    {film.left.slice(0, 8).map((f) => <li key={f.path} className="min-w-0 truncate">{f.path}: {t(`publish.filmLeft_${f.why.replace('-', '_')}`)}</li>)}
                    {film.left.length > 8 ? <li>…</li> : null}
                  </ul>
                </div>
              ) : null}
              <div className="mt-4">
                <span className="block h-1.5 overflow-hidden rounded-full bg-[var(--bg-field)]"><span className={`block h-full rounded-full ${over ? 'bg-[var(--warn)]' : 'bg-[var(--text-muted)]'}`} style={{ width: `${Math.min(100, (total.bytes / film.limits.bytes) * 100)}%` }} /></span>
                <p className={`mt-1.5 text-[12.5px] tabular-nums ${over ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`} data-film-total={total.files}>
                  {over ? t('assetDrawer.shareFilmOver') : t('assetDrawer.shareFilmTotal').replace('{n}', total.files.toLocaleString()).replace('{size}', size(total.bytes)).replace('{max}', size(film.limits.bytes))}
                </p>
              </div>
            </>
          )}
        </section>
      ) : step === 1 ? (
        <section className="max-w-[640px]" data-publish-step="details">
          <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.detailsTitle')}</h3>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.detailsNote')}</p>
          <label className="mt-6 block"><span className={`${LABEL} flex items-baseline justify-between`}>{t('publish.filmTitle')}<Counter n={title.trim().length} max={80} /></span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={`${FIELD} w-full`} /></label>
          <div className="mt-5"><span className={LABEL}>{t('assetDrawer.shareFilmCategory')}</span>
            <div className="flex flex-wrap gap-1.5">
              {FILM_KINDS.map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? '' : k)}
                  className={`h-8 rounded-full px-3.5 text-[13px] transition ${kind === k ? 'bg-[var(--text)] font-medium text-[var(--bg-raised)]' : 'border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>{t(`gallery.cat.${k}`)}</button>
              ))}
            </div>
          </div>
          <label className="mt-5 block"><span className={`${LABEL} flex items-baseline justify-between`}>{t('publish.about')}<Counter n={about.trim().length} max={300} min={10} /></span>
            <textarea value={about} onChange={(e) => setAbout(e.target.value)} maxLength={300} rows={3} placeholder={t('assetDrawer.shareFilmAbout')} className={AREA} />
            <p className={HINT}>{t('publish.filmAboutHint')}</p></label>
          {/* its 说明: the README.md of the project, the long part of its description (FilmNotes) */}
          <FilmNotes projectId={projectId} />
          {sharedName(film) ? (
            <label className="mt-5 block"><span className={LABEL}>{t('publish.notes')}</span>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} rows={2} placeholder={t('publish.notesHint')} className={AREA} /></label>
          ) : null}
        </section>
      ) : (
        <section className="max-w-[640px]" data-publish-step="publish">
          <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.publishTitle')}</h3>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.publishNote')}</p>
          <ul className="mt-5 flex flex-col gap-2.5 text-[14px]">
            <li className="flex items-center gap-2 text-[var(--text)]"><Check size={15} className="text-[#2fbf71]" aria-hidden />{t('assetDrawer.shareFilmTotal').replace('{n}', total.files.toLocaleString()).replace('{size}', size(total.bytes)).replace('{max}', size(film?.limits.bytes ?? 0))}</li>
            <li className="flex items-center gap-2 text-[var(--text)]"><Check size={15} className="text-[#2fbf71]" aria-hidden />{t('publish.summaryLanguages')}</li>
          </ul>
          <Rights agreed={agreed} onAgree={setAgreed} disabled={sharing.busy} title={t('publish.rightsTitle')} text={t('publish.rightsFilm')} license={{ name: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/' }} />
        </section>
      )}
    </Shell>
  );
}

/* —— choosing what —— */

/** A pack to publish: one of the person's own, or a new one made here from files of this computer. */
function PickPack({ sort, onPicked, onClose }: { /** the Publish menu's sort of assets: only packs of it */ sort?: string | undefined; onPicked: (paths: string[]) => void; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const packs = useOwnPacks().filter((p) => !sort || p.kind === sort);
  const [making, setMaking] = React.useState(false);
  return (
    <Shell kind="pick-pack" title={t('publish.titlePack')} onClose={onClose}>
      {making || !packs.length ? <NewPack onMade={(path) => onPicked([path])} onBack={packs.length ? () => setMaking(false) : null} /> : (
        <section data-publish-pick="pack">
          <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.pickPackTitle')}</h3>
          <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.pickPackNote')}</p>
          <ul className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
            <li>
              <button type="button" onClick={() => setMaking(true)} data-publish-new-pack=""
                className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--border)] text-[13.5px] text-[var(--text-muted)] transition hover:border-[var(--text-muted)] hover:text-[var(--text)]">
                <Plus size={20} aria-hidden />{t('publish.newPack')}
              </button>
            </li>
            {packs.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => onPicked([p.path])} className="group w-full text-left" data-publish-own-pack={p.id}>
                  <span className="relative block aspect-video overflow-hidden rounded-[12px] bg-[var(--bg-field)] ring-[var(--text-muted)] transition group-hover:ring-1">
                    {p.cover ? <img src={`/api/saved/media?what=poster&path=${encodeURIComponent(p.cover)}`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                      : <span className="absolute inset-0 grid place-items-center text-[var(--text-faint)]"><Boxes size={22} aria-hidden /></span>}
                  </span>
                  <span className="mt-2 block truncate text-[14px] font-medium text-[var(--text)]">{packTitle(p, language)}</span>
                  <span className="block text-[12.5px] text-[var(--text-faint)]">{kindName(t, p.kind)} · {t('works.items').replace('{n}', String(p.count))}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}

const kindName = (t: (key: string) => string, kind: string) => (kind === 'media' ? t('communityHome.mediaKind') : t(`assetDrawer.cat_${kind}`));
/* the kinds of a pack made here to publish: those that hold pictures, videos and sounds, all the Community takes from a
   person (a template's, a text style's, an effect's, a transition's or a filter's pages are not shared yet) */
const PUBLISHABLE_KINDS = OWN_KINDS.filter((k) => k === 'media' || k === 'sticker' || k === 'music' || k === 'sound');

/**
 * A new pack made from files of this computer: its name, what kind of things it holds, and its files (dropped here, or
 * picked in the system's window); made in the library (OpenFilm Packs), its files brought in, then published.
 */
function NewPack({ onMade, onBack }: { onMade: (path: string) => void; onBack: (() => void) | null }) {
  const t = useT();
  const [name, setName] = React.useState('');
  const [kind, setKind] = React.useState<string>('media');
  const [files, setFiles] = React.useState<File[]>([]);
  const [paths, setPaths] = React.useState<string[]>([]);
  const [over, setOver] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const count = files.length + paths.length;
  const pick = async (folder: boolean) => {
    const got = await pickFromComputer(t('publish.newPackFiles'), folder);
    if (got === 'no-dialog') { setProblem(t('publish.noDialog')); return; }
    if (got.length) { setPaths((now) => [...now, ...got]); if (!name.trim() && folder) setName(got[0]!.split(/[\\/]/).pop() ?? ''); }
  };
  const make = async () => {
    setProblem(null);
    try {
      setBusy(t('publish.newPackMaking'));
      const res = await fetch('/api/saved/packs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'create', name: name.trim(), kind }) });
      const made = await res.json().catch(() => ({})) as { path?: string; error?: string };
      if (!res.ok || !made.path) throw new Error(made.error ?? t('publish.newPackFailed'));
      setBusy(t('publish.newPackBringing'));
      if (paths.length) await savedActions.bring(paths, made.path);
      if (files.length) await importIntoSaved(files, made.path, () => {}, t('publish.newPackFailed'));
      onMade(made.path);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); setBusy(null); }
  };
  return (
    <section className="mx-auto max-w-[640px]" data-publish-new-pack-form="">
      {onBack ? <button type="button" onClick={onBack} className="-ml-1.5 mb-3 rounded-md px-1.5 py-1 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]">← {t('publish.pickPackTitle')}</button> : null}
      <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.newPackTitle')}</h3>
      <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.newPackNote')}</p>
      <label className="mt-6 block"><span className={LABEL}>{t('publish.packName')}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={t('assetDrawer.sharePackTitle')} className={`${FIELD} w-full`} /></label>
      <div className="mt-5"><span className={LABEL}>{t('publish.newPackKind')}</span>
        <div className="flex flex-wrap gap-1.5">
          {PUBLISHABLE_KINDS.map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
              className={`h-8 rounded-full px-3.5 text-[13px] transition ${kind === k ? 'bg-[var(--text)] font-medium text-[var(--bg-raised)]' : 'border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>{kindName(t, k)}</button>
          ))}
        </div>
      </div>
      <div className="mt-5"><span className={LABEL}>{t('publish.newPackFiles')}</span>
        <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const dropped = [...e.dataTransfer.files]; if (dropped.length) setFiles((now) => [...now, ...dropped]); }}
          className={`flex flex-col items-center justify-center gap-3 rounded-[12px] border-2 border-dashed px-6 py-9 text-center transition ${over ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_6%,transparent)]' : 'border-[var(--border)]'}`} data-publish-drop="">
          <Upload size={22} className="text-[var(--text-muted)]" aria-hidden />
          <p className="text-[14px] text-[var(--text)]">{count ? t('publish.newPackCount').replace('{n}', String(count)) : t('publish.newPackDrop')}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => void pick(false)} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 text-[13px] text-[var(--text)] hover:bg-[var(--bg-field)]"><FilePlus2 size={14} aria-hidden />{t('publish.pickFiles')}</button>
            <button type="button" onClick={() => void pick(true)} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 text-[13px] text-[var(--text)] hover:bg-[var(--bg-field)]"><FolderOpen size={14} aria-hidden />{t('publish.pickFolder')}</button>
          </div>
        </div>
        <p className={HINT}>{t('publish.newPackHint')}</p>
      </div>
      {problem ? <p role="alert" className="mt-4 text-[13.5px] text-[var(--warn)]">{problem}</p> : null}
      <button type="button" disabled={!name.trim() || !count || Boolean(busy)} onClick={() => void make()} data-publish-make-pack=""
        className="mt-6 inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--text)] px-5 text-[14px] font-medium text-[var(--bg-raised)] disabled:opacity-40">
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}{busy ?? t('publish.newPackGo')}
      </button>
    </section>
  );
}

/** A project to publish as a film: each with its picture, as the projects page shows them. */
function PickFilm({ onPicked, onClose }: { onPicked: (projectId: string) => void; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const [projects, setProjects] = React.useState<Project[] | null>(null);
  React.useEffect(() => { void api.projects().then((list) => setProjects(list.filter((p) => !p.missing).sort((a, b) => b.openedAt - a.openedAt)), () => setProjects([])); }, []);
  return (
    <Shell kind="pick-film" title={t('publish.titleFilm')} onClose={onClose}>
      <section data-publish-pick="film">
        <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.pickFilmTitle')}</h3>
        <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.pickFilmNote')}</p>
        {projects === null ? <p className="mt-6"><Loader2 size={16} className="animate-spin text-[var(--text-faint)]" aria-hidden /></p>
          : !projects.length ? <p className="mt-6 text-[14px] text-[var(--text-muted)]">{t('works.pickFilmNone')}</p> : (
            <ul className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
              {projects.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => onPicked(p.id)} className="group w-full text-left" data-publish-project={p.id}>
                    <span className="relative block aspect-video overflow-hidden rounded-[12px] bg-[var(--bg-field)] ring-[var(--text-muted)] transition group-hover:ring-1">
                      <img src={`/api/projects/${encodeURIComponent(p.id)}/poster`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                    </span>
                    <span className="mt-2 block truncate text-[14px] font-medium text-[var(--text)]">{p.name}</span>
                    <span className="block text-[12.5px] text-[var(--text-faint)]">{new Date(p.openedAt).toLocaleDateString(language, { month: 'short', day: 'numeric' })}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
      </section>
    </Shell>
  );
}

/** A plugin or skill of one's own to publish, or the developers' ways (GitHub, the command line). */
function PickCode({ ownSkills: all, only, onPicked, onGithub, onClose }: {
  ownSkills: Array<{ uid: string; title: string; plugin?: boolean }>; /** the Publish menu's 插件 or 技能: only those */ only?: string | undefined;
  onPicked: (uid: string) => void; onGithub: () => void; onClose: () => void;
}) {
  const t = useT();
  const ownSkills = only === 'plugin' || only === 'skill' ? all.filter((k) => Boolean(k.plugin) === (only === 'plugin')) : all;
  return (
    <Shell kind="pick-code" title={t('publish.titleCode')} onClose={onClose}>
      <section className="mx-auto max-w-[640px]" data-publish-pick="code">
        <h3 className="text-[18px] font-semibold text-[var(--text)]">{t('publish.pickCodeTitle')}</h3>
        <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{t('publish.pickCodeNote')}</p>
        {ownSkills.length ? (
          <ul className="mt-6 flex flex-col gap-2">
            {ownSkills.map((k) => (
              <li key={k.uid}>
                <button type="button" onClick={() => onPicked(k.uid)} className="flex w-full items-center gap-3 rounded-[12px] border border-[var(--border)] px-4 py-3 text-left transition hover:border-[var(--text-muted)] hover:bg-[var(--bg-hover)]" data-publish-skill={k.uid}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[var(--bg-field)] text-[var(--text-muted)]"><Puzzle size={17} aria-hidden /></span>
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--text)]">{k.title}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-6 text-[14px] text-[var(--text-muted)]">{t('works.pickCodeNone')}</p>}
        <button type="button" onClick={onGithub} className="mt-6 inline-flex items-center gap-1.5 text-[13px] text-[var(--text-faint)] hover:text-[var(--text)]"><Github size={14} aria-hidden /><SquareTerminal size={14} aria-hidden />{t('works.developer')}</button>
      </section>
    </Shell>
  );
}

/**
 * What 作品管理 shows over itself while something is published: choosing what (from the Publish menu), then its steps.
 * `onShareSkill` and `onGithub` hand code to its own flow (PluginsPane's SkillShare, CodeShareFlow), in `CodeWindow`.
 */
export function PublishWindow({ asked, ownSkills, onShareSkill, onGithub, onClose, onDone, renderTutorial }: {
  asked: AskedShare; ownSkills: Array<{ uid: string; title: string; plugin?: boolean }>; onShareSkill: (uid: string) => void; onGithub: () => void;
  /** closed half done (a draft kept) */
  onClose: () => void;
  /** sent: back to 作品管理, read again */
  onDone: () => void;
  renderTutorial: (onDone: () => void) => React.ReactNode;
}) {
  const t = useT();
  const [picked, setPicked] = React.useState<{ paths: string[] } | { film: string } | null>(null);
  const now = picked ?? asked;
  if ('pick' in now) {
    if (now.pick === 'pack') return <PickPack sort={now.sort} onPicked={(paths) => setPicked({ paths })} onClose={onClose} />;
    if (now.pick === 'film') return <PickFilm onPicked={(film) => setPicked({ film })} onClose={onClose} />;
    return <PickCode ownSkills={ownSkills} only={now.sort} onPicked={onShareSkill} onGithub={onGithub} onClose={onClose} />;
  }
  if ('paths' in now) return <PackPublish key={now.paths.join('\n')} paths={now.paths} onClose={onClose} onDone={onDone} />;
  if ('film' in now) return <FilmPublish key={now.film} projectId={now.film} onClose={onClose} onDone={onDone} />;
  return <BusyShell kind="tutorial" title={t('publish.titleTutorial')} onClose={onClose}>{renderTutorial(onDone)}</BusyShell>;
}

/* a window whose steps are another's (a tutorial's, a plugin's or skill's): not closed while what it shares is on its way */
function BusyShell({ kind, title, onClose, children }: { kind: string; title: string; onClose: () => void; children: React.ReactNode }) {
  const [busy, setBusy] = React.useState(false);
  return <Shell kind={kind} title={title} onClose={onClose} closable={!busy}><PublishBusy.Provider value={setBusy}>{children}</PublishBusy.Provider></Shell>;
}

/** A plugin's or skill's own steps (library/CommunityShare CodeShareFlow, PluginsPane SkillShare) in the same window. */
export function CodeWindow({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  return <BusyShell kind="code" title={t('publish.titleCode')} onClose={onClose}><div className="mx-auto max-w-[720px]">{children}</div></BusyShell>;
}

