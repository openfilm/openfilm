/**
 * Publishing a film (Publish ▾ Film, after its project is picked): a page in two columns, as video sites lay out their
 * upload's details (River, 2026-12-06, picking design A of two: "用A"). At the left, what is written of it, in cards:
 *   - its details: its title and its 简介 (each with how much is written; the 简介 no longer than a card holds, the
 *     rest said in the 说明), as a video site's title and description, its tags written in it (lib/film-tags);
 *   - its cover: the project's, which its card shows, or a frame of the film or a picture put in its place
 *     (library/FilmCoverPicker);
 *   - More, folded until opened, holding all that need not be filled (River, 2026-12-06: to make publishing simpler,
 *     what is optional goes in More, folded at first): first its description (its README.md: library/FilmReadmeEditor; first in More),
 *     its chapters (library/FilmChapters, set with or without its render), the article it goes with, its
 *     collection, its languages (its kind is the reviewers' to give, so River dropped the field), what goes
 *     with it for those who remix it, with its licence (opened by itself when that is more than may go), and,
 *     published again, what changed.
 * At the right, staying in view: the film as it will be seen, whose it is, where its render stands (made in the
 * background as it is published when it has none or the film changed since; one made before, or a video picked, put
 * in instead; one being made here stopped by Cancel, as River asked); then the checks, each
 * as it is now and a press from where it is put right, the person's word that it is theirs, and Publish, which goes on
 * in the background. Preview shows its page as it will
 * read; published, the page is its own page, under review.
 *
 * The draft (its words, languages, chapters, the collection it goes in) is kept on this computer, by project,
 * until it is published, once the person has written in it.
 *
 * A film shared before is edited here too (作品管理's 编辑, FilmEditPage), with no project to begin with: what is written
 * of it, its cover and its chapters are changed, and its video stays as the Community plays it (sent as its words alone:
 * the film library's `community/edit`). Its video is changed only from the card beside the film, by picking a project on
 * this computer, which is exported again and sent in its place, never a video picked (River, 2026-12-10: "what is
 * uploaded is always the project's export, never a video uploaded by hand, so that it is right"; 2026-12-11, whose
 * projects were all gone while the page named one at its top: "the project interaction at the top is wrong: editing a
 * film should pick a local project on the right to replace it; changing its video means picking a local project and
 * importing it again"). Its words start as the Community has them now, or as they were sent last while that is in
 * review; a change still in review is taken back before another is sent. A film has no versions to the person: it is
 * changed and reviewed again (River, 2026-12-10: "a film has no versions").
 */
import * as React from 'react';
import { BookOpen, Check, ChevronDown, ChevronRight, Circle, CircleAlert, Eye, FolderOpen, Loader2, Maximize2, PenLine, Undo2 } from 'lucide-react';
import { api, projectEvents } from '@/api';
import { openActivity, useActivities } from '@/lib/activities';
import { onProjectCoverChange } from '@/lib/projects-page';
import { useLanguage, useT } from '@/i18n';
import { usePart } from '@/studio/parts';
import { shareApi, type FilmPart, type FilmShareable } from '@/lib/community-share';
import { namesFor } from '@/lib/community-share-names';
import { askSignIn } from '@/lib/sign-in-gate';
import { usePublicMaker } from '@/lib/community-profiles';
import { inLanguage } from '../PluginWords';
import { usePlugins } from '@/lib/plugins';
import { showPluginsLine } from '@/lib/plugins-window';
import { makerName } from '@/lib/library';
import { sizeOf, useFilms, type FilmChapter, type FilmExample } from '@/lib/film-pages';
import { elsewhereShown } from '@/lib/film-elsewhere';
import { entryTags, tagParts, tagsIn, withoutTags, withTags } from '@/lib/film-tags';
import { workUrl } from '@/lib/work-links';
import { exampleEntry } from '@/lib/community-social';
import { WORDS_LANGUAGES, filmWordsLanguage } from '@/lib/film-language';
import { librariesSaid } from '@/lib/web-libraries';
import { useMyWorks } from './MyWorks';
import { PickFilm } from './PublishFlows';
import { useFilmSaid, useSharing, useWho } from './CommunityShare';
import { PublishGo, PublishSteps, lockedWhile } from './PublishProgress';
import { MakerMark } from './CommunityHome';
import { FilmPage } from './FilmPage';
import { AddToCollection, putInCollection } from './FilmCollections';
import { FilmPlayer, type FilmPlayerHandle } from './FilmPlayer';
import { FilmSourceRepair } from './FilmSourceRepair';
import { FilmReview } from './FilmReview';
import { FilmCoverPicker, useFilmCover, type CoverFrames } from './FilmCoverPicker';
import { FilmModelField } from './FilmModelField';
import { FilmElsewhereField } from './FilmElsewhereField';
import { ChaptersDialog, ChaptersLine } from './FilmChapters';
import { ArticleLink, ReadmeText, ReadmeWindow, useFilmReadme } from './FilmReadmeEditor';
import { MenuSelect } from '../MenuSelect';
import { MakerPicture } from './WorkPage';
import { Toast, useToast } from '../Toast';
import page from './ArticleWritePage.module.css';
import styles from './FilmPublishPage.module.css';

