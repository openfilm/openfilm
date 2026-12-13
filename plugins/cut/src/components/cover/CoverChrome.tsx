/**
 * The cover design's own parts around the picture (lib/covers): the tile beside the edit's main track that opens it,
 * over the cover Design with AI and the design or the platforms' preview (the covers' sizes are cover/CoverSize),
 * the right column's foot (Cancel, Set as cover) drawn as the export center's, and the few things done to what is
 * picked over it.
 */
import React from 'react';
import {
  ArrowDown, ArrowUp, ChevronDown, Copy, Crop, Image as ImageIcon, LayoutGrid, Loader2, MessageSquare, MonitorSmartphone, PenLine, Scissors, Sticker, Trash2, Type,
} from 'lucide-react';
import { Segmented } from '../Segmented';
import { useT } from 'openfilm/studio/react';
import { ContextMenu, Popover, POPOVER_CHROME, type ContextMenuEntry } from 'openfilm/studio/ui';

const clock = (s: number, fine = false) => {
  const m = Math.floor(s / 60), sec = s - m * 60;
  return fine ? `${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.floor(sec)).padStart(2, '0')}`;
};
export { clock as coverClock };

/**
 * At the start of the scrolling timeline, beside the main track: the film's cover (its picture, or a
 * dashed box with a pen and "Cover" while it has none). A click opens the cover design; its menu opens it, exports the
 * covers or takes them away.
 */
export function CoverTile({ thumb, size, leftGap, onOpen, onWarm, menu }: {
  thumb: string | null; size: number; leftGap: number; onOpen: () => void; menu: () => ContextMenuEntry[];
  /** the pointer came to it: what the design needs got ready ahead */
  onWarm?: () => void;
}) {
  const t = useT();
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button type="button" data-cover-tile="" onClick={(e) => { e.stopPropagation(); onOpen(); }}
        onPointerDown={(e) => e.stopPropagation()} onPointerEnter={onWarm} onFocus={onWarm}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setAt({ x: e.clientX, y: e.clientY }); }}
        title={thumb ? t('plugin.cut.covers.tileTip') : t('plugin.cut.covers.tileNewTip')}
        className={`group absolute top-1/2 z-10 flex -translate-y-1/2 flex-col items-center justify-center overflow-hidden rounded-[5px] text-[10px] leading-none transition ${thumb
          ? 'bg-black text-[#f0f0f0] shadow-[0_0_0_1px_var(--border-strong)] hover:shadow-[0_0_0_1.5px_var(--accent)]'
          : 'gap-0.5 border border-dashed border-[var(--border-strong)] bg-[var(--bg-field)] text-[var(--editor-control)] hover:border-[var(--accent)]'}`}
        style={{ width: size, height: size, left: leftGap }}>
        {thumb ? (
          <>
            <img src={thumb} alt="" draggable={false} className="min-h-0 w-full flex-1 object-cover" />
            <span className="flex h-[13px] w-full shrink-0 items-center justify-center bg-black/75">{t('plugin.cut.covers.title')}</span>
          </>
        ) : <><PenLine size={13} strokeWidth={1.8} /><span>{t('plugin.cut.covers.title')}</span></>}
      </button>
      {at ? <ContextMenu x={at.x} y={at.y} items={menu()} onClose={() => setAt(null)} /> : null}
    </>
  );
}

/* a quiet outlined button of the design's top bar */
const topButton = 'flex h-[26px] shrink-0 items-center gap-1 rounded-[7px] px-2.5 text-[12.5px] font-medium text-[var(--text)] shadow-[inset_0_0_0_0.5px_var(--border)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40 dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.14)]';

/** One way out of a menu of the top bar: its mark, what it does, and a line on it. */
function MenuWay({ icon, title, said, disabled, onClick, data }: { icon: React.ReactNode; title: string; said: string; disabled?: boolean; onClick: () => void; data: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} data-cover-way={data}
      className="flex w-full items-start gap-3 rounded-[9px] px-2.5 py-2.5 text-left outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] disabled:pointer-events-none disabled:opacity-45">
      <span className="mt-px flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-field)] text-[var(--text)] shadow-[inset_0_0_0_0.5px_var(--border)]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium leading-5 text-[var(--text)]">{title}</span>
        <span className="mt-0.5 block text-[11.5px] leading-[16px] text-[var(--text-muted)]">{said}</span>
      </span>
    </button>
  );
}

/**
 * Over the cover, at its right: Design with AI, a small menu of the two ways to have it done (River, 2026-12-09: no
 * mark before its name, and in place of its own window two ways): with the person's agent in the chat, or in Canvas
 * with its picture cards. Each sets the design as it is and leaves it for there. `chat` false where there is no chat
 * (a browser): that way is said to be the desktop app's.
 */
export function CoverAiMenu({ disabled, chat, onChat, onCanvas }: { disabled: boolean; chat: boolean; onChat: () => void; onCanvas: () => void }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open && !disabled} onOpenChange={(v) => setOpen(v && !disabled)} placement="bottom" layer={10070}
      trigger={(
        <button type="button" disabled={disabled} aria-expanded={open} data-cover-ai-open="" className={`${topButton} ${open ? 'bg-[var(--bg-pressed)]' : ''}`}>
          {t('plugin.cut.covers.aiDesign')}<ChevronDown size={13} className="text-[var(--text-muted)]" />
        </button>
      )}>
      <div className="w-[300px] rounded-[12px] p-1.5" style={POPOVER_CHROME} data-cover-ai-menu="">
        <MenuWay data="chat" icon={<MessageSquare size={15} />} title={t('plugin.cut.covers.aiChat')} said={chat ? t('plugin.cut.covers.aiChatSaid') : t('plugin.cut.covers.aiChatApp')}
          disabled={!chat} onClick={() => { setOpen(false); onChat(); }} />
        <MenuWay data="canvas" icon={<LayoutGrid size={15} />} title={t('plugin.cut.covers.aiCanvas')} said={t('plugin.cut.covers.aiCanvasSaid')}
          onClick={() => { setOpen(false); onCanvas(); }} />
      </div>
    </Popover>
  );
}

