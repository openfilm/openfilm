/**
 * The blocks of an article: Notion's (BlockNote's: words, headings, lists, to-dos, toggles, quotes, code, tables,
 * pictures, clips, sounds, dividers) and OpenFilm's own cards, the same in the editor and on the reading page.
 *
 * OpenFilm's cards so far: a note (tip, warning, note), words for the AI (copied, or put in the chat), a film of the
 * Community playing in place with the way to its project, and a before-and-after comparison. A card to come is added
 * here the same way: its block (createReactBlockSpec), its place in `articleSchema`, its line in the "/" menu
 * (`openFilmSlashItems`), and how it reads as Markdown (lib/article-doc docToMarkdown).
 */
import * as React from 'react';
import { BlockNoteSchema, createCodeBlockSpec, defaultBlockSpecs, insertOrUpdateBlockForSlashMenu, type BlockNoteEditor } from '@blocknote/core';
import { createReactBlockSpec, getDefaultReactSlashMenuItems, type DefaultReactSuggestionItem } from '@blocknote/react';
import { codeBlockOptions } from '@blocknote/code-block';
import { Check, Clapperboard, Columns2, Copy, FolderOpen, ImagePlus, Info, Lightbulb, MessageSquareText, Play, Search, TriangleAlert } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { closePlugins, openExample } from '@/lib/plugins-window';
import { sourcesApi, type Example } from '@/lib/project-sources';
import styles from './ArticleBlocks.module.css';

/* ------------------------------------------------------------------------------------------- a note */

const TONES = ['tip', 'warning', 'note'] as const;
const TONE_ICON = { tip: Lightbulb, warning: TriangleAlert, note: Info } as const;

const Callout = createReactBlockSpec(
  { type: 'callout', propSchema: { tone: { default: 'tip', values: TONES } }, content: 'inline' },
  {
    render: ({ block, editor, contentRef }) => {
      const tone = block.props.tone;
      const Icon = TONE_ICON[tone];
      /* its mark, pressed while writing, turns it to the next kind of note */
      const next = () => { if (editor.isEditable) editor.updateBlock(block, { props: { tone: TONES[(TONES.indexOf(tone) + 1) % TONES.length] } }); };
      return (
        <div className={styles.callout} data-tone={tone}>
          <button type="button" contentEditable={false} className={styles.calloutMark} onClick={next} tabIndex={-1} aria-hidden><Icon size={17} /></button>
          <div className={styles.calloutWords} ref={contentRef} />
        </div>
      );
    },
  },
);

/* ------------------------------------------------------------------------------------------- words for the AI */

