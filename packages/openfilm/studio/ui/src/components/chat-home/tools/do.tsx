/**
 * What is done with a tool (use-tools.ts), the same in the small card and in the window of all of them. Wherever it
 * stands there are two things: it is installed (`install`, a connector's sign-in with it), and once it is, it is used.
 * Among one's own it is turned off and on (`turn`), updated, and uninstalled (`leave`). Whatever takes a moment is shown
 * on the tool itself while it does. One that is off is on again once it is used, and one whose sign-in ran out is signed
 * in to first.
 */
import { withAccount } from '@/lib/sign-in-gate';
import * as React from 'react';
import { Copy, FileText, Flag, FolderInput, FolderOpen, History, ImagePlus, MessagesSquare, Pencil, Plug, RefreshCw, SquarePen, Trash2, Upload, AudioLines, WandSparkles } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { ThingId } from '@/lib/home-page';
import { standAs, starOf, usedTool, type ToolKind } from '@/lib/home-tools';
import { studioHost } from '@/lib/host';
import { installError } from '@/lib/install-error';
import { toggleFavorite } from '@/lib/library';
import type { LibraryVoice } from '@/lib/library-voices';
import { isPrivateVoice, previewPrivateVoice, refreshPrivateVoice, removePrivateVoice, renamePrivateVoice, type PrivateVoice } from '@/lib/private-voices';
import { removePlugin, setPluginOn } from '@/lib/plugins';
import { connectorIdOf } from '@/lib/project-plugins';
import { SKILLS_CHANGED, forgetSeenSkills, sourcesApi, type SkillEntry } from '@/lib/project-sources';
import { workUrl } from '@/lib/work-links';
import { ConfirmDialog } from '../../ConfirmDialog';
import type { ContextMenuEntry } from '../../ContextMenu';
import { connectConnector } from '../../library/ConnectorPanel';
import { connectorFailure, connectorWebsite } from '../../library/ConnectorFailure';
import { PairPicker } from '../../library/PairPicker';
import { ReportDialog } from '../../library/ReportDialog';
import { fillIn } from '../../library-page/words';
import { useScriptsConsent } from '../../scripts-consent';
import type { ToastAction } from '../../Toast';
import type { Hearing } from '../hearing';
import { madeBy, type Thing } from '../things';
import { connects, got, turnedOn } from '../use-thing';
import type { Tools } from './use-tools';
import css from './bits.module.css';

export type Going = 'installing' | 'updating' | 'connecting' | 'leaving';
export interface Act { words: string; what: 'use' | 'install' | 'record' | 'refresh' | 'wait'; run?: () => void }
export interface Tag { words: string; tone?: 'warn' | 'bad' }
/** Its page in the window; `at`: the part of it. */
export type SkillPart = 'comments' | 'versions' | 'text';

/** One more of one's own: brought in from where it is, made by OpenFilm, a voice made of a recording, or a recording as it is. */
export type Making = { what: 'bring' | 'create'; kind: 'skills' | 'connectors' } | { what: 'clone' | 'record' };

export interface Doing {
  act: (thing: Thing) => Act;
  tag: (thing: Thing) => Tag | null;
  going: (thing: Thing) => Going | undefined;
  use: (thing: Thing, words?: string) => void;
  /** a voice of the library's put among one's own, or taken from them */
  keep: (voice: Thing) => void;
  /** a newer version is there to be got */
  newer: (thing: Thing) => NonNullable<SkillEntry['update']> | null;
  update: (thing: Thing) => void;
  cancel: (thing: Thing) => void;
  /** one installed, on or off */
  turn: (thing: Thing, on: boolean) => void;
  /** uninstalled; one that was made here is deleted, which is asked about */
  leave: (thing: Thing) => void;
  more: (thing: Thing) => ContextMenuEntry[];
  see: (thing: Thing, at?: SkillPart) => void;
  publish: (kind: ToolKind, thing?: Thing) => void;
  /** the page where one of one's own is brought in, made or recorded */
  make: (how: Making) => void;
  /** the ways to have one more skill or connector, for a menu; a voice has its own, in sight at the head of the voices */
  adds: (at: Exclude<ToolKind, 'voices'>) => ContextMenuEntry[];
  /** two voices that read a dialogue together, `first` one of them */
  pair: (first?: LibraryVoice) => void;
  dialogs: React.ReactNode;
}

