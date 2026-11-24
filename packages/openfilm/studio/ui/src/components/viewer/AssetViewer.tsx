/**
 * The asset viewer: one thing large, over whatever it was opened from, on its own (bound to no plugin: the Library, the
 * Community and the chat's Assets open the same one, and so can any plugin). What it shows:
 *
 * - one of the library's things (`item`: OpenFilm's, the Community's): as it is used, playing when it moves, heard when
 *   it sounds, a look on its sample picture before and after, a text style in words;
 * - one of the person's files (`file`): a picture whole, a video or a sound played with its controls, a page by its
 *   poster, anything else by its kind's mark and its ending.
 *
 * The arrows (and ← →) step through the others it was opened among; Esc, the cross or a press outside closes it. Under
 * the picture: its name, a line about it (`about`), and what the opener lets be done with it (`actions`).
 */
import * as React from 'react';
import { AudioLines, ChevronLeft, ChevronRight, File as FileIcon, Music, X } from 'lucide-react';
import { useT, type Language } from '@/i18n';
import { libraryUrl, nameOf, posterUrl, previewUrl, templatePreviewUrl, TEXT_COMPONENT, type LibraryItem } from '@/lib/library';
import type { MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import { GradientCover } from '../library/CommunityViews';
import { PLAIN } from '../library/OnPicture';
import { TextStyleSample } from '../library/TextStyleSample';
import { KIND_ICON } from '../MediaPreview';

/** What the viewer shows: one of the library's things, or one of the person's files (with where its bytes come from). */
export type Viewed =
  | { kind: 'item'; item: LibraryItem }
  | { kind: 'file'; file: WorkspaceResource; sources: MediaSources };

/** A thing's name, as the viewer's title says it. */
export const viewedName = (v: Viewed, lang: Language) => (v.kind === 'item' ? nameOf(v.item.name, lang) : v.file.name);

const FRAME = 'relative aspect-video w-full overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--bg-field)]';

/** One of the library's things large, as it is used: playing when it moves, heard when it sounds. */
export function ItemStage({ item, lang }: { item: LibraryItem; lang: Language }) {
  const t = useT();
  const [still, setStill] = React.useState(false);
  if (item.kind === 'sound' || (item.kind === 'file' && item.media === 'audio')) {
    return (
      <div className="flex flex-col gap-3">
        <div className={FRAME}>
          {item.cover ? <img src={libraryUrl(item.cover)} alt="" className="absolute inset-0 h-full w-full object-cover" />
            : <GradientCover hue={item.cat === 'music' ? 286 : 200} Icon={item.cat === 'music' ? Music : AudioLines} />}
        </div>
        <audio controls autoPlay preload="auto" src={libraryUrl(item.id)} className="w-full" aria-label={nameOf(item.name, lang)} />
      </div>
    );
  }
  if (item.kind === 'look') {
    /* the picture as it was, and with the look on it */
    const src = item.sample ? libraryUrl(item.sample) : PLAIN;
    return (
      <div className="grid grid-cols-2 gap-3">
        {[false, true].map((on) => (
          <figure key={String(on)} className="m-0 min-w-0">
            <div className={FRAME}><img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" style={on ? { filter: item.filter } : undefined} /></div>
            <figcaption className="mt-1.5 text-center text-[12.5px] text-[var(--text-faint)]">{t(on ? 'assetDrawer.lookAfter' : 'assetDrawer.lookBefore')}</figcaption>
          </figure>
        ))}
      </div>
    );
  }
  if (item.kind === 'textstyle' || item.id === TEXT_COMPONENT) {
    return <div className={FRAME}><TextStyleSample lang={lang} vars={item.vars} {...(item.id === TEXT_COMPONENT ? { words: nameOf(item.name, lang) } : {})} /></div>;
  }
  /* a moving one plays (a template its example, a video itself); one with no moving picture, or whose picture is not
     there, its poster */
  const video = item.kind === 'group' ? templatePreviewUrl(item) : item.kind === 'file' && item.media === 'video' ? libraryUrl(item.id) : previewUrl(item);
  const fit = item.cat === 'sticker' ? 'object-contain p-8' : 'object-contain';
  return (
    <div className={`${FRAME} bg-black`}>
      <img src={posterUrl(item)} alt="" className={`absolute inset-0 h-full w-full ${fit}`} />
      {still || (item.kind === 'file' && item.media === 'image') ? null : <video key={video} src={video} autoPlay muted loop playsInline onError={() => setStill(true)}
        className={`absolute inset-0 h-full w-full ${fit}`} />}
    </div>
  );
}

/** One of the person's files large: a picture whole, a video or a sound with its controls, a page by its poster. */
export function FileStage({ file, sources }: { file: WorkspaceResource; sources: MediaSources }) {
  const [broken, setBroken] = React.useState(false);
  const Icon = KIND_ICON[file.kind] ?? FileIcon;
  const ending = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]?.toUpperCase() ?? '';
  const mark = (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[var(--text-muted)]">
      <Icon size={44} strokeWidth={1.3} aria-hidden />
      {ending ? <span className="text-[12px] font-semibold tracking-wide text-[var(--text-faint)]">{ending}</span> : null}
    </div>
  );
  if (file.kind === 'audio') {
    return (
      <div className="flex flex-col gap-3">
        <div className={FRAME}><GradientCover Icon={AudioLines} /></div>
        <audio controls autoPlay preload="auto" src={sources.file(file)} className="w-full" aria-label={file.name} />
      </div>
    );
  }
  const picture = file.kind === 'image' ? sources.file(file) : file.kind === 'mg' ? sources.pagePoster?.(file) : undefined;
  return (
    <div className={`${FRAME} bg-black`}>
      {broken ? mark
        : file.kind === 'video' ? <video key={file.path} src={sources.file(file)} poster={sources.poster?.(file)} controls autoPlay playsInline onError={() => setBroken(true)} className="absolute inset-0 h-full w-full object-contain" />
        : picture ? <img src={picture} alt="" onError={() => setBroken(true)} className="absolute inset-0 h-full w-full object-contain" />
        : mark}
    </div>
  );
}

