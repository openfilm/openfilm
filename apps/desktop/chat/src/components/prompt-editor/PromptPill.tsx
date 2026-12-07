'use client';

/**
 * How a pill looks; drawing only, not where it comes from.
 *
 * Shared by the pill in the editor (a Lexical decorator node, clickable and removable)
 * and the pill in a sent message (read-only), so the sentence looks the same after send.
 *
 * It must not touch Lexical: `useLexicalComposerContext` throws outside a composer, so
 * the caller passes things like the remove button through `trailing`.
 */

import React from 'react';
import { BookOpenText, Brackets, Clock3, Loader2, MousePointer2, Paperclip } from 'lucide-react';
import { markOf } from 'openfilm/studio-ui/lib/marks.ts';
import { linkOfCommand, parseLink } from 'openfilm/studio-ui/lib/links.ts';
import {
  splitPromptReferenceText,
  type PromptDisplay,
  type PromptReference as StoredPromptReference,
} from '@openfilm/shared';
import { Tooltip } from '@/components/Tooltip';
import { ConversationMenuContext, conversationMenuTrigger, type ConversationTarget } from '@/components/ConversationMenu';
import { refFromPill } from '@/studio-refs';
import { fileReferencePath, skillReferencePackage, type PromptReferenceKind } from './prompt-text';

/*
 * The chat's own kinds of pill and of row in the `@` menu, each with its mark. A thing pointed at in Studio is a
 * `thing`: its mark and colour are its own (a reference's `icon` and `tone`, lib/marks in Studio), whoever's thing.
 */
export const PILL_ICON: Record<PromptReferenceKind, React.ComponentType<{ size?: number; className?: string }>> = {
  thing: Paperclip,
  /* the @ menu's "current selection": what is picked, where the person works */
  element: MousePointer2,
  /* the @ menu's "current time" and "current range" */
  time: Clock3,
  range: Brackets,
  /* Files get one icon regardless of video, image or audio: the file name says which,
     and a paperclip reads more clearly than three similar file icons. */
  file: Paperclip,
  /* A skill: the Library's mark for skills (its side's Skills, Studio's feature-kinds), wherever the chat shows one: the
     add menu, the `/` menu, its pill. Other pills point at things; this one points at a way of working. */
  skill: BookOpenText,
};

/**
 * A pill's mark: its own (a mark's name, or a picture its plugin gave), else its kind's, else a paperclip.
 *
 * A stored `kind` is a string, not this table's enum (see `promptReferenceSchema` in
 * @openfilm/shared): kinds come and go, but old messages keep theirs. A missing icon is
 * better than a message that fails to render.
 */
function iconFor(reference: Pick<StoredPromptReference, 'kind' | 'icon'>): React.ComponentType<{ size?: number; className?: string }> | string {
  const icon = reference.icon;
  if (icon && /^data:image\//.test(icon)) return icon;
  return markOf(icon) ?? PILL_ICON[reference.kind as PromptReferenceKind] ?? Paperclip;
}

/**
 * Whether clicking leads somewhere: the host recorded what it points at (`target`: a reference, a file dragged in from
 * Studio's assets), or it is a skill, which opens on its page in the Community.
 */
export function canRevealPill(reference: StoredPromptReference): boolean {
  const target = reference.target as { link?: unknown; shows?: unknown } | undefined;
  if (target && target.shows === false && !target.link) return false;
  return Boolean(target) || reference.kind === 'skill';
}

/** A pill's hover card: what it is, and label/value rows (already translated by the host). */
export interface PromptPillCard {
  title: string;
  rows: Array<[string, string]>;
  /** paragraphs under the title: what a skill or an example is, as its page says */
  text?: string[];
}

type PillImage = NonNullable<StoredPromptReference['image']>;

/* Each picture is loaded once, since many pills can show the same frame. */
const pictureState = new Map<string, 'ok' | 'failed' | Promise<void>>();

/** Whether the picture loads. If not (the film changed, the project closed), the pill shows its icon instead. */
function usePictureLoads(src: string | undefined): boolean {
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  const state = src ? pictureState.get(src) : undefined;
  React.useEffect(() => {
    if (!src) return;
    let current = pictureState.get(src);
    if (!current) {
      current = new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => { pictureState.set(src, 'ok'); resolve(); };
        img.onerror = () => { pictureState.set(src, 'failed'); resolve(); };
        img.src = src;
      });
      pictureState.set(src, current);
    }
    if (current instanceof Promise) {
      let live = true;
      void current.then(() => { if (live) bump(); });
      return () => { live = false; };
    }
    return undefined;
  }, [src]);
  return Boolean(src) && state !== 'failed';
}