type Asking = { what: 'grow' | 'remove' | 'rename' | 'say' | 'report'; thing: Thing } | { what: 'pair'; first?: LibraryVoice | undefined };
export const skillOf = (thing: Thing): SkillEntry | undefined => (thing.kind === 'skill' ? thing.skill : thing.kind === 'connector' && thing.plugin.skill ? thing.skill : undefined);
const changed = () => { forgetSeenSkills(); window.dispatchEvent(new Event(SKILLS_CHANGED)); };
const why = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

export function useDoing({ tools, hearing, onUse, onWrite, onSee, onPublish, onMake, toast }: {
  tools: Tools; hearing: Hearing;
  /** into what is being written, with `words` for it */
  onUse: (thing: Thing, words?: string) => void;
  /** words in place of what is written, for the person to finish */
  onWrite: (words: string) => void;
  onSee: (thing: Thing, at?: SkillPart) => void;
  onPublish: (kind: ToolKind, thing?: Thing) => void;
  onMake: (how: Making) => void;
  toast: { show: (words: string, action?: ToastAction) => void; showError: (words: string) => void };
}): Doing {
  const t = useT();
  const language = useLanguage();
  const consent = useScriptsConsent();
  const [going, setGoing] = React.useState<ReadonlyMap<ThingId, Going>>(new Map());
  const [asking, setAsking] = React.useState<Asking | null>(null);
  const cover = React.useRef<HTMLInputElement>(null), covered = React.useRef<Thing | null>(null);
  const said = (words: string, thing: Thing) => fillIn(t(`homeTools.${words}`), { name: thing.name });
  const work = (thing: Thing, how: Going, run: () => Promise<unknown>, failed: (error: unknown) => string = why) => {
    if (going.has(thing.id)) return;
    setGoing((now) => new Map(now).set(thing.id, how));
    void run().catch((error: unknown) => toast.showError(failed(error))).finally(() => setGoing((now) => { const next = new Map(now); next.delete(thing.id); return next; }));
  };

  /* a key asked for on its own card, or a sign-in given up, is nothing gone wrong */
  const signIn = async (thing: Thing, id: string | null): Promise<boolean> => {
    if (!id || !connects(thing)) return true;
    const result = await connectConnector(id);
    if (result && !result.ok && !result.needsKey && !result.cancelled) {
      if (!result.unavailableStatus) throw new Error(result.error);
      const message = connectorFailure(t, thing.name, result);
      const website = connectorWebsite(id, result, t, language);
      if (website) toast.show(message, website);
      else toast.showError(message);
    }
    return Boolean(result?.ok);
  };
  /* on, off: a skill's by its own record, a connector's by its plugin, one of OpenFilm's own here */
  const setOn = async (thing: Thing, on: boolean): Promise<void> => {
    const skill = skillOf(thing);
    if (thing.kind === 'scene') standAs(thing.id, on ? 'on' : 'off');
    else if (skill) { await sourcesApi.setSkillOn(skill.uid, on); changed(); }
    else if (thing.kind === 'connector') await setPluginOn(thing.plugin.id, on);
  };
  const use = (thing: Thing, words?: string) => {
    const go = () => { usedTool(thing.id); onUse(thing, words); };
    if (tools.signedOut(thing)) work(thing, 'connecting', async () => { if (await signIn(thing, await turnedOn(thing))) go(); });
    else if (thing.kind !== 'voice' && !tools.on(thing)) void setOn(thing, true).then(go, (error: unknown) => toast.showError(why(error)));
    else go();
  };
  const install = (thing: Thing) => {
    const skill = skillOf(thing), done = () => { usedTool(thing.id); toast.show(said('installed', thing)); };
    if (thing.kind === 'scene') { standAs(thing.id, 'on'); done(); return; }
    const go = () => (thing.kind === 'connector'
      ? work(thing, connects(thing) ? 'connecting' : 'installing', async () => { if (await signIn(thing, await turnedOn(thing))) done(); }, (error) => (skill?.installed === false ? installError(error, t) : why(error)))
      : work(thing, 'installing', async () => { await got(skill); done(); }, (error) => installError(error, t)));
    if (skill?.installed === false) consent.ask(skill, go); else go();
  };
  const update = (thing: Thing) => work(thing, 'updating', async () => { await sourcesApi.updateSkill(skillOf(thing)!.uid); toast.show(said('updated', thing)); }, (error) => installError(error, t));
  const turn = (thing: Thing, on: boolean) => { void setOn(thing, on).catch((error: unknown) => toast.showError(why(error))); };
  const uninstall = (thing: Thing) => {
    const skill = skillOf(thing), gone = () => toast.show(said('uninstalled', thing), connects(thing) ? undefined : { label: t('homePage.undo'), run: () => install(thing) });
    if (thing.kind === 'scene') {
      standAs(thing.id, 'gone');
      gone();
      /* the skill it works by goes with it, and is there again once it is used */
      if (thing.skill?.source === 'official' && thing.skill.installed) void sourcesApi.setSkillInstalled(thing.skill.uid, false).then(changed, () => {});
      return;
    }
    work(thing, 'leaving', async () => {
      if (thing.kind === 'connector' && connects(thing)) await studioHost?.connectors?.disconnect(connectorIdOf(thing.plugin));
      if (skill) { await sourcesApi.setSkillInstalled(skill.uid, false); changed(); }
      else if (thing.kind === 'connector') await removePlugin(thing.plugin.id);
      gone();
    });
  };
  const ownVoice = (thing: Thing): PrivateVoice | undefined => { const voice = tools.voiceOf(thing); return voice && isPrivateVoice(voice) ? voice : undefined; };
  /* what goes for good, or cannot be got again from anywhere, is asked about */
  const leave = (thing: Thing) => { if (madeBy(thing) === 'mine') setAsking({ what: 'remove', thing }); else uninstall(thing); };
  const removed = (thing: Thing) => work(thing, 'leaving', async () => {
    const voice = ownVoice(thing), skill = skillOf(thing);
    if (voice) { if (hearing.now?.id === thing.id) hearing.hear(thing); await removePrivateVoice(voice.uid); return; }
    if (thing.kind === 'connector' && connects(thing)) await studioHost?.connectors?.disconnect(connectorIdOf(thing.plugin)).catch(() => {});
    if (skill) { await sourcesApi.removeSkill(skill.uid, null); changed(); }
  });
  const refresh = (voice: PrivateVoice) => { void refreshPrivateVoice(voice.uid).catch((error: unknown) => toast.showError(why(error))); };

  const act = (thing: Thing): Act => {
    const busy = going.get(thing.id);
    if (busy) return { words: t(`homeTools.${busy}`), what: 'wait' };
    const voice = ownVoice(thing);
    if (voice && voice.status !== 'ready') {
      if (voice.status === 'creating' || voice.status === 'training') return { words: t('homeTools.making'), what: 'wait' };
      if (voice.status === 'failed') return { words: t('homeTools.recordAgain'), what: 'record', run: () => onMake({ what: 'clone' }) };
      return { words: t('homeTools.refresh'), what: 'refresh', run: () => refresh(voice) };
    }
    const state = tools.stateOf(thing);
    const local = state?.local || state?.here;
    if (state?.signingIn) return { words: t(local || state.key || state.open ? 'homeTools.connecting' : 'homeTools.signingIn'), what: 'wait' };
    if (thing.kind !== 'voice' && !tools.mine(thing)) return { words: t(local ? 'assetDrawer.connectorConnect' : 'homeTools.install'), what: 'install', run: () => install(thing) };
    return { words: t('homePage.use'), what: 'use', run: () => use(thing) };
  };
  const newer = (thing: Thing) => { const skill = skillOf(thing); return skill && skill.installed !== false && skill.update ? skill.update : null; };
  const tag = (thing: Thing): Tag | null => {
    const voice = ownVoice(thing);
    if (voice) return voice.status === 'ready' ? null : voice.status === 'creating' || voice.status === 'training' ? { words: t('homeTools.making') } : { words: t(voice.status === 'failed' ? 'homeTools.notMade' : `myVoices.status.${voice.status}`), tone: 'bad' };
    if (thing.kind === 'connector') {
      const state = tools.stateOf(thing);
      if (state?.expired) return { words: t('homeTools.expired'), tone: 'warn' };
    }
    if (tools.mine(thing) && !tools.on(thing)) return { words: t('homeTools.isOff') };
    return newer(thing) ? { words: t('homeTools.isNewer') } : null;
  };
  const canPair = (voice: LibraryVoice | undefined): voice is LibraryVoice => Boolean(voice && !voice.pair && voice.dialogue !== false && voice.provider === 'doubao' && tools.access.doubao);
  const copy = (address: string) => { void navigator.clipboard.writeText(address).then(() => toast.show(t('work.linkCopied')), () => {}); };
  const line = (id: string): ContextMenuEntry => ({ id, separator: true });
  const item = (id: string, words: string, Drawn: typeof Copy, onSelect: () => void, more: { danger?: boolean } = {}): ContextMenuEntry => ({ id, label: words, icon: <Drawn size={15} strokeWidth={1.7} />, onSelect, ...more });
  const publish = (kind: ToolKind, thing?: Thing) => withAccount('publish', () => onPublish(kind, thing));
  const more = (thing: Thing): ContextMenuEntry[] => {
    const voice = tools.voiceOf(thing), mine = ownVoice(thing), skill = skillOf(thing), who = madeBy(thing), out: ContextMenuEntry[] = [];
    if (voice) {
      const ready = !mine || mine.status === 'ready';
      if (mine && ready) out.push(item('say', t('homeTools.saySomething'), AudioLines, () => setAsking({ what: 'say', thing })), item('rename', t('homeTools.rename'), Pencil, () => setAsking({ what: 'rename', thing })));
      if (canPair(voice)) out.push(item('pair', t('homeTools.pairWith'), MessagesSquare, () => setAsking({ what: 'pair', first: voice })));
      if (mine && !ready) out.push(item('refresh', t('homeTools.refresh'), RefreshCw, () => refresh(mine)));
      if (mine) out.push(line('line-remove'), item('remove', t('homeTools.remove'), Trash2, () => leave(thing), { danger: true }));
      return out;
    }
    const update1 = newer(thing), here = !skill || skill.installed !== false;
    if (update1 && !update1.needsOpenFilm) out.push(item('update', fillIn(t('homeTools.updateTo'), { version: update1.version }), RefreshCw, () => (update1.adds ? setAsking({ what: 'grow', thing }) : update(thing))));
    if (thing.kind === 'skill' && who === 'mine') out.push(item('change', t('homeTools.letChange'), SquarePen, () => onWrite(fillIn(t('homeTools.sayChange'), { name: thing.name }))), item('cover', t('gallery.changeCover'), ImagePlus, () => { covered.current = thing; cover.current?.click(); }));
    if (who === 'mine' && skill) out.push(item('publish', t(thing.kind === 'skill' ? 'homeTools.publishSkill' : 'homeTools.publishConnector'), Upload, () => publish(thing.kind === 'skill' ? 'skills' : 'connectors', thing)));
    if (thing.kind === 'skill') out.push(item('text', t('homeTools.readText'), FileText, () => onSee(thing, 'text')));
    if (who === 'community' && here) out.push(item('versions', t('gallery.verTitle'), History, () => onSee(thing, 'versions')));
    if (who !== 'mine' && skill) out.push(item('link', t('work.copyLink'), Copy, () => copy(workUrl(`skill:${skill.uid.toLowerCase()}`))));
    if (thing.kind === 'skill' && skill?.origin && skill.origin.from !== 'made' && who === 'mine') { const { from, address } = skill.origin; if (from === 'link') out.push(item('source', t('gallery.viewSource'), FolderOpen, () => window.open(address, '_blank', 'noreferrer'))); }
    if (who === 'community' && skill) out.push(line('line-report'), item('report', t('report.title'), Flag, () => setAsking({ what: 'report', thing })));
    if (who === 'mine') { if (out.length) out.push(line('line-leave')); out.push(item('leave', t('homeTools.remove'), Trash2, () => leave(thing), { danger: true })); }
    return out;
  };

  const adds: Doing['adds'] = (at) => [
    at === 'skills' ? item('bring-skills', t('homeTools.bringSkill'), FolderInput, () => onMake({ what: 'bring', kind: at })) : item('bring-connectors', t('homeTools.bringConnector'), Plug, () => onMake({ what: 'bring', kind: at })),
    item('create', t('homeTools.createWith'), WandSparkles, () => onMake({ what: 'create', kind: at })),
    line('line-publish'), item('publish', t('homeTools.toCommunity'), Upload, () => publish(at)),
  ];

  const changeCover = async (file: File) => {
    const thing = covered.current, skill = thing && skillOf(thing);
    if (!skill) return;
    if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { toast.showError(t('gallery.coverInvalid')); return; }
    await sourcesApi.setSkillCover(skill.uid, await dataUrlOf(file), null).then(changed, (error: unknown) => toast.showError(why(error)));
  };
  const close = () => setAsking(null);
  const about = asking && 'thing' in asking ? asking.thing : undefined, grows = about && asking?.what === 'grow' ? skillOf(about)?.update : undefined;
  const pairs = [...(tools.library?.voices ?? []), ...(tools.library?.legacy ?? [])].filter(canPair);
  const paired = asking?.what === 'pair' && asking.first ? [asking.first, ...pairs.filter((voice) => voice.id !== asking.first!.id)] : pairs;
  const dialogs = <>
    {consent.dialog}
    <input ref={cover} type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('gallery.changeCover')} hidden onChange={({ target }) => { const file = target.files?.[0]; target.value = ''; if (file) void changeCover(file); }} />
    <ConfirmDialog open={Boolean(grows)} title={fillIn(t('gallery.addsTitle'), { version: grows?.version ?? '' })} confirmLabel={t('gallery.addsGo')}
      description={[grows?.adds?.scripts ? fillIn(t('gallery.addsScripts'), { n: String(grows.adds.scripts) }) : '', grows?.adds?.network?.length ? fillIn(t('gallery.addsNetwork'), { hosts: grows.adds.network.join(', ') }) : '', grows?.adds?.page ? t('gallery.addsPage') : '', grows?.adds?.program ? t('gallery.addsProgram') : '', grows?.adds?.element ? t('gallery.addsElement') : '', t('gallery.addsNote')].filter(Boolean).join(' ')}
      onCancel={close} onConfirm={() => { close(); if (about) update(about); }} />
    <ConfirmDialog open={asking?.what === 'remove'} danger title={fillIn(t('homeTools.removeTitle'), { name: about?.name ?? '' })} confirmLabel={t('homeTools.remove')}
      description={t(about?.kind === 'voice' ? 'myVoices.removeNote' : about?.kind === 'connector' ? 'homeTools.removeConnector' : 'gallery.removeHint')} onCancel={close} onConfirm={() => { close(); if (about) removed(about); }} />
    {asking?.what === 'rename' && about ? <Rename name={about.name} onClose={close} onName={(name) => { const voice = ownVoice(about); close(); if (voice) void renamePrivateVoice(voice.uid, name).catch((error: unknown) => toast.showError(why(error))); }} /> : null}
    {asking?.what === 'say' && about ? <Say thing={about} voice={ownVoice(about)!} onClose={close} /> : null}
    {asking?.what === 'report' && about ? <ReportDialog entry={`skill:${skillOf(about)!.uid.toLowerCase()}`} onClose={close} /> : null}
    {asking?.what === 'pair' ? <PairPicker voices={paired} languageName={(code) => tools.languages.find((one) => one.code === code)?.name ?? code} onClose={close} onPick={(voice) => { close(); use(tools.asThing(voice)); }} /> : null}
  </>;
  return {
    act, tag, going: (thing) => going.get(thing.id), use, keep: (thing) => { toast.show(t(tools.kept(thing) ? 'homeTools.unkept' : 'homeTools.kept')); toggleFavorite(starOf(thing.id)); },
    newer, update: (thing) => (newer(thing)?.adds ? setAsking({ what: 'grow', thing }) : update(thing)), turn, leave, more, see: onSee, publish, make: onMake, adds,
    cancel: (thing) => { if (thing.kind === 'connector') void studioHost?.connectors?.cancel(connectorIdOf(thing.plugin)); },
    pair: (first) => setAsking({ what: 'pair', first }),
    dialogs,
  };
}

