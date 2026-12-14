/**
 * A skill on its own, in the Community (library/PluginsPane) in place of its list, laid out as a store's product page:
 * its icon large beside its title, what it is for and who made it, and what to do (Get when it is not here, Try now: a
 * new conversation with the skill named in its message, an update, its switch: on, an agent takes it up whenever it
 * fits); a strip of facts (how many use it, the kind of work, who made it and how far that is vouched for, its version,
 * its scripts); then its preview (or cover), what it does, its profile, how to use it, what it may do on this computer
 * (its scripts; a plugin's leave to change the project and to run, the person's to give), what it is made of (folded,
 * for developers), and at the quiet end reporting it or uninstalling it (an official one) or moving it to the trash
 * (the person's own, a project's); OpenFilm's system skills are only turned off. Back returns to the list. Also here: a
 * skill's words in the language shown, its cover, and the parts a plugin's page (library/PluginsPane) is made of as well.
 */
import React from 'react';
import { AppIcon } from './AppIcon';
import {
  AudioLines, Blocks, Check, Clapperboard, Coins, Copy, FilePen, FileText, Film, Flag, Folder, FolderInput, GitBranch, Github, Globe, ImagePlus, Layers, Monitor, Music, PenLine, PictureInPicture2, Presentation, ShieldCheck, LayoutGrid, MessageSquarePlus, Palette, Power, Puzzle, RefreshCw, Scissors, ScrollText, Shapes, ShieldAlert, SquareTerminal, Tag, Trash2, type LucideIcon, User, Wand2, Wrench,
} from 'lucide-react';
import { SKILL_ICON } from './feature-kinds';
import { useLanguage, useT } from '@/i18n';
import { usePlugins } from '@/lib/plugins';
import { isPlugin } from '@/lib/project-plugins';
import { authorOf, communityOf, makerOf, ownerOf, seenSkills, SourceError, sourcesApi, type SkillEntry, type SkillVersions } from '@/lib/project-sources';
import { categoryOfSkill } from '@/lib/plugin-profile';
import { installError } from '@/lib/install-error';
import { ConfirmDialog } from './ConfirmDialog';
import { Toast, useToast } from './Toast';
import { ProfileStrip } from './library/PluginProfile';
import { DocAgent, DocHighlights, DocLines, DocOff, DocSection, DocSteps, sortDetails } from './library/DocSections';
import { ReadmeSection } from './library/Readme';
import { SettingsSwitch } from './settings/ui';
import { PageButton, WorkTabs } from './library/Store';
import { CommentsSection } from './library/WorkComments';
import { useMyName } from '@/lib/community-profiles';
import { skillEntry, useSocial } from '@/lib/community-social';
import { ReportDialog } from './library/ReportDialog';
import { compactCount, HostList, InstructionsPaper, MediaGallery, PluginPoster, QuietLink, ShareRow, SideBlock, SideRows, SkillTile, WorkButton, WorkCount, WorkMaker, WorkMore, WorkPage, WorkSocial } from './library/WorkPage';
import { MakerMark } from './library/CommunityHome';
import type { ContextMenuEntry } from './ContextMenu';
import { showPluginsLine } from '@/lib/plugins-window';
import { workUrl } from '@/lib/work-links';

/** OpenFilm's own by their order, then the community's as Discover's index lists them (an author's own order is not theirs to set). */
/** `/owner/repo` of a GitHub address, said after its host; nothing for another site. */
function githubRepoOf(source: string): string {
  try {
    const url = new URL(source);
    return url.hostname === 'github.com' ? `/${url.pathname.split('/').filter(Boolean).slice(0, 2).join('/')}` : '';
  } catch { return ''; }
}

export const byOrder = (a: SkillEntry, b: SkillEntry) => {
  const ca = communityOf(a), cb = communityOf(b);
  if (ca !== cb) return ca ? 1 : -1;
  return ca ? 0 : (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name);
};
/** words in the language shown, else its family's, else English, else any */
export const inLanguage = (words: Record<string, string> | undefined, lang: string) =>
  (words ? words[lang] ?? words[lang.split('-')[0]!] ?? words.en ?? Object.values(words)[0] : undefined);

/** A skill as people see it: its title and summary in the language shown, else its name and the agent's description. */
export function useSkillWords() {
  const lang = useLanguage();
  return (skill: SkillEntry) => ({
    title: inLanguage(skill.shown?.title, lang) ?? skill.name,
    summary: inLanguage(skill.shown?.summary, lang) ?? skill.description,
  });
}

/** An official one not installed is in the catalog only; the person's own and a project's are installed already. */
const installedOf = (skill: SkillEntry) => skill.installed !== false;

/* the uid of the person's skill one of a project's own just became (Move to your skills): its page, opened in its
   place, says so once */
let movedHere: string | null = null;