/** The thumbnail's aspect ratio: that of the crop (or the whole frame), clamped so the pill keeps its shape. */
function pictureAspect(image: PillImage): number {
  const shape = image.crop ?? image.stage;
  const aspect = shape && shape.h > 0 ? shape.w / shape.h : 16 / 9;
  return Math.min(Math.max(aspect, 1), 16 / 9);
}

/**
 * A background showing only the `crop`: grown to the thumbnail's shape (no stretching),
 * then turned into background size and position. Percentages are relative to the
 * thumbnail, so they hold at any font size.
 */
function pictureStyle(image: PillImage, aspect: number): React.CSSProperties {
  const backgroundImage = `url(${JSON.stringify(image.src)})`;
  const { crop, stage } = image;
  if (!crop || !stage || crop.w <= 0 || crop.h <= 0) return { backgroundImage, backgroundSize: 'cover', backgroundPosition: 'center' };
  let { x, y, w, h } = crop;
  if (w / h < aspect) { const grown = h * aspect; x -= (grown - w) / 2; w = grown; } else { const grown = w / aspect; y -= (grown - h) / 2; h = grown; }
  w = Math.min(w, stage.w);
  h = Math.min(h, stage.h);
  x = Math.min(Math.max(x, 0), stage.w - w);
  y = Math.min(Math.max(y, 0), stage.h - h);
  return {
    backgroundImage,
    backgroundSize: `${(stage.w / w) * 100}% ${(stage.h / h) * 100}%`,
    backgroundPosition: `${stage.w > w ? (x / (stage.w - w)) * 100 : 0}% ${stage.h > h ? (y / (stage.h - h)) * 100 : 0}%`,
  };
}

/** The card's picture: the whole frame, with the crop outlined in blue and the rest dimmed. */
function PillCardPicture({ image }: { image: PillImage }) {
  const { crop, stage } = image;
  const box = crop && stage && stage.w > 0 && stage.h > 0 ? {
    left: `${(crop.x / stage.w) * 100}%`,
    top: `${(crop.y / stage.h) * 100}%`,
    width: `${(crop.w / stage.w) * 100}%`,
    height: `${(crop.h / stage.h) * 100}%`,
  } : null;
  return (
    <div className="relative overflow-hidden rounded-[5px] bg-black/40">
      <img src={image.src} alt="" className="block h-auto w-full" draggable={false} />
      {box ? (
        <div
          aria-hidden
          className="absolute rounded-[2px] border-[1.5px] border-[#0fa596] shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
          style={box}
        />
      ) : null}
    </div>
  );
}

function PillCardBody({ card, image, hint }: { card?: PromptPillCard | null; image?: PillImage | null; hint?: string }) {
  return (
    <div className={`flex flex-col gap-1.5 whitespace-normal py-0.5 text-left ${card?.text?.length ? 'w-[300px]' : 'w-[240px]'}`}>
      {image ? <PillCardPicture image={image} /> : null}
      {card ? (
        <>
          <div className="text-[11.5px] font-semibold">{card.title}</div>
          {card.text?.map((line, index) => <p key={index} className="text-[11.5px] font-normal leading-[17px] opacity-80">{line}</p>)}
          {card.rows.length ? (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[11px] font-normal leading-snug">
              {card.rows.map(([label, value], index) => (
                <React.Fragment key={index}>
                  <dt className="opacity-60">{label}</dt>
                  <dd className="break-words font-mono tabular-nums">{value}</dd>
                </React.Fragment>
              ))}
            </dl>
          ) : null}
        </>
      ) : null}
      {hint ? <div className="text-[10.5px] font-normal opacity-60">{hint}</div> : null}
    </div>
  );
}

/**
 * Links a pill and what it points at, both ways: hovering a pill lights the thing up
 * elsewhere (`hover`, null on leave); pointing at a thing elsewhere lights its pills
 * (`lit`, with `subscribe` notifying changes). A context, because pills in the editor,
 * sent messages, agent replies and the changes list are all PromptPill.
 */
export interface PromptPillHover {
  hover: (reference: StoredPromptReference | null) => void;
  lit: (reference: StoredPromptReference) => boolean;
  subscribe: (listener: () => void) => () => void;
}
export const PromptPillHoverContext = React.createContext<PromptPillHover | null>(null);
const noSubscribe = () => () => {};

