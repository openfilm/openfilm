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
import { Boxes, Check, FilePlus2, FolderOpen, Github, Loader2, Plus, Puzzle, SquareTerminal, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { askShare, askShareFilm, type AskedShare } from '@/lib/community-share';
import { OWN_KINDS, packTitle, useOwnPacks } from '@/lib/own-packs';
import { importIntoSaved, pickFromComputer, savedActions } from '@/lib/saved';
import { api, type Project } from '@/api';
import { FIELD, PublishBusy } from './CommunityShare';
import { studioHost } from '@/lib/host';
import { showPluginsLine } from '@/lib/plugins-window';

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

/* —— choosing what —— */

/** A pack to publish: one of the person's own, or a new one made here from files of this computer. */
function PickPack({ sort, onPicked, onClose }: { /** the Publish menu's sort of assets: only packs of it */ sort?: string | undefined; onPicked: (paths: string[]) => void; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const packs = useOwnPacks().filter((p) => !sort || p.kind === sort);
  const [making, setMaking] = React.useState(false);
  return (
    <Shell kind="pick-pack" title={t('publish.titlePack')} onClose={onClose}>
      {making || !packs.length ? <NewPack sort={sort} onMade={(path) => onPicked([path])} onBack={packs.length ? () => setMaking(false) : null} /> : (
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
function NewPack({ sort, onMade, onBack }: { /** the sort asked for from Publish ▾ 素材: the kind it starts as */ sort?: string | undefined; onMade: (path: string) => void; onBack: (() => void) | null }) {
  const t = useT();
  const [name, setName] = React.useState('');
  const [kind, setKind] = React.useState<string>(() => (sort && (PUBLISHABLE_KINDS as readonly string[]).includes(sort) ? sort : 'media'));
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
        {studioHost?.skills ? (
          <button type="button" onClick={() => { onClose(); studioHost?.skills?.add(); }} data-publish-add-code=""
            className="mt-6 flex w-full items-center gap-3 rounded-[12px] border border-dashed border-[var(--border-strong)] px-4 py-3 text-left transition hover:border-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[var(--bg-field)] text-[var(--text)]"><Plus size={17} aria-hidden /></span>
            <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium text-[var(--text)]">{t('publish.addCode')}</span>
              <span className="block text-[12.5px] leading-[18px] text-[var(--text-muted)]">{t('publish.addCodeNote')}</span></span>
          </button>
        ) : null}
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
        <button type="button" onClick={() => { onClose(); showPluginsLine('studio', `guide:${only === 'plugin' ? 'plugin' : 'skill'}`); }} data-publish-code-guide=""
          className="ml-5 mt-6 inline-flex items-center gap-1.5 text-[13px] text-[var(--text-faint)] hover:text-[var(--text)]">{t('studio.guide')}</button>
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
  const now = asked;
  if ('pick' in now) {
    /* a pack is published on its own page (library/PackPublishPage), picked or made here first */
    if (now.pick === 'pack') return <PickPack sort={now.sort} onPicked={(paths) => { onClose(); askShare(paths); }} onClose={onClose} />;
    /* a film is published on its own page (library/FilmPublishPage) */
    if (now.pick === 'film') return <PickFilm onPicked={(film) => { onClose(); askShareFilm(film); }} onClose={onClose} />;
    return <PickCode ownSkills={ownSkills} only={now.sort} onPicked={onShareSkill} onGithub={onGithub} onClose={onClose} />;
  }
  if ('paths' in now) return null;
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