/** The viewer over the window: the thing at `at` among `list`, its name and a line about it, what can be done with it. */
export function AssetViewer({ list, at, lang, onAt, onClose, about, actions }: {
  list: readonly Viewed[]; at: number; lang: Language; onAt: (at: number) => void; onClose: () => void;
  /** a line about the thing shown (whose, its kind, its size…), the opener's own */
  about?: (v: Viewed) => React.ReactNode;
  /** what can be done with the thing shown (got, put in a pack…), the opener's own */
  actions?: (v: Viewed) => React.ReactNode;
}) {
  const t = useT();
  const shown = list[Math.min(at, list.length - 1)];
  const step = React.useCallback((by: number) => { if (list.length > 1) onAt((at + by + list.length) % list.length); }, [at, list.length, onAt]);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); step(e.key === 'ArrowLeft' ? -1 : 1); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, step]);
  if (!shown) return null;
  const name = viewedName(shown, lang);
  const key = shown.kind === 'item' ? shown.item.id : shown.file.path;
  const arrow = 'absolute top-1/2 z-[1] grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition hover:bg-black/65';
  /* drawn in the window itself (it is on the page's top layer: nothing put on the body shows over it) */
  return (
    <div role="dialog" aria-modal="true" aria-label={name} data-asset-viewer={key} data-asset-preview={key}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-[400] flex items-center justify-center bg-black/70 p-6 backdrop-blur-[2px]">
      <div className="relative flex max-h-full w-[min(940px,100%)] flex-col overflow-hidden rounded-[18px] bg-[var(--dialog-main,var(--bg-panel))] shadow-[0_30px_80px_rgba(0,0,0,0.55)]">
        <div className="relative bg-black/40 p-4">
          <div className="mx-auto max-w-[760px]">
            {shown.kind === 'item' ? <ItemStage key={key} item={shown.item} lang={lang} /> : <FileStage key={key} file={shown.file} sources={shown.sources} />}
          </div>
          {list.length > 1 ? <>
            <button type="button" aria-label={t('assetDrawer.previous')} onClick={() => step(-1)} className={`${arrow} left-4`}><ChevronLeft size={20} /></button>
            <button type="button" aria-label={t('assetDrawer.next')} onClick={() => step(1)} className={`${arrow} right-4`}><ChevronRight size={20} /></button>
          </> : null}
          <button type="button" aria-label={t('assetDrawer.closePreview')} onClick={onClose}
            className="absolute right-3 top-3 z-[1] grid h-8 w-8 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition hover:bg-black/65"><X size={16} /></button>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-6 py-5">
          <div className="min-w-0 flex-1">
            <h3 className="m-0 truncate text-[18px] font-semibold tracking-[-0.01em] text-[var(--text)]">{name}</h3>
            {about ? <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-[var(--text-faint)]">{about(shown)}</div> : null}
          </div>
          {list.length > 1 ? <span className="text-[12.5px] tabular-nums text-[var(--text-faint)]">{at + 1} / {list.length}</span> : null}
          {actions ? actions(shown) : null}
        </div>
      </div>
    </div>
  );
}
