/** The small parts of a tool wherever it stands: what is done with it, a voice kept, how it stands, what it needs. */
import * as React from 'react';
import { AudioLines, Check, Ellipsis, File, FileVideo, Film, Globe, Image, Images, Loader2, MessageSquareText, Mic, Music, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { isPrivateVoice } from '@/lib/private-voices';
import { asksOf } from '@/lib/scenes';
import { ContextMenu, type ContextMenuEntry } from '../../ContextMenu';
import { madeBy, type Thing } from '../things';
import type { Doing } from './do';
import type { Tools } from './use-tools';
import css from './bits.module.css';

/** What there is to do with it now. `quiet`: beside others that matter as much. */
export function ActButton({ thing, doing, quiet, small, round }: { thing: Thing; doing: Doing; quiet?: boolean; small?: boolean; round?: boolean }) {
  const { words, what, run } = doing.act(thing);
  return (
    <button type="button" className={quiet ? css.second : css.main} data-small={small || undefined} data-round={round || undefined} disabled={!run} data-act={what}
      {...(what === 'use' ? { 'data-use': thing.id } : {})} onClick={(event) => { event.stopPropagation(); run?.(); }}>
      {run ? null : <Loader2 className="animate-spin" aria-hidden />}{words}
    </button>
  );
}

/** Among one's own: on or off, and uninstalled. One that was made here is deleted, which its menu has. */
export function OwnButtons({ thing, doing, on, round }: { thing: Thing; doing: Doing; on: boolean; round?: boolean }) {
  const t = useT(), words = t(on ? 'homeTools.turnOff' : 'homeTools.turnOn'), busy = Boolean(doing.going(thing));
  return <>
    {madeBy(thing) === 'mine' ? null : <button type="button" className={round ? css.second : css.words} data-round={round || undefined} data-uninstall={thing.id} disabled={busy} onClick={(event) => { event.stopPropagation(); doing.leave(thing); }}>{t('homeTools.uninstall')}</button>}
    <button type="button" role="switch" aria-checked={on} aria-label={`${words} ${thing.name}`} title={words} className={css.switch} data-turn={thing.id} disabled={busy} onClick={(event) => { event.stopPropagation(); doing.turn(thing, !on); }}><i /></button>
  </>;
}

/** Whether it can be put among one's own: a voice of the library's. The others are, once installed or made. */
export const keepable = (thing: Thing, tools: Tools): boolean => { const voice = tools.voiceOf(thing); return Boolean(voice && !isPrivateVoice(voice)); };
export function KeepButton({ thing, tools, doing, className = css.icon, small }: { thing: Thing; tools: Tools; doing: Doing; className?: string | undefined; small?: boolean }) {
  const t = useT(), on = tools.kept(thing), words = t(on ? 'homeTools.unkeepIt' : 'homeTools.keepIt');
  return !keepable(thing, tools) ? null : (
    <button type="button" className={className} data-small={small || undefined} aria-pressed={on} aria-label={`${words} ${thing.name}`} title={words} data-keep={thing.id} onClick={(event) => { event.stopPropagation(); doing.keep(thing); }}>
      {on ? <Check strokeWidth={2} aria-hidden /> : <Plus strokeWidth={1.8} aria-hidden />}
    </button>
  );
}

/** What else there is to do with it. Nothing else, no button: one that opens nothing looks broken. */
export function MoreButton({ thing, doing, onMore, className = css.icon }: { thing: Thing; doing: Doing; onMore: (event: React.MouseEvent, thing: Thing) => void; className?: string | undefined }) {
  const t = useT();
  return !doing.more(thing).length ? null : (
    <button type="button" className={className} data-more={thing.id} aria-label={t('homeTools.more')} onClick={(event) => onMore(event, thing)}><Ellipsis strokeWidth={1.7} aria-hidden /></button>
  );
}

export function TagOf({ thing, doing }: { thing: Thing; doing: Doing }) {
  const tag = doing.tag(thing);
  return tag ? <span className={css.tag} data-tone={tag.tone}>{tag.words}</span> : null;
}

export const Moves = () => <span className={css.moves} aria-hidden><i /><i /><i /><i /></span>;

const MARKS = { photo: Image, pictures: Images, footage: Film, video: FileVideo, song: Music, sound: Mic, file: File, page: Globe, line: MessageSquareText } as const;
/** What it takes to begin. */
export function Needs({ thing }: { thing: Thing }) {
  const t = useT();
  const needs = thing.kind === 'scene' ? [...asksOf(thing.scene)] : [];
  if (!needs.length) return null;
  return <div className={css.needs}>{needs.slice(0, 3).map((need) => { const Drawn = MARKS[need as keyof typeof MARKS] ?? AudioLines; return <span key={need}><Drawn strokeWidth={1.7} aria-hidden />{t(`homeTools.need_${need}`)}</span>; })}</div>;
}

/** What else there is to do with one, from a button or under the pointer. */
export function useMore(): { open: (event: React.MouseEvent, entries: ContextMenuEntry[], align?: 'end') => void; menu: React.ReactNode; on: boolean } {
  const [at, setAt] = React.useState<{ x: number; y: number; entries: ContextMenuEntry[]; from: HTMLElement; flipTo?: number; align?: 'end' } | null>(null);
  const trigger = React.useMemo(() => ({ current: at?.flipTo === undefined ? null : at.from }), [at]);
  return {
    on: Boolean(at),
    open: (event, entries, align) => {
      event.preventDefault();
      event.stopPropagation();
      const from = event.currentTarget as HTMLElement, box = from.getBoundingClientRect();
      if (event.type === 'contextmenu') { if (entries.length) setAt({ x: event.clientX, y: event.clientY, entries, from }); return; }
      /* its button pressed again puts it away */
      setAt((now) => (!entries.length || (now?.from === from && now.flipTo !== undefined) ? null : { x: align ? box.right : box.left, y: box.bottom + 4, flipTo: box.top - 4, entries, from, ...(align ? { align } : {}) }));
    },
    menu: at ? <ContextMenu x={at.x} y={at.y} items={at.entries} trigger={trigger} {...(at.flipTo === undefined ? {} : { flipTo: at.flipTo })} {...(at.align ? { align: at.align } : {})} onClose={() => setAt(null)} /> : null,
  };
}