function PromptTools({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const ask = studioHost?.ask;
  return (
    <div className={styles.promptTools} contentEditable={false}>
      <button type="button" onClick={() => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {})}>
        {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{copied ? t('article.copied') : t('article.copy')}
      </button>
      {ask ? <button type="button" className={styles.promptGo} onClick={() => { ask({ text, refs: [] }); closePlugins(); }}>{t('articles.putInChat')}</button> : null}
    </div>
  );
}

const Prompt = createReactBlockSpec(
  { type: 'prompt', propSchema: {}, content: 'inline' },
  {
    render: ({ block, editor, contentRef }) => {
      const t = useT();
      const text = (Array.isArray(block.content) ? block.content as Array<{ text?: string }> : []).map((c) => c.text ?? '').join('');
      return (
        <div className={styles.prompt} data-article-say="">
          <div className={styles.promptHead} contentEditable={false}><MessageSquareText size={14} aria-hidden />{t('articles.say')}</div>
          <div className={styles.promptWords} ref={contentRef} />
          {!editor.isEditable && text.trim() ? <PromptTools text={text.trim()} /> : null}
        </div>
      );
    },
  },
);

/* ------------------------------------------------------------------------------------------- a film of the Community */

/* the Community's films, read once for every film card */
let films: Promise<Example[]> | null = null;
const allFilms = () => (films ??= sourcesApi.examples().catch(() => { films = null; return []; }));

function useFilm(id: string): Example | null | undefined {
  const [film, setFilm] = React.useState<Example | null | undefined>(undefined);
  React.useEffect(() => {
    let live = true;
    if (!id) { setFilm(null); return undefined; }
    void allFilms().then((list) => { if (live) setFilm(list.find((e) => e.id === id) ?? null); });
    return () => { live = false; };
  }, [id]);
  return film;
}

function FilmPicker({ onPick }: { onPick: (film: Example) => void }) {
  const t = useT();
  const [list, setList] = React.useState<Example[] | null>(null);
  const [q, setQ] = React.useState('');
  React.useEffect(() => { let live = true; void allFilms().then((l) => { if (live) setList(l); }); return () => { live = false; }; }, []);
  const shown = (list ?? []).filter((e) => !q.trim() || `${e.title} ${e.owner} ${e.description}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6);
  return (
    <div className={styles.picker} contentEditable={false}>
      <label className={styles.pickerSearch}><Search size={15} aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('articleEditor.filmSearch')} /></label>
      {list === null ? <p className={styles.pickerNote}>…</p> : !shown.length ? <p className={styles.pickerNote}>{t('articleEditor.filmNone')}</p> : (
        <div className={styles.pickerGrid}>
          {shown.map((e) => (
            <button key={e.id} type="button" onClick={() => onPick(e)}>
              <span className={styles.pickerPoster}>{e.poster ? <img src={e.poster} alt="" loading="lazy" onError={(ev) => { ev.currentTarget.style.display = 'none'; }} /> : <Clapperboard size={20} aria-hidden />}</span>
              <span className={styles.pickerTitle}>{e.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const FilmCard = createReactBlockSpec(
  { type: 'film', propSchema: { film: { default: '' }, title: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => {
      const t = useT();
      const film = useFilm(block.props.film);
      const [playing, setPlaying] = React.useState(false);
      if (!block.props.film) {
        return editor.isEditable ? (
          <div className={styles.filmEmpty}>
            <p contentEditable={false}><Clapperboard size={16} aria-hidden />{t('articleEditor.filmPick')}</p>
            <FilmPicker onPick={(e) => editor.updateBlock(block, { props: { film: e.id, title: e.title } })} />
          </div>
        ) : null;
      }
      const title = film?.title ?? block.props.title;
      return (
        <figure className={styles.film} contentEditable={false} data-article-film-card={block.props.film}>
          <div className={styles.filmFrame}>
            {playing && film?.video ? <video src={film.video} poster={film.poster ?? undefined} controls autoPlay playsInline />
              : film?.poster ? <img src={film.poster} alt="" /> : null}
            {!playing && film?.video ? <button type="button" className={styles.filmPlay} onClick={() => setPlaying(true)} aria-label={t('articleEditor.play')}><Play size={22} fill="currentColor" aria-hidden /></button> : null}
          </div>
          <figcaption className={styles.filmBar}>
            <Clapperboard size={15} aria-hidden /><b>{title}</b>{film?.owner ? <span>@{film.owner}</span> : null}
            {!editor.isEditable && film ? <button type="button" onClick={() => openExample(film.id)}><FolderOpen size={14} aria-hidden />{t('articles.openProject')}</button> : null}
          </figcaption>
        </figure>
      );
    },
  },
);

/* ------------------------------------------------------------------------------------------- before and after */

function useShown(editor: BlockNoteEditor<any, any, any>, url: string): string {
  const [src, setSrc] = React.useState('');
  React.useEffect(() => {
    let live = true;
    if (!url) { setSrc(''); return undefined; }
    void (editor.resolveFileUrl ? editor.resolveFileUrl(url) : Promise.resolve(url)).then((s) => { if (live) setSrc(s); }, () => {});
    return () => { live = false; };
  }, [editor, url]);
  return src;
}

const Compare = createReactBlockSpec(
  { type: 'compare', propSchema: { before: { default: '' }, after: { default: '' }, beforeLabel: { default: '' }, afterLabel: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => {
      const t = useT();
      const before = useShown(editor, block.props.before);
      const after = useShown(editor, block.props.after);
      const [at, setAt] = React.useState(50);
      const put = (key: 'before' | 'after') => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = () => {
          const file = input.files?.[0];
          if (file && editor.uploadFile) void editor.uploadFile(file, block.id).then((url) => { if (typeof url === 'string') editor.updateBlock(block, { props: { [key]: url } }); });
        };
        input.click();
      };
      if (!before || !after) {
        return (
          <div className={styles.compareEmpty} contentEditable={false}>
            {(['before', 'after'] as const).map((key) => {
              const src = key === 'before' ? before : after;
              return (
                <button key={key} type="button" disabled={!editor.isEditable} onClick={() => put(key)}>
                  {src ? <img src={src} alt="" /> : <><ImagePlus size={20} aria-hidden />{t(key === 'before' ? 'articleEditor.before' : 'articleEditor.after')}</>}
                </button>
              );
            })}
          </div>
        );
      }
      return (
        <div className={styles.compare} contentEditable={false} style={{ '--at': `${at}%` } as React.CSSProperties} data-article-compare="">
          <img src={before} alt="" />
          <img src={after} alt="" className={styles.compareAfter} />
          <span className={styles.compareTag}>{block.props.beforeLabel || t('articleEditor.before')}</span>
          <span className={`${styles.compareTag} ${styles.compareTagAfter}`}>{block.props.afterLabel || t('articleEditor.after')}</span>
          <span className={styles.compareLine} aria-hidden><b>⇆</b></span>
          <input type="range" min={0} max={100} value={at} onChange={(e) => setAt(Number(e.target.value))} aria-label={t('articleEditor.compare')} />
        </div>
      );
    },
  },
);

/* ------------------------------------------------------------------------------------------- the schema and the "/" menu */

/* every block of Notion's that an article holds (a file to download is still to come), and OpenFilm's cards */
const { file: _file, codeBlock: _code, ...notion } = defaultBlockSpecs;
export const articleSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...notion,
    codeBlock: createCodeBlockSpec(codeBlockOptions),
    callout: Callout(),
    prompt: Prompt(),
    film: FilmCard(),
    compare: Compare(),
  },
});
export type ArticleEditor = typeof articleSchema.BlockNoteEditor;

/* the languages code is coloured in, and the other names each is known by */
const LANGUAGES = codeBlockOptions.supportedLanguages as Record<string, { aliases?: string[] }>;
/** A code block's language as the editor knows it ("bash" is its shell script), else plain text: one it does not know stops the page. */
export function knownLanguage(lang: unknown): string {
  const l = String(lang ?? '').trim().toLowerCase();
  if (!l) return 'text';
  if (l in LANGUAGES) return l;
  return Object.entries(LANGUAGES).find(([, v]) => v.aliases?.includes(l))?.[0] ?? 'text';
}
/** Blocks with every code block's language one the editor knows (as written elsewhere, imported, or by an older editor). */
export function withKnownLanguages<B extends { type: string; props?: Record<string, unknown>; children?: B[] }>(blocks: readonly B[]): B[] {
  return blocks.map((b) => ({
    ...b,
    ...(b.type === 'codeBlock' ? { props: { ...b.props, language: knownLanguage(b.props?.language) } } : {}),
    ...(b.children?.length ? { children: withKnownLanguages(b.children) } : {}),
  }));
}

/** The "/" menu: OpenFilm's cards in a group of their own, then Notion's blocks. */
export function slashItems(editor: ArticleEditor, t: (key: string) => string): DefaultReactSuggestionItem[] {
  const group = t('articleEditor.groupOpenFilm');
  const ours: DefaultReactSuggestionItem[] = [
    { title: t('articleEditor.film'), subtext: t('articleEditor.filmNote'), aliases: ['film', 'video', 'yingpian', '影片'], group, icon: <Clapperboard size={18} />, onItemClick: () => { insertOrUpdateBlockForSlashMenu(editor, { type: 'film' }); } },
    { title: t('articles.say'), subtext: t('articleEditor.promptNote'), aliases: ['prompt', 'ai', 'say'], group, icon: <MessageSquareText size={18} />, onItemClick: () => { insertOrUpdateBlockForSlashMenu(editor, { type: 'prompt' }); } },
    { title: t('articleEditor.callout'), subtext: t('articleEditor.calloutNote'), aliases: ['callout', 'tip', 'note', 'warning'], group, icon: <Lightbulb size={18} />, onItemClick: () => { insertOrUpdateBlockForSlashMenu(editor, { type: 'callout' }); } },
    { title: t('articleEditor.compare'), subtext: t('articleEditor.compareNote'), aliases: ['compare', 'before', 'after'], group, icon: <Columns2 size={18} />, onItemClick: () => { insertOrUpdateBlockForSlashMenu(editor, { type: 'compare' }); } },
  ];
  /* OpenFilm's cards first (typed to, "film" finds the Community's film before a clip), then Notion's own lines:
     only those of the blocks the schema has (no file yet) */
  return [...ours, ...getDefaultReactSlashMenuItems(editor)];
}