export const dataUrlOf = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

function Rename({ name, onName, onClose }: { name: string; onName: (name: string) => void; onClose: () => void }) {
  const t = useT();
  const [next, setNext] = React.useState(name), field = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { field.current?.select(); }, []);
  return (
    <ConfirmDialog open title={t('homeTools.rename')} confirmLabel={t('homeTools.save')} confirmDisabled={!next.trim()} onCancel={onClose} onConfirm={() => { if (next.trim() === name) onClose(); else onName(next.trim()); }}>
      <input ref={field} className={css.field} value={next} maxLength={80} aria-label={t('myVoices.name')} spellCheck={false} onChange={({ target }) => setNext(target.value)} />
    </ConfirmDialog>
  );
}

/** A line heard in one's own voice, before it goes into a film. */
function Say({ thing, voice, onClose }: { thing: Thing; voice: PrivateVoice; onClose: () => void }) {
  const t = useT();
  const [text, setText] = React.useState(''), [busy, setBusy] = React.useState(false), [wrong, setWrong] = React.useState(''), [src, setSrc] = React.useState('');
  const read = () => {
    setBusy(true); setWrong('');
    void previewPrivateVoice(voice.uid, text.trim()).then(({ voice: made }) => setSrc(made.previewUrl ? `${made.previewUrl}${made.previewUrl.includes('?') ? '&' : '?'}at=${Date.now()}` : ''), (error: unknown) => setWrong(why(error))).finally(() => setBusy(false));
  };
  return (
    <ConfirmDialog open title={fillIn(t('homeTools.sayIn'), { name: thing.name })} confirmLabel={t(busy ? 'homeTools.reading' : 'homeTools.readOut')} confirmDisabled={busy || !text.trim()} onCancel={onClose} onConfirm={read}>
      <textarea className={css.field} rows={3} value={text} maxLength={300} autoFocus placeholder={t('homeTools.sayPlaceholder')} aria-label={t('homeTools.saySomething')} onChange={({ target }) => setText(target.value)} />
      {src ? <audio className={css.audio} src={src} controls autoPlay /> : null}
      {wrong ? <p role="alert" className={css.wrong}>{wrong}</p> : null}
    </ConfirmDialog>
  );
}
