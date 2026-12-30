/**
 * A skill or a connector brought in from where it is, in the window of all the tools: a folder or a zip on this computer,
 * an address on GitHub or GitLab, one of the person's agents that has it, and for a connector the address of its service.
 * Whatever is found is told of before it is kept (what it is, the scripts it brings, what it would replace), and only then
 * is it one's own.
 */
import * as React from 'react';
import { Bot, Folder, FolderOpen, Github, Link2, Loader2, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { importWord } from '@/i18n/tool-import';
import { studioHost, type HostSkillElsewhere, type HostSkillKept, type HostSkillLook } from '@/lib/host';
import { connectorIdOf } from '@/lib/project-plugins';
import { SKILLS_CHANGED, forgetSeenSkills } from '@/lib/project-sources';
import { useAddConnector } from '../../library/ConnectorPanel';
import { fillIn } from '../../library-page/words';
import type { Thing } from '../things';
import { skillOf } from './do';
import type { Tools } from './use-tools';
import bits from './bits.module.css';
import css from './Bring.module.css';

type Way = 'address' | 'files' | 'link' | 'agents';
type Read = Extract<HostSkillLook, { ok: true }>;
const AGENTS: Readonly<Record<string, string>> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', qwen: 'Qwen Code', copilot: 'GitHub Copilot' };
const DRAWN: Readonly<Record<Way, LucideIcon>> = { address: Link2, files: Folder, link: Github, agents: Bot };
/* what was wrong, where there are words for it here */
const WRONGS = new Set(['no-skill', 'already', 'zip', 'url', 'host', 'network', 'access', 'git']);

/** `onIn`: it is among one's own now (several at once: none in particular). `given`: only what comes with files of its own, which can be given on. */
export function Bring({ kind, tools, given = false, onIn }: { kind: 'skills' | 'connectors'; tools: Tools; given?: boolean; onIn: (thing: Thing | undefined, many: number) => void }) {
  /* The home panel opens one imported tool as soon as its refreshed list is ready. */
  const [fresh, setFresh] = React.useState<{ uid?: string; connector?: string } | null>(null);
  const latest = React.useRef(onIn);
  latest.current = onIn;

  const came = fresh && [...tools.skills, ...tools.off, ...tools.connectors].find((thing) => (fresh.uid ? skillOf(thing)?.uid === fresh.uid : thing.kind === 'connector' && connectorIdOf(thing.plugin) === fresh.connector));
  React.useEffect(() => { if (came) latest.current(came, 1); }, [came]);
  return <BringForm kind={kind} pending={Boolean(fresh)} onAddress={given ? undefined : id => setFresh({ connector: id })}
    onAdded={skills => {
      if (skills.length === 1) setFresh({ uid: skills[0]!.uid }); else latest.current(undefined, skills.length);
    }} />;
}

export type ImportedTools = Extract<HostSkillKept, { ok: true }>['skills'];

/** The library can take the result directly, including plugins with no corresponding Chat tool. */
export function BringForm({ kind, onAdded, onAddress, pending = false }: {
  kind: 'skills' | 'connectors' | 'plugins';
  onAdded: (skills: ImportedTools) => void;
  onAddress?: ((id: string) => void) | undefined;
  pending?: boolean;
}) {
  const t = useT();
  const lang = useLanguage();
  const host = studioHost?.skills;
  const connector = useAddConnector(id => { changed(); onAddress?.(id); });
  const ways: Way[] = [];
  if (kind === 'connectors' && connector.can && onAddress) ways.push('address');
  if (host?.commit) {
    if (host.previewFolder) ways.push('files');
    if (host.preview) ways.push('link');
    if (kind === 'skills' && host.previewFolder && host.elsewhere) ways.push('agents');
  }
  const [way, setWay] = React.useState<Way | undefined>(ways[0]);
  const [state, setState] = React.useState<'reading' | 'adding' | null>(null), [read, setRead] = React.useState<Read | null>(null), [wrong, setWrong] = React.useState('');
  const [address, setAddress] = React.useState(''), [over, setOver] = React.useState(false), [others, setOthers] = React.useState<readonly HostSkillElsewhere[] | null>(null);
  const zip = React.useRef<HTMLInputElement>(null), waiting = React.useRef<string | null>(null), asked = React.useRef(0);
  const letGo = () => { asked.current++; if (waiting.current) void host?.discard?.(waiting.current); waiting.current = null; setRead(null); };
  React.useEffect(() => () => { asked.current++; if (waiting.current) void studioHost?.skills?.discard?.(waiting.current); }, []);
  React.useEffect(() => {
    if (way !== 'agents' || others) return undefined;
    let live = true;
    void studioHost?.skills?.elsewhere?.().then((list) => { if (live) setOthers(list); }, () => { if (live) setOthers([]); });
    return () => { live = false; };
  }, [way, others]);

  const said = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const look = (found: Promise<HostSkillLook> | undefined) => {
    if (!found) return;
    letGo(); setWrong(''); setState('reading');
    const mine = asked.current;
    void found.then((is) => {
      /* another was asked for, or the page left, while this one was read */
      if (mine !== asked.current) { if (is.ok) void host?.discard?.(is.id); return; }
      if (is.ok) { waiting.current = is.id; setRead(is); } else if (!is.cancelled) setWrong(is.code && WRONGS.has(is.code) ? t(`homeTools.wrong_${is.code}`) : is.error || t('codePublish.readFailed'));
    }, (error: unknown) => { if (mine === asked.current) setWrong(said(error)); }).finally(() => { if (mine === asked.current) setState(null); });
  };
  const folder = (path: string | null) => look(host?.previewFolder?.(path, { title: t('homeTools.pickFolder'), button: t('codePublish.pickFolderButton') }));
  const file = (picked: File | undefined) => {
    const path = picked ? studioHost?.folders?.pathOf(picked) : '';
    if (path) folder(path);
  };
  const keep = () => {
    if (!read || !host?.commit) return;
    setState('adding'); setWrong('');
    void host.commit(read.id).then((added) => {
      waiting.current = null; setRead(null);
      if (!added.ok) { setWrong(added.error); return; }
      changed();
      onAdded(added.skills);
    }, (error: unknown) => setWrong(said(error))).finally(() => setState(null));
  };
  const turn = (next: Way) => { letGo(); setState(null); setWrong(''); setWay(next); };
  const busy = Boolean(state) || pending;
  if (!way) return <p className={css.none}>{t('codePublish.desktopOnly')}</p>;

  const spin = <Loader2 className="animate-spin" aria-hidden />;
  return (
    <div className={css.bring} data-bring={kind}>
      <div role="tablist" className={css.ways}>{ways.map((id) => {
        const Drawn = DRAWN[id];
        return <button key={id} type="button" role="tab" aria-selected={way === id} data-way={id} onClick={() => turn(id)}><Drawn strokeWidth={1.7} aria-hidden /><b>{t(`homeTools.way_${id}`)}</b><small>{t(`homeTools.wayNote_${id}`)}</small></button>;
      })}</div>
      {read ? (
        <section className={css.read} data-bring-read="">
          <h4>{t('codePublish.foundTitle')}</h4>
          {read.skills.map((skill) => <div key={skill.name}><b>{skill.name}</b><p>{skill.description}</p>{skill.scripts.length || skill.replaces ? <small>{[skill.scripts.length ? fillIn(t('codePublish.foundScripts'), { n: String(skill.scripts.length) }) : '', skill.replaces ? t('codePublish.replaces') : ''].filter(Boolean).join(' · ')}</small> : null}</div>)}
          <footer><button type="button" className={bits.second} data-round="" onClick={letGo} disabled={state === 'adding'}>{t('codePublish.cancel')}</button><button type="button" className={bits.main} data-round="" onClick={keep} disabled={state === 'adding'} data-bring-keep="">{state === 'adding' ? spin : null}{t('homeTools.bringIn')}</button></footer>
        </section>
      ) : way === 'files' ? (
        <div className={css.drop} data-over={over || undefined} data-bring-drop=""
          onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); setOver(true); } }} onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setOver(false); if (!busy) file(event.dataTransfer.files[0]); }}>
          {state === 'reading' ? spin : <FolderOpen strokeWidth={1.5} aria-hidden />}
          <b>{kind === 'plugins' ? importWord(lang, 'drop') : t(`homeTools.drop_${kind}`)}</b>
          <small>{t(kind === 'skills' ? 'homeTools.dropNote_skills' : 'homeTools.dropNote_connectors')}</small>
          <div><button type="button" className={bits.second} disabled={busy} data-bring-folder="" onClick={() => folder(null)}>{t('homeTools.pickFolder')}</button><button type="button" className={bits.second} disabled={busy} onClick={() => zip.current?.click()}>{t('homeTools.pickZip')}</button></div>
          <input ref={zip} type="file" accept=".zip,.skill" hidden aria-label={t('homeTools.pickZip')} onChange={({ target }) => { const picked = target.files?.[0]; target.value = ''; file(picked); }} />
        </div>
      ) : way === 'link' ? (
        <form className={css.form} onSubmit={(event) => { event.preventDefault(); if (address.trim() && !busy) look(host?.preview?.(address.trim())); }}>
          <label><span>{t('homeTools.repoAddress')}</span><input className={bits.field} value={address} autoFocus spellCheck={false} disabled={busy} placeholder="https://github.com/…" onChange={({ target }) => setAddress(target.value)} data-bring-link="" /><small>{t('homeTools.linkNote')}</small></label>
          <button type="submit" className={bits.main} data-round="" disabled={busy || !address.trim()}>{state === 'reading' ? spin : null}{t('codePublish.readLink')}</button>
        </form>
      ) : way === 'address' ? (
        <form className={css.form} onSubmit={(event) => { event.preventDefault(); connector.add(); }}>
          <label><span>{t('assetDrawer.connectorAddUrl')}</span><input className={bits.field} value={connector.url} autoFocus inputMode="url" spellCheck={false} autoComplete="off" placeholder="https://example.com/mcp" onChange={({ target }) => connector.setUrl(target.value)} data-add-connector-url="" /><small>{t('homeTools.addressNote')}</small></label>
          <label><span>{t('assetDrawer.connectorAddName')}</span><input className={bits.field} value={connector.name} maxLength={60} onChange={({ target }) => connector.setName(target.value)} data-add-connector-name="" /></label>
          <label><span>{t('assetDrawer.connectorAddKey')}</span><input className={bits.field} type="password" spellCheck={false} autoComplete="off" value={connector.key} maxLength={4096} onChange={({ target }) => connector.setKey(target.value)} data-add-connector-key="" /><small>{t('assetDrawer.connectorAddKeyNote')}</small></label>
          <button type="submit" className={bits.main} data-round="" disabled={!connector.url.trim() || connector.busy || busy} data-add-connector-go="">{connector.busy || pending ? spin : null}{t('assetDrawer.connectorAddGo')}</button>
        </form>
      ) : others?.length ? (
        <div className={css.others}>{others.map((one) => (
          <div key={one.folder} data-bring-other={one.name}><span><b>{one.name}</b><small>{one.description}</small></span><em>{AGENTS[one.agent] ?? one.agent}</em>
            <button type="button" className={bits.second} data-small="" disabled={busy} onClick={() => folder(one.folder)}>{t('homeTools.bringIn')}</button></div>
        ))}</div>
      ) : <p className={css.none}>{others ? t('homeTools.noOthers') : spin}</p>}
      {wrong || connector.error ? <p role="alert" className={bits.wrong}>{wrong || connector.error}</p> : null}
    </div>
  );
}
const changed = () => { forgetSeenSkills(); window.dispatchEvent(new Event(SKILLS_CHANGED)); };
