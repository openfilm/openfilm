/**
 * The cover design's left column: only what is put on the cover. Templates (a look of words and shapes over the cover's
 * picture, by what kind of film it suits; "None" first; each card drawn on the cover's own picture, the pointer resting
 * on one tries it on the cover, a click puts it on, the words already written kept), Text (a title, a subtitle or body
 * words, then the library's styles of words), Stickers. The picture itself is changed under the cover, not here.
 */
import React from 'react';
import { Ban, Plus } from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { nameOf, posterUrl, type LibraryItem } from 'openfilm/studio';
import { libraryLookPage, lookPoster, TextStyleSample, type CoverLook, type CoverLooks } from '@openfilm/film/page';
import { CoverLookPreview } from './CoverAi';

export type CoverTab = 'look' | 'text' | 'sticker';
export const COVER_TABS: readonly CoverTab[] = ['look', 'text', 'sticker'];
/** A line of words put on the cover from the Text tab: a title, a subtitle, body words. */
export type CoverWords = 'title' | 'subtitle' | 'body';

/** The cover's picture as the cards draw it under each look (lib CoverLookPreview). */
export type CoverPictureView = { url: string; page: boolean; box?: { x: number; y: number; w: number; h: number } } | null;

const HOVER_MS = 260;

export function CoverAdd({ tab, onTab, line, onLine, looks, lookNow, stage, picture, busy, disabled, textStyles, stickers, onLook, onNoLook, onTry, onWords, onThing }: {
  tab: CoverTab;
  onTab: (tab: CoverTab) => void;
  /** the templates' kind picked ('' all) */
  line: string;
  onLine: (line: string) => void;
  looks: CoverLooks | null;
  /** the look the cover has now (its id) */
  lookNow: string | null;
  /** the cover's stage: the cards are its shape */
  stage: { w: number; h: number };
  picture: CoverPictureView;
  /** what is being made: a look's id, or another job */
  busy: string | null;
  /** the cover is not open yet */
  disabled: boolean;
  textStyles: readonly LibraryItem[];
  stickers: readonly LibraryItem[];
  onLook: (look: CoverLook) => void;
  onNoLook: () => void;
  /** a look tried on the cover while the pointer rests on its card (null: no longer) */
  onTry: (look: CoverLook | null) => void;
  onWords: (kind: CoverWords) => void;
  onThing: (item: LibraryItem) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const rail = tab === 'look' ? [{ id: '', name: t('plugin.cut.covers.all') }, ...(looks?.categories ?? []).map((c) => ({ id: c.id, name: nameOf(c.name, language) }))] : [];
  return (
    <div data-cover-add="" className="flex w-[288px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--dialog-side)]">
      <div role="tablist" aria-label={t('plugin.cut.covers.designTitle')} className="flex h-11 shrink-0 items-center gap-1 px-3">
        {COVER_TABS.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} data-cover-tab-left={id} onClick={() => onTab(id)}
            className={`h-8 rounded-md px-3 text-[12.5px] transition ${tab === id ? 'bg-[var(--bg-pressed)] font-semibold text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            {t(`plugin.cut.covers.tab_${id}`)}
          </button>
        ))}
      </div>
      {rail.length > 1 ? (
        <nav className="flex shrink-0 gap-1 overflow-x-auto px-3 pb-1.5 [scrollbar-width:none]" aria-label={t('plugin.cut.covers.tab_look')}>
          {rail.map((r) => (
            <button key={r.id} type="button" aria-current={line === r.id ? 'true' : undefined} onClick={() => onLine(r.id)} data-cover-rail={r.id}
              className={`h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-[12px] transition ${line === r.id ? 'bg-[var(--bg-pressed)] font-semibold text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
              {r.name}
            </button>
          ))}
        </nav>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-1.5">
        {tab === 'look' ? (
          <Looks looks={looks?.items ?? []} line={line} lookNow={lookNow} stage={stage} picture={picture} busy={busy} disabled={disabled}
            onLook={onLook} onNoLook={onNoLook} onTry={onTry} />
        ) : tab === 'text' ? (
          <>
            <div className="mb-4 flex flex-col gap-1.5">
              {(['title', 'subtitle', 'body'] as const).map((kind) => (
                <button key={kind} type="button" data-cover-add-text={kind} disabled={disabled || busy != null} onClick={() => onWords(kind)}
                  className={`flex w-full items-center rounded-md bg-[var(--bg-field)] px-3 text-left text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50 ${kind === 'title' ? 'h-11 text-[16px] font-bold' : kind === 'subtitle' ? 'h-10 text-[13.5px] font-semibold' : 'h-9 text-[12px]'}`}>
                  {t(`plugin.cut.covers.add_${kind}`)}
                </button>
              ))}
            </div>
            <p className="mb-2 text-[11.5px] font-medium text-[var(--text-muted)]">{t('plugin.cut.covers.textStyles')}</p>
            <Things items={textStyles} busy={disabled || busy != null} onAdd={onThing} language={language} />
          </>
        ) : (
          <Things items={stickers} busy={disabled || busy != null} onAdd={onThing} language={language} contain />
        )}
      </div>
    </div>
  );
}

