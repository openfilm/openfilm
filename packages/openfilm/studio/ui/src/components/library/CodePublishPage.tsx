/**
 * Publishing a plugin or a skill of one's own (Publish ▾ Plugins or Skills, a new version from 作品管理): a page laid
 * out as its page in the Community will read (SkillPage), as a film and an article are published (FilmPublishPage,
 * ArticleWritePage, whose bar and settings panel it shares). Its mark, its name and the line about it, written in place;
 * what it does once installed (its scripts, a program, the sites it reaches) and its instructions (its SKILL.md), as its
 * folder has them. At the right: its kind and version (its folder's), what changed (shared again), the checks before it
 * goes (the Community's own, as `openfilm publish` makes them: what its folder lacks, anything serious), the person's word
 * that it is theirs, Publish. Published, the page says it is in review, with the ways to its page and to 作品管理.
 *
 * The draft (its name, its line, what changed) is kept on this computer, by plugin or skill, until it is published.
 */
import * as React from 'react';
import { AlertTriangle, AppWindow, Blocks, Check, Globe, ImagePlus, Loader2, Settings2, ShieldCheck, SquareTerminal, Trash2, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { sourcesApi, type PublishCheck, type SkillEntry } from '@/lib/project-sources';
import { shareApi } from '@/lib/community-share';
import { askSignIn } from '@/lib/sign-in-gate';
import { usePublicMaker } from '@/lib/community-profiles';
import { showPluginsLine, showPluginsPage } from '@/lib/plugins-window';
import { isPlugin } from '@/lib/project-plugins';
import { makerName } from '@/lib/library';
import { compareVersions } from '@/lib/whats-new';
import { SkillMark } from '../SkillPage';
import { useSkillWords } from '../PluginWords';
import { AppIcon } from '../AppIcon';
import { useSaid, useSharing, useWho } from './CommunityShare';
import { LockedRows, PublishGo, PublishSteps, lockedWhile } from './PublishProgress';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import page from './ArticleWritePage.module.css';
import styles from './CodePublishPage.module.css';

/** A plugin or a skill being published, as this computer keeps it until it is. */
interface CodeDraft { title: string; about: string; notes: string }
const draftAt = (uid: string) => `openfilm.code-draft:${uid}`;
function readDraft(uid: string): Partial<CodeDraft> | null {
  try { const raw = JSON.parse(localStorage.getItem(draftAt(uid)) ?? 'null') as unknown; return raw && typeof raw === 'object' ? raw as Partial<CodeDraft> : null; } catch { return null; }
}
function keepDraft(uid: string, draft: CodeDraft) { try { localStorage.setItem(draftAt(uid), JSON.stringify(draft)); } catch { /* storage full or off: not kept */ } }
function clearDraft(uid: string) { try { localStorage.removeItem(draftAt(uid)); } catch { /* off */ } }

/** Autosizing words, as the article page's head: a title or a line. */
function Words({ value, onChange, placeholder, className, max }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; max: number }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  return (
    <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} maxLength={max} spellCheck
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
  );
}

