/** Prepare a local draft. Only checked files and their public names go to the reviewer. */
import * as React from 'react';
import { AlertTriangle, ArrowRight, ArrowUpRight, AudioLines, Check, ChevronLeft, FolderPlus, ImagePlus, Loader2, Maximize2, MoreHorizontal, Plus, Settings2, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { usePackText } from '@/i18n/media-packs';
import { useSpaceText } from '@/i18n/library-files';
import { usePackReviewText } from '@/i18n/pack-review';
import { packPublishLine, shareApi, type ShareSource, type Shareable } from '@/lib/community-share';
import { itemNames, namesFor, slugOf, wordsOf } from '@/lib/community-share-names';
import { askSignIn, askedToSignIn } from '@/lib/sign-in-gate';
import { usePublicMaker } from '@/lib/community-profiles';
import { useKeepsakeScope } from '@/lib/keepsakes';
import { browseMaterials, showPluginsLine } from '@/lib/plugins-window';
import { packTitle, useOwnPacks } from '@/lib/own-packs';
import { importIntoSaved, pickFromComputer, savedActions, savedSources, useSavedRevision, type Bringing } from '@/lib/saved';
import { AssetViewer, type Viewed } from '../viewer/AssetViewer';
import { makerName, readIndex } from '@/lib/library';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { PROBLEM, length, size, useDraft, useSaid, useSharing, useWho, YouStep } from './CommunityShare';
import { LockedRows, PublishGo, PublishSteps, lockedWhile } from './PublishProgress';
import { acceptMedia } from './media-pack-files';
import { keepPackEdit, packDraftScope, packEdit } from './media-pack-edits';
import { FilePackPreview, Picture } from './FilePackPreview';
import { PublishDialog } from './PublishDialog';
import { RightSidebarToggle } from '../library-page/RightSidebarToggle';
import { FilePackSteps, MediaPackStart } from './MediaPackStart';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import page from './ArticleWritePage.module.css';
import styles from './PackPublishPage.module.css';

const KINDS = ['media', 'sticker', 'music', 'sound'] as const;
type Kind = (typeof KINDS)[number];
const MAX_ITEMS = 200;
const MAX_SECTIONS = 40;
const STICKER_MAX_BYTES = 8 * 1024 * 1024;
type License = 'CC0-1.0' | 'CC-BY-4.0';
type Checked = Awaited<ReturnType<typeof shareApi.check>>;

export interface PackDraft {
  packTitle: string; about: string;
  titles: Record<string, string>;
  left: string[];
  cover: string | null;
  kind: Kind | ''; tags: string; source: 'own' | 'ai' | 'cc0'; from: string; notes: string;
  license: License;
  /** Keep a new pack's ID distinct from similarly named packs, including across retries. */
  mark: string;
  revision?: { owner: string; pack: string; names: Record<string, string> };
  /** An ad hoc selection may grow while its original draft and navigation stay the same. */
  selection?: string[];
}

const baseName = (path: string) => path.split('/').pop() ?? path;
const visual = (it: Shareable) => it.media === 'image' || it.media === 'video';
const canShare = (it: Shareable, kind: Kind) => !it.problem && (kind === 'sticker'
  ? it.media === 'image' && ['png', 'webp'].includes(it.ext) && it.bytes <= STICKER_MAX_BYTES
  : kind === 'media' ? visual(it) || it.media === 'audio' : it.media === 'audio');

function sourceOf(d: PackDraft): ShareSource | null {
  if (d.source === 'own') return { kind: 'own' };
  const from = d.from.trim();
  if (d.source === 'ai') return from.length >= 2 && from.length <= 80 ? { kind: 'ai', tool: from } : null;
  if (from.length > 500 || !/^https:\/\/\S+$/.test(from)) return null;
  try { if (!new URL(from).hostname) return null; } catch { return null; }
  return { kind: 'cc0', url: from };
}

export function PackPublishPage({ paths, sub }: { paths: string[]; sub: string | null }) {
  const t = useT();
  const library = useSpaceText();
  const mediaOnly = sub === 'media' || !!sub?.startsWith('packs/');
  const words = usePackReviewText();
  const packText = usePackText();
  const language = useLanguage();
  const account = useKeepsakeScope();
  const said = useSaid();
  const you = useWho();
  const sharing = useSharing((code, message, item) => {
    if (mediaOnly && /of the same kind is called .* too/i.test(message)) return packText('takenName');
    const error = code === 'file-changed' ? packText('changed') : said(code, message);
    return item ? `${baseName(item)} · ${error}` : error;
  }, { line: packPublishLine(paths), sub });
  const me = you.who?.profile?.name ?? null;
  const profile = usePublicMaker(me ?? '');
  const [preview, setPreview] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState(false);
  const [choosingCover, setChoosingCover] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const form = React.useRef<HTMLDivElement>(null);
  const sidebar = React.useRef<HTMLElement>(null);
  const column = React.useRef<HTMLDivElement>(null);
  const [panel, setPanel] = React.useState(true);
  const [chosenPart, setPart] = React.useState<string | null>(null);
  const [bringing, setBringing] = React.useState(false);
  const [fileError, setFileError] = React.useState('');
  const [over, setOver] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);

  const own = useOwnPacks().find(p => (mediaOnly || paths.length === 1) && p.path === paths[0]);
  const draft = useDraft<PackDraft>(mediaOnly ? packDraftScope(account, sub!, paths) : `media:${paths.join('\n')}`);
  const edit = React.useMemo(() => sub ? packEdit(sub) : null, [sub]);
  const kept = edit && draft.kept?.revision?.pack !== edit.fields.revision?.pack ? edit.fields : draft.kept;
  const [d, setD] = React.useState<PackDraft>(() => ({
    packTitle: '', about: '', titles: {}, left: [], cover: null, tags: '', source: 'own', from: '', notes: '',
    license: 'CC0-1.0', mark: crypto.randomUUID().slice(0, 8), ...kept, kind: mediaOnly ? 'media' : kept?.kind ?? '',
  }));
  const set = (patch: Partial<PackDraft>) => setD(now => ({ ...now, ...patch }));
  const selection = d.selection ?? paths;
  const key = JSON.stringify(selection);
  const [saved, setSaved] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (sharing.done || sharing.busy) return;
    setSaved(null);
    const id = window.setTimeout(() => setSaved(draft.keep(d)), 400);
    return () => window.clearTimeout(id);
  }, [d, sharing.done, sharing.busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const kind = d.kind || (KINDS.find(k => k === own?.kind) ?? 'media');
  // Preserve the grid during a refresh, but never submit the previous check after an import or failure.
  const revision = useSavedRevision();
  const [retry, setRetry] = React.useState(0);
  const [checked, setChecked] = React.useState<{ revision: number; retry: number; kind: Kind; files?: Checked } | null>(null);
  const found = checked?.files;
  const signedIn = you.who?.signedIn;
  const pendingAccount = !you.who && !you.error;
  const checking = checked?.revision !== revision || checked.retry !== retry || checked.kind !== kind;
  const failed = !checking && !found;
  React.useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void shareApi.check(selection, kind).then(
      files => { if (live) setChecked({ revision, retry, kind, files }); },
      error => {
        if (!live) return;
        setChecked({ revision, retry, kind });
        askedToSignIn(error, 'publish', () => { you.read(); setRetry(n => n + 1); });
      },
    );
    return () => { live = false; };
  }, [key, revision, retry, signedIn, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // A single path may name a file. Only actual directories can accept imports and section moves.
  const folder = selection.length === 1 && found?.folder ? selection[0]! : null;
  // A mixed selection starts with the imported folder. Keep that path on revision
  // so checking it again preserves its sections and unchecked files.
  const mixed = !!own && selection.length > 1 && selection[0] === own.path;
  const all = found?.items ?? [];
  const bad = all.filter(it => !canShare(it, kind));
  const going = all.filter(it => canShare(it, kind) && !d.left.includes(it.path));
  const titleOf = (it: Shareable) => d.titles[it.path] ?? it.title;
  const pack = kind === 'media' || going.length > 1;
  const single = going.length === 1 ? going[0] : undefined;
  const suggested = own ? packTitle(own, language) : found?.folder ?? (single ? titleOf(single) : '');
  const edited = React.useRef(Boolean(kept?.packTitle));
  React.useEffect(() => {
    if (!edited.current && suggested) set({ packTitle: suggested.slice(0, 60) });
  }, [suggested]);
  const name = !pack && single ? titleOf(single) : d.packTitle;
  const title = name.trim();
  const about = d.about.trim();
  const license: License = d.source === 'cc0' ? 'CC0-1.0' : d.license;
  const cover = kind === 'media' ? going.find(it => it.path === d.cover && visual(it)) ?? going.find(visual) : undefined;
  const totalBytes = going.reduce((n, it) => n + it.bytes, 0);
  const summary = words('summary').replace('{n}', String(going.length)).replace('{total}', String(all.length)).replace('{size}', totalBytes ? size(totalBytes) : '0 KB');
  const previous = kind === 'media' && d.revision?.owner === me ? d.revision : null;
  const shared = Boolean(previous || found?.pack || going.some(it => it.shared));
  const sections = new Set(going.flatMap(it => it.part ? [it.part] : []));
  const invalidPart = pack && (sections.size > MAX_SECTIONS || [...sections].some(p => !p.trim() || p.trim().length > 40));
  const reserved = pack && me !== 'openfilm' && /openfilm|official|官方/.test(title.toLowerCase().replace(/[\s_.·・-]+/g, ''));

  const [made, setMade] = React.useState<string[]>([]);
  const parts = [...new Set([...(own?.parts ?? []), ...all.map(it => it.part ?? '').filter(Boolean), ...made])];
  const part = chosenPart && parts.includes(chosenPart) ? chosenPart : null;
  const [naming, setNaming] = React.useState<string | null>(null);
  const [excludedOnly, setExcludedOnly] = React.useState(false);
  const excluded = all.length - going.length;
  const filtering = excludedOnly && excluded > 0;
  const shown = filtering ? all.filter(it => !going.includes(it)) : part === null ? all : all.filter(it => it.part === part);
  const previews = (confirm ? going : shown).filter(item => item.media && !item.problem);
  const at = previews.findIndex(item => item.path === preview);
  const viewed = (item: Shareable): Viewed => ({
    kind: 'file', sources: savedSources, name: titleOf(item) || baseName(item.path),
    file: { path: item.path, name: baseName(item.path), dir: item.part ?? '', size: item.bytes, kind: item.media!, durationMs: item.durationMs, mtimeMs: item.mtimeMs ?? 0 },
  });
  const choosePart = (next: string | null) => { setExcludedOnly(false); setPart(next); };
  const into = folder ? (part && !filtering ? `${folder}/${part}` : folder) : null;
  const scanning = bringing || pendingAccount || (checking && Boolean(signedIn));
  const locked = scanning || sharing.busy;

  const makePart = async () => {
    const next = (naming ?? '').trim();
    setNaming(null);
    if (!next || !folder || locked) return;
    if (parts.includes(next)) { choosePart(next); return; }
    setFileError('');
    setBringing(true);
    try {
      if (next.startsWith('.') || /[\\/:*?"<>|]/.test(next) || await savedActions.newFolder(`${folder}/${next}`) !== 'ok') setFileError(words('folderFailed'));
      else { setMade(now => [...now, next]); choosePart(next); }
    } catch { setFileError(words('folderFailed')); } finally { setBringing(false); }
  };

  const moveTo = async (it: Shareable, to: string) => {
    if (!folder || locked) return;
    const next = `${folder}/${to ? `${to}/` : ''}${baseName(it.path)}`;
    if (next === it.path) return;
    setFileError('');
    setBringing(true);
    try {
      if (await savedActions.move(it.path, next) !== 'ok') { setFileError(words('folderFailed')); return; }
      setD(now => {
        const { [it.path]: label, ...titles } = now.titles;
        return { ...now, titles: label === undefined ? titles : { ...titles, [next]: label }, left: now.left.map(p => p === it.path ? next : p), cover: now.cover === it.path ? next : now.cover };
      });
      choosePart(to || null);
    } catch { setFileError(words('folderFailed')); } finally { setBringing(false); }
  };

  const add = async (files?: File[]) => {
    if (!into || locked || (files && !files.length)) return;
    setFileError('');
    setBringing(true);
    const missing: string[] = [];
    const told: Bringing = { failed: one => missing.push(one.name) };
    try {
      const got = files ? null : await pickFromComputer(t('publish.newPackFiles'), false);
      if (got === 'no-dialog') { input.current?.click(); return; }
      if (got && !got.length) return;
      if (all.length + (got ?? files!).length > MAX_ITEMS) {
        setFileError(t('publish.checkTooMany').replace('{n}', String(MAX_ITEMS)));
        return;
      }
      const landed = got ? await savedActions.bring(got, into, 'auto', told)
        : await importIntoSaved(files!, into, () => {}, words('importFailed'), 'auto', told);
      if (missing.length || !landed.length) setFileError([words('importFailed'), ...missing].join(' '));
      if (landed.length) choosePart(filtering ? null : part);
    } catch { setFileError(words('importFailed')); } finally { setBringing(false); }
  };

  const toggle = (it: Shareable) => set(d.left.includes(it.path)
    ? { left: d.left.filter(p => p !== it.path) }
    : { left: [...d.left, it.path], cover: d.cover === it.path ? null : d.cover });

  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const menuOf = (it: Shareable): ContextMenuEntry[] => [
    ...(kind === 'media' && visual(it) && !it.problem && !d.left.includes(it.path) ? [
      { id: 'cover', label: t('packPublish.setCover'), icon: <ImagePlus size={15} />, onSelect: () => set({ cover: it.path }) },
    ] : []),
    ...(folder && (parts.length || it.part) ? [{
      id: 'move', label: t('packPublish.moveTo'), icon: <FolderPlus size={15} />, onSelect: () => {},
      submenu: [
        ...(it.part ? [{ id: 'move-none', label: t('packPublish.noSection'), onSelect: () => void moveTo(it, '') }] : []),
        ...parts.filter(p => p !== it.part).map(p => ({ id: `move-${p}`, label: p, onSelect: () => void moveTo(it, p) })),
      ],
    }] : []),
    { id: 'reveal', label: t('desktopNavigation.libReveal'), onSelect: () => savedActions.reveal(it.path) },
  ];

  // Consent is scoped to the actual selection, author, source and permission.
  const src = sourceOf(d);
  const scope = JSON.stringify([account, me, kind, src, license, going.map(it => [it.path, it.bytes, it.mtimeMs])]);
  const [consent, setConsent] = React.useState<string | null>(null);
  const agreed = consent === scope;
  React.useEffect(() => { setConsent(null); }, [scope]);
  React.useEffect(() => {
    if (sharing.job?.code !== 'file-changed') return;
    setConsent(null);
    setRetry(n => n + 1);
  }, [sharing.job?.code]);
  const append = (added: string[], imported?: string) => {
    // Retain the submission identity even if checking a single file now becomes a multi-file check.
    const revision = previous ?? (found?.pack && me ? {
      owner: me, pack: found.pack, names: Object.fromEntries(going.flatMap(it => it.shared ? [[it.path, it.shared]] : [])),
    } : null);
    // Studio reads sections from the first directory. A second directory cannot be
    // appended to a mixed pack, but individual library files can still be added.
    const files = [...(mixed ? selection : going.map(it => it.path)), ...added];
    if (imported && title) edited.current = true;
    set({ selection: imported ? [imported, ...files] : files, left: mixed ? d.left : [], ...(revision ? { revision } : {}) });
    choosePart(null);
    setConsent(null);
    setRetry(n => n + 1);
  };
  const unnamed = going.find(it => !titleOf(it).trim());
  const tags = [...new Set(d.tags.split(/[,，、]/).map(tag => tag.trim()).filter(Boolean))];
  const badTags = mediaOnly && (tags.length > 8 || tags.some(tag => tag.length > 40));
  const detailIssue = !signedIn ? { selector: '[data-pack-account]', text: t('articleEditor.checkSignIn') }
    : failed ? { selector: '[data-pack-retry]', text: t('assetDrawer.shareRetry') }
    : found?.overflow || going.length > MAX_ITEMS ? { selector: '[data-pack-overflow]', text: t('publish.checkTooMany').replace('{n}', String(MAX_ITEMS)) }
    : !going.length ? { selector: '[data-pack-publish-items]', text: words('choose') }
    : !title || reserved ? { selector: '[data-pack-publish-title]', text: reserved ? words('reserved') : words('title') }
    : about.length < 10 || about.length > 300 ? { selector: '[data-pack-publish-about]', text: t('publish.checkAbout') }
    : badTags ? { selector: '[data-pack-tags]', text: packText('tagLimit') }
    : unnamed ? { selector: '[data-empty]', text: words('editName') }
    : invalidPart ? { selector: '[data-pack-sections]', text: words('sectionLimit') }
    : null;
  const issue = detailIssue ?? (mediaOnly && !confirm ? null
    : !me ? { selector: '[data-pack-account]', text: t('articleEditor.checkName') }
    : !src ? { selector: '[data-pack-source]', text: words(d.source === 'ai' ? 'tool' : 'url') }
    : !agreed ? { selector: '[data-pack-publish-agree]', text: t('publish.checkRights') }
    : null);
  const changeStep = (toConfirm: boolean) => {
    setConfirm(toConfirm);
    // Re-entering the last step always requires an explicit confirmation.
    setConsent(null);
    if (toConfirm) setPanel(true);
    form.current?.querySelector('[data-pack-workspace]')?.scrollTo(0, 0);
    column.current?.scrollTo(0, 0);
    requestAnimationFrame(() => {
      form.current?.querySelector<HTMLElement>('[data-step-heading]')?.focus({ preventScroll: true });
    });
  };
  const focus = (selector: string) => {
    if (!mediaOnly) setPanel(true);
    if (mediaOnly && confirm && detailIssue?.selector === selector) changeStep(false);
    if (selector === '[data-empty]' || selector === '[data-pack-publish-items]') choosePart(null);
    requestAnimationFrame(() => {
      const field = form.current?.querySelector<HTMLElement>(selector);
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: selector === '[data-pack-publish-items]' ? 'start' : 'center' });
    });
  };
  const uploading = sharing.busy && !!sharing.job && !sharing.failed;
  React.useEffect(() => {
    if (sharing.busy || sharing.failed || sharing.error) {
      setPanel(true);
      // The initial lookup is busy too. A failed job must reopen on its editable files.
      if (mediaOnly && uploading) setConfirm(true);
      if (mediaOnly) column.current?.scrollTo(0, 0);
      if (sidebar.current) sidebar.current.scrollTop = 0;
    }
  }, [sharing.busy, sharing.failed, sharing.error, uploading, mediaOnly]);
  const openWorks = () => showPluginsLine('publish', kind === 'media' ? 'packs' : null);
  const publish = () => {
    if (sharing.busy) { focus('[data-publish-steps]'); return; }
    if (locked || (mediaOnly && !confirm)) return;
    if (issue) { focus(issue.selector); return; }
    if (!src || !found || !me || !you.who?.signedIn) return;
    const names = itemNames(going.map(it => ({ title: titleOf(it), media: it.media, shared: previous ? previous.names[it.path] : it.shared })), d.mark, kind === 'media');
    const stem = slugOf(title).slice(0, 21).replace(/-+$/, '') || 'pack';
    const packName = previous?.pack ?? found.pack ?? (kind === 'media' ? `${stem}-${d.mark}` : namesFor([{ title, media: 'pack' }])[0]!);
    // A one-file media contribution is still a pack. Standalone items are not on the Files shelf.
    draft.keep(d);
    sharing.start(shareApi.share({
      language, agreed: true, category: kind, folder, ...(license === 'CC-BY-4.0' ? { license } : {}),
      items: going.map((it, i) => ({ path: it.path, name: names[i]!, title: titleOf(it).trim(), about, tags: wordsOf(d.tags), source: src,
        ...(kind === 'media' && it.mtimeMs !== undefined ? { bytes: it.bytes, mtimeMs: it.mtimeMs } : {}),
        ...(pack && it.part ? { part: it.part } : {}) })),
      ...(pack ? { pack: { name: packName, title, about, ...(cover ? { cover: cover.path } : {}) } } : {}),
      ...(shared && d.notes.trim() ? { notes: d.notes.trim() } : {}),
    }).catch(error => {
      askedToSignIn(error, 'publish', () => { you.read(); setRetry(n => n + 1); });
      throw error;
    }), submission => {
      draft.clear();
      if (kind === 'media' && submission?.state === 'approved') void readIndex(true, true);
      if (kind !== 'media' || !submission?.pack) return;
      const revision = { owner: me, pack: packName, names: Object.fromEntries(going.map((it, i) => [it.path, names[i]!])) };
      const sources = folder || mixed ? selection : going.map(it => it.path);
      keepPackEdit(submission.pack.id, {
        submission: submission.id, paths: sources,
        fields: { ...d, kind, revision, notes: '', packTitle: title, left: folder || mixed ? d.left : [], selection: sources },
      });
    }, kind === 'media' ? undefined : openWorks);
  };

  const publicSummary = packText(going.length === 1 ? 'oneFile' : 'publicFiles').replace('{n}', String(going.length)).replace('{size}', totalBytes ? size(totalBytes) : '0 KB');
  const review = words('review').replace('{works}', kind === 'media' ? packText('mine') : t('studio.works'));
  if (sharing.done && kind === 'media') {
    const approved = sharing.job?.submission?.state === 'approved';
    return <div className={page.page} data-community-scroll="" data-pack-publish="">
      <section className={styles.receipt} data-pack-published="" role="status">
        <span className={styles.success}><Check size={21} strokeWidth={2.2} aria-hidden /></span>
        <h1>{packText(approved ? 'published' : 'submitted')}</h1>
        <p>{approved ? packText('publicNote') : packText('held')}</p>
        <div className={styles.receiptPack}>
          <div className={styles.picture}>{cover ? <Picture item={cover} sticker={false} /> : <AudioLines size={24} />}</div>
          <div><strong>{title}</strong><span>{publicSummary} · {license === 'CC0-1.0' ? 'CC0' : 'CC BY 4.0'}</span></div>
        </div>
        <div className={styles.destinations}>
          <button type="button" onClick={() => browseMaterials()}>{library('communityPacks')}</button>
          <button type="button" data-pack-track="" onClick={openWorks}>{packText('track')}</button>
        </div>
      </section>
    </div>;
  }
  if (sharing.done) return (
    <div className={page.page} data-community-scroll="" data-pack-publish="">
      <div className={styles.column}>
        <div className={styles.banner} data-pack-published="" role="status">
          <Check size={18} aria-hidden />
          <div><b>{t('publish.sentTitle')}{title && ' · ' + title}</b><p>{review}</p></div>
          <button type="button" data-pack-track="" onClick={openWorks}>{t('publish.toWorks')}</button>
        </div>
      </div>
    </div>
  );

  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  const square = kind === 'sticker';
  const rename = (item: Shareable, value: string) => set({ titles: { ...d.titles, [item.path]: value } });
  const updateTitle = (value: string) => {
    if (!pack && single) rename(single, value);
    else { edited.current = true; set({ packTitle: value }); }
  };
  const tagInput = (
    <label className={page.field}>
      <span>{t('articleEditor.tags')}{mediaOnly && <small>{packText('optional')}</small>}</span>
      <input data-pack-tags="" aria-invalid={badTags} value={d.tags} onChange={e => set({ tags: e.target.value })} placeholder={words('tags')} />
    </label>
  );
  const accountPrompt = <>
    {!me ? (
      <div data-pack-account="" tabIndex={-1}>
        {you.who && !you.who.signedIn ? (
          <button type="button" className={page.signIn} onClick={() => askSignIn('publish', { then: you.read })}>{t('articleEditor.signIn')}</button>
        ) : <YouStep state={you} />}
      </div>
    ) : null}
  </>;
  const permissions = <>
    <div className={page.panelHead}>
      {me ? (
        <div className={styles.author}>
          <MakerPicture name={me} size={30} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={30} />} />
          <h2>{shownName}</h2>
        </div>
      ) : <h2>{t('articleEditor.settings')}</h2>}
      {!mediaOnly && <button type="button" onClick={() => setPanel(false)} aria-label={t('articleEditor.close')}><X size={16} aria-hidden /></button>}
    </div>
    <PublishSteps sharing={sharing} onAgain={publish} />
    {sharing.error && !sharing.failed ? <p role="alert" className={page.error}>{sharing.error}</p> : null}
    <LockedRows busy={sharing.busy}>
      {accountPrompt}
      {!mediaOnly && <div className={page.field}>
        <span>{t('packPublish.kind')}</span>
        <div className={page.seg}>
          {KINDS.map(k => <button key={k} type="button" aria-pressed={kind === k} onClick={() => set({ kind: k })}>{t(k === 'media' ? 'communityHome.mediaKind' : `assetDrawer.cat_${k}`)}</button>)}
        </div>
      </div>}
      {!mediaOnly && tagInput}
      <div className={page.field}>
        <span className={styles.choiceTitle}>{words('source')}</span>
        {mediaOnly && <p className={styles.license}>{packText('scope')}</p>}
        <div className={page.seg}>
          {(['own', 'ai', 'cc0'] as const).map(k => (
            <button key={k} type="button" data-pack-origin={k} aria-pressed={d.source === k} onClick={() => { if (d.source !== k) set({ source: k, from: '' }); }}>{t(`publish.source_${k}`)}</button>
          ))}
        </div>
        {d.source !== 'own' ? (
          <input data-pack-source="" key={d.source} autoComplete="off" value={d.from} onChange={e => set({ from: e.target.value })} maxLength={d.source === 'ai' ? 80 : 500}
            aria-label={words(d.source === 'ai' ? 'tool' : 'url')} placeholder={words(d.source === 'ai' ? 'tool' : 'url')} aria-invalid={!!d.from && !src} />
        ) : null}
        {mediaOnly && d.from && !src && <p className={styles.warn}>{words(d.source === 'ai' ? 'tool' : 'url')}</p>}
      </div>
      <div className={page.field}>
        <span className={styles.choiceTitle}>{t('articleEditor.license')}</span>
        <div className={mediaOnly ? styles.licenses : page.seg}>
          {(['CC0-1.0', 'CC-BY-4.0'] as const).map(l => (
            <button key={l} type="button" aria-pressed={license === l} disabled={l === 'CC-BY-4.0' && d.source === 'cc0'} onClick={() => set({ license: l })} data-pack-license={l}>
              {mediaOnly && <span>{packText(l === 'CC0-1.0' ? 'free' : 'credit')}</span>}
              {l === 'CC0-1.0' ? 'CC0' : 'CC BY 4.0'}
            </button>
          ))}
        </div>
        <p className={styles.license}>{t(license === 'CC0-1.0' ? 'packPublish.license' : 'packPublish.license_ccby')}{d.source === 'cc0' ? ' ' + t('packPublish.cc0Stays') : ''}</p>
      </div>
      {shared ? (
        <label className={page.field}>
          <span>{kind === 'media' ? packText('updating') + ' · ' : ''}{t('publish.notes')}</span>
          <input value={d.notes} onChange={e => set({ notes: e.target.value })} placeholder={t('publish.notesHint')} maxLength={500} />
        </label>
      ) : null}
      <label className={page.agree}>
        <input type="checkbox" data-pack-publish-agree="" checked={agreed} disabled={!going.length || !src || !me || locked} onChange={e => setConsent(e.target.checked ? scope : null)} />
        <span>{words('confirm').replace('{license}', license === 'CC0-1.0' ? 'CC0 1.0' : 'CC BY 4.0')}</span>
      </label>
      <p className={styles.license}>{review}</p>
    </LockedRows>
  </>;
  const pending = issue && !locked ? (
    <button type="button" className={styles.issue} onClick={() => focus(issue.selector)} title={issue.text}>
      <span>{issue.text}</span><ArrowUpRight size={14} aria-hidden />
    </button>
  ) : null;
  const send = (
    <PublishGo sharing={sharing} className={page.go} onClick={publish} disabled={Boolean(issue) || locked}
      label={t('filmPublish.submit')} data={{ 'data-pack-publish-go': '', 'data-pack-publish-submit': '' }} />
  );
  return (
    <div className={mediaOnly ? `${page.page} ${styles.editor}` : page.page} ref={form} data-community-scroll="" data-pack-publish="">
      <div className={page.bar}>
        {mediaOnly && <button type="button" className={page.tool} data-pack-return="" disabled={locked}
          onClick={() => { draft.keep(d); browseMaterials(); }}><ChevronLeft size={15} />{library('communityPacks')}</button>}
        <span className={`${page.state} ${styles.status}`} role="status">
          {scanning ? <><Loader2 size={13} className={page.spin} aria-hidden />{t('assetDrawer.shareChecking')}</>
            : saved === false && !sharing.busy ? <span className={styles.warn}>{packText('notSaved')}</span> : saved && !sharing.busy ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}
        </span>
        {mediaOnly ? <>
          <FilePackSteps step={confirm ? 3 : 2} />
          <RightSidebarToggle open={panel} data-pack-sidebar-toggle="" onClick={() => {
            setPanel(!panel);
            if (!panel) requestAnimationFrame(() => form.current?.querySelector('[data-pack-sidebar]')?.scrollIntoView({ block: 'nearest' }));
          }} />
        </> : <>
          {pending}
          <button type="button" className={`${page.tool} ${page.line} ${styles.settings}`} aria-label={t('articleEditor.settings')} aria-pressed={panel}
            onClick={() => setPanel(p => !p)}><Settings2 size={15} aria-hidden /><span>{t('articleEditor.settings')}</span></button>
          {send}
        </>}
      </div>
      <div data-pack-workspace="" className={mediaOnly ? styles.workspace : `${page.sheet} ${panel ? page.withPanel : ''}`}>
        {mediaOnly && confirm ? (
          <div ref={column} className={`${styles.column} ${styles.confirm}`}>
            <h1 tabIndex={-1} data-step-heading="">{packText('permissions')}</h1>
            {permissions}
          </div>
        ) : (
          <div ref={column} className={styles.column} {...lockedWhile(sharing.busy)}
            onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(Boolean(into && !locked)); } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
            onDrop={e => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files]); }}>
            {mediaOnly && <>
              <h1 tabIndex={-1} data-step-heading="">{packText('contribute')}</h1>
              {!signedIn && accountPrompt}
            </>}
            <header className={styles.head}>
              {cover && !mediaOnly ? (
                <div className={styles.sample}>
                  <span>{t('packPublish.cover')}</span>
                  <div className={styles.picture} title={baseName(cover.path)}><Picture item={cover} sticker={false} /></div>
                </div>
              ) : null}
              <div className={styles.fields}>
                <label className={page.field}>
                  <span>{kind === 'media' ? packText('packName') : t(pack ? 'publish.packName' : 'assetDrawer.shareItemTitle')}<small>{title.length} / 60</small></span>
                  <input value={name} onChange={e => updateTitle(e.target.value)} placeholder={kind === 'media' ? packText('packExample') : t(pack ? 'assetDrawer.sharePackTitle' : 'assetDrawer.shareItemTitle')}
                    data-pack-publish-title="" maxLength={60} aria-invalid={reserved} />
                </label>
                {reserved ? <p className={styles.warn}>{words('reserved')}</p> : null}
                <label className={page.field}>
                  <span>{t('publish.about')}<small>{about.length} / 300</small></span>
                  <textarea data-pack-publish-about="" value={d.about} onChange={e => set({ about: e.target.value })} rows={3}
                    placeholder={words('describe')} maxLength={300} aria-invalid={about.length > 0 && about.length < 10} />
                </label>
                {mediaOnly && tagInput}
                {badTags && <p className={styles.warn}>{packText('tagLimit')}</p>}
              </div>
            </header>

            <div className={styles.files}>
              <h2>{words('files')}</h2>
              {found ? <span aria-live="polite" data-pack-publish-summary="">{summary}</span> : null}
              {excluded ? (
                <button type="button" aria-pressed={filtering} onClick={() => setExcludedOnly(!filtering)}>
                  {words(bad.length === excluded ? 'skipped' : 'excluded').replace('{n}', String(excluded))}
                </button>
              ) : null}
              {kind === 'media' && !folder && found && !filtering && !found.overflow &&
                <button type="button" className={styles.append} disabled={locked || (mixed ? all : going).length >= MAX_ITEMS} onClick={() => setAdding(true)} data-pack-append="">
                  <Plus size={14} aria-hidden /><span>{packText(mixed ? 'library' : 'select')}</span>
                </button>}
            </div>
            <p className={styles.hint}>{kind === 'media' ? packText('contents') : t(`packPublish.hint_${kind}`) + ' · ' + t('packPublish.limit').replace('{n}', String(MAX_ITEMS))}</p>
            {failed && you.who?.signedIn ? (
              <p role="alert" className={styles.warn}>{words('failed')} <button type="button" data-pack-retry="" onClick={() => setRetry(n => n + 1)}>{t('assetDrawer.shareRetry')}</button></p>
            ) : null}
            {found?.overflow || going.length > MAX_ITEMS ? <p role="alert" className={styles.warn} data-pack-overflow="" tabIndex={-1}>{words('folderLimit')}</p> : null}
            {invalidPart ? <p role="alert" className={styles.warn} data-pack-sections="" tabIndex={-1}>{words('sectionLimit')}</p> : null}
            {fileError ? <p role="alert" className={styles.warn}>{fileError}</p> : null}
            {folder || parts.length ? (
              <div className={styles.parts} role="group" aria-label={t('communityAssets.sections')}>
                {[null, ...parts].map(p => (
                  <button key={p ?? ''} type="button" aria-pressed={!filtering && part === p} onClick={() => choosePart(p)} data-pack-publish-part={p ?? ''}>
                    {p ?? t('assetDrawer.all')}<small>{p === null ? all.length : all.filter(it => it.part === p).length}</small>
                  </button>
                ))}
                {folder ? (naming !== null ? (
                  <input autoFocus value={naming} onChange={e => setNaming(e.target.value)} placeholder={t('assetDrawer.newPartName')} maxLength={40} aria-label={t('assetDrawer.newPart')}
                    onKeyDown={e => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') setNaming(null);
                    }} onBlur={() => void makePart()} />
                ) : <button type="button" className={styles.newPart} disabled={locked || parts.length >= MAX_SECTIONS} onClick={() => setNaming('')}><Plus size={14} aria-hidden />{t('assetDrawer.newPart')}</button>) : null}
              </div>
            ) : null}

            <div className={`${styles.grid} ${square ? styles.square : ''} ${over ? styles.over : ''}`} data-pack-publish-items={shown.length} tabIndex={-1}>
              {shown.map(it => {
                const included = going.includes(it);
                const problem = mediaOnly && it.problem === 'too-large' && it.media === 'image' ? packText('imageSize') : it.problem ? t(`assetDrawer.${PROBLEM[it.problem]}`) : !canShare(it, kind) ? t(`packPublish.unfit_${kind}`) : '';
                const label = baseName(it.path);
                return (
                  <div key={it.path} className={styles.thing} data-left={!included || undefined} data-problem={it.problem || undefined} data-pack-publish-item={it.path}>
                    <div className={styles.picture} title={label}>
                      <Picture item={it} sticker={square} />
                      {kind === 'media' && it.media && !it.problem &&
                        <button type="button" className={styles.preview} data-pack-preview={it.path}
                          aria-label={library('preview') + ' · ' + label} disabled={locked} onClick={() => setPreview(it.path)}>
                          <Maximize2 size={18} aria-hidden />
                        </button>}
                      {problem ? <AlertTriangle className={styles.alert} size={22} aria-hidden /> : (
                        <input type="checkbox" data-pack-include={it.path} aria-label={words('include').replace('{name}', () => label)}
                          checked={included} onChange={() => toggle(it)} disabled={locked} />
                      )}
                      {cover?.path === it.path ? <span className={styles.coverMark}>{t('packPublish.cover')}</span>
                        : kind === 'media' && included && visual(it) ? (
                          <button type="button" className={styles.setCover} data-pack-cover={it.path} onClick={() => set({ cover: it.path })}>{t('packPublish.setCover')}</button>
                        ) : null}
                      <button type="button" className={styles.more} aria-label={t('work.more')} disabled={locked}
                        onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, items: menuOf(it) }); }}>
                        <MoreHorizontal size={15} aria-hidden />
                      </button>
                    </div>
                    <input value={titleOf(it)} onChange={e => rename(it, e.target.value)} maxLength={60} disabled={!included}
                      aria-label={t('assetDrawer.shareItemTitle')} placeholder={t('assetDrawer.shareItemTitle')} title={label} data-empty={included && !titleOf(it).trim() || undefined} />
                    {problem ? <small className={styles.problem}>{problem}</small> : (
                      <small>{[it.ext.toUpperCase(), size(it.bytes), it.durationMs ? length(it.durationMs) : ''].filter(Boolean).join(' · ')}</small>
                    )}
                  </div>
                );
              })}
              {into && !filtering ? (
                <button type="button" className={styles.add} disabled={locked || all.length >= MAX_ITEMS} onClick={() => void add()} data-pack-publish-add="">
                  <Plus size={20} aria-hidden /><span>{t('packPublish.add')}</span>
                </button>
              ) : null}

            </div>
            {into ? <p className={styles.hint}>{words('folderChange')}</p> : null}
            <input ref={input} type="file" accept={kind === 'media' ? acceptMedia : undefined} multiple hidden onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void add(files); }} />
          </div>
        )}
        {panel && (mediaOnly ? (
          <FilePackPreview key={confirm ? 'review' : 'details'} items={going} titleOf={titleOf} title={title} about={about} author={shownName} cover={cover}
            summary={publicSummary} tags={tags.slice(0, 8)} excluded={excluded} confirm={confirm}
            changeCover={() => setChoosingCover(true)} onPreview={setPreview} />
        ) : <aside ref={sidebar} className={page.panel} aria-label={t('articleEditor.settings')}>{permissions}</aside>)}
      </div>
      {mediaOnly && <div className={styles.foot}>
        {confirm && <button type="button" className={page.tool} data-pack-back="" disabled={locked}
          onClick={() => changeStep(false)}><ChevronLeft size={15} />{packText('back')}</button>}
        <div>{pending || (!sharing.busy && !scanning && <span>{publicSummary}</span>)}</div>
        {confirm ? send : <button type="button" className={page.go} data-pack-confirm="" disabled={!!issue || locked}
          onClick={() => changeStep(true)}>{packText('next')} · {packText('rights')}<ArrowRight size={15} /></button>}
      </div>}
      {choosingCover && <PublishDialog title={packText('cover')} onClose={() => setChoosingCover(false)}>
        <div className={styles.covers} data-pack-cover-picker="">
          {going.filter(visual).map(it => <button type="button" key={it.path} aria-pressed={it.path === cover?.path}
            onClick={() => { set({ cover: it.path }); setChoosingCover(false); }}>
            <div className={styles.picture}><Picture item={it} /></div>
            <span>{titleOf(it)}</span>
          </button>)}
        </div>
      </PublishDialog>}
      {menu && !locked ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
      {adding && <MediaPackStart onClose={() => setAdding(false)} append={{ libraryOnly: mixed, included: (mixed ? all : going).map(it => it.path), add: append }} />}
      {at >= 0 && <AssetViewer quickLook list={previews.map(viewed)} at={at} lang={language}
        onAt={next => setPreview(previews[next]!.path)} onClose={() => setPreview(null)}
        about={one => one.kind === 'file' && one.file.name} />}
    </div>
  );
}