/** The templates: "None" first, then each look of the kind picked, drawn on the cover's own picture in its shape. */
function Looks({ looks, line, lookNow, stage, picture, busy, disabled, onLook, onNoLook, onTry }: {
  looks: readonly CoverLook[]; line: string; lookNow: string | null; stage: { w: number; h: number }; picture: CoverPictureView; busy: string | null; disabled: boolean;
  onLook: (look: CoverLook) => void; onNoLook: () => void; onTry: (look: CoverLook | null) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const hover = React.useRef<number | null>(null);
  const shown = line ? looks.filter((l) => l.categories?.includes(line)) : looks;
  const stop = () => { if (hover.current) window.clearTimeout(hover.current); hover.current = null; onTry(null); };
  React.useEffect(() => stop, []); // eslint-disable-line react-hooks/exhaustive-deps
  /* the cards as wide as two a row leave, a tall cover's three */
  const tall = stage.h > stage.w;
  const card = (on: boolean, body: React.ReactNode) => (
    <span className={`relative block overflow-hidden rounded-[6px] bg-black ring-1 transition ${on ? 'ring-2 ring-[var(--accent)]' : 'ring-[var(--border)] group-hover:ring-[var(--text-faint)]'}`}
      style={{ aspectRatio: `${stage.w} / ${stage.h}` }}>{body}</span>
  );
  return (
    <div className={`grid gap-x-2 gap-y-3 ${tall ? 'grid-cols-3' : 'grid-cols-2'}`} onPointerLeave={stop} data-cover-looks="">
      <button type="button" data-cover-look="" disabled={disabled || busy != null} onClick={() => { stop(); onNoLook(); }} aria-pressed={lookNow == null}
        className="group flex min-w-0 flex-col gap-1 text-left disabled:opacity-60">
        {card(lookNow == null, <>
          {picture ? <CoverLookPreview stage={stage} picture={picture} look={null} /> : null}
          <span className="absolute inset-0 z-[7] flex items-center justify-center bg-black/35 text-white/85"><Ban size={20} strokeWidth={1.5} /></span>
        </>)}
        <span className="truncate text-[11.5px] text-[var(--text)]">{t('plugin.cut.covers.lookNone')}</span>
      </button>
      {shown.map((look) => {
        const on = lookNow === look.id;
        return (
          <button key={look.id} type="button" data-cover-look={look.id} disabled={disabled || busy != null}
            onClick={() => { stop(); onLook(look); }}
            onPointerEnter={() => { if (disabled) return; if (hover.current) window.clearTimeout(hover.current); hover.current = window.setTimeout(() => onTry(look), HOVER_MS); }}
            title={look.about} aria-pressed={on} className="group flex min-w-0 flex-col gap-1 text-left disabled:opacity-60">
            {card(on, <>
              {/* the look on the cover's own picture; its poster until that picture is known */}
              {picture ? <CoverLookPreview stage={stage} picture={picture} look={libraryLookPage(look)} />
                : <img src={lookPoster(look)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
              {busy === look.id ? <span className="absolute inset-0 z-[7] flex items-center justify-center bg-black/45 text-[11px] text-white">{t('plugin.cut.covers.working')}</span> : null}
            </>)}
            <span className="truncate text-[11.5px] text-[var(--text)]">{nameOf(look.name, lang)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Words' styles or stickers of the library, a click putting one on the cover. */
function Things({ items, busy, onAdd, language, contain = false }: {
  items: readonly LibraryItem[]; busy: boolean; onAdd: (item: LibraryItem) => void; language: ReturnType<typeof useLanguage>; contain?: boolean;
}) {
  const t = useT();
  if (!items.length) return <p className="py-6 text-center text-[12px] text-[var(--text-faint)]"><Ban size={16} className="mx-auto mb-1.5" />{t('plugin.cut.covers.nothing')}</p>;
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(80px,1fr))] gap-2">
      {items.map((item) => (
        <button key={item.id} type="button" disabled={busy} onClick={() => onAdd(item)} title={nameOf(item.name, language)} data-cover-thing={item.id}
          className="group relative aspect-square overflow-hidden rounded-md bg-[var(--bg-field)] ring-1 ring-[var(--border)] transition hover:ring-[var(--accent)] disabled:opacity-50">
          {item.kind === 'textstyle'
            /* a words' style is drawn as the Library draws it: its words in it on a dark card */
            ? <TextStyleSample vars={item.vars} lang={language} />
            : <img src={posterUrl(item)} alt="" loading="lazy" draggable={false} className={`absolute inset-0 h-full w-full ${contain ? 'object-contain p-2.5' : 'object-cover'}`} />}
          <span className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded bg-black/60 text-white group-hover:flex"><Plus size={12} /></span>
        </button>
      ))}
    </div>
  );
}
