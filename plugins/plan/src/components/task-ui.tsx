/**
 * The small pieces the task dialogs share, so the detail, the form and the pickers draw one language: the dialog frame
 * (the mock's fixed-size centered card), a type-coloured icon box and chip, the left-column section, a checklist row,
 * the review/person switch, and the few time words. Values are ported from the mock's CSS (plan-mock.css) and the
 * official theme variables; nothing here is a new visual idea.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  AudioLines, BookOpen, Captions, Check, ChevronDown, ChevronRight, Circle, CircleOff, CirclePlay, Clapperboard,
  ClipboardList, Combine, Download, Eye, FileText, Film, Globe, Image, Layers, Layers2, LoaderCircle, Mic, Music,
  Palette, Scissors, Search, Send, SlidersHorizontal, Sparkles, Sparkle, SquarePen, Trash2, TriangleAlert, Type,
  WandSparkles, X,
  type LucideIcon,
} from 'lucide-react';
import type { CategoryKey, Link, Status } from '../lib/types';
import { catStyle } from '../lib/palette';
import { STATUS_ICON } from '../lib/cats';

/* ── icons ── */

/** Every icon the contract names as a string (`CATS[].icon`, `SubDef.icon`, `STATUS_ICON`), as a component. */
const NAMED: Record<string, LucideIcon> = {
  AudioLines, BookOpen, Captions, Check, Circle, CircleOff, CirclePlay, Clapperboard, ClipboardList, Combine,
  Download, Eye, Film, Globe, Layers, Layers2, LoaderCircle, Mic, Music, Palette, Scissors, Search, Send,
  SlidersHorizontal, Sparkles, SquarePen, Trash2, TriangleAlert, Type, WandSparkles,
};

/** The lucide component a contract icon name names; a gap in the map falls back to the plain circle. */
export const iconOf = (name: string): LucideIcon => NAMED[name] ?? Circle;

/** The state's icon (`STATUS_ICON`), as a component. */
export const statusIconOf = (status: Status): LucideIcon => iconOf(STATUS_ICON[status]);

/* ── type-coloured pieces ── */

/** A task type's icon in a rounded box, T1 fill, T4 hairline, T5 icon (the dialogs' head icon). */
export function IconBox({ cat, size = 26, radius = 7, children }: {
  cat: CategoryKey; size?: number; radius?: number; children?: React.ReactNode;
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center"
      style={{ ...catStyle(cat), width: size, height: size, borderRadius: radius, background: 'var(--pc1)', color: 'var(--pc5)', boxShadow: 'inset 0 0 0 1px var(--pc4)' }}
    >
      {children}
    </span>
  );
}

/** The type chip beside a dialog's title: `{cat} · {sub abbr}` in the type's colours (the mock's .tagchip). */
export function TypeChip({ cat, label }: { cat: CategoryKey; label: string }) {
  return (
    <span
      className="inline-flex h-[22px] shrink-0 items-center gap-[5px] rounded-[6px] px-2 pl-[5px] text-[11.5px] font-semibold"
      style={{ ...catStyle(cat), color: 'var(--pc5)', background: 'var(--pc2)', boxShadow: 'inset 3px 0 0 var(--pc4), inset 0 0 0 1px color-mix(in srgb, var(--pc4) 40%, transparent)' }}
    >
      {label}
    </span>
  );
}

/** A small state chip: amber for review, plain otherwise (the mock's .tagchip.plain / .tagchip.warn). */
export function StateChip({ tone, children }: { tone: 'plain' | 'warn'; children: React.ReactNode }) {
  return (
    <span className={`inline-flex h-[22px] items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-semibold ${
      tone === 'warn' ? 'bg-[color-mix(in_srgb,var(--warn)_12%,transparent)] text-[var(--warn)]' : 'bg-[var(--bg-field)] text-[var(--text)]'
    }`}>
      {children}
    </span>
  );
}

/* ── the dialog frame ── */

/**
 * The plan's dialog: a shade over the board, a fixed-size card centered in it (1020×680 detail, 1080×720 form),
 * `--radius-lg` corners, one border and the dialog shadow. Esc and a press on the shade close it; the card takes
 * the focus as it opens and Tab cycles inside it. The same surface Studio's LargeDialog gives, at the plan's own
 * size, which LargeDialog's own frame (a fixed 92vw × 88dvh class, no size prop) cannot be told to take.
 */
