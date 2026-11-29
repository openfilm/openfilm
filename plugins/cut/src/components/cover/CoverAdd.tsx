/**
 * The cover design's left side: a rail of what can be put on the cover and a panel of the one picked (as CapCut's).
 * Templates: by the kind of film they suit, None first, each card the look drawn on the cover's own picture in its shape
 * (drawn once it is scrolled to); the pointer resting on one tries it on the cover, a click puts it on, the words
 * already written kept. Text: a title, a subtitle or body words, then the library's styles of words. Stickers. Picture:
 * the film's shots (a click takes that moment, as the strip under the cover does), a picture of this computer, a color
 * or a gradient, one made with AI (those made before kept to go back to).
 */
import React from 'react';
import { Ban, Check, ImagePlus, Image as ImageIcon, LayoutTemplate, Plus, Smile, Sparkles, Type, Upload } from 'lucide-react';
import { useLanguage, useT } from 'openfilm/studio/react';
import { nameOf, posterUrl, type LibraryItem } from 'openfilm/studio';
import { COVER_COLORS, libraryLookPage, lookPoster, TextStyleSample, type CoverLook, type CoverLooks } from '@openfilm/film/page';
import { COVER_PICTURE_STYLES, CoverLookPreview, type CoverMakeAsk, type CoverPictureView } from './CoverAi';
import { coverClock } from './CoverChrome';

export type CoverTab = 'look' | 'text' | 'sticker' | 'picture';
export const COVER_TABS: readonly CoverTab[] = ['look', 'text', 'sticker', 'picture'];
const RAIL_ICON: Record<CoverTab, React.ComponentType<{ size?: number; strokeWidth?: number }>> = { look: LayoutTemplate, text: Type, sticker: Smile, picture: ImageIcon };
/** A line of words put on the cover from the Text tab: a title, a subtitle, body words. */
export type CoverWords = 'title' | 'subtitle' | 'body';
export type { CoverPictureView };

/** What the Picture tab does: the film's shots, a picture of this computer, a color, one made with AI. */
export interface CoverPictureActions {
  /** a moment in each of the film's shots (seconds), and its picture */
  shots: readonly { at: number; src: string | null }[];
  /** the moment the cover's picture is of */
  at: number | null;
  onMoment: (seconds: number) => void;
  onLocal: (file: File) => void;
  onColor: (css: string) => void;
  /** a picture made with AI, in the cover's shape (`ratio`); `from` the cover's picture when it has one (not a color) */
  onMake: (ask: CoverMakeAsk) => void;
  ratio: string;
  hasPicture: boolean;
  making: boolean;
  /** pictures made for the covers before, the newest first, how each is drawn small, and one put back */
  made: readonly string[];
  thumbOf: (path: string) => string;
  onUse: (path: string) => void;
}

const HOVER_MS = 220;