export function SkillPage({ skill, copy, setSkills, projectId, onBack, onTry, onOn, onAuthor, onShow, onSkill, opensReplaced, related }: {
  skill: SkillEntry;
  /** one the person published themselves, not installed from Discover: their own copy of it (lib/project-sources
   *  ownCopyOf), which is what is here; turned off, opened and removed from this page as it is from the Library */
  copy?: SkillEntry | undefined;
  /** the list it is in: each change shown there at once, then read again */
  setSkills: React.Dispatch<React.SetStateAction<SkillEntry[]>>;
  projectId: string | null;
  onBack: () => void;
  /** Try now (none: Studio without the app's chat) */
  onTry?: (skill: SkillEntry) => void;
  /** its maker's name opens their page in the Community (none: their GitHub) */
  onAuthor?: (owner: string) => void;
  /** it was turned on here */
  onOn?: () => void;
  /** a plugin's Open: its workbench shown in the project (none: no project here) */
  onShow?: (() => void) | undefined;
  /** another one's page opened here (the one that takes this one's place) */
  onSkill?: (uid: string) => void;
  /** opened as the one that took the place of a retired one asked for: said at its top */
  opensReplaced?: boolean;
  /** related plugins or skills, at its side's end */
  related?: React.ReactNode;
}) {
  const t = useT();
  const lang = useLanguage();
  const plugins = usePlugins();
  const wordsOf = useSkillWords();
  const words = wordsOf(skill);
  const details = inLanguage(skill.shown?.details, lang);
  const needs = inLanguage(skill.needs, lang);
  /* what is here of it: the person's own copy of one they published, else itself */
  const here = copy ?? skill;
  const installed = installedOf(here);
  const group = skill.core ? 'assetDrawer.skillsSystem' : skill.source === 'official' ? (skill.kind === 'style' ? 'gallery.style' : 'gallery.workflow') : skill.source === 'mine' ? 'gallery.mine' : 'gallery.project';
  const source = skill.repository ?? (skill.origin?.from === 'link' ? skill.origin.address : undefined);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState(false);
  /* one made by someone else that brings scripts: asked before it is installed */
  const consent = useScriptsConsent();
  /* a newer version that brings more (scripts, hosts, a page, a program): asked before it is taken; the one that takes
     a retired one's place, the same before moving to it */
  const [growing, setGrowing] = React.useState(false);
  const [moving, setMoving] = React.useState(false);
  const successor = installedOf(skill) ? skill.replacedBy : undefined;
  const successorEntry = successor ? seenSkills(projectId)?.find((k) => k.uid === successor.uid) : undefined;
  const successorName = successorEntry ? wordsOf(successorEntry).title : successor?.uid ?? '';
  const adds = skill.update?.adds ?? (successor && !successor.installed ? successor.adds : undefined);
  const addsText = adds ? [
    adds.scripts ? t('gallery.addsScripts').replace('{n}', String(adds.scripts)) : null,
    adds.network?.length ? t('gallery.addsNetwork').replace('{hosts}', adds.network.join(', ')) : null,
    adds.page ? t('gallery.addsPage') : null,
    adds.program ? t('gallery.addsProgram') : null,
    adds.element ? t('gallery.addsElement') : null,
  ].filter(Boolean).join(' ') : '';
  const coverInput = React.useRef<HTMLInputElement>(null);

  const patch = (change: (k: SkillEntry) => SkillEntry) => setSkills((list) => list.map((k) => (k.uid === skill.uid ? change(k) : k)));
  const patchHere = (change: (k: SkillEntry) => SkillEntry) => setSkills((list) => list.map((k) => (k.uid === here.uid ? change(k) : k)));
  const reload = () => { void sourcesApi.skills(projectId).then(setSkills); };
  const turn = (on: boolean) => {
    patchHere((k) => { const { off: _was, plugin: _plugin, ...rest } = k; return on ? rest : { ...rest, off: true }; });
    void sourcesApi.setSkillOn(here.uid, on).then(() => { if (on) onOn?.(); }, reload);
  };
  const plugin = isPlugin(skill);
  /* installing downloads it (a few seconds): said while it does, and why when it cannot */
  const [working, setWorking] = React.useState<'installing' | 'updating' | 'replacing' | 'moving' | null>(null);
  /* one of the project's own is in this project alone: moved to the person's skills folder, every project has it
     (lib/project-sources moveSkillToMine), and its page is then that one's, saying so once (`moved`); one of theirs it
     would replace is asked about first (`mineTaken`) */
  const [moved] = React.useState(() => movedHere === skill.uid);
  React.useEffect(() => { if (moved) movedHere = null; }, [moved]);
  const [mineTaken, setMineTaken] = React.useState(false);
  const moveToMine = (replace = false) => {
    if (!projectId) return;
    setMineTaken(false);
    setWorking('moving');
    setError(null);
    void sourcesApi.moveSkillToMine(skill.uid, projectId, replace).then(async (uid) => {
      setSkills(await sourcesApi.skills(projectId));
      movedHere = uid;
      onSkill?.(uid);
    }, (e) => {
      if (e instanceof SourceError && e.code === 'replaces') setMineTaken(true);
      else setError(e instanceof Error ? e.message : String(e));
    }).finally(() => setWorking(null));
  };
  const install = (on: boolean) => {
    if (!on) {
      patch((k) => { const { off: _was, ...rest } = k; return { ...rest, installed: false }; });
      void sourcesApi.setSkillInstalled(skill.uid, false).catch(reload);
      return;
    }
    setWorking('installing');
    setError(null);
    void sourcesApi.setSkillInstalled(skill.uid, true).then(
      () => {
        patch((k) => { const { off: _was, ...rest } = k; return { ...rest, installed: true }; }); reload();
        /* where it now is and what to do with it, said once */
        if (plugin) consent.told(t('assetDrawer.installedEditor').replace('{name}', words.title), onShow ? { label: t('assetDrawer.workbenchOpen'), run: onShow } : undefined);
        else consent.told(t('assetDrawer.installedSkill').replace('{name}', words.title), onTry ? { label: t('gallery.tryNow'), run: () => onTry(skill) } : undefined);
      },
      (e) => setError(installError(e, t)),
    ).finally(() => setWorking(null));
  };
  const update = () => {
    setWorking('updating');
    setError(null);
    void sourcesApi.updateSkill(skill.uid).then(reload, (e) => setError(installError(e, t)))
      .finally(() => setWorking(null));
  };
  /* to the one that takes its place: installed, this one to the trash; the page then shows that one */
  const replace = () => {
    setWorking('replacing');
    setError(null);
    void sourcesApi.replaceSkill(skill.uid).then(reload, (e) => setError(installError(e, t)))
      .finally(() => setWorking(null));
  };
  /* what it takes more said first; another maker's that runs code, asked as installing it would */
  const askReplace = () => {
    if (successor && !successor.installed && successor.adds) { setMoving(true); return; }
    if (successorEntry && !successor?.installed) consent.ask(successorEntry, replace); else replace();
  };
  /* an official one is only uninstalled (it stays in Discover); the person's own or a project's goes to the trash */
  const remove = () => {
    setRemoving(false);
    onBack();
    setSkills((list) => list.filter((k) => k.uid !== here.uid));
    void sourcesApi.removeSkill(here.uid, projectId).finally(reload);
  };
  const changeCover = async (file: File | null) => {
    setBusy(true);
    setError(null);
    try {
      let cover: string | null = null;
      if (file) {
        if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error(t('gallery.coverInvalid'));
        cover = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error(t('gallery.coverInvalid')));
          reader.readAsDataURL(file);
        });
        const image = new Image();
        image.src = cover;
        await image.decode().catch(() => { throw new Error(t('gallery.coverInvalid')); });
      }
      const kept = await sourcesApi.setSkillCover(skill.uid, cover, projectId);
      patch((k) => (k.source === 'mine' ? { ...k, cover: kept ?? undefined } : k));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  /* how many use it (anonymous counts, the community's): a fact of its strip when known */
  const [installs, setInstalls] = React.useState<number | null>(null);
  React.useEffect(() => { let live = true; void sourcesApi.communityStats().then((r) => { if (live) setInstalls(r[skill.uid]?.installs ?? null); }); return () => { live = false; }; }, [skill.uid]);
  const tryOff = here.off || skill.waits || Boolean(skill.revoked);

  const remover = !skill.core && installed ? (here.source === 'official' ? () => install(false) : () => setRemoving(true)) : null;
  /* one the Community lists: liked, saved and talked about there */
  const entry = skill.source === 'official' && !skill.core ? skillEntry(skill.uid) : null;
  /* the person's own plugin or skill, as the Community lists it: theirs to manage, not to like */
  const myName = useMyName();
  const own = Boolean(entry && myName && authorOf(skill).toLowerCase() === myName.toLowerCase());
  const social = useSocial();
  const reportable = ownerOf(skill) !== 'openfilm' && skill.source !== 'mine' && skill.source !== 'project' && !own;
  const [reporting, setReporting] = React.useState(false);
  const [tab, setTab] = React.useState<'about' | 'instructions' | 'versions' | 'comments'>('about');
  React.useEffect(() => { setTab('about'); }, [skill.uid]);
  /* its SKILL.md and its files, readable before it is got: what its agent is told, as it is */
  const [instructions, setInstructions] = React.useState<{ text: string; files: Array<{ path: string; size: number }>; more: number } | null>(null);
  React.useEffect(() => {
    let live = true;
    setInstructions(null);
    void sourcesApi.skillText(skill.uid, projectId).then((r) => { if (live) setInstructions(r); }, () => {});
    return () => { live = false; };
  }, [skill.uid, projectId]);
  const versionsShown = installed && !copy && !skill.core && (skill.source === 'official' || communityOf(skill));

  /* retired, with one in its place: moving to it first, Try now after it */
  const replacing = successor ? (successor.needsOpenFilm && !successor.installed
    ? <WorkButton disabled>{t('gallery.verNeeds').replace('{version}', successor.needsOpenFilm)}</WorkButton>
    : <WorkButton busy={working === 'replacing'} onClick={askReplace} disabled={working !== null}>
      <RefreshCw size={14} strokeWidth={1.9} aria-hidden />{working === 'replacing' ? t('gallery.replacing') : t('gallery.replace')}</WorkButton>) : null;
  /* what to do: Get when it is not here; once here, Try now (a conversation with it named), and its update */
  const main = skill.core ? null : !installed ? (
    <WorkButton busy={working === 'installing'} onClick={() => consent.ask(skill, () => install(true))} disabled={working !== null || skill.elsewhere === true}>
      {working === 'installing' ? t('gallery.installing') : t('gallery.install')}
    </WorkButton>
  ) : plugin && onShow && !here.off ? (
    <WorkButton onClick={onShow}>{t('assetDrawer.workbenchOpen')}</WorkButton>
  ) : onTry ? (
    <WorkButton kind={replacing ? 'secondary' : 'primary'} onClick={() => consent.ask(here, () => onTry(here))} disabled={tryOff} title={here.off ? t('gallery.tryOff') : undefined}>
      <MessageSquarePlus size={15} strokeWidth={1.9} aria-hidden />{t('gallery.tryNow')}
    </WorkButton>
  ) : !skill.waits && !skill.revoked ? (
    <WorkButton kind="secondary" onClick={() => turn(Boolean(here.off))}>{t(here.off ? 'assetDrawer.manageOn' : 'assetDrawer.manageOff')}</WorkButton>
  ) : null;
  const updating = installed && skill.update ? (skill.update.needsOpenFilm
    /* it needs a newer OpenFilm: said where the update would be, nothing to press */
    ? <WorkButton kind="secondary" disabled>{t('gallery.verNeeds').replace('{version}', skill.update.needsOpenFilm)}</WorkButton>
    : <WorkButton kind="secondary" busy={working === 'updating'} onClick={() => (skill.update?.adds ? setGrowing(true) : update())} disabled={working !== null}>
      <RefreshCw size={14} strokeWidth={1.9} aria-hidden />{working === 'updating' ? t('gallery.updating') : t('gallery.update').replace('{version}', skill.update.version)}</WorkButton>) : null;
  /* one of the project's own, let in here: Move to your skills beside its own buttons (one waiting: in its review below) */
  const toMine = skill.source === 'project' && projectId && !skill.waits && !skill.revoked ? (
    <WorkButton kind="secondary" busy={working === 'moving'} onClick={() => moveToMine()} disabled={working !== null} data-move-to-mine="">
      <FolderInput size={14} strokeWidth={1.9} aria-hidden />{t('gallery.projectSkillMove')}</WorkButton>) : null;
  const moreItems: ContextMenuEntry[] = [
    /* on, an agent takes it up whenever it fits; turned off, never, until turned on again */
    ...(installed && onTry && !skill.core && !skill.waits && !skill.revoked ? [{ id: 'turn', label: t(here.off ? 'assetDrawer.manageOn' : 'assetDrawer.manageOff'), icon: <Power size={15} />, onSelect: () => turn(Boolean(here.off)) }] : []),
    ...(own && entry ? [{ id: 'manage', label: t('ownWork.manage'), icon: <LayoutGrid size={15} />, onSelect: () => showPluginsLine('publish', entry) }] : []),
    ...(source ? [{ id: 'source', label: t('gallery.viewSource'), icon: <Github size={15} />, onSelect: () => { window.open(source, '_blank', 'noreferrer'); } }] : []),
    ...(skill.source === 'mine' ? [
      { id: 'cover', label: t(skill.cover ? 'gallery.changeCover' : 'gallery.chooseCover'), icon: <ImagePlus size={15} />, onSelect: () => coverInput.current?.click() },
      ...(skill.cover ? [{ id: 'uncover', label: t('gallery.removeCover'), onSelect: () => { void changeCover(null); } }] : []),
    ] : []),
    ...(reportable ? [{ id: 'rule-report', separator: true as const }, { id: 'report', label: t('report.title'), icon: <Flag size={15} />, onSelect: () => setReporting(true) }] : []),
    ...(remover ? [{ id: 'rule-remove', separator: true as const }, { id: 'remove', label: t(here.source === 'official' ? 'assetDrawer.manageRemove' : 'gallery.remove'), icon: <Trash2 size={15} />, danger: true, onSelect: remover }] : []),
  ];
  const actions = (
    <>
      {replacing}
      {main}
      {updating}
      {toMine}
      {entry ? <WorkSocial entry={entry} /> : null}
      <WorkMore items={moreItems} />
    </>
  );
  /* where it stands here, under the buttons */
  const status = skill.core ? t('work.coreSkill') : !installed ? null
    : here.off ? t('assetDrawer.stateOff') : `${t('assetDrawer.stateInstalled')}${here.version ? ` · v${here.version}` : ''}`;
  const notice = (
    <>
      {here.off ? <p className="text-[13.5px] text-[var(--text-muted)]">{skill.plugin ? t('gallery.skillOffPlugin').replace('{plugin}', inLanguage(plugins.find((p) => p.id === skill.plugin)?.title, lang) ?? skill.plugin) : t('gallery.skillOff')}</p> : null}
      {/* opened for a retired one asked for: this is the one that took its place */}
      {opensReplaced ? <p role="note" data-opens-replaced="" className="text-[13.5px] text-[var(--text-muted)]">{t('gallery.replacedOpened')}</p> : null}
      {/* just moved here from the project it came with; or one a project brings, said to be in that project alone */}
      {moved ? <p role="note" data-moved-to-mine="" className="text-[13.5px] text-[var(--text-muted)]">{t('gallery.movedToMine')}</p> : null}
      {toMine ? <p data-project-only="" className="text-[13.5px] text-[var(--text-muted)]">{t('gallery.projectOnly')}</p> : null}
      {skill.retired && successor ? (
        <div data-replaced-by={successor.uid} className="mt-2 text-[13.5px] leading-relaxed text-[var(--text-muted)]">
          <p className="font-medium text-[var(--text)]">{t('gallery.replacedTitle').replace('{name}', successorName).replace('{version}', successor.version)}</p>
          <p className="mt-1">{t('gallery.replacedNote')}</p>
          {onSkill ? <button type="button" onClick={() => onSkill(successor.uid)} className="mt-1 text-[13.5px] text-[var(--text)] underline underline-offset-2">{t('gallery.replacedView')}</button> : null}
        </div>
      ) : skill.retired ? <p className="mt-2 text-[13.5px] text-[var(--text-muted)]">{t('gallery.retired')}</p> : null}
      {/* a newer version: what changed, in its maker's words */}
      {skill.update?.notes ? <p className="mt-2 text-[13.5px] text-[var(--text-muted)]">{t('gallery.verNotes').replace('{version}', skill.update.version).replace('{notes}', skill.update.notes)}</p> : null}
      {skill.elsewhere && skill.platforms ? <p role="note" className="mt-2 text-[13.5px] text-[var(--warn)]">{t('gallery.onlyOn').replace('{where}', skill.platforms.map((p) => t(`gallery.platform_${p}`)).join(' / '))}</p> : null}
      {error ? <p role="alert" className="mt-2 text-[13.5px] text-[var(--warn)]">{error}</p> : null}
      {/* withdrawn by OpenFilm: said first, with why and where to read more */}
      {skill.revoked ? (
        <section role="alert" className="mt-3 rounded-[12px] border border-[color-mix(in_srgb,var(--err)_45%,transparent)] bg-[color-mix(in_srgb,var(--err)_8%,transparent)] p-4">
          <h3 className="text-[15px] font-semibold text-[var(--text)]">{t('gallery.revokedTitle')}</h3>
          <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-muted)]">
            {t('gallery.revokedNote').replace('{reason}', t(`gallery.revoked_${skill.revoked.reason}`))}{skill.revoked.note ? ` ${skill.revoked.note}` : ''}
          </p>
          {skill.revoked.advisory ? <a href={skill.revoked.advisory} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[14px] text-[var(--text)] underline underline-offset-2">{t('gallery.revokedAdvisory')}</a> : null}
        </section>
      ) : null}
      {/* brought by the project: looked at whole before it is let in (src/skills.mjs projectSkillAllowed) */}
      {skill.waits && projectId ? <ProjectSkillReview skill={skill} projectId={projectId} onAllowed={reload} onMove={() => moveToMine()} moving={working === 'moving'} /> : null}
      <ConfirmDialog open={mineTaken} danger title={t('gallery.moveReplaceTitle').replace('{name}', words.title)}
        description={t('gallery.moveReplaceNote').replace('{name}', words.title)} confirmLabel={t('gallery.moveReplace')}
        onConfirm={() => moveToMine(true)} onCancel={() => setMineTaken(false)} />
    </>
  );
  const hasNotice = Boolean(opensReplaced || moved || toMine || here.off || skill.retired || skill.update?.notes || (skill.elsewhere && skill.platforms) || error || skill.revoked || (skill.waits && projectId));
  /* a plugin that teaches an agent nothing (no SKILL.md, read): no instructions to show, its mark instead */
  const bare = plugin && instructions !== null && !instructions.text;
  /* it large: its preview playing, or its cover; with neither, its instructions as a page (a bare plugin: its mark) */
  const media = (
    <MediaGallery items={[
      ...(skill.preview ? [{ key: 'preview', kind: 'video' as const, src: skill.preview, poster: skill.cover, fit: 'contain' as const }] : []),
      ...(skill.cover && !skill.preview ? [{ key: `cover:${skill.cover.slice(-24)}`, kind: 'image' as const, src: skill.cover }] : []),
      /* a recording of it at work (openfilm.json `showcase.video`), after its preview or cover */
      ...(skill.video ? [{ key: 'video', kind: 'video' as const, src: skill.video.src, ...(skill.video.poster ? { poster: skill.video.poster } : {}), fit: 'contain' as const }] : []),
    ]} fallback={bare ? <PluginPoster mark={<AppIcon src={skill.appIcon} kind="plugin" size={128} />} glow={<AppIcon src={skill.appIcon} kind="plugin" size={128} />} points={[]} />
      : <InstructionsPaper title={words.title} text={instructions?.text ?? null} />} />
  );
  const installsText = installs ? t('assetDrawer.installs').replace('{n}', compactCount(installs, lang)) : null;
  const likes = entry ? social.counts[entry]?.likes ?? 0 : 0;
  /* its maker: who shared it in the Community (one from GitHub another account shared: that account; River, 2026-12-09:
     the repository's account opened nothing, where the one who shared it was wanted), opening their page there; one
     another community index lists from GitHub has no account here, so its maker opens their GitHub */
  const author = skill.source === 'official' && !communityOf(skill) ? 'openfilm' : authorOf(skill);
  const githubMaker = communityOf(skill) && skill.from && /^https:\/\/github\.com\//i.test(source ?? '') ? `https://github.com/${makerOf(skill)}` : null;
  const maker = communityOf(skill) || skill.source === 'official'
    ? <WorkMaker name={author} {...(communityOf(skill) && !skill.by ? { shown: makerOf(skill) } : {})} mark={<MakerMark name={author} size={24} />}
        {...(githubMaker ? { onOpen: () => { window.open(githubMaker, '_blank', 'noreferrer'); } } : onAuthor && communityOf(skill) ? { onOpen: () => onAuthor(author) } : {})} after={<TrustMark skill={skill} />} />
    : <span className="text-[14px] text-[var(--text-muted)]">{t(group)}</span>;
  const sorted = sortDetails(details ?? undefined);
  /* its page as a plugin's: highlights beside what it does, and what to say to the agent (the lines its words have on
     working with the agent said by those instead) */
  const listIn = <T,>(by: Record<string, T[]> | undefined) => (by ? by[lang] ?? by[lang.split('-')[0]!] ?? by.en ?? [] : []);
  const highlights = listIn(skill.highlights);
  const examples = listIn(skill.examples);
  const about = examples.length ? sorted.about.filter((line) => !/智能体|agent|エージェント|에이전트|agente/i.test(line.lead ?? '')) : sorted.about;
  const sayable = installed && !here.off && !skill.waits && !skill.revoked;
  const steps = [...(installed ? [t(!plugin ? 'assetDrawer.howSkill' : skill.tab ? 'assetDrawer.howTab' : 'assetDrawer.howWorkbench')] : []), ...sorted.how];
  const hosts = skill.network?.domains ?? [];
  /* a skill with a README.md is told by it whole, as its repository's page is (River, 2026-12-03: "介绍要和github readme
     一样"); what its openfilm.json says is its page when it has none. A plugin's README follows what it does. */
  const readmeId = `${skill.uid}\n${projectId ?? ''}`;
  const [told, setTold] = React.useState<{ id: string; shown: boolean } | null>(null);
  const byReadme = plugin ? false : told?.id === readmeId ? told.shown : null;
  const readme = (lead: boolean) => (
    <ReadmeSection id={readmeId} title={words.title} {...(lead ? {} : { heading: t('assetDrawer.docReadme') })}
      read={(language) => sourcesApi.skillReadmeIn(skill.uid, language, projectId)} file={(path) => sourcesApi.skillFileUrl(skill.uid, path, projectId)}
      onShown={(shown, id) => setTold({ id, shown })} />
  );

  return (
    <WorkPage data={{ 'data-skill-page': skill.uid }} scrollKey={skill.uid}
      head={{
        name: words.title,
        mark: plugin ? <AppIcon src={skill.appIcon} kind="plugin" size={64} /> : <SkillMark skill={skill} size={64} own />,
        title: words.title,
        facts: [
          { key: 'kind', icon: plugin ? Blocks : SKILL_ICON, text: t(plugin ? 'work.kindPlugin' : 'work.kindSkill') },
          entry && likes ? { key: 'likes', text: <WorkCount kind="likes" value={likes} /> } : null,
          installs ? { key: 'users', text: <WorkCount kind="installs" value={installs} /> } : null,
        ],
        maker, actions, status, notice: hasNotice ? notice : undefined,
      }}
      media={media}
      bar={<>{main}{entry ? <WorkSocial entry={entry} compact /> : null}</>}
      tabs={<WorkTabs tabs={[
        { id: 'about' as const, label: t('work.aboutTab') },
        ...(bare ? [] : [{ id: 'instructions' as const, label: t('work.instructions') }]),
        ...(versionsShown ? [{ id: 'versions' as const, label: t('work.versions') }] : []),
        ...(entry ? [{ id: 'comments' as const, label: t('social.comments'), count: social.counts[entry]?.comments ?? null }] : []),
      ]} at={tab} onAt={setTab} />}
      side={
        <>
          {!skill.core ? (
            <SideBlock title={t('work.mayDo')} data="may-do">
              <SideRows rows={[
                skill.scripts ? { key: 'scripts', icon: SquareTerminal, tone: 'warn' as const, text: t(skill.scripts === 1 ? 'gallery.scriptsOne' : 'gallery.scriptsMany').replace('{n}', String(skill.scripts)) } : null,
                skill.program || skill.inApp ? { key: 'program', icon: SquareTerminal, tone: 'warn' as const, text: t(skill.program ? 'gallery.addsProgram' : 'gallery.addsElement') } : null,
                /* OpenFilm trusts it: installed, it runs from the start */
                skill.trusted ? { key: 'trusted', icon: ShieldCheck, tone: 'ok' as const, text: t('gallery.trusted') } : null,
                skill.surface || skill.page ? { key: 'network', icon: Globe, tone: hosts.length ? 'warn' as const : 'ok' as const, text: hosts.length ? t('work.networkSome').replace('{n}', String(hosts.length)) : t('gallery.networkNone'),
                  ...(hosts.length ? { more: <HostList hosts={hosts} />, note: inLanguage(skill.network?.why, lang) ?? undefined } : {}) } : null,
                skill.filesWritten?.patterns.length ? { key: 'files', icon: FilePen, text: t('work.writesOnly').replace('{n}', String(skill.filesWritten.patterns.length)),
                  more: <HostList hosts={skill.filesWritten.patterns} />, note: inLanguage(skill.filesWritten.why, lang) ?? undefined } : null,
                skill.spend ? { key: 'spend', icon: Coins, tone: 'warn' as const, text: t('work.spends'), note: inLanguage(skill.spend.why, lang) ?? undefined } : null,
                /* nothing of the above: its instructions alone */
                !skill.scripts && !skill.program && !skill.inApp && !((skill.surface || skill.page) && hosts.length) && !skill.spend
                  ? { key: 'plain', icon: ShieldCheck, tone: 'ok' as const, text: t('assetDrawer.factScriptsNone') } : null,
              ]} />
            </SideBlock>
          ) : null}
          <SideBlock title={t('work.details')} data="details">
            <SideRows rows={[
              { key: 'kind', icon: CATEGORY_MARKS[categoryOfSkill(skill)] ?? Wand2, text: t(`assetDrawer.skillCat_${categoryOfSkill(skill)}`), note: t(plugin ? 'work.kindPlugin' : 'work.kindSkill') },
              skill.from ? { key: 'trust', icon: ShieldAlert, text: t('work.unreviewed'), note: hostOf(skill.from) } : null,
              needs ? { key: 'needs', icon: Puzzle, text: <><span className="font-medium">{t('gallery.needs')}</span> {needs}</> } : null,
              skill.version ? { key: 'version', icon: Tag, text: `${t('work.version')} ${skill.version}`, note: skill.update ? t('assetDrawer.factNewer').replace('{version}', skill.update.version) : undefined } : null,
              installsText ? { key: 'installs', icon: User, text: installsText } : null,
              source ? { key: 'source', icon: Github, text: <a href={source} target="_blank" rel="noreferrer">{hostOf(source)}{githubRepoOf(source)}</a> } : null,
            ]} />
          </SideBlock>
          {entry ? <SideBlock title={t('work.share')} data="share"><ShareRow url={workUrl(entry)} title={words.title} /></SideBlock> : null}
          {related ? <SideBlock title={t('work.related')} data="related">{related}</SideBlock> : null}
          {reportable ? <SideBlock data="report"><QuietLink onClick={() => setReporting(true)}><Flag size={13} aria-hidden />{t('report.title')}</QuietLink></SideBlock> : null}
        </>
      }>
      {tab === 'comments' && entry ? <CommentsSection entry={entry} inTab /> : tab === 'versions' && versionsShown ? <VersionsSection skill={skill} onChanged={reload} />
        : tab === 'instructions' ? <InstructionsView read={instructions} />
        : (
          <div className="flex max-w-[760px] flex-col" data-skill-about={byReadme ? 'readme' : ''}>
            {plugin ? null : readme(true)}
            {byReadme === false ? (
              <>
                {words.summary ? <p className="mb-8 text-[16px] leading-[1.7] text-[var(--text)]">{words.summary}</p> : null}
                {/* laid out as every editor's and connector's page: how it measures up, what it does, how to use it */}
                {skill.profile ? <div className="mb-8"><ProfileStrip profile={skill.profile} /></div> : null}
                {about.length || highlights.length || skill.origin ? (
                  <DocSection title={t('assetDrawer.docAbout')}>
                    <Origin skill={skill} />
                    {about.length ? <DocLines lines={about} /> : null}
                    {highlights.length ? <div className={about.length || skill.origin ? 'mt-6' : ''}><DocHighlights items={highlights} /></div> : null}
                  </DocSection>
                ) : null}
                {examples.length ? (
                  <DocSection title={t('assetDrawer.docAgent')} note={t(sayable ? 'assetDrawer.docAgentNote' : 'assetDrawer.docAgentNoteGet')}>
                    <DocAgent examples={examples} put={t('assetDrawer.docPut')} sayable={sayable} />
                  </DocSection>
                ) : null}
                {steps.length ? <DocSection title={t('assetDrawer.connectorHow')}><DocSteps steps={steps} /></DocSection> : null}
              </>
            ) : null}
            {(here.surface || here.program || here.inApp) && installed ? (
              <DocSection title={t('assetDrawer.pluginMay')}>
                {/* a plugin someone made (a skill with a surface): its page reads the project; whether it may change it is the person's to say */}
                {here.surface ? (
                  <div className="rounded-[12px] bg-[var(--bg-field)] px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="min-w-0 flex-1 text-[14px] font-medium text-[var(--text)]">{t('gallery.pluginWrites')}</span>
                      <SettingsSwitch checked={Boolean(here.writes)} label={t('gallery.pluginWrites')}
                        onChange={(on) => { patchHere((k) => { const { writes: _was, ...rest } = k; return on ? { ...rest, writes: true as const } : rest; }); void sourcesApi.setPluginWrites(here.uid, on, projectId).catch(reload); }} />
                    </div>
                    <p className="mt-1 text-[13px] leading-[17px] text-[var(--text-muted)]">{t('gallery.pluginWritesNote')}</p>
                  </div>
                ) : null}
                {/* one that brings a program, or an element put in the app itself: it runs on this computer once the person lets it */}
                {here.program || here.inApp ? (
                  <div className="mt-3 rounded-[12px] bg-[var(--bg-field)] px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="min-w-0 flex-1 text-[14px] font-medium text-[var(--text)]">{t('gallery.pluginRuns')}</span>
                      <SettingsSwitch checked={Boolean(here.runs)} label={t('gallery.pluginRuns')}
                        onChange={(on) => { patchHere((k) => { const { runs: _was, ...rest } = k; return on ? { ...rest, runs: true as const } : rest; }); void sourcesApi.setPluginRuns(here.uid, on, projectId).catch(reload); }} />
                    </div>
                    <p className="mt-1 text-[13px] leading-[17px] text-[var(--text-muted)]">{t(here.trusted ? 'gallery.pluginRunsTrusted' : 'gallery.pluginRunsNote')}</p>
                  </div>
                ) : null}
              </DocSection>
            ) : null}
            {/* a plugin's README.md: the long story, as its repository tells it (what it makes, how, how well) */}
            {plugin ? readme(false) : null}
            {sorted.off && byReadme === false ? <DocOff text={sorted.off} /> : null}
          </div>
        )}
      <input ref={coverInput} type="file" accept="image/png,image/jpeg,image/webp" aria-label={t(skill.cover ? 'gallery.changeCover' : 'gallery.chooseCover')} disabled={busy} hidden
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void changeCover(file); }} />
      {consent.dialog}
      {reporting && entry ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : reporting ? <ReportDialog entry={skillEntry(skill.uid)} onClose={() => setReporting(false)} /> : null}
      <ConfirmDialog open={growing} title={t('gallery.addsTitle').replace('{version}', skill.update?.version ?? '')}
        description={`${addsText} ${t('gallery.addsNote')}`} confirmLabel={t('gallery.addsGo')}
        onCancel={() => setGrowing(false)} onConfirm={() => { setGrowing(false); update(); }} />
      <ConfirmDialog open={moving} title={t('gallery.addsTitle').replace('{version}', successor?.version ?? '')}
        description={`${addsText} ${t('gallery.addsNote')}`} confirmLabel={t('gallery.replace')}
        onCancel={() => setMoving(false)} onConfirm={() => { setMoving(false); if (successorEntry) consent.ask(successorEntry, replace); else replace(); }} />
      <ConfirmDialog open={removing} danger
        title={t('gallery.removeTitle').replace('{name}', words.title)}
        description={t('gallery.removeHint')} confirmLabel={t('gallery.remove')}
        onCancel={() => setRemoving(false)} onConfirm={remove} />
    </WorkPage>
  );
}