/** Over the cover, at its right: the design, or the platforms' preview. */
export function CoverModeSwitch({ preview, disabled, onPreview }: { preview: boolean; disabled: boolean; onPreview: (on: boolean) => void }) {
  const t = useT();
  return (
    <Segmented<'design' | 'preview'> fit label={t('plugin.cut.covers.platform')} disabled={disabled} value={preview ? 'preview' : 'design'}
      onChange={(v) => onPreview(v === 'preview')}
      options={[
        { value: 'design', label: t('plugin.cut.covers.modeDesign'), icon: <PenLine size={13} />, data: { 'data-cover-mode': 'design' } },
        { value: 'preview', label: t('plugin.cut.covers.platform'), icon: <MonitorSmartphone size={13} />, data: { 'data-cover-mode': 'preview', 'data-cover-platform': '' } },
      ]} />
  );
}

/**
 * The foot of the design's right column: Cancel and Set as cover, the export center's buttons, side by side. Nothing
 * else is said there (River, 2026-12-09: "the resolution and 'Film 00:00.00' need not be shown: wholly redundant").
 */
export function CoverFooter({ busy, ready, onCancel, onDone }: { busy: boolean; ready: boolean; onCancel: () => void; onDone: () => void }) {
  const t = useT();
  return (
    <footer data-cover-footer="" className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] px-5 py-3.5">
      <button type="button" data-cover-cancel="" onClick={onCancel} disabled={busy}
        className="flex h-8 flex-1 items-center justify-center rounded-full bg-[var(--bg-field)] px-4 text-[13px] font-medium text-[var(--text)] shadow-[0_0_0_0.5px_rgba(0,0,0,0.08)] transition-colors hover:bg-[var(--bg-pressed)] disabled:opacity-40 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.1),0_0_0_0.5px_rgba(0,0,0,0.45)]">
        {t('plugin.cut.covers.cancel')}
      </button>
      <button type="button" data-cover-done="" onClick={onDone} disabled={busy || !ready}
        className="flex h-8 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--primary)] px-4 text-[13px] font-semibold text-[var(--on-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-colors hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-35 disabled:shadow-none">
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        {t('plugin.cut.covers.setAsCover')}
      </button>
    </footer>
  );
}

/** A layer of the cover, top first, as the layers list shows it. */
export interface CoverLayer {
  /** the clip's place on the cover's film */
  loc: string;
  kind: 'look' | 'picture' | 'subject' | 'words' | 'sticker' | 'other';
  name: string;
}

export const LAYER_ICON: Record<CoverLayer['kind'], React.ReactNode> = {
  look: <Type size={13} />, words: <Type size={13} />, picture: <ImageIcon size={13} />, subject: <Scissors size={13} />, sticker: <Sticker size={13} />, other: <ImageIcon size={13} />,
};

/** Over the cover, what is done to what is picked there: crop a picture, a layer up or down, a copy, taken away. */
export function CoverActionBar({ crop, canUp, canDown, canCopy, onCrop, onUp, onDown, onCopy, onRemove }: {
  crop: boolean; canUp: boolean; canDown: boolean; canCopy: boolean;
  onCrop: () => void; onUp: () => void; onDown: () => void; onCopy: () => void; onRemove: () => void;
}) {
  const t = useT();
  const item = (label: string, icon: React.ReactNode, onClick: () => void, enabled = true, data = '') => (
    <button type="button" disabled={!enabled} onClick={onClick} title={label} aria-label={label} data-cover-action={data}
      className="flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-35">
      {icon}
    </button>
  );
  return (
    <div data-cover-action-bar="" className="flex items-center gap-0.5 rounded-[11px] bg-[var(--bg-raised)] p-1 shadow-[0_8px_24px_rgb(0_0_0/.4),0_0_0_1px_var(--border)]">
      {crop ? (
        <button type="button" onClick={onCrop} data-cover-action="crop"
          className="flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
          <Crop size={14} />{t('plugin.cut.covers.crop')}
        </button>
      ) : null}
      {crop ? <span className="mx-0.5 h-5 w-px bg-[var(--border)]" aria-hidden /> : null}
      {item(t('plugin.cut.covers.layerUp'), <ArrowUp size={14} />, onUp, canUp, 'up')}
      {item(t('plugin.cut.covers.layerDown'), <ArrowDown size={14} />, onDown, canDown, 'down')}
      {item(t('plugin.cut.covers.duplicate'), <Copy size={14} />, onCopy, canCopy, 'copy')}
      <span className="mx-0.5 h-5 w-px bg-[var(--border)]" aria-hidden />
      <button type="button" onClick={onRemove} title={t('plugin.cut.covers.removeLayer')} aria-label={t('plugin.cut.covers.removeLayer')} data-cover-action="remove"
        className="flex h-8 items-center rounded-[8px] px-2 text-[var(--text)] transition hover:bg-[color-mix(in_srgb,var(--err,#e5484d)_18%,transparent)] hover:text-[var(--err,#e5484d)]">
        <Trash2 size={14} />
      </button>
    </div>
  );
}

/** A small menu off a button: where it opens, and what it offers. */
export function MenuAt({ at, items, onClose }: { at: { x: number; y: number } | null; items: () => ContextMenuEntry[]; onClose: () => void }) {
  return at ? <ContextMenu x={at.x} y={at.y} items={items()} onClose={onClose} /> : null;
}
