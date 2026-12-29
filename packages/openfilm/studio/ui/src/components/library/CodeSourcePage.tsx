/**
 * Publishing a plugin or a skill, before one is chosen (Publish ▾ 插件 or 技能, a guide's Publish): a page, as its
 * publish page is (library/CodePublishPage, whose column it shares), not a window over 作品管理. Which one: one of the
 * person's own of that kind, whose publish page then opens; or one added here first, from a folder (dropped or picked)
 * or an address on GitHub or GitLab, looked at before it is kept among the person's own (the desktop app's, as the
 * Library adds one: apps/desktop/src/skills-ipc.mjs) and then published. Adding is the desktop app's; in a browser, the
 * person's own alone. Making one with the agent is not offered here.
 */
import * as React from 'react';
import { AlertTriangle, ArrowRight, Blocks, ChevronRight, FolderPlus, Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost, type HostSkillLook } from '@/lib/host';
import { forgetSeenSkills, sourcesApi, type SkillEntry } from '@/lib/project-sources';
import { showPluginsLine } from '@/lib/plugins-window';
import { isPlugin } from '@/lib/project-plugins';
import { SkillMark } from '../SkillPage';
import { useSkillWords } from '../PluginWords';
import { AppIcon } from '../AppIcon';
import page from './ArticleWritePage.module.css';
import styles from './CodePublishPage.module.css';

type Found = Extract<HostSkillLook, { ok: true }>;