/** A film being published, as this computer keeps it until it is. */
interface FilmDraft {
  videoOnly?: boolean;
  title: string;
  /** its description, its tags written in it (lib/film-tags) */
  about: string;
  /** a draft kept before 2026-12-27, whose tags were a field of their own, with none in it: its film's still to be put in its description */
  tags?: string;
  /** the language its words are in; what is spoken in it: `same` (that language), `none`, or another */
  words: string; spoken: string;
  /** its chapters as the person left them; null: as its timeline gives them */
  chapters: FilmChapter[] | null;
  notes: string;
  /** the parts chosen beside its edit, which always goes */
  chosen: Record<string, boolean>;
  /** the models it was made with, as chosen or written (lib/film-models) */
  models: string[];
  /** where else it can be watched: its address on each platform it was posted on (lib/film-elsewhere) */
  elsewhere: string[];
  /** its kind, as a reviewer gave it when it was listed: kept as it is edited */
  category?: string;
  /** a film edited: a picture put in place of its poster (a JPEG, base64), the project's cover left as it is */
  poster?: string;
  /** a film edited: the project picked to replace its video (none: kept as the Community plays it) */
  project?: string;
  /** the collection of theirs it goes in once published (library/FilmCollections AddToCollection): a collection's id,
   *  `new:<title>` a new one; none: none. Kept with the rest, so a draft opened again has it (#712) */
  collection?: string;
}
const BLANK: FilmDraft = { title: '', about: '', words: '', spoken: 'same', chapters: null, notes: '', chosen: {}, models: [], elsewhere: [] };
/* kept by project for a film published, by the film for one edited (`@<owner>/<name>`: a project's id never begins with @) */
const draftAt = (key: string) => `openfilm.film-draft:${key}`;
const editKey = (owner: string, name: string) => `@${owner}/${name}`;
/** What was kept with its tags in a field of their own, as until 2026-12-27: those in its description. */
const joined = (kept: Partial<FilmDraft>): Partial<FilmDraft> => (kept.tags?.trim()
  ? { ...kept, about: withTags(kept.about ?? '', kept.tags.split(/[,，、#\s]+/).filter(Boolean)), tags: undefined } : kept);
const readKept = (key: string): Partial<FilmDraft> | null => {
  try { const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown; return raw && typeof raw === 'object' ? joined(raw as Partial<FilmDraft>) : null; } catch { return null; }
};
const readDraft = (key: string) => readKept(draftAt(key));
function keepDraft(key: string, draft: FilmDraft) { try { localStorage.setItem(draftAt(key), JSON.stringify(draft)); } catch { /* storage full or off: not kept */ } }
function clearDraft(key: string) { try { localStorage.removeItem(draftAt(key)); } catch { /* off */ } }

/** With the tag of the activity it is published for in its description, where its author sees it. */
const taggedFor = (draft: FilmDraft, entry: string | null): FilmDraft => (entry ? { ...draft, about: withTags(draft.about, [entry]) } : draft);

/** How wide the project's cover is drawn to be seen large (FilmCoverPicker): as a film 1920 wide is drawn at that
 * width, its own size (the card's is drawn as at 480). */
const COVER_LARGE_W = 1920;

/**
 * A picture put in place of a film's poster as it is edited, as the Community takes one: a JPEG of at most 1920 pixels
 * across and under a megabyte (studio/server community-share.mjs PICTURE_MAX_BYTES), as base64. Rejects a picture this
 * computer cannot draw.
 */
async function posterOf(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const picture = await new Promise<HTMLImageElement>((done, fail) => { const img = new Image(); img.onload = () => done(img); img.onerror = () => fail(new Error('not a picture')); img.src = url; });
    for (const [most, quality] of [[1920, 0.88], [1600, 0.82], [1280, 0.78], [960, 0.72]] as const) {
      const scale = Math.min(1, most / Math.max(1, picture.naturalWidth));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
      canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL('image/jpeg', quality).split(',')[1] ?? '';
      if (jpeg && jpeg.length * 0.75 < 1000 * 1024) return jpeg;
    }
    throw new Error('too large');
  } finally { URL.revokeObjectURL(url); }
}
/* what went out last of a film, by the film: its next edit starts from it while the Community does not list that yet
   (its first version, or a change, in review or sent back) */
const sentAt = (owner: string, name: string) => `openfilm.film-sent:${owner}/${name}`;
const readSent = (owner: string, name: string) => readKept(sentAt(owner, name));
function keepSent(owner: string, name: string, draft: FilmDraft) { try { localStorage.setItem(sentAt(owner, name), JSON.stringify({ ...draft, notes: '', poster: undefined, project: undefined, collection: undefined })); } catch { /* not kept */ } }
/** A film's words as the Community lists it, as a draft: its chapters only when they are not its timeline's as it is now. */
function listedDraft(f: FilmExample, timeline: readonly FilmChapter[]): Partial<FilmDraft> {
  const words = f.language ?? '';
  const chapters = f.segments ?? [];
  return {
    title: f.title.slice(0, 80), about: withTags(f.description ?? '', f.tags ?? []), models: f.models ?? [], elsewhere: f.elsewhere ?? [], words,
    spoken: !f.spoken || f.spoken === words ? 'same' : f.spoken,
    chapters: chapters.length && JSON.stringify(chapters) !== JSON.stringify(timeline) ? chapters : null,
    ...(f.category ? { category: f.category } : {}),
  };
}
/**
 * A draft with what it leaves blank taken from the film as it went out: what was written in it stays, and a draft kept
 * with nothing written (as one opened before, saved as it opened, was) starts from the film again, not empty. A
 * description of tags alone (an activity's) is one with nothing written: the film's, those tags in it.
 */
function blanksFilled(draft: FilmDraft, from: Partial<FilmDraft>): FilmDraft {
  const blank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  const next = { ...draft } as Record<string, unknown>;
  for (const [k, v] of Object.entries(from)) if (k !== 'notes' && k !== 'poster' && k !== 'project' && k !== 'about' && blank(next[k]) && !blank(v)) next[k] = v;
  if (from.about && !withoutTags(draft.about)) next.about = withTags(from.about, tagsIn(draft.about));
  else if (from.about && draft.tags === '') next.about = withTags(draft.about, tagsIn(from.about));
  return { ...(next as unknown as FilmDraft), tags: undefined };
}

/**
 * Autosizing words, as the article page's head: a title or a line. With no `max` it takes all that is written or pasted,
 * so that nothing is cut without the person seeing it. With `lines`, Return starts a new line and a pasted text keeps
 * its lines (the film's 简介, as a video's description takes them), and each tag in it is in the accent's colour as it is
 * written: the words are drawn behind the field, whose own are clear. Without, it is one line.
 */
function Words({ value, onChange, placeholder, className, max, lines }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; max?: number; lines?: boolean }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  const field = (
    <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} maxLength={max} spellCheck
      onChange={(e) => onChange(lines ? e.target.value : e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter' && !lines) e.preventDefault(); }} />
  );
  return !lines ? field : (
    <span className={styles.tagged}>
      <span className={`${className} ${styles.drawn}`} aria-hidden data-film-about-drawn="">
        {tagParts(value).map((part, i) => (part.tag ? <b key={i} data-film-about-tag={part.tag}>{part.text}</b> : part.text))}{'\u200b'}
      </span>
      {field}
    </span>
  );
}

/**
 * The most a film's 简介 holds (its card and search line; the Community takes 10 to 300), and what it is as sent: its
 * lines as written, each without spaces at its ends or runs of them, one empty line between paragraphs at the most. Its
 * page shows the lines, a card runs them on (River, 2026-12-10: "the description should take line breaks, it can't at all now").
 */
const ABOUT_MAX = 300;
const aboutAsSent = (text: string) => text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[^\S\n]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** A project's file by its path, as Studio serves its pictures (`what: poster`) and frames. */
const projectMedia = (projectId: string, path: string, more = '') => `/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(path)}${more}`;

export function FilmPublishPage({ projectId, editing = null, suggested = null, entry = null, onPick, onProject }: {
  /** the project it is made from; null: a film edited whose video stays as the Community plays it */
  projectId: string | null;
  /** the film edited (作品管理's 编辑), whatever the project was shared as */
  editing?: { owner: string; name: string } | null;
  /** the tag of the activity it is published for: on it already */
  entry?: string | null;
  /** the project here the film edited was shared from, offered beside its video */
  suggested?: { id: string; name: string } | null;
  /** a project to be picked to replace its video (its picker opened) */
  onPick?: () => void;
  /** a project to replace its video; null: its video kept as the Community plays it */
  onProject?: (id: string | null) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const filmShare = usePart('community.film');
  const said = useFilmSaid();
  const you = useWho();
  const sharing = useSharing(said, { line: editing ? `film-publish:@${editing.owner}/${editing.name}` : `film-publish:${projectId}` });
  const me = you.who?.profile?.name ?? null;
  const profile = usePublicMaker(me ?? '');
  const films = useFilms();
  const plugins = usePlugins();

  /* what of the project would go (the film library's: its parts, render, chapters), read again once a render is made;
     none with no project (a film edited, its video kept as listed) */
  const [film, setFilm] = React.useState<(FilmShareable & { chapters?: FilmChapter[] }) | null>(null);
  const [filmError, setFilmError] = React.useState<string | null>(null);
  const [read, setRead] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    setFilmError(null);
    if (!projectId) return () => {};
    if (!filmShare) { setFilmError(t('publish.renderStopped')); return () => {}; }
    void filmShare.read(projectId).then((r) => { if (live) setFilm(r); }, (e) => { if (live) setFilmError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [projectId, read, filmShare, t]);
  /* read again as its project changes, wherever it is changed (its edit, an agent, its files), and as the page comes
     back in sight, so what is checked is the project as it is now (River, 2026-12-06: the checks before publishing should update live too);
     not while its render is made, which writes as it goes (it is read once that ends) */
  const quiet = React.useRef(false);
  React.useEffect(() => {
    if (!projectId) return undefined;
    let soon: number | undefined;
    const again = () => { window.clearTimeout(soon); soon = window.setTimeout(() => { if (!quiet.current) setRead((n) => n + 1); }, 700); };
    const stop = projectEvents(projectId, (event) => { if (event.type === 'files' || event.type === 'followed' || event.type === 'restored') again(); });
    const seen = () => { if (document.visibilityState === 'visible') again(); };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('focus', seen);
    return () => { stop(); window.clearTimeout(soon); document.removeEventListener('visibilitychange', seen); window.removeEventListener('focus', seen); };
  }, [projectId]);
  /* whether it opens for one who makes it their own is looked at as the page opens (it runs while the person writes):
     read again until it is done */
  const checking = film?.check?.state === 'checking';
  React.useEffect(() => {
    if (!checking) return undefined;
    const id = window.setTimeout(() => { if (!quiet.current) setRead((n) => n + 1); }, 1500);
    return () => window.clearTimeout(id);
  }, [checking, film]);

  /* the draft: what was kept of it, else (a film shared before) its words as the Community has them, else its
     project's name, and the language its subtitles are written in, else English (lib/film-language). A film edited
     keeps its own, whichever project replaces its video (one kept before by its project, as an edit was until
     2026-12-11, is read then) */
  const draftKey = editing ? editKey(editing.owner, editing.name) : projectId ?? '';
  const [start] = React.useState(() => readDraft(draftKey) ?? (editing && projectId ? readDraft(projectId) : null));
  const [d, setD] = React.useState<FilmDraft>(() => {
    const { kind: _kind, ...rest } = (start ?? {}) as Partial<FilmDraft> & { kind?: string };
    return taggedFor({ ...BLANK, ...rest }, entry);
  });
  /* written in here (or kept so): only then is it kept as a draft, and a film shared before no longer starts afresh */
  const [touched, setTouched] = React.useState(Boolean(start));
  const [seeded, setSeeded] = React.useState(false);
  const set = (patch: Partial<FilmDraft>) => setD((now) => ({ ...now, ...patch }));
  const edit = (patch: Partial<FilmDraft>) => { setTouched(true); set(patch); };
  /* the film it is: the one edited, else the one the project was shared as (its next version), else one of its own */
  /* A playback-only submission is a new listing. Never replace or rebind a shared project. */
  const playbackOnly = Boolean(projectId && !editing && d.videoOnly === true);
  /* a clip's own file can be picked again here; a colour file is one its style names, set again in the inspector */
  const repairable = (film?.problem === 'remix-outside' || film?.problem === 'remix-missing') && !/\.(?:ctf|clf|cube)$/i.test(film.file ?? '');
  const of = playbackOnly ? null : editing ?? (film?.shared ? { owner: film.shared.owner ?? me ?? '', name: film.shared.name } : null);
  const ofKey = of ? `${of.owner}/${of.name}` : '';
  /* a film edited, as the Community lists it: its video, poster and chapters while no project replaces them (null: not
     listed, its first version still in review or sent back; undefined: the list still read) */
  const listing = editing ? (films === null ? undefined : films.find((f) => f.id === `${editing.owner}.${editing.name}`) ?? null) : null;
  /* its video kept as listed: no project, and a listing to keep it from */
  const keeps = Boolean(editing) && !projectId;
  const videoOnly = playbackOnly || (keeps && listing?.videoOnly === true);
  /* the person's works: how the film stands (a change in review is taken back before another is sent), the names their films have */
  const mine = useMyWorks();
  /* shared for an activity that asks for its post elsewhere as well: the way back, to hand both in */
  const handOn = useActivities()?.find((one) => one.running && one.join?.by === 'post' && one.tag === entry);
  const works = mine.read && mine.read !== 'failed' ? mine.read.works : null;
  const work = of ? works?.find((w) => w.key === `films/${of.owner}/${of.name}`) : undefined;
  const inReview = Boolean(work && (work.state === 'reviewing' || work.pending === 'reviewing'));
  React.useEffect(() => {
    if (seeded || (projectId && !film && !filmError)) return;
    if (!of) { setSeeded(true); return; }
    /* kept before whose it is was (its name alone): the person's, once their name is known (none signed in: nothing to read) */
    if (!of.owner) { if (you.who) setSeeded(true); return; }
    if (films === null || mine.read === null) return;
    const listing = films.find((f) => f.id === `${of.owner}.${of.name}`);
    const sent = readSent(of.owner, of.name);
    const pending = Boolean(work && (['reviewing', 'changes', 'uploading', 'interrupted'].includes(work.state) || work.pending === 'reviewing' || work.pending === 'changes' || work.pending === 'interrupted'));
    const from = (pending && sent) || (listing ? listedDraft(listing, film?.chapters ?? (projectId ? [] : listing.segments ?? [])) : null) || sent;
    if (from) setD((now) => taggedFor(blanksFilled(now, from), entry));
    setSeeded(true);
  }, [seeded, film, filmError, ofKey, films, mine.read, work, you.who]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a film of its own: titled as its project until the person writes one */
  React.useEffect(() => { if (film && !film.shared && !editing && !d.title) set({ title: film.title.slice(0, 80) }); }, [film]); // eslint-disable-line react-hooks/exhaustive-deps
  /* its language: the one chosen (in its draft, or as the Community lists it), else its subtitles', else English */
  const words = filmWordsLanguage(d.words, film?.subtitles);
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => { const id = window.setTimeout(() => { if (!sharing.done && touched) { keepDraft(draftKey, d); setSavedAt(Date.now()); } }, 400); return () => window.clearTimeout(id); }, [d, draftKey, sharing.done, touched]);
  /* and as the page goes (another project picked for a film edited, which opens the page anew), not a moment later */
  const keepNow = React.useRef<() => void>(() => {});
  keepNow.current = () => { if (!sharing.done && touched && draftKey) keepDraft(draftKey, d); };
  React.useEffect(() => () => keepNow.current(), []);
  /* a film edited: the project picked to replace its video is part of its draft */
  React.useEffect(() => { if (editing && (d.project ?? null) !== projectId) edit(projectId ? { project: projectId } : { project: undefined }); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  /* its changes given up: as the Community has it again, its video too */
  const discard = () => {
    clearDraft(draftKey); keepNow.current = () => {};
    setTouched(false); setSavedAt(null); setD(BLANK); setSeeded(false);
    if (projectId && editing) onProject?.(null);
  };
  /* a change in review taken back, so this one can be sent */
  const [withdrawing, setWithdrawing] = React.useState(false);
  const withdraw = () => {
    if (!work) return;
    setWithdrawing(true);
    void shareApi.withdraw(work.latest).then(() => mine.reload(), (e) => toast.showError(e instanceof Error ? e.message : String(e))).finally(() => setWithdrawing(false));
  };

  /* its chapters being changed, in their window (library/FilmChapters) */
  const [chaptersOpen, setChaptersOpen] = React.useState(false);
  /* 更多, folded until opened; come to for an activity, its tag is in it and is seen */
  const [moreOpen, setMoreOpen] = React.useState(Boolean(entry));
  const [preview, setPreview] = React.useState(false);
  const [agreed, setAgreed] = React.useState(false);
  const changeMode = (only: boolean) => {
    setAgreed(false);
    edit({ videoOnly: only });
  };
  const [readme, setReadme] = React.useState('');
  /* its description as it is sent: its lines as written, tidied (aboutAsSent) */
  const about = aboutAsSent(d.about);
  /* what is said in it, its tags at its ends aside: the Community takes no film described by tags alone */
  const written = withoutTags(about).length;
  /* the models it was made with, as a draft kept before there were any may lack them */
  const models = Array.isArray(d.models) ? d.models : [];
  /* its addresses elsewhere, those that are a film's on a platform known here; and its own here, once it is listed */
  const elsewhere = React.useMemo(() => elsewhereShown(d.elsewhere).map((one) => one.href), [d.elsewhere]);
  const listedHere = of ? films?.find((f) => f.id === `${of.owner}.${of.name}`) : undefined;
  const ownLink = of && listedHere ? workUrl(exampleEntry({ id: listedHere.id, owner: of.owner, shared: true })) : null;
  const readmeId = React.useId();
  const player = React.useRef<FilmPlayerHandle>(null);

  /* its render is not made here: Publish makes it in the background when it has none or the film changed since, so the
     page has no Export of its own (River, 2026-12-11: "no need for the export button: Publish exports, in the background").
     An export of it made before can be put in as its render, one this run of Studio made (River, 2026-12-04, forwarding a
     person who had exported their film and exported it again); never a video picked: what goes is what OpenFilm made
     of the project (River, 2026-12-10) */
  const [putting, setPutting] = React.useState<number | null>(null);
  const [useError, setUseError] = React.useState<string | null>(null);
  const useVideo = async (from: { export: string }) => {
    if (!filmShare?.use || !projectId) return;
    setUseError(null); setPutting(0);
    try {
      await filmShare.use(projectId, from);
      setPutting(null); setRead((n) => n + 1);
    } catch (e) {
      setPutting(null);
      const code = (e as { code?: string }).code;
      setUseError(code === 'not-video' ? t('publish.renderNotVideo') : code === 'too-big' ? t('publish.renderTooBig') : e instanceof Error ? e.message : String(e));
    }
  };
  const making = putting !== null;
  quiet.current = making;
  /* the project's folder as Studio serves it: its render is played from there, as it is */
  const [folder, setFolder] = React.useState<string | null>(null);
  const [projectName, setProjectName] = React.useState('');
  React.useEffect(() => { let live = true; if (projectId) void api.read(projectId).then((r) => { if (live) { setFolder(r.folder); setProjectName(r.project.name); } }, () => {}); return () => { live = false; }; }, [projectId]);
  const render = film?.render ?? null;
  /* its render there to play: not while an export is being put in as it */
  const playable = Boolean(render) && !making;
  const renderAt = render ? Date.parse(render.at) || 0 : 0;
  /* the newest video exported of the film as it is now, when its render is not (none, or the film changed since) */
  const exported = (!render || render.stale) && filmShare?.use ? (film?.exported ?? []).find((x) => !x.stale) ?? null : null;
  // The video-only fallback is offered for missing sources. It needs an existing, current video.
  const needsVideo = playbackOnly && (!render || render.stale);
  const renderUrl = render && folder ? `${folder}${render.name.split('/').map(encodeURIComponent).join('/')}?of-original=1&v=${renderAt}` : null;
  /* shared before as this film, and the Community lists it with the parts chosen and every file of them as they are
     here, byte for byte: Publish sends what is written of it alone, its video kept as listed, and says so (community-film.mjs
     sameAsListed; River, 2026-12-11: "editing a film's details without touching its video must not upload the video
     again"). Asked of the Community once the page is here, and again as the parts chosen or the film change */
  const chosenIds = film && !playbackOnly ? film.parts.filter((p) => p.always || d.chosen[p.id]).map((p) => p.id) : [];
  const chosenKey = chosenIds.join(',');
  const [sameVideo, setSameVideo] = React.useState(false);
  React.useEffect(() => {
    setSameVideo(false);
    if (playbackOnly || !projectId || !film?.shared || !filmShare?.same) return undefined;
    let live = true;
    void filmShare.same(projectId, chosenKey.split(',')).then((same) => { if (live) setSameVideo(same); }, () => {});
    return () => { live = false; };
  }, [projectId, film, chosenKey, filmShare, playbackOnly]);
  const limits = film?.limits;
  const renderBytes = render?.bytes ?? 0;
  // A shared project encodes a smaller copy. Only a video-only submission would reuse streams from the large original.
  const shrunk = !playbackOnly && renderBytes > (limits?.renderBytes ?? Infinity);
  const duration = film?.duration ?? (keeps ? listing?.duration ?? null : null);
  /* the video the Community plays of a film edited whose video is kept: streamed, else its render's address */
  const listedVideo = keeps ? listing?.playback?.master ?? listing?.video ?? null : null;

  /* its cover: the project's, or a picture put in its place (the project's cover with it). A film edited: a picture put
     in its place goes as its poster alone (the project's cover left as it is), else the project's that replaces its
     video, else the Community's */
  const [coverAt, setCoverAt] = React.useState(Date.now);
  React.useEffect(() => onProjectCoverChange((id) => {
    if (id === projectId) setCoverAt(Date.now());
  }), [projectId]);
  const [covering, setCovering] = React.useState(false);
  const cover = useFilmCover(editing && d.poster ? `data:image/jpeg;base64,${d.poster}`
    : projectId ? `/api/projects/${encodeURIComponent(projectId)}/poster?v=${coverAt}` : listing?.picture ?? listing?.poster ?? '');
  const { poster } = cover;
  /* the project's cover opened large: drawn at its own size, not the card's (a picture put in comes as it is) */
  const posterLarge = editing && d.poster ? poster : projectId ? `${poster}&w=${COVER_LARGE_W}` : poster;
  /* whether it was put in (one that could not be is said) */
  const setCover = async (file: Blob) => {
    setCovering(true);
    try {
      if (editing) edit({ poster: await posterOf(file) });
      else if (projectId) { await api.setCover(projectId, { file }); setCoverAt(Date.now()); }
      return true;
    } catch { toast.showError(t('filmPublish.coverFailed')); return false; } finally { setCovering(false); }
  };
  /* a frame of the film picked as its cover (FilmCoverPicker), put in as a picture of one's own is: of a project here,
     its film drawn at a moment, with or without its render, from where its player is (River, 2026-12-18, #701); none
     for a film edited with no project here, whose video is kept as listed */
  const drawFrame = filmShare?.frame;
  const frames: CoverFrames | null = projectId && drawFrame && duration ? {
    duration,
    start: () => player.current?.time() ?? 0,
    frame: (ms, w) => drawFrame(projectId, ms, w),
    put: setCover,
    note: t(editing ? 'filmPublish.coverFrameFilm' : 'filmPublish.coverFrameProject'),
  } : null;
  const pickPicture = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => { const file = input.files?.[0]; if (file) void setCover(file); };
    input.click();
  };
  /* a frame of its render, so wide: each chapter's in their window */
  const renderName = render?.name ?? null;
  const frameUrl = React.useCallback((seconds: number, w: number) => (renderName && projectId ? projectMedia(projectId, renderName, `&what=frame&ms=${Math.round(seconds * 1000)}&w=${w}&v=${renderAt}`) : ''), [projectId, renderName, renderAt]);

  /* its chapters: as the person left them, else as its timeline gives them (its video kept, as the Community has them) */
  const timeline = playbackOnly ? [] : film?.chapters ?? (keeps ? listing?.segments ?? [] : []);
  const chapters = d.chapters ?? timeline;
  const writtenTags = tagsIn(about);
  const tags = entryTags(writtenTags, entry);
  const spoken = d.spoken === 'same' ? words : d.spoken;

  /* the parts chosen, and how much goes besides its render (which has a gigabyte of its own, and one larger is sent made
     smaller: never over for it) */
  const parts: FilmPart[] = chosenIds;
  const chosenTotal = film ? film.parts.filter((p) => parts.includes(p.id)).reduce((n, p) => ({ files: n.files + p.files, bytes: n.bytes + p.bytes }), { files: 0, bytes: 0 }) : { files: 0, bytes: 0 };
  const total = { files: chosenTotal.files, bytes: Math.max(0, chosenTotal.bytes - renderBytes) };
  const limitNote = limits && total.bytes > limits.bytes
    ? t('filmPublish.checkOver').replace('{size}', Math.ceil(total.bytes / 1024 ** 2).toLocaleString(language) + ' MiB').replace('{max}', limits.bytes / 1024 ** 2 + ' MiB')
    : limits && total.files > limits.files
      ? t('filmPublish.checkCount').replace('{n}', total.files.toLocaleString(language)).replace('{max}', limits.files.toLocaleString(language))
      : '';
  const over = Boolean(limitNote);
  /* more going than may go: 更多, where what goes is chosen, opened to say so */
  React.useEffect(() => { if (over) setMoreOpen(true); }, [over]);
  const labelOf = (id: FilmPart) => {
    const own = filmShare?.label?.(id);
    if (own) return own;
    const plugin = plugins.find((p) => p.id === id);
    const name = (plugin && inLanguage(plugin.title, language)) ?? id;
    return { title: name, note: t('assetDrawer.shareFilmPartNote_plugin').split('{plugin}').join(name) };
  };

  const signedIn = Boolean(you.who?.signedIn);
  /* where a check is put right: its field, the caret in it; 更多 opened first for what is in it */
  const form = React.useRef<HTMLDivElement>(null);
  const goTo = (field: string, more = false) => () => {
    if (more) setMoreOpen(true);
    window.setTimeout(() => {
      const el = form.current?.querySelector<HTMLElement>(`[data-film-field="${field}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => el?.querySelector<HTMLElement>('textarea:not(:disabled), input:not(:disabled), [data-film-readme-shown]')?.focus({ preventScroll: true }), 320);
    }, more ? 60 : 0);
  };
  /*
   * What stands between it and Publish, each as it is now (read again as the project changes, above, and as it is
   * written here), each saying what is missing rather than what is wanted, and pressed, taking the person to where it
   * is put right: who publishes it; its title; its 简介; the project (what cannot go, more than may go); its render
   * (made as it is published when there is none, so not in the way, unless one is being made now)
   */
  /* `busy`: being looked at, and not in the way meanwhile (the share waits for it itself) */
  type FilmCheck = { id: string; state: 'ok' | 'todo' | 'problem' | 'wait' | 'busy'; text: string; go?: (() => void) | undefined };
  const shownMe = profile?.displayName || (me ? makerName(me) : '');
  const checks: FilmCheck[] = [
    !you.who ? { id: 'account', state: 'wait', text: t('filmPublish.checkAccountReading') }
      : !signedIn ? { id: 'account', state: 'todo', text: t('articleEditor.checkSignIn') }
        : !me ? { id: 'account', state: 'todo', text: t('articleEditor.checkName') }
          /* a film of its own takes a name none of theirs has: their works read first */
          : !of && mine.read === null ? { id: 'account', state: 'wait', text: t('filmPublish.checkAccountReading') }
            : !of && mine.read === 'failed' ? { id: 'account', state: 'problem', text: t('works.loadFailed') }
              : { id: 'account', state: 'ok', text: t('filmPublish.checkAs').replace('{name}', shownMe) },
    ...(inReview ? [{ id: 'review', state: 'problem' as const, text: t('filmPublish.inReview'), go: () => form.current?.querySelector('[data-film-in-review]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }] : []),
    d.title.trim() ? { id: 'title', state: 'ok', text: t('filmPublish.checkTitleOk') } : { id: 'title', state: 'todo', text: t('filmPublish.checkTitleNeed'), go: goTo('title') },
    about.length > ABOUT_MAX ? { id: 'about', state: 'problem', text: t('filmPublish.checkAboutOver').replace('{n}', String(about.length - ABOUT_MAX)), go: goTo('about') }
      : written >= 10 ? { id: 'about', state: 'ok', text: t('filmPublish.checkAboutOk') }
        : { id: 'about', state: 'todo', text: written ? t('filmPublish.checkAboutShort').replace('{n}', String(10 - written)) : t('filmPublish.checkAboutNeed'), go: goTo('about') },
    /* a film edited with no project: its video as the Community plays it, or (not listed) a project to send it from */
    editing && !projectId ? (listing === undefined ? { id: 'film', state: 'wait', text: t('filmPublish.checkFilmReading') }
      : listing ? { id: 'film', state: 'ok', text: t('filmPublish.checkFilmListed') }
        : { id: 'film', state: 'todo', text: t('filmPublish.checkFilmPick'), go: onPick })
    : !film ? (filmError ? { id: 'film', state: 'problem', text: filmError } : { id: 'film', state: 'wait', text: t('filmPublish.checkFilmReading') })
      : playbackOnly ? { id: 'film', state: 'ok', text: t('filmPublish.onlyVideo') }
      : film.problem && !(over && (film.problem === 'too-big' || film.problem === 'too-many'))
        ? { id: 'film', state: 'problem', text: said(film.problem, film.file ?? '', film.file ?? '', film.detail), go: () => form.current?.querySelector('[data-film-problem]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
        : over ? { id: 'film', state: 'problem', text: limitNote, go: goTo('parts', true) }
          : { id: 'film', state: 'ok', text: t('filmPublish.checkFilmOk') },
    /* whether it opens for one who makes it their own (a file it needs not there is the film's problem, above): looked
       at as the page opened, while the person writes; publishing need not wait for it, the share does */
    ...(projectId && !playbackOnly && film && !film.problem && film.check ? [film.check.state === 'checking'
      ? { id: 'remix', state: 'busy' as const, text: t('filmPublish.checkRemixChecking') }
      : { id: 'remix', state: 'ok' as const, text: film.repairs ? t('filmPublish.checkRemixRepair').replace('{n}', String(film.repairs)) : t('filmPublish.checkRemixOk') }] : []),
    ...(!projectId ? [] : [putting !== null ? { id: 'render', state: 'wait' as const, text: t('publish.renderPutting').replace('{n}', String(Math.round(putting * 100))) }
      : needsVideo ? { id: 'render', state: 'problem' as const, text: t(exported ? 'publish.renderUseExport' : 'filmPublish.videoRequired'),
        go: () => form.current?.querySelector('[data-film-mode="video"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
      : { id: 'render', state: 'ok' as const, text: t(sameVideo ? 'filmPublish.checkVideoKept' : render && !render.stale ? 'publish.checkRender' : 'publish.checkRenderLater') }]),
  ];
  const left = checks.filter((c) => c.state !== 'ok' && c.state !== 'busy').length;
  const network = projectId && !playbackOnly && film?.check?.state === 'done' ? film.check.network : [];
  const ready = left === 0;
  /* its name in the Community: the film's it edits; a film of its own, one none of the person's films has, so that it
     never goes out as another film's next version (a project named as one shared before) */
  const taken = new Set((works ?? []).filter((w) => w.kind === 'film').map((w) => w.key.split('/').pop() ?? ''));
  const named = namesFor([{ title: d.title || 'film', media: 'film' }])[0] ?? 'film';
  let fresh = named;
  for (let n = 2; taken.has(fresh); n += 1) fresh = `${named.slice(0, 36)}-${n}`;
  const name = of?.name ?? fresh;
  const signIn = () => askSignIn('publish', { then: () => { you.read(); } });
  const publish = () => {
    /* on its way: the button says how far */
    if (sharing.busy) return;
    if (you.who && !signedIn) { signIn(); return; }
    if (!ready || !agreed || !filmShare || (projectId ? !film : !keeps || !filmShare.edit)) return;
    const owner = of?.owner ?? me ?? '';
    /* what went out, with the language it went out in, which its next edit starts from */
    const sent = { ...d, words };
    const written = {
      language: words, agreed: true as const, name, title: d.title.trim(), about, ...(d.category ? { category: d.category } : {}),
      ...(d.notes.trim() && of ? { notes: d.notes.trim() } : {}), chapters, ...(tags.length ? { tags } : {}), spoken,
      /* its addresses elsewhere, said to be none too of a film listed before: not said, they stay as they were */
      ...(models.length ? { models } : {}), ...(of || elsewhere.length ? { elsewhere } : {}),
      /* a film edited: a picture put in place of its poster */
      ...(editing && d.poster ? { poster: d.poster } : {}),
    };
    /* its words alone, its video kept as listed; else all of the project, its render made first when it is not current */
    const asked = projectId ? filmShare.share(projectId, {
      ...written, parts, ...(playbackOnly ? { videoOnly: true } : !render || render.stale ? { makeRender: true } : {}),
    }) : filmShare.edit!(written);
    sharing.start(asked, () => {
      clearDraft(draftKey);
      if (owner) keepSent(owner, name, sent);
      const into = d.collection ?? '';
      if (me && into) void putInCollection(into, `example:${me}/${name}`.toLowerCase()).catch(() => {});
    }, playbackOnly ? undefined : () => showPluginsLine('publish'));
  };

  /* The draft preview. A completed submission uses its own video below. */
  const shownFilm = React.useMemo<FilmExample>(() => ({
    id: `${me ?? 'you'}.${name}`, title: d.title.trim() || t('publish.untitled'), description: about, poster, video: keeps ? listing?.video ?? null : renderUrl, duration,
    ...(keeps && listing?.playback ? { playback: listing.playback } : {}),
    url: '', category: null, segments: chapters, owner: me ?? undefined, shared: true, tags, language: words, spoken,
    ...(models.length ? { models } : {}), ...(elsewhere.length ? { elsewhere } : {}),
    ...(videoOnly ? { videoOnly: true as const } : { contents: keeps && listing?.contents ? listing.contents : { parts, files: chosenTotal.files, bytes: chosenTotal.bytes } }),
  }), [me, name, d.title, about, poster, renderUrl, duration, chapters, tags, words, spoken, models, elsewhere, parts, chosenTotal.files, chosenTotal.bytes, t, keeps, listing, videoOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  /* its 说明 as it will read: the project's README.md; its video kept, the Community's (undefined: read there) */
  const shownReadme = React.useMemo(() => (!projectId ? undefined : readme.trim() ? { body: readme, picture: (path: string) => (/^[a-z][\w+.-]*:/i.test(path) ? null : projectMedia(projectId, path.replace(/^\.\//, ''), '&what=poster')) } : null), [readme, projectId]);
  /* the 说明 read or saved: the film is checked again once README.md comes or goes, as it goes with the film (an empty
     one held it up) */
  const readmeWas = React.useRef<string | null>(null);
  const onReadme = React.useCallback((text: string) => {
    const was = readmeWas.current;
    readmeWas.current = text;
    setReadme(text);
    if (was !== null && Boolean(was.trim()) !== Boolean(text.trim())) setRead((n) => n + 1);
  }, []);
  const readmeFile = useFilmReadme(projectId, onReadme);
  /* a film of its own, its title until the person writes one: its 说明's first heading, else its project's name */
  React.useEffect(() => {
    if (of || editing) return;
    const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(readme)?.[1]?.replace(/[`*_~]/g, '').trim();
    if (heading && (!d.title || d.title === film?.title.slice(0, 80))) set({ title: heading.slice(0, 80) });
  }, [readme, film]); // eslint-disable-line react-hooks/exhaustive-deps

  if (sharing.done) {
    const sent = sharing.job?.submission;
    const film = sent?.film?.id;
    return (
      <div className={page.page} data-community-scroll="">
        <div className={styles.reviewPage}>
          <h1>{sent?.title ?? shownFilm.title}</h1>
          {handOn ? <button type="button" className={styles.handOn} onClick={() => openActivity(handOn.id)} data-publish-hand-on="">{t('activity.handOn')}</button> : null}
          {sent?.state === 'reviewing' && film ? (
            <FilmReview film={film} submission={sent.id} at={sent.createdAt} title={sent.title}>
              <button type="button" onClick={() => showPluginsLine('studio', 'guide:film')}><BookOpen size={14} aria-hidden />{t('filmPublish.guide')}</button>
            </FilmReview>
          ) : <p>{t(sent?.state === 'approved' ? 'publishProgress.cardPublished' : 'publishProgress.cardDone')}</p>}
          <button type="button" className="mt-3 text-sm text-[var(--accent)] hover:underline" onClick={() => showPluginsLine('publish', film)}>{t('works.title')}</button>
        </div>
      </div>
    );
  }
  if (preview) {
    const banner = (
      <div className={styles.banner} data-film-preview="">
        <b>{t('articleEditor.preview')}</b><span>{t('filmPublish.previewing')}</span>
        <button type="button" onClick={() => setPreview(false)}><PenLine size={14} aria-hidden />{t('filmPublish.backToEdit')}</button>
      </div>
    );
    return <FilmPage film={shownFilm} films={films ?? []} onRemix={() => {}} pending={{ banner, readme: shownReadme }} />;
  }

  const sending = sharing.busy;
  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  /* its render, as the column beside the film says it: being made here, none, made before the film changed, ready */
  const renderState = making ? 'making' : !render ? 'none' : render.stale ? 'stale' : 'ok';
  const renderWord = { making: '', none: t('filmPublish.renderNotYet'), stale: t('filmPublish.renderChanged'), ok: t('filmPublish.renderOk') }[renderState];
  /* the 简介 at the most a card holds (or past it, from a draft kept before it was held there) */
  const aboutFull = d.about.length >= ABOUT_MAX;
  const tooLong = about.length > ABOUT_MAX;
  /* the 简介's hint sends what a card cannot hold to the 说明, first in 更多 */
  const toReadme = goTo('readme', true);
  /* a language by its name alone (中文, not 中文（中国）: the Community's Chinese is one) */
  const languageName = (l: string) => new Intl.DisplayNames([language], { type: 'language' }).of(l === 'zh-CN' ? 'zh' : l) ?? l;
  return (
    <div className={page.page} data-community-scroll="" data-film-publish={projectId}>
      <div className={page.bar}>
        <span className={page.state}>{!sending && savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}</span>
        {/* a film edited, its changes given up: as the Community has it again */}
        {of && touched && !sending ? <button type="button" className={`${page.tool} ${page.line}`} onClick={discard} data-film-discard=""><Undo2 size={15} aria-hidden />{t('filmPublish.discard')}</button> : null}
        <button type="button" className={`${page.tool} ${page.line}`} onClick={() => setPreview(true)} disabled={!film && !videoOnly} data-film-publish-preview=""><Eye size={15} aria-hidden />{t('articleEditor.preview')}</button>
      </div>

      <div className={styles.layout}>
        {/* what is written of it, in cards: its title and line, its cover, its 说明, its kind and the rest, what goes with it */}
        <div ref={form} className={styles.form} {...lockedWhile(sending || !seeded)}>
          <header className={styles.pageHead}>
            <h1>{t(of ? 'filmPublish.editTitle' : 'publishGuide.publish_film')}</h1>
            <p data-film-video-only={videoOnly || undefined}>{videoOnly ? t('filmPublish.videoNote') : of ? t('filmPublish.editNote') : t('filmPublish.pageNote').replace('{name}', projectName || film?.title || '')}</p>
          </header>
          {/* a change still in review: taken back before another is sent */}
          {inReview ? (
            <div className={styles.banner} data-film-in-review="">
              <span>{t('filmPublish.inReview')}</span>
              {work ? <button type="button" onClick={() => showPluginsLine('publish', work.key)}><Eye size={14} aria-hidden />{t('filmPublish.reviewPreview')}</button> : null}
              <button type="button" onClick={withdraw} disabled={withdrawing}>{withdrawing ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <Undo2 size={14} aria-hidden />}{t('filmPublish.withdrawReview')}</button>
            </div>
          ) : null}
          {filmError ? <p role="alert" className={styles.warn}>{filmError}</p> : null}
          {playbackOnly ? (
            <div className={styles.banner} data-film-mode="video">
              <span>{t('filmPublish.onlyVideo')}</span>
              <button type="button" onClick={() => changeMode(false)}>{t('filmPublish.withProject')}</button>
              {exported ? <button type="button" data-film-render-use="" disabled={making} onClick={() => void useVideo({ export: exported.id })}>{t('publish.renderUseExport')}</button>
                : needsVideo ? <p role="alert" className={styles.warn}>{t('filmPublish.videoRequired')}</p> : null}
              {useError ? <p role="alert" className={styles.warn}>{useError}</p> : null}
            </div>
          ) : film?.problem ? (
            <div data-film-problem="">
              <p role="alert" className={styles.warn}>{said(film.problem, film.file ?? '', film.file ?? '', film.detail)}</p>
              {projectId && repairable && film.file && film.detail ? (
                <FilmSourceRepair key={JSON.stringify([projectId, film.file, film.detail])} project={projectId} from={film.file} page={film.detail}
                  onRead={() => { setAgreed(false); setRead(n => n + 1); }}
                  {...(!editing ? { onVideo: () => changeMode(true) } : {})} />
              ) : null}
            </div>
          ) : null}

          {/* its details: its title and its 简介, what every card of it shows */}
          <section className={styles.card} data-film-publish-basics="">
            <h2>{t('filmPublish.basics')}</h2>
            <label className={styles.field} data-film-field="title">
              <span className={styles.label}>{t('filmPublish.titleLabel')}<em>{t('filmPublish.required')}</em></span>
              <Words className={styles.titleInput} value={d.title} onChange={(title) => edit({ title })} placeholder={t('publish.untitled')} max={80} />
              <small className={styles.count}>{d.title.trim().length} / 80</small>
            </label>
            <label className={styles.field} data-over={tooLong || undefined} data-film-field="about">
              <span className={styles.label}>{t('filmPublish.aboutLabel')}{tags !== writtenTags && <b data-film-entry-tag={entry ?? undefined}> #{entry}</b>}<em>{t('filmPublish.required')}</em></span>
              <Words className={styles.aboutInput} value={d.about} onChange={(next) => edit({ about: next })} placeholder={t('filmPublish.aboutPlaceholder')} max={tooLong ? undefined : ABOUT_MAX} lines />
              <small className={styles.count} data-short={written < 10 || aboutFull || undefined}>{about.length} / {ABOUT_MAX}</small>
            </label>
            {/* at the most a card holds: the rest goes in the description (River, 2026-12-06: the summary has a limit; past it, say more goes in the description) */}
            <p className={styles.fieldFoot} data-film-about={tooLong ? 'over' : aboutFull ? 'full' : ''}>
              {videoOnly ? t('filmPublish.videoAbout') : tooLong || aboutFull ? (
                <span className={styles.aboutFull}>
                  {tooLong ? t('filmPublish.aboutOver').replace('{n}', String(about.length - ABOUT_MAX)) : t('filmPublish.aboutFull').replace('{max}', String(ABOUT_MAX))}
                  <button type="button" onClick={toReadme} data-film-about-readme="">{t('filmPublish.aboutToReadme')}</button>
                </span>
              ) : t('publish.filmAboutHint')}
            </p>
            {/* the models it was made with, several at once, one's own written when it is not offered; films are found by
                them (River, 2026-12-10: "sharing a film, pick the models it was made with, several at once; films can be filtered by model") */}
            <div className={styles.field} data-film-field="models">
              <span className={styles.label}>{t('filmPublish.models')}<em>{t('filmPublish.modelsOptional')}</em></span>
              <FilmModelField models={models} onChange={(next) => edit({ models: next })} placeholder={t('filmPublish.modelsPlaceholder')} />
            </div>
            <p className={styles.fieldFoot}>{t('filmPublish.modelsHint')}</p>
            <FilmElsewhereField links={elsewhere} onChange={(next) => edit({ elsewhere: next })} link={ownLink} />
          </section>

          {/* its cover: what its card shows */}
          <section className={styles.card} data-film-publish-cover="">
            <h2>{t('filmPublish.cover')}<small>{videoOnly && d.poster ? null : t(keeps && !d.poster ? 'filmPublish.coverHintListed' : 'filmPublish.coverHint')}</small></h2>
            <FilmCoverPicker cover={cover} large={posterLarge} busy={covering} onPicture={pickPicture} frames={frames} hint={videoOnly ? 'JPG / PNG · 16:9' : editing ? t('filmPublish.coverUploadHintEdit') : undefined} />
          </section>

          {/* 更多: all that need not be filled, folded until opened */}
          <section className={styles.card} data-film-publish-more={moreOpen ? 'open' : ''}>
            <button type="button" className={styles.moreHead} onClick={() => setMoreOpen(!moreOpen)} aria-expanded={moreOpen} data-film-more="">
              <b>{t('filmPublish.more')}</b>
              {!videoOnly ? <small>{t('filmPublish.moreHint')}</small> : null}
              <ChevronDown size={18} aria-hidden />
            </button>
            {moreOpen ? (
              <div className={styles.moreBody}>
                {/* its description, first (River, 2026-12-06: the description first in More): a few lines written here; pictures,
                    headings, lists in the large window its corner opens */}
                {/* its 说明 and the article it goes with are the project's README.md: with its video kept, as the Community has them */}
                {videoOnly ? null : !projectId ? (
                  <div className={styles.row} data-film-field="readme" data-film-readme="listed">
                    <span className={styles.rowName}>{t('publish.readmeTitle')}<em>{t('filmPublish.readmeRowHint')}</em></span>
                    <div><p className={styles.fieldFoot}>{t('filmPublish.readmeInProject')}</p></div>
                  </div>
                ) : (
                <div className={styles.row} data-film-field="readme" data-film-readme="">
                  <label className={styles.rowName} htmlFor={readmeId}>{t('publish.readmeTitle')}<em>{t('filmPublish.readmeRowHint')}</em></label>
                  <div>
                    <div className={`${styles.field} ${styles.readmeField}`}>
                      <ReadmeText readme={readmeFile} id={readmeId} className={styles.readmeInput} />
                      <button type="button" className={styles.expand} onClick={readmeFile.open} disabled={!readmeFile.ready} title={t('filmPublish.readmeBig')} aria-label={t('filmPublish.readmeBig')} data-film-readme-big="">
                        <Maximize2 size={14} aria-hidden />
                      </button>
                    </div>
                    <p className={styles.fieldFoot} role={readmeFile.problem ? 'status' : undefined} data-problem={readmeFile.problem ? '' : undefined}>{readmeFile.problem ?? t('filmPublish.readmeFoot')}</p>
                  </div>
                </div>
                )}
                <div className={styles.row}>
                  <span className={styles.rowName}>{t('filmPublish.chapters')}</span>
                  <ChaptersLine chapters={chapters} duration={duration} edited={Boolean(d.chapters)} canEdit={Boolean(duration) || chapters.length > 0} onEdit={() => setChaptersOpen(true)} />
                </div>
                {projectId ? (
                  <div className={styles.row}>
                    <span className={styles.rowName}>{t('filmPublish.article')}<em>{t('filmPublish.articleHint')}</em></span>
                    <ArticleLink readme={readmeFile} />
                  </div>
                ) : null}
                {me ? (
                  <div className={styles.row}>
                    <span className={styles.rowName}>{t('collection.addTo')}<em>{t('filmPublish.collectionHint')}</em></span>
                    <AddToCollection value={d.collection ?? ''} onChange={(collection) => edit({ collection: collection || undefined })} />
                  </div>
                ) : null}
                <div className={styles.row}>
                  <span className={styles.rowName}>{t('filmPublish.languages')}<em>{t('filmPublish.languagesHint')}</em></span>
                  <div className={styles.two}>
                    <div className={styles.select}><em>{t('filmPublish.wordsLanguage')}</em>
                      <MenuSelect label={t('filmPublish.wordsLanguage')} size="md" value={words} onPick={(v) => edit({ words: v })} data-film-words-language=""
                        groups={[{ choices: WORDS_LANGUAGES.map((l) => ({ value: l, label: languageName(l) })) }]} /></div>
                    <div className={styles.select}><em>{t('filmPublish.spoken')}</em>
                      <MenuSelect label={t('filmPublish.spoken')} size="md" value={d.spoken} onPick={(v) => edit({ spoken: v })} data-film-spoken=""
                        groups={[
                          { choices: [{ value: 'same', label: t('filmPublish.spokenSame').replace('{language}', languageName(words)) }, { value: 'none', label: t('film.noDialogue') }] },
                          { choices: WORDS_LANGUAGES.filter((l) => l !== words).map((l) => ({ value: l, label: languageName(l) })) },
                        ]} /></div>
                  </div>
                </div>
                {/* what goes with it, for those who remix it; how much in all; its licence */}
                {film && !videoOnly ? (
                  <div className={styles.row} data-film-publish-parts="" data-film-field="parts">
                    <span className={styles.rowName}>{t('filmPublish.parts')}<em>{t('filmPublish.partsHint')}</em></span>
                    <div>
                      <div className={styles.parts}>
                        {film.parts.map((p) => {
                          const label = labelOf(p.id);
                          const on = p.always || Boolean(d.chosen[p.id]);
                          return (
                            <label key={p.id} className={styles.part} data-on={on || undefined} data-film-part={p.id}>
                              <input type="checkbox" checked={on} disabled={p.always} onChange={(e) => { if (!p.always) edit({ chosen: { ...d.chosen, [p.id]: e.target.checked } }); }} />
                              <span><b>{label.title}</b><em>{label.note}</em></span>
                              <small>{t('assetDrawer.shareFilmCount').replace('{n}', p.files.toLocaleString(language)).replace('{size}', sizeOf(p.bytes, language))}</small>
                            </label>
                          );
                        })}
                      </div>
                      <p className={styles.license}>
                        <span>{t('articleEditor.license')} · {t('filmPublish.license')}</span>
                        <em className={styles.total} data-over={over || undefined}>{t('filmPublish.partsTotal').replace('{size}', sizeOf(total.bytes, language)).replace('{max}', sizeOf(limits?.bytes ?? 0, language))}</em>
                      </p>
                    </div>
                  </div>
                ) : null}
                {of ? (
                  <div className={styles.row}>
                    <span className={styles.rowName}>{t('publish.notes')}</span>
                    <input className={styles.plainInput} value={d.notes} onChange={(e) => edit({ notes: e.target.value })} placeholder={t('publish.notesHint')} maxLength={500} />
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>

        {/* beside it, staying in view: the film as it will be seen and where it stands, the checks, Publish */}
        <aside className={styles.side} aria-label={t('articleEditor.settings')}>
          <div className={styles.preview}>
            <div className={styles.video}>
              <FilmPlayer ref={player} src={keeps ? listedVideo : playable ? renderUrl : null} poster={poster} duration={duration} chapters={chapters} label={d.title} still simple
                {...(keeps && listing?.playback?.frames ? { frames: listing.playback.frames } : {})} />
            </div>
            <div className={styles.meta}>
              <b className={styles.metaTitle}>{d.title.trim() || t('publish.untitled')}</b>
              <span className={styles.metaBy}>
                {me ? <MakerPicture name={me} size={22} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={22} />} /> : <span className={styles.nobody} />}
                {/* whose it is, and no more: neither "draft · no one has seen it" nor "edit · seen once approved" (River, 2026-12-11) */}
                {shownName}
              </span>
              {/* its render, said only as a film is edited (the video it keeps, the project that replaces it): a film
                  published the first time has nothing to say of it, Publish makes it in the background (River, 2026-12-11:
                  "no need to show the render, it is no use; it is there only when editing to replace the project") */}
              {editing && !videoOnly ? <div className={styles.status} {...lockedWhile(sending)}>
                <div className={styles.statusRow} data-film-render={editing && !projectId ? (listing ? 'listed' : 'none') : renderState}>
                  <span>{t('publish.renderTitle')}</span>
                  {editing && !projectId ? (listing ? <b data-tone="ok">{t('filmPublish.renderListed')}</b> : null)
                    : renderWord ? <b data-tone={renderState === 'ok' ? 'ok' : 'wait'}>{renderWord}</b> : null}
                </div>
                {/* a film edited: its video as the Community plays it until a project on this computer is picked to replace it
                    (exported again as it is sent); the project it was shared from offered when it is here */}
                {editing && !projectId ? (
                  <>
                    <p className={styles.statusText}>{t(listing === null ? 'filmPublish.renderNotListed' : 'filmPublish.renderListedText')}</p>
                    <span className={styles.statusTools}>
                      <button type="button" onClick={onPick} data-film-project-pick=""><FolderOpen size={13} aria-hidden />{t('filmPublish.replacePick')}</button>
                    </span>
                    {suggested ? (
                      <p className={styles.replaceLine} data-film-project-suggested={suggested.id}>
                        <span>{t('filmPublish.replaceSuggested').replace('{name}', suggested.name)}</span>
                        <button type="button" onClick={() => onProject?.(suggested.id)}>{t('filmPublish.replaceUse')}</button>
                      </p>
                    ) : null}
                  </>
                ) : null}
                {editing && projectId ? (
                  <p className={styles.replaceLine} data-film-project={projectId}>
                    <span>{t('filmPublish.replaceBy').replace('{name}', projectName || film?.title || '…')}</span>
                    <button type="button" onClick={onPick} disabled={making} data-film-project-switch="">{t('filmPublish.projectSwitch')}</button>
                    {listing ? <button type="button" onClick={() => onProject?.(null)} disabled={making} data-film-project-keep="">{t('filmPublish.replaceKeep')}</button> : null}
                  </p>
                ) : null}
                {editing && !projectId ? null : making ? (
                  <>
                    <p className={styles.statusText}>{t('publish.renderPutting').replace('{n}', String(Math.round((putting ?? 0) * 100)))}</p>
                    <span className={styles.progressLine}>
                      <span className={styles.progress}><i style={{ width: `${Math.round((putting ?? 0) * 100)}%` }} /></span>
                    </span>
                  </>
                ) : (
                  <>
                    <p className={styles.statusText}>
                      {renderState === 'ok' && render ? t(shrunk ? 'filmPublish.renderShrink' : 'filmPublish.renderReadyShort').replace('{size}', sizeOf(render.bytes, language)).replace('{date}', new Date(renderAt).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }))
                        : exported ? t('publish.renderFound').replace('{date}', new Date(exported.at).toLocaleString(language)).replace('{size}', sizeOf(exported.bytes, language))
                          : t('filmPublish.renderLater')}
                    </p>
                    {exported ? (
                      <span className={styles.statusTools}>
                        <button type="button" onClick={() => void useVideo({ export: exported.id })} data-film-render-use=""><Check size={13} aria-hidden />{t('publish.renderUseExport')}</button>
                      </span>
                    ) : null}
                  </>
                )}
                {useError ? <p role="alert" className={styles.warn}>{t('publish.renderUseFailed').replace('{why}', useError)}</p> : null}
              </div> : null}
            </div>
          </div>

          <div className={styles.checkCard}>
            <PublishSteps sharing={sharing} film onAgain={publish} />
            <h3 className={styles.checksHead}>{t('articleEditor.checks')}<small data-ready={ready || undefined}>{ready ? t('filmPublish.checksReady') : t('filmPublish.checksLeft').replace('{n}', String(left))}</small></h3>
            <ul className={styles.checks} data-film-checks="">
              {checks.map((c) => {
                const mark = c.state === 'ok' ? <Check size={14} aria-hidden /> : c.state === 'wait' || c.state === 'busy' ? <Loader2 size={14} className={styles.spin} aria-hidden />
                  : c.state === 'problem' ? <CircleAlert size={14} aria-hidden /> : <Circle size={14} aria-hidden />;
                return (
                  <li key={c.id} data-state={c.state} data-film-check={c.id}>
                    {c.go ? <button type="button" onClick={c.go}>{mark}<span>{c.text}</span><ChevronRight size={14} className={styles.checkGo} aria-hidden /></button> : <>{mark}<span>{c.text}</span></>}
                  </li>
                );
              })}
            </ul>
            {/* what it loads from other sites, said as whoever makes it their own will be told it */}
            {network.length ? <p className={styles.note} data-film-network="">{t('filmPublish.networkNote').replace('{libs}', () => librariesSaid(network, { lib: t('filmPublish.networkLib'), site: t('filmPublish.networkSite') }, language))}</p> : null}
            {you.who && !signedIn ? <button type="button" className={page.signIn} onClick={signIn}>{t('articleEditor.signIn')}</button> : null}
            <label className={styles.agree} {...lockedWhile(sending)}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{t(videoOnly ? 'filmPublish.videoRights' : 'publish.rightsFilm')} CC BY 4.0</span></label>
            {sharing.error && !sharing.failed ? <p role="alert" className={page.error}>{sharing.error}</p> : null}
            <PublishGo sharing={sharing} className={styles.big} onClick={publish} disabled={signedIn && (!ready || !agreed || !seeded)} data={{ 'data-film-publish-go': '' }} label={of ? t('filmPublish.submit') : undefined} />
            <p className={styles.note}>{t(!playbackOnly && (videoOnly || sameVideo) ? 'filmPublish.backgroundNoteWords' : 'filmPublish.backgroundNote')}</p>
          </div>
        </aside>
      </div>
      {readmeFile.big && projectId ? <ReadmeWindow projectId={projectId} body={readmeFile.body} saving={readmeFile.saving} onBody={readmeFile.changeBody} onClose={readmeFile.close} /> : null}
      {chaptersOpen ? (
        <ChaptersDialog chapters={chapters} timeline={timeline} duration={duration} src={keeps ? listedVideo : playable ? renderUrl : null} poster={poster}
          frame={!keeps && playable && !render?.stale ? frameUrl : null} onChange={(next) => edit({ chapters: next })} onClose={() => setChaptersOpen(false)} />
      ) : null}
      <Toast toast={toast.current} />
    </div>
  );
}

/**
 * One of the person's films edited (作品管理's 编辑, `film-publish:@<owner>/<name>`): what is written of it changed with
 * its video kept as the Community plays it, until a project on this computer is picked beside the film to replace it
 * (River, 2026-12-11: "editing a film should pick a local project on the right to replace it"). The project it was shared
 * from, when it is here and in the Projects list (community-film.mjs sharedFilmOf, so it is found wherever the folder
 * went, and a copy of it is not it), is offered there, never taken unasked. The project picked is kept with its draft.
 */
export function FilmEditPage({ owner, name }: { owner: string; name: string }) {
  const filmShare = usePart('community.film');
  const key = editKey(owner, name);
  /* a draft of this edit kept by its project, as edits were until 2026-12-11 (that project perhaps taken off the list
     since), moved to the film's first, its project not taken with it */
  const [moved, setMoved] = React.useState(() => Boolean(readDraft(key)) || !filmShare?.bound);
  React.useEffect(() => {
    if (moved || !filmShare?.bound) return undefined;
    let live = true;
    void filmShare.bound(owner, name, true).then((p) => {
      const kept = p ? readDraft(p.id) : null;
      if (p && kept && !readDraft(key)) { keepDraft(key, { ...kept, project: undefined } as FilmDraft); clearDraft(p.id); }
    }, () => {}).then(() => { if (live) setMoved(true); });
    return () => { live = false; };
  }, [moved, filmShare, owner, name, key]);
  if (!moved) return <div className={page.page} data-film-edit={`${owner}/${name}`}><p className={styles.pageHead}><Loader2 size={16} className={styles.spin} aria-hidden /></p></div>;
  return <FilmEdit owner={owner} name={name} />;
}

function FilmEdit({ owner, name }: { owner: string; name: string }) {
  const t = useT();
  const filmShare = usePart('community.film');
  const [project, setProject] = React.useState<string | null>(() => { const kept = readDraft(editKey(owner, name))?.project; return typeof kept === 'string' && kept ? kept : null; });
  const [picking, setPicking] = React.useState(false);
  /* the project here it was shared from, offered */
  const [bound, setBound] = React.useState<{ id: string; name: string } | null>(null);
  React.useEffect(() => {
    let live = true;
    void filmShare?.bound?.(owner, name).then((p) => { if (live) setBound(p); }, () => {});
    return () => { live = false; };
  }, [filmShare, owner, name]);
  return (
    <>
      {/* a project picked opens the page anew on it (its draft kept as it goes) */}
      <FilmPublishPage key={project ?? ''} projectId={project} editing={{ owner, name }} suggested={bound && bound.id !== project ? bound : null}
        onPick={() => setPicking(true)} onProject={setProject} />
      {picking ? (
        <PickFilm open={project ?? undefined} head={t('filmPublish.editTitle')} title={t('filmPublish.pickProject')} note={t('filmPublish.pickProjectNote')}
          onPicked={(id) => { setProject(id); setPicking(false); }} onClose={() => setPicking(false)} />
      ) : null}
    </>
  );
}