/**
 * Its instructions as they are, as Figma shows a skill's: its SKILL.md with its lines numbered (hidden characters and
 * comments lit, as a project's skill is reviewed), then the files it brings, scripts marked.
 */
function InstructionsView({ read }: { read: { text: string; files: Array<{ path: string; size: number }>; more: number } | null }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  if (!read) return <p role="status" className="py-10 text-[13.5px] text-[var(--text-muted)]">{t('gallery.loading')}</p>;
  const lines = read.text ? read.text.replace(/\r\n/g, '\n').split('\n') : [];
  const script = (path: string) => !/\.(md|txt|json|jpe?g|png|webp|gif|svg|mp4|webm|mp3|m4a|wav)$/i.test(path);
  return (
    <div className="flex flex-col gap-8" data-skill-instructions="">
      <div className="overflow-hidden rounded-[14px] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--text)_3%,var(--bg-panel))]">
        <div className="flex h-11 items-center gap-2 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 text-[12.5px] text-[var(--text-muted)]">
          <ScrollText size={14} aria-hidden /><span className="font-mono">SKILL.md</span>
          <span className="text-[var(--text-faint)]">· {t('work.lines').replace('{n}', lines.length.toLocaleString())}</span>
          <button type="button" className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            onClick={() => { void navigator.clipboard.writeText(read.text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {}); }}>
            {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{t(copied ? 'work.copied' : 'work.copy')}
          </button>
        </div>
        {lines.length ? (
          <div className="flex max-h-[640px] overflow-auto font-mono text-[12.5px] leading-[20px]">
            <div aria-hidden className="sticky left-0 shrink-0 select-none bg-[color-mix(in_srgb,var(--text)_3%,var(--bg-panel))] py-3 pl-4 pr-3 text-right text-[var(--text-faint)] tabular-nums">
              {lines.map((_, i) => <div key={i}>{i + 1}</div>)}
            </div>
            <pre className="m-0 min-w-0 flex-1 whitespace-pre py-3 pl-2 pr-6 text-[var(--text)]"><Revealed text={read.text.replace(/\r\n/g, '\n')} /></pre>
          </div>
        ) : <p className="px-4 py-6 text-[13.5px] text-[var(--text-muted)]">{t('gallery.projectSkillNoText')}</p>}
      </div>
      {read.files.length ? (
        <section>
          <h3 className="text-[15px] font-semibold text-[var(--text)]">{t('work.files')}</h3>
          <ul className="mt-3 grid gap-x-8 gap-y-1.5 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
            {read.files.map((f) => (
              <li key={f.path} className="flex min-w-0 items-center gap-2 text-[13px] text-[var(--text-muted)]">
                {script(f.path) ? <SquareTerminal size={14} className="shrink-0 text-[var(--warn)]" aria-label={t('work.script')} /> : <FileText size={14} className="shrink-0" aria-hidden />}
                <span className="min-w-0 truncate font-mono text-[var(--text)]">{f.path}</span>
                <span className="ml-auto shrink-0 tabular-nums text-[var(--text-faint)]">{f.size < 1024 ? `${f.size} B` : `${Math.round(f.size / 1024)} KB`}</span>
              </li>
            ))}
          </ul>
          {read.more ? <p className="mt-2 text-[12.5px] text-[var(--text-faint)]">{t('work.moreFiles').replace('{n}', String(read.more))}</p> : null}
        </section>
      ) : null}
    </div>
  );
}

/* the mark of the kind of work a skill helps with */
const CATEGORY_MARKS: Record<string, LucideIcon> = { tool: Wrench, recipe: Clapperboard, sound: AudioLines, picture: Palette, edit: Scissors, material: Shapes };

/**
 * A skill's mark at the start of its line in a list: one for every skill (as Figma's skills share one), a tile with a
 * scroll of instructions; what tells skills apart is their names and words, not pictures. `skill` is kept for callers.
 */
/** The marks a listed skill may name (openfilm.schema.json `icon`). */
const SKILL_MARKS: Record<string, LucideIcon> = {
  copy: Copy, scissors: Scissors, monitor: Monitor, shapes: Shapes, pip: PictureInPicture2, pen: PenLine, film: Film, music: Music, presentation: Presentation, layers: Layers,
};

/**
 * A skill's mark: in a list, the one every skill has (as Figma's skills share one), since what tells skills apart there
 * is their names and words. `own` is for its own page, where it is drawn as itself: the app icon its folder brings;
 * else a piece of its cover; else the mark its openfilm.json names.
 */
export function SkillMark({ skill, size = 36, own = false }: { skill?: Pick<SkillEntry, 'appIcon' | 'cover' | 'icon'> | undefined; size?: number; own?: boolean }) {
  if (!own) return <SkillTile size={size} />;
  if (skill?.appIcon) return <AppIcon src={skill.appIcon} kind="skill" size={size} />;
  return <SkillTile size={size} picture={skill?.cover} mark={skill?.icon ? SKILL_MARKS[skill.icon] : undefined} />;
}

/** Where one of the person's skills came from, as a short line: GitHub · owner/repo, a folder's name, or made here. */
function Origin({ skill }: { skill: SkillEntry }) {
  const t = useT();
  const o = skill.origin;
  if (!o) return null;
  let icon = <Wand2 size={12} />, text = t('gallery.made');
  if (o.from === 'link') {
    icon = <GitBranch size={12} />;
    try { const u = new URL(o.address); text = `${u.hostname.replace(/^www\./, '').replace(/\.com$/, '').replace(/^github$/, 'GitHub').replace(/^gitlab$/, 'GitLab')} · ${u.pathname.split('/').filter(Boolean).slice(0, 2).join('/')}`; } catch { text = o.address; }
  } else if (o.from === 'folder') {
    icon = <Folder size={12} />;
    text = `${t('gallery.fromFolder')} · ${o.address.split(/[\\/]/).filter(Boolean).pop() ?? o.address}`;
  }
  return (
    <>
      <div title={o.from === 'made' ? undefined : o.address} className="mt-2 flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--text-faint)]">{icon}<span className="truncate">{text}</span></div>
      {/* added from an address, not from Discover: OpenFilm has not looked at it */}
      {o.from === 'link' ? <p className="mt-1 text-[13px] leading-[17px] text-[var(--text-muted)]">{t('gallery.unlisted')}</p> : null}
    </>
  );
}

/* characters a reader cannot see, which can hide words from them and not from an agent: zero-width ones, direction
   marks and overrides, the soft hyphen, the word joiner family, the byte-order mark */
const HIDDEN = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
/* what Markdown shows nobody: an HTML comment */
const COMMENT = /<!--[\s\S]*?-->/g;

/** A skill's text as it is, with what a reader would not see marked: each hidden character named, each comment lit. */
function Revealed({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0, n = 0;
  const marks = [...text.matchAll(new RegExp(`${COMMENT.source}|${HIDDEN.source}`, 'g'))];
  for (const m of marks) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    const hidden = m[0].length === 1 && HIDDEN.test(m[0]);
    HIDDEN.lastIndex = 0;
    parts.push(hidden
      ? <mark key={n++} className="rounded-[3px] bg-[var(--warn)] px-0.5 text-[11px] text-black">U+{m[0].codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')}</mark>
      : <mark key={n++} className="rounded-[3px] bg-[color-mix(in_srgb,var(--warn)_30%,transparent)] text-[var(--text)]">{m[0]}</mark>);
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

/**
 * A skill a project brings, before it is let in: said plainly what letting it in means, its SKILL.md whole with hidden
 * characters and comments marked, its files with scripts marked, and a button that allows it in this project as it is;
 * beside it, one that moves it to the person's skills (`onMove`), where every project has it and a change to it is not
 * asked about again.
 */
function ProjectSkillReview({ skill, projectId, onAllowed, onMove, moving = false }: { skill: SkillEntry; projectId: string; onAllowed: () => void; onMove?: () => void; moving?: boolean }) {
  const t = useT();
  const [read, setRead] = React.useState<{ text: string; files: Array<{ path: string; size: number }>; more: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { let live = true; void sourcesApi.skillText(skill.uid, projectId).then((r) => { if (live) setRead(r); }, () => {}); return () => { live = false; }; }, [skill.uid, projectId]);
  const hidden = read ? [...read.text.matchAll(new RegExp(`${COMMENT.source}|${HIDDEN.source}`, 'g'))].length : 0;
  const script = (path: string) => !/\.(md|txt|json|jpe?g|png|webp|gif|svg|mp4|webm|mp3|m4a|wav)$/i.test(path);
  const allow = () => {
    setBusy(true);
    void sourcesApi.allowProjectSkill(skill.uid, projectId, true).then(onAllowed, () => {}).finally(() => setBusy(false));
  };
  return (
    <section className="mt-5 rounded-[12px] border border-[color-mix(in_srgb,var(--warn)_45%,transparent)] bg-[color-mix(in_srgb,var(--warn)_7%,transparent)] p-4">
      <h3 className="text-[15px] font-semibold text-[var(--text)]">{t('gallery.projectSkillTitle')}</h3>
      <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-muted)]">{t('gallery.projectSkillNote')}</p>
      {hidden ? <p role="alert" className="mt-2 text-[14px] font-medium text-[var(--warn)]">{t('gallery.projectSkillHidden').replace('{n}', String(hidden))}</p> : null}
      <pre className="mt-3 max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-[var(--bg-field)] p-3 font-mono text-[12.5px] leading-[19px] text-[var(--text)]">
        {read ? <Revealed text={read.text || t('gallery.projectSkillNoText')} /> : '…'}
      </pre>
      {read?.files.length ? (
        <div className="mt-3">
          <div className="mb-1 text-[13px] text-[var(--text-faint)]">{t('gallery.projectSkillFiles')}</div>
          <ul className="flex flex-col gap-0.5 font-mono text-[12.5px] text-[var(--text-muted)]">
            {read.files.map((f) => (
              <li key={f.path} className="flex items-center gap-2">
                <span className="min-w-0 truncate">{f.path}</span>
                {script(f.path) ? <span className="shrink-0 rounded-[4px] bg-[color-mix(in_srgb,var(--warn)_25%,transparent)] px-1 font-sans text-[11px] text-[var(--text)]">{t('gallery.projectSkillScript')}</span> : null}
                <span className="ml-auto shrink-0 text-[var(--text-faint)]">{f.size < 1024 ? `${f.size} B` : `${Math.round(f.size / 1024)} KB`}</span>
              </li>
            ))}
            {read.more ? <li className="text-[var(--text-faint)]">+{read.more}</li> : null}
          </ul>
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || moving || !read} onClick={allow}
          className="flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-4 text-[14.5px] font-medium text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)] disabled:opacity-50">
          {t('gallery.projectSkillAllow')}
        </button>
        {onMove ? (
          <WorkButton kind="secondary" busy={moving} disabled={busy || !read} onClick={onMove} data-move-to-mine="">
            <FolderInput size={14} strokeWidth={1.9} aria-hidden />{t('gallery.projectSkillMove')}
          </WorkButton>
        ) : null}
      </div>
      {onMove ? <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-faint)]">{t('gallery.projectSkillMoveHint')}</p> : null}
    </section>
  );
}

/**
 * Before one made by someone other than OpenFilm, that brings scripts, is installed: said plainly that its scripts run
 * on this computer with the agent's access, by whom it is made, and asked. `ask(skill, go)` runs `go` at once when there
 * is nothing to ask; `dialog` is put in the page.
 */
export function useScriptsConsent() {
  const t = useT();
  const [asking, setAsking] = React.useState<{ skill: SkillEntry; go: () => void } | null>(null);
  const toast = useToast();
  /* anything another community index lists (not reviewed by OpenFilm) asks always; else someone else's that runs code
     (scripts, a program), reaches the network or spends */
  const ask = (skill: SkillEntry, go: () => void) => {
    /* (asked before it is installed: one of Discover's says it has a page, `page`, its address `surface` once installed) */
    const reaches = Boolean((skill.surface || skill.page) && skill.network?.domains?.length);
    if (skill.from || (ownerOf(skill) !== 'openfilm' && (skill.scripts > 0 || skill.program || reaches || skill.spend))) setAsking({ skill, go }); else go();
  };
  const unofficial = asking?.skill.from;
  const hosts = asking?.skill.surface || asking?.skill.page ? asking.skill.network?.domains ?? [] : [];
  const scriptsNote = [
    asking && asking.skill.scripts > 0 ? t('gallery.scriptsConsentNote').replace('{n}', String(asking.skill.scripts)) : '',
    asking?.skill.program ? t('gallery.addsProgram') : '',
    hosts.length ? t('gallery.addsNetwork').replace('{hosts}', hosts.join(', ')) : '',
    asking?.skill.spend ? t('work.spends') : '',
  ].filter(Boolean).join(' ');
  const dialog = (
    <ConfirmDialog open={asking != null}
      title={t(unofficial ? 'gallery.unofficialTitle' : 'gallery.scriptsConsentTitle').replace('{maker}', asking ? makerOf(asking.skill) : '')}
      description={unofficial ? `${t('gallery.unofficialNote').replace('{host}', hostOf(unofficial))}${scriptsNote ? ` ${scriptsNote}` : ''}` : scriptsNote}
      confirmLabel={t('gallery.scriptsConsentGo')}
      onCancel={() => setAsking(null)} onConfirm={() => { const go = asking?.go; setAsking(null); go?.(); }} />
  );
  /* `told`: a notice at the window's foot (installed: where it now is, with the way to it) */
  return { ask, dialog: <>{dialog}<Toast toast={toast.current} /></>, told: toast.show };
}

/** Where an index is, as a person reads it: its host, or the file's name. */
export const hostOf = (address: string) => { try { return new URL(address).host; } catch { return address.split('/').pop() ?? address; } };

/**
 * How far a community item is vouched for, as a small mark: OpenFilm's own; listed by OpenFilm's community (reviewed: its
 * checks and AI review read every version); or listed by another index the person added (not reviewed). None for the
 * person's own or a project's.
 */
export function TrustMark({ skill }: { skill: SkillEntry }) {
  const t = useT();
  if (!skill.from || skill.source !== 'official' || skill.core) return null;
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] px-2 text-[11.5px] font-medium text-[var(--warn)]">
      {t('gallery.trustUnreviewed')} · {hostOf(skill.from)}
    </span>
  );
}