export function PromptPill({
  reference,
  onClick,
  clickable = Boolean(onClick),
  onMouseDown,
  title,
  trailing,
  card,
  hint,
  state,
  menu,
}: {
  reference: StoredPromptReference;
  /** Only when clicking leads somewhere; without it the pill is read-only. */
  onClick?: (event: React.MouseEvent) => void;
  /** Whether it looks clickable; by default, whether it has `onClick` (the editor's pills all take a click, to keep the caret). */
  clickable?: boolean;
  /** A press on it: in the editor, where the caret goes. */
  onMouseDown?: (event: React.MouseEvent) => void;
  title?: string;
  /** The trailing slot: the remove button in the editor, nothing in history. */
  trailing?: React.ReactNode;
  /** The hover card's facts; with neither these nor a picture there is no card, only the native title. */
  card?: PromptPillCard | null;
  /** The small line under the card (what clicking does), since the card replaces the native title. */
  hint?: string;
  /** A file still on its way (a spinner over its picture), or one that could not be had (a red edge). */
  state?: 'pending' | 'failed';
  menu?: ReturnType<typeof conversationMenuTrigger>;
}) {
  const Icon = iconFor(reference);
  /* its colour, as its plugin gave it (a CSS colour or a variable of the page's); none: the field's grey */
  const tone = reference.tone && /^(?:#[0-9a-f]{3,8}|var\(--[a-z0-9-]+\)|(?:rgb|hsl|oklch|color-mix)a?\([^;{}]*\)|[a-z]+)$/i.test(reference.tone) ? reference.tone : undefined;
  const image = reference.image;
  const pictured = usePictureLoads(image?.src) && image ? image : null;
  const aspect = pictured ? pictureAspect(pictured) : 1;
  const hoverCard = pictured || card;
  const hoverCtx = React.useContext(PromptPillHoverContext);
  const lit = React.useSyncExternalStore(hoverCtx?.subscribe ?? noSubscribe, () => hoverCtx?.lit(reference) ?? false);
  /* If the pill goes away while hovered (removed, sent), turn off what it lit elsewhere */
  const hovering = React.useRef(false);
  React.useEffect(() => () => { if (hovering.current) hoverCtx?.hover(null); }, [hoverCtx]);

  const pill = (
    <span
      contentEditable={false}
      onClick={onClick}
      onMouseDown={onMouseDown}
      tabIndex={menu ? 0 : undefined}
      role={menu ? 'button' : undefined}
      {...menu}
      onKeyDown={menu && ((event) => {
        if (onClick && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          event.currentTarget.click();
        } else menu.onKeyDown(event);
      })}
      onMouseEnter={hoverCtx ? () => { hovering.current = true; hoverCtx.hover(reference); } : undefined}
      onMouseLeave={hoverCtx ? () => { hovering.current = false; hoverCtx.hover(null); } : undefined}
      /* No native title with a card: the system one would appear on top of it a second later */
      title={hoverCard ? undefined : title ?? reference.label}
      /* A fixed height below the line height, so a pill does not make the line taller.
         `vertical-align: middle` centers the box on baseline + half the x-height, so the
         part below the baseline must fit in the line box too. 1.45em (the pill's own font
         size) is 18.7px at 14px/22px, with room on both sides. */
      className={`mx-[1px] inline-flex h-[1.45em] max-w-[240px] select-none items-center gap-[5px] rounded-[6px] pl-[3px] align-middle text-[0.9em] font-medium leading-none text-[var(--text)] ring-1 ring-inset transition-[background-color,box-shadow] ${
        trailing ? 'pr-[3px]' : 'pr-1.5'
      } ${clickable ? 'cursor-pointer' : ''}`}
      style={{
        background: tone
          ? `color-mix(in srgb, ${tone} ${clickable ? 11 : 9}%, var(--bg-raised))`
          : 'var(--bg-field)',
        ['--tw-ring-color' as string]: state === 'failed' ? 'var(--err)' : tone ? `color-mix(in srgb, ${tone} 26%, transparent)` : 'var(--border)',
        /* Lit from elsewhere: a solid border (over the faint ring) and a deeper fill */
        ...(lit ? {
          background: tone ? `color-mix(in srgb, ${tone} 24%, var(--bg-raised))` : 'var(--bg-hover)',
          boxShadow: `inset 0 0 0 1.5px ${tone ?? 'var(--text-muted)'}`,
        } : {}),
      }}
      data-pill-kind={reference.kind}
      data-pill-lit={lit ? '' : undefined}
      data-pill-state={state}
    >
      {state === 'pending' ? (
        <span className="flex h-[1.05em] w-[1.05em] shrink-0 items-center justify-center text-[var(--text-muted)]">
          <Loader2 size={10} className="shrink-0 animate-spin" />
        </span>
      ) : pictured ? (
        /* A picture replaces the icon: it shows what part of the frame is meant */
        <span
          aria-hidden
          className="h-[1.05em] shrink-0 rounded-[3px] bg-no-repeat ring-1 ring-inset ring-black/10"
          style={{ width: `${(1.05 * aspect).toFixed(3)}em`, ...pictureStyle(pictured, aspect) }}
        />
      ) : (
        <span
          className="flex h-[1.05em] w-[1.05em] shrink-0 items-center justify-center rounded-[4px]"
          style={tone
            ? { background: tone, color: '#fff' }
            : { background: 'var(--bg-field)', color: 'var(--text-muted)' }}
        >
          {typeof Icon === 'string'
            ? <img src={Icon} alt="" className="h-[10px] w-[10px] shrink-0" draggable={false} />
            : <Icon size={10} className="shrink-0" />}
        </span>
      )}
      <span className="truncate">{reference.label}</span>
      {reference.detail ? (
        <span className="shrink-0 font-normal tabular-nums text-[var(--text-faint)]">{reference.detail}</span>
      ) : null}
      {trailing}
    </span>
  );
  if (!hoverCard) return pill;
  return (
    <Tooltip label={reference.label} content={<PillCardBody card={card} image={pictured} {...(onClick && hint ? { hint } : {})} />}>
      {pill}
    </Tooltip>
  );
}

/**
 * A sent message: text as text, references as pills.
 *
 * Unknown markers are dropped, not shown raw: raw, a marker reads like
 * `file:assets/upload/x.mp4` in the middle of the sentence. Same as
 * `collectPromptReferences` treats unknown references.
 */
/**
 * Where sent pills lead when clicked. A context rather than props: the conversation is a
 * memoized list (see ProjectConversation), not worth rebuilding every turn for a callback.
 */
export const PromptPillRevealContext = React.createContext<{
  onReveal: (reference: StoredPromptReference) => void;
  revealLabel?: string;
  /** What the hover card says (the host knows what the pill points at; this layer does not). */
  describe?: (reference: StoredPromptReference) => PromptPillCard | null;
} | null>(null);

export function PromptWithPills({
  display,
  onReveal,
  revealLabel,
  pictures,
}: {
  display: PromptDisplay;
  /** Pictures kept apart from the pills, by pill id (a file brought in keeps its thumbnail with the message's attachments). */
  pictures?: ReadonlyMap<string, string>;
  /** Clicking a pill in history: seek to its moment and point it out in the picture, as in the editor. */
  onReveal?: (reference: StoredPromptReference) => void;
  revealLabel?: string;
}) {
  const byId = React.useMemo(
    () => new Map(display.references.map((item) => [item.id, item])),
    [display.references],
  );
  const ctx = React.useContext(PromptPillRevealContext);
  const openMenu = React.useContext(ConversationMenuContext);
  const onRevealRef = onReveal ?? ctx?.onReveal;
  const label = revealLabel ?? ctx?.revealLabel;

  return (
    <>
      {splitPromptReferenceText(display.text).map((segment, index) => {
        if (segment.kind === 'text') {
          return <React.Fragment key={index}>{segment.value}</React.Fragment>;
        }
        const kept = byId.get(segment.id);
        if (!kept) return null;
        const picture = kept.image ? undefined : pictures?.get(kept.id);
        const reference = picture ? { ...kept, image: { src: picture } } : kept;
        const reveal = onRevealRef && canRevealPill(reference) ? onRevealRef : undefined;
        const open = reveal ? () => reveal(reference) : undefined;
        return (
          <PromptPill
            key={index}
            reference={reference}
            card={ctx?.describe?.(reference) ?? null}
            menu={openMenu ? conversationMenuTrigger(openMenu, sentPillTarget(reference, open), !reveal) : undefined}
            {...(reveal && label ? { hint: label } : {})}
            {...(reveal ? {
              onClick: (event: React.MouseEvent) => {
                event.preventDefault();
                event.stopPropagation();
                reveal(reference);
              },
            } : {})}
            {...(reveal && label ? { title: `${reference.label} · ${label}` } : {})}
          />
        );
      })}
    </>
  );
}

function sentPillTarget(pill: StoredPromptReference, open?: () => void): ConversationTarget | null {
  const reference = refFromPill(pill);
  if (reference) {
    const file = reference.kind === 'file' && reference.link ? parseLink(reference.link) : null;
    return file && !file.fragment ? { kind: 'file', path: file.path, label: pill.label, open } : { kind: 'reference', reference, open };
  }
  const path = fileReferencePath(pill.id);
  const link = path ? linkOfCommand({ type: 'show-file', path }) : null;
  const file = link ? parseLink(link) : null;
  if (file) return { kind: 'file', path: file.path, label: pill.label, open };
  return skillReferencePackage(pill.id) ? { kind: 'skill', pill, open } : null;
}