/** a size as people read it */
const sizeOf = (bytes: number) => (Math.round(bytes / 1024) < 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function CodeSourcePage({ kind }: { kind: 'plugin' | 'skill' }) {
  const t = useT();
  const wordsOf = useSkillWords();
  const host = studioHost?.skills;
  const canAdd = Boolean(host?.preview && host.previewFolder && host.commit);
  const ofKind = React.useCallback((list: SkillEntry[]) => list.filter((k) => k.source === 'mine' && !k.core && isPlugin(k) === (kind === 'plugin')), [kind]);

  /* the person's own of this kind (null: still asked) */
  const [own, setOwn] = React.useState<SkillEntry[] | null>(null);
  React.useEffect(() => {
    let live = true;
    void sourcesApi.skills(null).then((list) => { if (live) setOwn(ofKind(list)); }, () => { if (live) setOwn([]); });
    return () => { live = false; };
  }, [ofKind]);

  /* one being added: read (from a folder or an address), looked at, then kept among the person's own or let go */
  const [state, setState] = React.useState<'idle' | 'reading' | 'adding'>('idle');
  const [found, setFound] = React.useState<Found | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [url, setUrl] = React.useState('');
  const [dragging, setDragging] = React.useState(false);
  const waiting = React.useRef<string | null>(null);
  /* left before it was kept: let go */
  React.useEffect(() => () => { if (waiting.current) void studioHost?.skills?.discard?.(waiting.current); }, []);
  const letGo = () => { if (waiting.current) void host?.discard?.(waiting.current); waiting.current = null; setFound(null); };
  const read = async (asked: () => Promise<HostSkillLook>) => {
    letGo();
    setError(null);
    setState('reading');
    try {
      const r = await asked();
      if (r.ok) { waiting.current = r.id; setFound(r); } else if (!r.cancelled) setError(r.error || t('codePublish.readFailed'));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setState('idle');
  };
  const fromFolder = (path: string | null) => {
    const look = host?.previewFolder;
    if (look) void read(() => look(path, { title: t('codePublish.pickFolderTitle'), button: t('codePublish.pickFolderButton') }));
  };
  const fromLink = () => {
    const address = url.trim(), look = host?.preview;
    if (address && look) void read(() => look(address));
  };
  const keep = async () => {
    const commit = host?.commit;
    if (!found || !commit) return;
    setState('adding');
    setError(null);
    try {
      const r = await commit(found.id);
      waiting.current = null;
      setFound(null);
      if (!r.ok) { setError(r.error); setState('idle'); return; }
      forgetSeenSkills();
      /* one: its publish page; several: among the person's own above, to choose from */
      const one = r.skills.length === 1 ? r.skills[0] : null;
      if (one?.uid) { showPluginsLine(`code-publish:${one.uid}`); return; }
      setState('idle');
      void sourcesApi.skills(null).then((list) => setOwn(ofKind(list)), () => {});
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setState('idle'); }
  };
  const dropped = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    const path = file ? studioHost?.folders?.pathOf(file) ?? '' : '';
    if (path) fromFolder(path);
  };
  const busy = state !== 'idle';
  const plugin = kind === 'plugin';

  return (
    <div className={page.page} data-community-scroll="" data-code-source={kind}>
      <div className={styles.column}>
        {/* the page's head, as its publish page's: a mark still to come, what this is */}
        <header className={styles.head}>
          <span className={`${styles.mark} ${styles.markEmpty}`}>{plugin ? <AppIcon kind="plugin" size={72} /> : <SkillMark size={72} />}</span>
          <div className={styles.words}>
            <h1 className={styles.pickTitle}>{t(plugin ? 'codePublish.pickTitle_plugin' : 'codePublish.pickTitle_skill')}</h1>
            <p className={styles.pickNote}>{t(plugin ? 'codePublish.pickNote_plugin' : 'codePublish.pickNote_skill')}</p>
          </div>
        </header>

        {/* the person's own of this kind */}
        <section className={styles.section} data-code-source-own="">
          <h2>{t(plugin ? 'codePublish.yours_plugin' : 'codePublish.yours_skill')}</h2>
          {own === null ? <p className={styles.muted}><Loader2 size={13} className={page.spin} aria-hidden /> {t('gallery.loading')}</p>
            : own.length ? (
              <ul className={styles.picks}>
                {own.map((k) => {
                  const w = wordsOf(k);
                  return (
                    <li key={k.uid}>
                      <button type="button" onClick={() => showPluginsLine(`code-publish:${k.uid}`)} data-code-source-pick={k.uid}>
                        <span className={styles.pickMark}>{plugin ? <AppIcon src={k.appIcon} kind="plugin" size={40} /> : <SkillMark size={40} />}</span>
                        <span className={styles.pickWords}><b>{w.title}</b>{w.summary || k.description ? <small>{w.summary || k.description}</small> : null}</span>
                        {k.version ? <em>v{k.version}</em> : null}
                        <ChevronRight size={16} aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : <p className={styles.muted}>{t(plugin ? 'codePublish.noneYet_plugin' : 'codePublish.noneYet_skill')}</p>}
        </section>

        {canAdd ? (
          <>
            {/* a folder: dropped here, or picked */}
            <section className={styles.section} data-code-source-folder="">
              <h2>{t('codePublish.sourceFolder')}</h2>
              <button type="button" className={styles.drop} data-dragging={dragging || undefined} disabled={busy} onClick={() => fromFolder(null)}
                onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
                onDragLeave={() => setDragging(false)} onDrop={dropped}>
                <FolderPlus size={22} aria-hidden /><span>{t('codePublish.dropFolder')}</span><small>{t('codePublish.orPickFolder')}</small>
              </button>
            </section>
            {/* an address on GitHub or GitLab */}
            <section className={styles.section} data-code-source-link="">
              <h2>{t('codePublish.sourceLink')}</h2>
              <form className={styles.linkRow} onSubmit={(e) => { e.preventDefault(); fromLink(); }}>
                <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/…" spellCheck={false} disabled={busy} aria-label={t('codePublish.sourceLink')} />
                <button type="submit" disabled={busy || !url.trim()} aria-label={t('codePublish.readLink')}><ArrowRight size={16} aria-hidden /></button>
              </form>
              <p className={styles.hint}>{t('codePublish.linkHint')}</p>
            </section>
          </>
        ) : <p className={styles.muted}>{t('codePublish.desktopOnly')}</p>}

        {state === 'reading' ? <p className={styles.muted}><Loader2 size={13} className={page.spin} aria-hidden /> {t('codePublish.reading')}</p> : null}
        {error ? <p role="alert" className={styles.warn}>{error}</p> : null}

        {/* what was read, looked at before it is kept among the person's own */}
        {found ? (
          <section className={styles.section} data-code-source-found="">
            <h2>{t('codePublish.foundTitle')}</h2>
            <ul className={styles.rows}>
              {found.skills.map((s) => (
                <li key={s.name} data-warn={s.replaces || undefined}>
                  <span>{s.replaces ? <AlertTriangle size={15} aria-hidden /> : <Blocks size={15} aria-hidden />}</span>
                  <div><b>{s.name}</b>
                    <small>{[s.description, sizeOf(s.size), s.scripts.length ? t('codePublish.foundScripts').replace('{n}', String(s.scripts.length)) : '', s.replaces ? t('codePublish.replaces') : ''].filter(Boolean).join(' · ')}</small></div>
                </li>
              ))}
            </ul>
            <p className={styles.hint}>{t('codePublish.addNote')}</p>
            <div className={styles.actions}>
              <button type="button" className={page.go} onClick={() => void keep()} disabled={state === 'adding'} data-code-source-keep="">
                {state === 'adding' ? <Loader2 size={15} className={page.spin} aria-hidden /> : null}{t('codePublish.addAndContinue')}</button>
              <button type="button" className={styles.quiet} onClick={letGo} disabled={state === 'adding'}>{t('codePublish.cancel')}</button>
            </div>
          </section>
        ) : null}

        <p className={styles.footNote}>{t('codePublish.developerNote')}{' '}
          <button type="button" className={styles.link} onClick={() => showPluginsLine('studio', `guide:${kind}`)}>{t('studio.guide')}</button></p>
      </div>
    </div>
  );
}