/**
 * An installed one's versions (GET /api/skills/:uid/versions): whether it updates by itself (on unless turned off; held
 * at a version gone back to, said, with the way to updating again), then each version the Community keeps, the newest
 * first: its number, when, what changed; the one here said; any other put back with a press (unless it needs a newer
 * OpenFilm, said instead).
 */
function VersionsSection({ skill, onChanged }: { skill: SkillEntry; onChanged: () => void }) {
  const t = useT();
  const lang = useLanguage();
  const [read, setRead] = React.useState<SkillVersions | null | 'failed'>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(() => { void sourcesApi.skillVersions(skill.uid).then(setRead, () => setRead('failed')); }, [skill.uid]);
  React.useEffect(() => { load(); }, [load, skill.version]);
  const act = (key: string, run: () => Promise<void>) => {
    setBusy(key); setError(null);
    void run().then(() => { load(); onChanged(); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(null));
  };
  const when = (at: string) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(lang, { year: 'numeric', month: 'short', day: 'numeric' }); };
  return (
    <DocSection title={t('gallery.verTitle')}>
      {read === null ? <p className="text-[13.5px] text-[var(--text-faint)]">…</p>
        : read === 'failed' ? <p className="text-[13.5px] text-[var(--text-muted)]">{t('gallery.verUnavailable')}</p> : (
        <div data-skill-versions="">
          <div className="rounded-[12px] bg-[var(--bg-field)] px-4 py-3">
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1 text-[14px] font-medium text-[var(--text)]">{t('gallery.verAuto')}</span>
              <SettingsSwitch checked={read.auto && !read.pinned} label={t('gallery.verAuto')} disabled={busy !== null}
                onChange={(on) => act('auto', () => sourcesApi.setAutoUpdate(skill.uid, on))} />
            </div>
            <p className="mt-1 text-[13px] leading-[17px] text-[var(--text-muted)]">
              {read.pinned ? <>{t('gallery.verPinned').replace('{version}', read.pinned)}{' '}
                <button type="button" data-skill-resume="" disabled={busy !== null} onClick={() => act('auto', () => sourcesApi.setAutoUpdate(skill.uid, true))}
                  className="text-[var(--text)] underline underline-offset-2 disabled:opacity-50">{t('gallery.verResume')}</button></>
                : t(read.auto ? 'gallery.verAutoOn' : 'gallery.verAutoOff')}
            </p>
          </div>
          {/* none kept by the Community yet: the one here, as the only one */}
          {(read.versions.length ? read.versions : read.installed ? [{ version: read.installed, at: '', here: true, meets: true } as SkillVersions['versions'][number]] : []).length ? (
            <ul className="m-0 mt-3 flex list-none flex-col p-0">
              {(read.versions.length ? read.versions : [{ version: read.installed!, at: '', here: true, meets: true } as SkillVersions['versions'][number]]).map((v) => {
                const current = v.version === read.installed;
                return (
                  <li key={v.version} data-skill-version={v.version} className="flex items-start gap-3 border-b border-[var(--border)] py-3 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-medium tabular-nums text-[var(--text)]">v{v.version}</span>
                        {current ? <span className="rounded-full bg-[var(--bg-pressed)] px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--text-muted)]">{t('gallery.verCurrent')}</span> : null}
                        <span className="text-[12.5px] text-[var(--text-faint)]">{when(v.at)}</span>
                      </div>
                      {v.notes ? <p className="mt-1 whitespace-pre-line text-[13.5px] leading-[19px] text-[var(--text-muted)]">{v.notes}</p> : null}
                    </div>
                    {current ? null : v.meets ? (
                      <PageButton busy={busy === v.version} disabled={busy !== null} onClick={() => act(v.version, () => sourcesApi.rollbackSkill(skill.uid, v.version))}>{t('gallery.verInstall')}</PageButton>
                    ) : <span className="shrink-0 pt-1 text-[12.5px] text-[var(--text-faint)]">{t('gallery.verNeeds').replace('{version}', v.minOpenFilm ?? '')}</span>}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {error ? <p role="alert" className="mt-2 text-[13px] text-[var(--warn)]">{error}</p> : null}
        </div>
      )}
    </DocSection>
  );
}