export function CoverAdd({ tab, onTab, line, onLine, looks, lookNow, stage, picture, busy, disabled, textStyles, stickers, pictures, onLook, onNoLook, onTry, onWords, onThing }: {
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
  pictures: CoverPictureActions | null;
  onLook: (look: CoverLook) => void;
  onNoLook: () => void;
  /** a look tried on the cover while the pointer rests on its card (null: no longer) */
  onTry: (look: CoverLook | null) => void;
  onWords: (kind: CoverWords) => void;
  onThing: (item: LibraryItem) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const items = looks?.items ?? [];
  /* the kinds that have a look in them */
  const rail = [{ id: '', name: t('plugin.cut.covers.all') }, ...(looks?.categories ?? []).filter((c) => items.some((l) => l.categories?.includes(c.id))).map((c) => ({ id: c.id, name: nameOf(c.name, language) }))];
  const title = t(`plugin.cut.covers.tab_${tab}`);
  return (
    <div data-cover-add="" className="flex shrink-0 border-r border-[var(--border)] bg-[var(--dialog-side)]">
      <nav role="tablist" aria-label={t('plugin.cut.covers.designTitle')} className="flex w-[68px] shrink-0 flex-col items-center gap-1 border-r border-[var(--border)] py-3">
        {COVER_TABS.map((id) => {
          const Icon = RAIL_ICON[id];
          const on = tab === id;
          return (
            <button key={id} type="button" role="tab" aria-selected={on} data-cover-tab-left={id} onClick={() => onTab(id)}
              className={`flex w-[56px] flex-col items-center gap-1 rounded-[10px] py-2 text-[11px] transition ${on ? 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] font-medium text-[var(--accent)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
              <Icon size={20} strokeWidth={on ? 2.1 : 1.8} />
              <span>{t(`plugin.cut.covers.tab_${id}`)}</span>
            </button>
          );
        })}
      </nav>
      <div className="flex w-[300px] min-w-0 flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between px-4">
          <span className="text-[14px] font-semibold text-[var(--text)]">{title}</span>
          {tab === 'look' && items.length ? <span className="text-[11.5px] tabular-nums text-[var(--text-faint)]">{items.length}</span> : null}
        </div>
        {tab === 'look' && rail.length > 1 ? (
          <nav className="flex shrink-0 flex-wrap gap-1.5 px-4 pb-2.5" aria-label={title}>
            {rail.map((r) => (
              <button key={r.id} type="button" aria-current={line === r.id ? 'true' : undefined} onClick={() => onLine(r.id)} data-cover-rail={r.id}
                className={`h-7 whitespace-nowrap rounded-full px-3 text-[12px] transition ${line === r.id ? 'bg-[var(--text)] font-medium text-[var(--dialog-side)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                {r.name}
              </button>
            ))}
          </nav>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-0.5 [scrollbar-gutter:stable]">
          {tab === 'look' ? (
            <Looks looks={items} line={line} lookNow={lookNow} stage={stage} picture={picture} busy={busy} disabled={disabled} onLook={onLook} onNoLook={onNoLook} onTry={onTry} />
          ) : tab === 'text' ? (
            <>
              <div className="mb-5 flex flex-col gap-2">
                {(['title', 'subtitle', 'body'] as const).map((kind) => (
                  <button key={kind} type="button" data-cover-add-text={kind} disabled={disabled || busy != null} onClick={() => onWords(kind)}
                    className={`group flex w-full items-center justify-between rounded-[10px] bg-[var(--bg-field)] px-4 text-left text-[var(--text)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:ring-[var(--border-strong)] disabled:opacity-50 ${kind === 'title' ? 'h-14 text-[20px] font-black tracking-[-.02em]' : kind === 'subtitle' ? 'h-12 text-[15px] font-bold' : 'h-10 text-[12.5px]'}`}>
                    {t(`plugin.cut.covers.add_${kind}`)}
                    <Plus size={15} className="text-[var(--text-faint)] opacity-0 transition group-hover:opacity-100" />
                  </button>
                ))}
              </div>
              <Heading>{t('plugin.cut.covers.textStyles')}</Heading>
              <Things items={textStyles} busy={disabled || busy != null} onAdd={onThing} language={language} columns={3} />
            </>
          ) : tab === 'sticker' ? (
            <Things items={stickers} busy={disabled || busy != null} onAdd={onThing} language={language} contain columns={4} />
          ) : pictures ? (
            <PictureTab actions={pictures} disabled={disabled || busy != null} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Heading({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2.5 mt-1 flex items-center justify-between">
      <span className="text-[12px] font-semibold text-[var(--text-muted)]">{children}</span>
      {aside}
    </div>
  );
}

/** A card drawn once it is scrolled to: until then, what stands for it. */
function Seen({ children, stand }: { children: React.ReactNode; stand: React.ReactNode }) {
  const el = React.useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = React.useState(false);
  React.useEffect(() => {
    const node = el.current;
    if (!node || seen) return undefined;
    const watch = new IntersectionObserver((all) => { if (all.some((e) => e.isIntersecting)) { setSeen(true); watch.disconnect(); } }, { rootMargin: '160px' });
    watch.observe(node);
    return () => watch.disconnect();
  }, [seen]);
  return <span ref={el} className="absolute inset-0">{seen ? children : stand}</span>;
}

/** The templates: None first, then each look of the kind picked, drawn on the cover's own picture in its shape. */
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
  /* two a row, a tall cover's three */
  const tall = stage.h > stage.w;
  const card = (on: boolean, body: React.ReactNode) => (
    <span className={`relative block overflow-hidden rounded-[10px] bg-black transition ${on ? 'shadow-[0_0_0_2px_var(--accent),0_6px_18px_rgb(0_0_0/.35)]' : 'shadow-[0_0_0_1px_var(--border)] group-hover:shadow-[0_0_0_1.5px_var(--text-faint),0_6px_18px_rgb(0_0_0/.35)] group-hover:-translate-y-px'}`}
      style={{ aspectRatio: `${stage.w} / ${stage.h}` }}>
      {body}
      {on ? <span className="absolute right-1.5 top-1.5 z-[8] flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-black"><Check size={12} strokeWidth={3} /></span> : null}
    </span>
  );
  return (
    <div className={`grid gap-x-2.5 gap-y-3.5 ${tall ? 'grid-cols-3' : 'grid-cols-2'}`} onPointerLeave={stop} data-cover-looks="">
      <button type="button" data-cover-look="" disabled={disabled || busy != null} onClick={() => { stop(); onNoLook(); }} aria-pressed={lookNow == null}
        className="group flex min-w-0 flex-col gap-1.5 text-left disabled:opacity-60">
        {card(lookNow == null, <>
          {picture ? <CoverLookPreview stage={stage} picture={picture} look={null} /> : null}
          <span className="absolute inset-0 z-[7] flex items-center justify-center bg-black/45 text-white/85"><Ban size={20} strokeWidth={1.6} /></span>
        </>)}
        <span className="truncate text-[12px] text-[var(--text)]">{t('plugin.cut.covers.lookNone')}</span>
      </button>
      {shown.map((look) => {
        const on = lookNow === look.id;
        return (
          <button key={look.id} type="button" data-cover-look={look.id} disabled={disabled || busy != null}
            onClick={() => { stop(); onLook(look); }}
            onPointerEnter={() => { if (disabled) return; if (hover.current) window.clearTimeout(hover.current); hover.current = window.setTimeout(() => onTry(look), HOVER_MS); }}
            title={look.about} aria-pressed={on} className="group flex min-w-0 flex-col gap-1.5 text-left disabled:opacity-60">
            {card(on, <>
              <Seen stand={<img src={lookPoster(look)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}>
                {picture ? <CoverLookPreview stage={stage} picture={picture} look={libraryLookPage(look)} />
                  : <img src={lookPoster(look)} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
              </Seen>
              {busy === look.id ? <span className="absolute inset-0 z-[7] flex items-center justify-center bg-black/50"><span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" /></span> : null}
            </>)}
            <span className={`truncate text-[12px] ${on ? 'font-medium text-[var(--accent)]' : 'text-[var(--text)]'}`}>{nameOf(look.name, lang)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Words' styles or stickers of the library, a click putting one on the cover. */
function Things({ items, busy, onAdd, language, contain = false, columns }: {
  items: readonly LibraryItem[]; busy: boolean; onAdd: (item: LibraryItem) => void; language: ReturnType<typeof useLanguage>; contain?: boolean; columns: 3 | 4;
}) {
  const t = useT();
  if (!items.length) return <p className="py-8 text-center text-[12px] text-[var(--text-faint)]"><Ban size={16} className="mx-auto mb-1.5" />{t('plugin.cut.covers.nothing')}</p>;
  return (
    <div className={`grid gap-2 ${columns === 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
      {items.map((item) => (
        <button key={item.id} type="button" disabled={busy} onClick={() => onAdd(item)} title={nameOf(item.name, language)} data-cover-thing={item.id}
          className="group relative aspect-square overflow-hidden rounded-[9px] bg-[var(--bg-field)] ring-1 ring-[var(--border)] transition hover:ring-[1.5px] hover:ring-[var(--accent)] disabled:opacity-50">
          {item.kind === 'textstyle'
            /* a words' style is drawn as the Library draws it: its words in it on a dark card */
            ? <TextStyleSample vars={item.vars} lang={language} />
            : <img src={posterUrl(item)} alt="" loading="lazy" draggable={false} className={`absolute inset-0 h-full w-full ${contain ? 'object-contain p-2' : 'object-cover'}`} />}
          <span className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white group-hover:flex"><Plus size={12} /></span>
        </button>
      ))}
    </div>
  );
}

/** The Picture tab: the film's shots, a picture of this computer, a color, one made with AI. */
function PictureTab({ actions, disabled }: { actions: CoverPictureActions; disabled: boolean }) {
  const t = useT();
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const [words, setWords] = React.useState('');
  const [fromPicture, setFromPicture] = React.useState(true);
  const [keepSubject, setKeepSubject] = React.useState(false);
  const [styles, setStyles] = React.useState<readonly string[]>([]);
  const pictureOf = (files: FileList | null) => [...(files ?? [])].find((f) => f.type.startsWith('image/')) ?? null;
  const styled = [words.trim(), ...styles.map((s) => t(`plugin.cut.covers.style_${s}`))].filter(Boolean).join(t('plugin.cut.covers.listJoin'));
  const chip = (on: boolean, label: string, onClick: () => void, off = false) => (
    <button type="button" aria-pressed={on} disabled={off} onClick={onClick}
      className={`h-7 rounded-full px-2.5 text-[11.5px] transition disabled:opacity-40 ${on ? 'bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>{label}</button>
  );
  return (
    <div className="flex flex-col gap-6">
      {actions.shots.length ? (
        <section>
          <Heading>{t('plugin.cut.covers.shots')}</Heading>
          <div className="grid grid-cols-2 gap-2">
            {actions.shots.map((s) => {
              const on = actions.at != null && Math.abs(actions.at - s.at) < 0.05;
              return (
                <button key={s.at} type="button" disabled={disabled} onClick={() => actions.onMoment(s.at)} data-cover-shot={s.at}
                  className={`group relative aspect-video overflow-hidden rounded-[9px] bg-black transition disabled:opacity-50 ${on ? 'shadow-[0_0_0_2px_var(--accent)]' : 'shadow-[0_0_0_1px_var(--border)] hover:shadow-[0_0_0_1.5px_var(--text-faint)]'}`}>
                  {s.src ? <img src={s.src} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" /> : null}
                  <span className="absolute bottom-1 left-1 rounded-[4px] bg-black/70 px-1 font-mono text-[10px] tabular-nums leading-[15px] text-white">{coverClock(s.at)}</span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
      <section>
        <Heading>{t('plugin.cut.covers.line_local')}</Heading>
        <div
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = pictureOf(e.dataTransfer.files); if (f && !disabled) actions.onLocal(f); }}
          className={`flex flex-col items-center gap-2 rounded-[10px] border border-dashed px-3 py-5 transition ${over ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]' : 'border-[var(--border-strong)]'}`}>
          <ImagePlus size={20} strokeWidth={1.6} className="text-[var(--text-muted)]" />
          <button type="button" disabled={disabled} onClick={() => input.current?.click()} data-cover-source="local"
            className="flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--bg-field)] px-3 text-[12px] font-medium text-[var(--text)] ring-1 ring-[var(--border)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
            <Upload size={13} />{t('plugin.cut.covers.localGo')}
          </button>
          <span className="text-[11px] text-[var(--text-faint)]">{t('plugin.cut.covers.localDrop')}</span>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = pictureOf(e.target.files); e.target.value = ''; if (f) actions.onLocal(f); }} />
        </div>
      </section>
      <section>
        <Heading>{t('plugin.cut.covers.line_color')}</Heading>
        <div className="grid grid-cols-7 gap-1.5" data-cover-colors="">
          {COVER_COLORS.map((css) => (
            <button key={css} type="button" data-cover-color={css} title={css} disabled={disabled} onClick={() => actions.onColor(css)}
              className="aspect-square rounded-[7px] ring-1 ring-[var(--border)] transition hover:scale-105 hover:ring-[var(--text-faint)] disabled:opacity-50" style={{ background: css }} />
          ))}
        </div>
      </section>
      <section data-cover-ai-make="">
        <Heading aside={<span className="text-[11px] tabular-nums text-[var(--text-faint)]">{actions.ratio}</span>}>{t('plugin.cut.covers.line_ai')}</Heading>
        <div className="rounded-[10px] bg-[var(--bg-field)] ring-1 ring-[var(--border)] focus-within:ring-[var(--accent)]">
          <textarea value={words} onChange={(e) => setWords(e.target.value)} rows={3} placeholder={t('plugin.cut.covers.aiMakePlaceholder')}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && styled && !actions.making) actions.onMake({ words: styled, fromPicture: fromPicture && actions.hasPicture && !keepSubject, keepSubject: keepSubject && actions.hasPicture }); }}
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-[12.5px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
          <div className="flex flex-wrap gap-1.5 px-2.5 pb-2.5 pt-1">
            {chip(fromPicture && actions.hasPicture && !keepSubject, t('plugin.cut.covers.aiFromPicture'), () => { setFromPicture(!fromPicture); setKeepSubject(false); }, !actions.hasPicture)}
            {chip(keepSubject && actions.hasPicture, t('plugin.cut.covers.aiKeepSubject'), () => setKeepSubject(!keepSubject), !actions.hasPicture)}
            {COVER_PICTURE_STYLES.map((s) => chip(styles.includes(s), t(`plugin.cut.covers.style_${s}`), () => setStyles((was) => (was.includes(s) ? was.filter((x) => x !== s) : [...was, s]))))}
          </div>
        </div>
        <button type="button" disabled={disabled || actions.making || !styled} data-cover-ai-make-go=""
          onClick={() => actions.onMake({ words: styled, fromPicture: fromPicture && actions.hasPicture && !keepSubject, keepSubject: keepSubject && actions.hasPicture })}
          className="mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-[9px] bg-[var(--accent)] text-[12.5px] font-semibold text-black transition hover:brightness-110 disabled:opacity-45">
          {actions.making ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black/70 border-t-transparent" /> : <Sparkles size={14} />}
          {actions.making ? t('plugin.cut.covers.makingPicture') : t('plugin.cut.covers.makeGo')}
        </button>
        {actions.made.length ? (
          <>
            <div className="mt-4"><Heading>{t('plugin.cut.covers.aiMade')}</Heading></div>
            <div className="grid grid-cols-3 gap-1.5">
              {actions.made.map((p) => (
                <button key={p} type="button" disabled={disabled} onClick={() => actions.onUse(p)} title={p.split('/').pop()}
                  className="aspect-square overflow-hidden rounded-[8px] ring-1 ring-[var(--border)] transition hover:ring-[var(--accent)] disabled:opacity-50">
                  <img src={actions.thumbOf(p)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