export function CodePublishPage({ uid }: { uid: string }) {
  const t = useT();
  const language = useLanguage();
  const wordsOf = useSkillWords();
  const said = useSaid();
  const you = useWho();
  const sharing = useSharing(said, { line: `code-publish:${uid}` });
  const me = you.who?.profile?.name ?? null;
  const profile = usePublicMaker(me ?? '');

  /* the person's own plugin or skill, as Studio lists it (undefined: still asked; null: there is none of that name) */
  const [skill, setSkill] = React.useState<SkillEntry | null | undefined>(undefined);
  /* Discover's, to find the one the Community lists under the person's name, of its name: sharing it again is its next version */
  const [offered, setOffered] = React.useState<SkillEntry[]>([]);
  React.useEffect(() => {
    let live = true;
    void sourcesApi.skills(null).then((list) => {
      if (!live) return;
      setSkill(list.find((k) => k.uid === uid && k.source === 'mine') ?? null);
      setOffered(list.filter((k) => k.source === 'official' && !k.core));
    }, () => { if (live) setSkill(null); });
    return () => { live = false; };
  }, [uid]);
  /* the Community's checks of its folder, made again when asked (the person had its folder changed meanwhile) */
  const [check, setCheck] = React.useState<PublishCheck | null | 'failed'>(null);
  const [again, setAgain] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    setCheck(null);
    void sourcesApi.publishCheck(uid).then((c) => { if (live) setCheck(c); }, () => { if (live) setCheck('failed'); });
    return () => { live = false; };
  }, [uid, again]);
  /* its instructions, as its agent will read them */
  const [text, setText] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    void sourcesApi.skillText(uid, null).then((r) => { if (live) setText(r.text); }, () => { if (live) setText(''); });
    return () => { live = false; };
  }, [uid]);

  /* the draft: what was kept of it, else (once it is read) its folder's name and line */
  const [d, setD] = React.useState<CodeDraft>(() => ({ title: '', about: '', notes: '', ...readDraft(uid) }));
  const set = (patch: Partial<CodeDraft>) => setD((now) => ({ ...now, ...patch }));
  React.useEffect(() => {
    if (!skill || d.title || d.about) return;
    const w = wordsOf(skill);
    set({ title: w.title.slice(0, 80), about: (w.summary || skill.description || '').slice(0, 300) });
  }, [skill]); // eslint-disable-line react-hooks/exhaustive-deps
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    const id = window.setTimeout(() => { if (!sharing.done && (d.title || d.about || d.notes)) { keepDraft(uid, d); setSavedAt(Date.now()); } }, 400);
    return () => window.clearTimeout(id);
  }, [d, uid, sharing.done]);

  const [panel, setPanel] = React.useState(true);
  /* its share on its way or failed (found again as the page opened): the settings show its steps */
  React.useEffect(() => { if (sharing.busy || sharing.failed) setPanel(true); }, [sharing.busy, sharing.failed]);
  const [agreed, setAgreed] = React.useState(false);

  /* its cover: a picture in its folder (its manifest's `cover`), shown on its page; chosen, changed or taken away here */
  const [cover, setCover] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => { if (skill && cover === undefined) setCover(skill.cover ?? null); }, [skill, cover]);
  const [covering, setCovering] = React.useState(false);
  const [coverError, setCoverError] = React.useState<string | null>(null);
  const coverInput = React.useRef<HTMLInputElement>(null);
  const changeCover = async (file: File | null) => {
    setCovering(true); setCoverError(null);
    try {
      let picture: string | null = null;
      if (file) {
        if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error(t('gallery.coverInvalid'));
        picture = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error(t('gallery.coverInvalid')));
          reader.readAsDataURL(file);
        });
        const image = new Image();
        image.src = picture;
        await image.decode().catch(() => { throw new Error(t('gallery.coverInvalid')); });
      }
      setCover(await sourcesApi.setSkillCover(uid, picture, null));
    } catch (e) { setCoverError(e instanceof Error ? e.message : String(e)); } finally { setCovering(false); }
  };
  const found = check && check !== 'failed' ? check : null;
  const plugin = found ? found.kind === 'workbench' : skill ? isPlugin(skill) : false;
  const high = found?.findings.filter((f) => f.severity === 'high') ?? [];
  const signedIn = Boolean(you.who?.signedIn);
  /* the one the Community lists now, under the person's name (none: this is its first version) */
  const listed = me && skill ? offered.find((k) => k.uid === `${me}/${skill.name}`) ?? null : null;
  const version = found?.version ?? skill?.version ?? null;
  const checks: Array<{ ok: boolean; text: string }> = [
    { ok: Boolean(signedIn && me), text: t(signedIn ? (me ? 'articleEditor.checkYou' : 'articleEditor.checkName') : 'articleEditor.checkSignIn') },
    { ok: d.title.trim().length > 0, text: t('publish.checkTitle') },
    { ok: d.about.trim().length >= 10 && d.about.trim().length <= 300, text: t('publish.checkAbout') },
    { ok: Boolean(found) && !found?.missing.length, text: t('codePublish.checkFiles') },
    { ok: Boolean(found) && !high.length, text: t('codePublish.checkSafe') },
    /* its next version: said what changed in (people read it before they update), and numbered above the one listed */
    ...(listed ? [
      { ok: d.notes.trim().length > 0, text: t('codePublish.checkNotes') },
      { ok: Boolean(version && listed.version && compareVersions(version, listed.version) > 0), text: t('codePublish.checkNewer').replace('{version}', listed.version ?? '') },
    ] : []),
  ];
  const ready = checks.every((c) => c.ok);
  const signIn = () => askSignIn('publish', { then: () => { you.read(); setPanel(true); } });
  const publish = () => {
    /* on its way: the button shows how far, the settings the steps */
    if (sharing.busy) { setPanel(true); return; }
    if (you.who && !signedIn) { signIn(); return; }
    if (!ready || !agreed || !found) { setPanel(true); return; }
    setPanel(true);
    sharing.start(shareApi.shareSkill(uid, {
      language, agreed: true, kind: found.kind, title: d.title.trim(), about: d.about.trim(), from: { kind: 'upload' },
      ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
    }), () => clearDraft(uid), () => showPluginsLine('publish'));
  };

  /* sent: what happens next, and the ways on */
  if (sharing.done) {
    return (
      <div className={page.page} data-community-scroll="" data-code-publish={uid}>
        <div className={styles.column}>
          <div className={styles.banner} data-code-review="">
            <b>{t('filmPublish.review')}</b><span>{t(listed ? 'codePublish.reviewTextUpdate' : 'codePublish.reviewText')}</span>
            <button type="button" onClick={() => showPluginsPage(uid)}>{t('codePublish.seePage')}</button>
            <button type="button" onClick={() => showPluginsLine('publish')}>{t('studio.works')}</button>
          </div>
        </div>
      </div>
    );
  }

  /* what it does once installed, as its page will say it (SkillPage's side) */
  const hosts = found?.network ?? [];
  const mayDo: Array<{ key: string; warn: boolean; icon: React.ReactNode; text: string; more?: string }> = found ? [
    /* a workbench of its own, beside the others, named as its page names it */
    ...(found.kind === 'workbench' ? [{ key: 'workbench', warn: false, icon: <Blocks size={15} aria-hidden />, text: t('codePublish.addsWorkbench').replace('{name}', d.title.trim() || (skill ? wordsOf(skill).title : '')) }] : []),
    ...(found.scripts ? [{ key: 'scripts', warn: true, icon: <SquareTerminal size={15} aria-hidden />, text: t(found.scripts === 1 ? 'gallery.scriptsOne' : 'gallery.scriptsMany').replace('{n}', String(found.scripts)), more: t('codePublish.scriptsNote') }] : []),
    ...(found.program ? [{ key: 'program', warn: true, icon: <SquareTerminal size={15} aria-hidden />, text: t('gallery.addsProgram') }] : []),
    /* its interface runs in OpenFilm's own window (in no other plugin's: it needs none) */
    ...(found.element ? [{ key: 'element', warn: true, icon: <AppWindow size={15} aria-hidden />, text: t('gallery.addsElement') }] : []),
    ...(hosts.length ? [{ key: 'network', warn: true, icon: <Globe size={15} aria-hidden />, text: t('work.networkSome').replace('{n}', String(hosts.length)), more: hosts.join(', ') }] : []),
    ...(found.kind !== 'workbench' && !found.scripts && !found.program && !found.element && !hosts.length ? [{ key: 'plain', warn: false, icon: <ShieldCheck size={15} aria-hidden />, text: t('assetDrawer.factScriptsNone') }] : []),
  ] : [];
  const sending = sharing.busy;
  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  const lines = text ? text.replace(/\r\n/g, '\n').split('\n') : [];
  /* a plugin that teaches an agent nothing (no SKILL.md): its introduction, as its plugin.json says it */
  const bare = plugin && text === '';
  const details = skill?.shown?.details;
  const intro = (details ? details[language] ?? details['en'] ?? '' : '').trim();
  return (
    <div className={page.page} data-community-scroll="" data-code-publish={uid}>
      <div className={page.bar}>
        <span className={page.state}>
          {sending ? null
            : savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}
        </span>
        <button type="button" className={`${page.tool} ${page.line}`} aria-pressed={panel} onClick={() => setPanel((p) => !p)}><Settings2 size={15} aria-hidden />{t('articleEditor.settings')}</button>
        <PublishGo sharing={sharing} className={page.go} onClick={publish} data={{ 'data-code-publish-go': '' }} />
      </div>

      <div className={`${page.sheet} ${panel ? page.withPanel : ''}`}>
        <div className={styles.column} {...lockedWhile(sending)}>
          {skill === null ? <p role="alert" className={styles.warn}>{t('codePublish.none')}</p> : null}

          {/* its mark, its name and the line about it, whose it is: its page's head */}
          <header className={styles.head}>
            <span className={styles.mark}>{plugin ? <AppIcon src={skill?.appIcon} kind="plugin" size={72} /> : <SkillMark size={72} />}</span>
            <div className={styles.words}>
              <Words className={page.title} value={d.title} onChange={(title) => set({ title })} placeholder={t('publish.untitled')} max={80} />
              <span className={styles.count}>{d.title.trim().length} / 80</span>
              <Words className={page.about} value={d.about} onChange={(about) => set({ about })} placeholder={t('assetDrawer.codeShareAbout')} max={300} />
              <span className={styles.count} data-short={d.about.trim().length < 10 || undefined}>{d.about.trim().length} / 300</span>
              <div className={page.byline}>
                {me ? <MakerPicture name={me} size={36} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={36} />} /> : <span className={page.nobody} />}
                <span className={page.who}><b>{shownName}</b><small>{t(plugin ? 'assetDrawer.kind_editor' : 'assetDrawer.kind_skill')}{found?.version ? ` · v${found.version}` : ''}</small></span>
              </div>
            </div>
          </header>

          {/* what keeps it from going, said as the Community's checks say it */}
          {check === 'failed' ? <p role="alert" className={styles.warn}>{t('codePublish.checkFailed')} <button type="button" className={styles.link} onClick={() => setAgain((n) => n + 1)}>{t('assetDrawer.discoverRetry')}</button></p> : null}
          {found?.missing.length ? (
            <div className={styles.problem} data-code-missing={found.missing.join(' ')}>
              <AlertTriangle size={15} aria-hidden />
              <div><p>{t('assetDrawer.codeShareMissing')}</p>
                <ul>{found.missing.map((m) => <li key={m}>{t(`assetDrawer.codeShareMissing_${m}`)}</li>)}</ul>
                <button type="button" className={styles.link} onClick={() => setAgain((n) => n + 1)}>{t('codePublish.checkAgain')}</button></div>
            </div>
          ) : null}
          {high.length ? (
            <div className={styles.problem} data-code-high={high.length}>
              <AlertTriangle size={15} aria-hidden />
              <div><p>{t('assetDrawer.codeShareHigh').replace('{n}', String(high.length))}</p>
                <ul className={styles.mono}>{high.slice(0, 6).map((f, i) => <li key={i} title={f.quote}>{f.file}{f.line ? `:${f.line}` : ''}  {f.rule}</li>)}</ul>
                <button type="button" className={styles.link} onClick={() => setAgain((n) => n + 1)}>{t('codePublish.checkAgain')}</button></div>
            </div>
          ) : null}

          {/* its cover: what its page shows large (none: its instructions as a page) */}
          <section className={styles.section} data-code-publish-cover="">
            <h2>{t('codePublish.cover')}{covering ? <Loader2 size={14} className={page.spin} aria-hidden /> : null}</h2>
            <p className={styles.hint}>{t(bare ? 'codePublish.coverHintPlugin' : 'codePublish.coverHint')}</p>
            {cover ? (
              <div className={styles.cover}>
                <img src={cover} alt="" />
                <span className={styles.coverTools}>
                  <button type="button" onClick={() => coverInput.current?.click()} disabled={covering}><ImagePlus size={14} aria-hidden />{t('gallery.changeCover')}</button>
                  <button type="button" onClick={() => void changeCover(null)} disabled={covering}><Trash2 size={14} aria-hidden />{t('gallery.removeCover')}</button>
                </span>
              </div>
            ) : (
              <button type="button" className={styles.addCover} onClick={() => coverInput.current?.click()} disabled={covering || !skill}>
                <ImagePlus size={20} aria-hidden /><span>{t('gallery.chooseCover')}</span><small>PNG · JPEG · WebP · 16:9</small>
              </button>
            )}
            {coverError ? <p role="alert" className={styles.warn}>{coverError}</p> : null}
            <input ref={coverInput} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label={t('gallery.chooseCover')}
              onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void changeCover(file); }} />
          </section>

          {/* what it does once installed */}
          <section className={styles.section}>
            <h2>{t('work.mayDo')}</h2>
            {found ? (
              <ul className={styles.rows}>
                {mayDo.map((r) => <li key={r.key} data-warn={r.warn || undefined}><span>{r.icon}</span><div><b>{r.text}</b>{r.more ? <small>{r.more}</small> : null}</div></li>)}
              </ul>
            ) : check === null ? <p className={styles.muted}><Loader2 size={13} className={page.spin} aria-hidden /> {t('gallery.loading')}</p> : null}
          </section>

          {/* a plugin with no SKILL.md: its introduction, from its plugin.json; else its instructions as they are, what its
              agent is told */}
          {bare ? (intro ? (
            <section className={styles.section} data-code-publish-intro="">
              <h2>{t('work.aboutTab')}<small>plugin.json</small></h2>
              <p className={styles.hint}>{t('codePublish.fromManifest')}</p>
              <div className={styles.intro}>{intro.split('\n').filter((l) => l.trim()).map((l, i) => <p key={i}>{l}</p>)}</div>
            </section>
          ) : null) : (
            <section className={styles.section}>
              <h2>{t('work.instructions')}<small>SKILL.md</small></h2>
              <p className={styles.hint}>{t('codePublish.fromFolder')}</p>
              {text === null ? <p className={styles.muted}><Loader2 size={13} className={page.spin} aria-hidden /> {t('gallery.loading')}</p>
                : lines.length ? (
                  <div className={styles.code}>
                    <div aria-hidden className={styles.gutter}>{lines.map((_, i) => <div key={i}>{i + 1}</div>)}</div>
                    <pre>{text.replace(/\r\n/g, '\n')}</pre>
                  </div>
                ) : <p className={styles.muted}>{t('gallery.projectSkillNoText')}</p>}
            </section>
          )}
        </div>

        {panel ? (
          <aside className={page.panel} aria-label={t('articleEditor.settings')}>
            <div className={page.panelHead}><h2>{t('articleEditor.settings')}</h2><button type="button" onClick={() => setPanel(false)} aria-label={t('articleEditor.close')}><X size={16} aria-hidden /></button></div>
            <PublishSteps sharing={sharing} onAgain={publish} />
            <LockedRows busy={sending}>
            <div className={page.field}><span>{t('codePublish.kind')}</span>
              <p className={styles.fact}>{t(plugin ? 'assetDrawer.kind_editor' : 'assetDrawer.kind_skill')}{found?.version ? <em>v{found.version}</em> : null}</p>
              <small className={styles.factNote}>{t('codePublish.kindNote')}</small></div>
            {/* what changed: asked for when this is its next version (the Community refuses one without), else not shown as needed */}
            <label className={page.field}><span>{t(listed ? 'codePublish.notesUpdate' : 'publish.notes')}</span>
              <input value={d.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={t(listed ? 'codePublish.notesUpdateHint' : 'publish.notesHint')} maxLength={500} data-code-publish-notes="" /></label>
            <div className={page.field}><span>{t('articleEditor.checks')}</span>
              <ul className={page.checks}>{checks.map((c) => <li key={c.text} data-ok={c.ok || undefined}>{c.ok ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}{c.text}</li>)}</ul>
              {found?.scripts ? <small className={styles.factNote}>{t('codePublish.scriptsNote')}</small> : null}</div>
            {you.who && !signedIn ? <button type="button" className={page.signIn} onClick={signIn}>{t('articleEditor.signIn')}</button> : null}
            <label className={page.agree}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>{t('assetDrawer.codeShareAgree')} <a href="https://opensource.org/license/mit" target="_blank" rel="noreferrer">MIT</a></span></label>
            {sharing.error && !sharing.failed ? <p role="alert" className={page.error}>{sharing.error}</p> : null}
            {!sending && !sharing.failed ? <button type="button" className={page.go} onClick={publish} disabled={!ready || !agreed}><Upload size={15} aria-hidden />{t('articleEditor.publish')}</button> : null}
            </LockedRows>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