export function PlanDialog({ w, h, label, onClose, children }: {
  w: number; h: number; label: string; onClose: () => void; children: React.ReactNode;
}) {
  const card = React.useRef<HTMLDivElement>(null);
  /* onClose behind a ref: the listeners and the focus are taken once at open. The caller's `onClose` is a new
     function every render (any store tick re-renders the dialog), and re-running this effect would rip the
     focus back to the card from the field being typed in. */
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  React.useEffect(() => {
    const cardEl = card.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      /* a popover open over this dialog closes itself first (its own Esc) */
      if (document.querySelector('[data-popover-panel]')) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    /* Tab cycles inside the card: aria-modal keeps a screen reader in, this keeps the keyboard in */
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented || !cardEl) return;
      const items = Array.from(cardEl.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (!cardEl.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keydown', onTab, true);
    card.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keydown', onTab, true);
    };
  }, []);
  return createPortal(
    <div
      className="fixed inset-0 z-[10050] grid place-items-center bg-[var(--dialog-shade)] p-6"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented) return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
        className="flex flex-col overflow-hidden rounded-[14px] border border-[var(--dialog-line)] bg-[var(--dialog-main)] text-[var(--text)] shadow-[var(--dialog-shadow)] outline-none"
        style={{ width: w, height: h, maxWidth: 'calc(100vw - 48px)', maxHeight: 'calc(100vh - 48px)' }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A small floating card over the board (the pickers, the reject box): the menu's surface and shadow. Either at fixed
    page coordinates (`x`, `y`), or centered near the top of the board (`center`). */
export function FloatCard({ x, y, onClose, children, w, align = 'start', center = false }: {
  /** Fixed page coordinates for its top-left (or top-right when `align` is 'end'); unused when `center`. */
  x?: number; y: number; w?: number; onClose: () => void; children: React.ReactNode; align?: 'start' | 'end';
  /** Centered horizontally at `y`, whatever the window's width (the pickers have no anchor). */
  center?: boolean;
}) {
  const card = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const close = (e: PointerEvent) => {
      const at = e.target as Node;
      if (card.current?.contains(at)) return;
      if (at instanceof Element && at.closest('[data-plan-float-keep]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={card}
      role="dialog"
      aria-modal="false"
      /* `data-popover-panel`: the same marker the studio Popover carries — the Esc guards of the dialogs and the
         menus under a float read it, so one Escape closes only the float, one layer at a time */
      data-popover-panel="true"
      className="fixed z-[10060] flex max-h-[min(560px,calc(100vh-32px))] flex-col overflow-hidden rounded-[12px] border border-[var(--menu-border)] bg-[var(--menu-bg)] text-[13px] text-[var(--text)] shadow-[var(--menu-shadow)]"
      style={center
        ? { left: '50%', transform: 'translateX(-50%)', top: y, ...(w ? { width: w } : {}) }
        : { [align === 'start' ? 'left' : 'right']: x ?? 0, top: y, ...(w ? { width: w } : {}) } as React.CSSProperties}
    >
      {children}
    </div>,
    document.body,
  );
}

/* ── the left column's pieces ── */

/** A section of the left column: icon + title (a count at its right), a hairline above (the mock's .ds). */
export function Section({ icon, title, cnt, grow = false, children, right }: {
  icon: React.ReactNode; title: React.ReactNode; cnt?: React.ReactNode; grow?: boolean; right?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className={`border-t border-[var(--border)] pt-[11px] pb-3 ${grow ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
      <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
        <span className="text-[var(--text-muted)]">{icon}</span>
        <span className="min-w-0 truncate">{title}</span>
        {cnt != null && cnt !== '' ? <span className="ml-auto font-medium text-[var(--text-faint)]">{cnt}</span> : null}
        {right ? <span className={cnt != null && cnt !== '' ? '' : 'ml-auto'}>{right}</span> : null}
      </h3>
      {children}
    </section>
  );
}

/** A label : value line of the basics grid (the mock's .kv). */
export function KV({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <>
      <span className="text-[var(--text-faint)]">{k}</span>
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--text)]">{v}</span>
    </>
  );
}

/** A link row (the links panel): icon, name, kind at the right; a press opens it in the project. */
export function LinkRow({ icon, name, kind, onOpen }: {
  icon: React.ReactNode; name: React.ReactNode; kind?: React.ReactNode; onOpen?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-[26px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]"
    >
      <span className="shrink-0 text-[var(--text-muted)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {kind != null ? <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{kind}</span> : null}
    </button>
  );
}

/** The kind word of a project link (the links and outputs rows' right-hand text). */
export const kindWord = (kind: Link['kind'], w: (key: string) => string): string => w(`links.kind.${kind}`);

/** The icon of a project link by its kind. */
export function LinkIcon({ kind, size = 14 }: { kind: Link['kind']; size?: number }) {
  const of: Record<Link['kind'], LucideIcon> = {
    timeline: Layers2, asset: Film, clip: Scissors, subtitle: Captions, file: SquarePen, input: Layers,
  };
  const Icon = of[kind];
  return <Icon size={size} strokeWidth={1.75} aria-hidden />;
}

/** A checklist row: a real checkbox, the text grey when done (the mock's .checks .ck). */
export function Ck({ on, onClick, children }: { on: boolean; onClick?: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-start gap-2 py-0.5 text-left text-[12.5px]">
      <span
        className={`mt-[2px] grid h-[15px] w-[15px] shrink-0 place-items-center rounded-[4px] border-[1.5px] ${
          on ? 'border-[var(--ok)] bg-[var(--ok)] text-white' : 'border-[var(--border-strong)]'
        }`}
      >
        {on ? <Check size={11} strokeWidth={3} aria-hidden /> : null}
      </span>
      <span className={`min-w-0 flex-1 ${on ? 'text-[var(--text-muted)]' : 'text-[var(--text)]'}`}>{children}</span>
    </button>
  );
}

/** The review switch with its label (a person must say yes before it counts and the downstream starts). */
export function SwitchRow({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={onToggle}
        className="relative h-4 w-7 shrink-0 rounded-full transition-colors"
        style={{ background: on ? 'var(--switch-on, var(--accent))' : 'color-mix(in srgb, var(--text) 22%, transparent)' }}
      >
        <span
          className="absolute top-[2px] h-3 w-3 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,.25)] transition-all"
          style={{ left: on ? 14 : 2 }}
        />
      </button>
      <span className="text-[12.5px] text-[var(--text-muted)]">{label}</span>
    </span>
  );
}

/* ── time words ── */

/** `14:02`, in the page's locale. */
export const fmtClock = (at: string): string => {
  const day = new Date(at);
  return Number.isNaN(day.getTime()) ? '' : day.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/** Whole minutes between two times (a claim to now), at least 0. */
export const minsBetween = (from: string | undefined, to: number): number =>
  from ? Math.max(0, Math.round((to - new Date(from).getTime()) / 60000)) : 0;

/** A due date as the dialog says it: today / tomorrow (i18n), else the date itself. */
export const dueLabel = (due: string, w: (key: string, vars?: Record<string, string | number>) => string): string => {
  if (!due) return '';
  const today = new Date();
  const day = new Date(`${due}T00:00:00`);
  if (Number.isNaN(day.getTime())) return due;
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const tomorrow = new Date(today.getTime() + 86400000);
  if (same(day, today)) return w('detail.dueToday');
  if (same(day, tomorrow)) return w('detail.dueTomorrow');
  return due;
};

/** The basename of a project path (`assets/clips/a.mp4` → `a.mp4`). */
export const baseName = (path: string): string => path.split('/').pop() ?? path;

/** The icon for a produced file, by its ending (the outputs rows, the review preview's strip). */
export function outIconOf(path: string, size = 14): React.ReactNode {
  const Icon = /\.(srt|vtt)$/i.test(path) ? Captions
    : /\.(mp4|mov|webm|mkv|avi)$/i.test(path) ? Film
    : /\.(png|jpe?g|gif|webp|avif)$/i.test(path) ? Image
    : /film\.html$/i.test(path) ? Layers2
    : FileText;
  return <Icon size={size} strokeWidth={1.75} aria-hidden />;
}

/** The kind word of a produced file, by its ending (subtitle / clip / image / timeline / file, via i18n). */
export const outKindWord = (path: string, w: (key: string) => string): string =>
  /\.(srt|vtt)$/i.test(path) ? w('links.kind.subtitle')
  : /\.(mp4|mov|webm|mkv|avi)$/i.test(path) ? w('links.kind.clip')
  : /\.(png|jpe?g|gif|webp|avif)$/i.test(path) ? w('links.kind.image')
  : /film\.html$/i.test(path) ? w('links.kind.timeline')
  : w('links.kind.file');


/** A button in the dialogs' chrome: quiet, secondary or solid, the official heights. */
export function Btn({ kind = 'secondary', sm = false, danger = false, onClick, disabled, children, keep, title }: {
  kind?: 'quiet' | 'secondary' | 'primary'; sm?: boolean; danger?: boolean; onClick?: () => void; disabled?: boolean;
  children: React.ReactNode; /** keep the float-card closer from taking a press on this (the reject button that opens it) */
  keep?: boolean; title?: string;
}) {
  const skin = danger
    ? 'bg-[var(--err)] text-white hover:brightness-110'
    : kind === 'primary'
      ? 'bg-[var(--primary)] text-[var(--on-primary)] hover:bg-[var(--primary-hover)]'
      : kind === 'secondary'
        ? 'text-[var(--text)] ring-1 ring-inset ring-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
        : 'text-[var(--text-muted)] hover:text-[var(--text)]';
  return (
    <button
      type="button"
      title={title}
      data-plan-float-keep={keep ? '' : undefined}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium outline-none transition disabled:pointer-events-none disabled:opacity-50 ${sm ? 'px-2 text-[12px]' : 'px-3 text-[12px]'} ${skin}`}
    >
      {children}
    </button>
  );
}

/** The two chevrons the menus and fields use. */
export { ChevronDown, ChevronRight, CircleOff, CirclePlay, Search, Sparkle, Sparkles, Trash2, X };
