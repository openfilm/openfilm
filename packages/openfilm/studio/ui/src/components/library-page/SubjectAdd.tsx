/**
 * How something is added to a subject, in the smallest thing that does it: a menu where one press does it (drawn, or
 * chosen from the library or the computer), a small panel where a few words are written first (a face, a pose, another
 * look). A press beside it puts it away.
 */
import * as React from 'react';
import { FolderOpen, Images, Sparkles } from 'lucide-react';
import { studioHost } from '@/lib/host';
import { roleActions, type PictureSays, type Role } from '@/lib/library-roles';
import { sayError } from '@/lib/library-undo';
import { quoteWords, useMediaQuote } from '@/lib/quote';
import { lacks, VIEWS } from '../../../../../src/role-parts.mjs';
import { useFileDialog } from '../chat-home/HeldFiles';
import { ContextMenu } from '../ContextMenu';
import { Popover } from '../Popover';
import { morePhotosOf } from './new-role';
import page from './page.module.css';
import { addLook, drawInto, looksIn, roleTrouble, useSaid } from './subject-acts';
import { Cell, subjectIs } from './SubjectParts';
import { choices, type SubjectWord } from '@/i18n/subject-pages';
import css from './subjects.module.css';

export const PHOTOS = 'image/jpeg,image/png,image/webp,.heic,.heif,.avif,.tif,.tiff';
/** What `n` pictures cost, in words; '' where that is not known. */
export function useDrawCost(n: number, ratio = '1:1', on = true): string {
  const { t } = useSaid();
  const quote = useMediaQuote('image', { prompt: 'x', ratio, quality: 'medium' }, {}, on && n > 0);
  return quoteWords(t, quote?.pays === 'credits' && typeof quote.credits === 'number' ? { ...quote, credits: quote.credits * n } : quote);
}

/** Pictures of the computer brought to it, with what is said of them. */
export function useFromComputer(role: Role): { pick: (says: PictureSays, many?: boolean) => void; input: React.ReactNode } {
  const { t } = useSaid();
  const says = React.useRef<PictureSays>({});
  const { open, input } = useFileDialog((files) => {
    const paths = files.flatMap((file) => studioHost?.folders?.pathOf(file) || []);
    if (!paths.length) { sayError(t('libraryPage.photosUnread')); return; }
    void roleActions.add(role.id, paths, says.current).catch((error) => sayError(roleTrouble(error, t)));
  });
  return { pick: (what, many = false) => { says.current = what; open({ accept: PHOTOS, many }); }, input };
}

/** Under what one pressed: the words on an empty place, else its mark. */
const under = (event: React.MouseEvent) => { const { left, bottom } = (event.currentTarget.querySelector('b, svg') ?? event.currentTarget).getBoundingClientRect(); return { x: left, y: bottom + 6 }; };
/** A view that is not there yet: drawn, or a picture of one's own. `open` it beside what was pressed; `names`: the faces or poses that are missing, that one among them. */
export function useAddMenu(role: Role): { open: (event: React.MouseEvent, says: PictureSays, names?: readonly string[]) => void; node: React.ReactNode } {
  const { t, words } = useSaid();
  const [at, setAt] = React.useState<{ x: number; y: number; says: PictureSays; names: readonly string[] } | null>(null);
  const trigger = React.useRef<HTMLElement>(null);
  const computer = useFromComputer(role);
  const subject = subjectIs(role);
  const look = looksIn(role).find((one) => one.id === (at?.says.look ?? '')) ?? looksIn(role)[0]!;
  const name = at?.says.name;
  const missing = !at ? [] : name ? at.names : lacks(subject, look.pictures).includes(at.says.view ?? '') ? lacks(subject, look.pictures) : [];
  const [one, all] = [useDrawCost(1, '1:1', Boolean(at)), useDrawCost(missing.length, '1:1', Boolean(at) && missing.length > 1)];
  /* only what another picture of it says is drawn: a photo of the real thing, a mood, one brings oneself */
  const draws = at?.says.view && subject !== 'style' && subject !== 'other' && at.says.view !== 'shot' && role.pictures.length > 0;
  return {
    open: (event, says, names = []) => { trigger.current = event.currentTarget as HTMLElement; setAt({ ...under(event), says, names }); },
    node: <>
      {computer.input}
      {at ? <ContextMenu x={at.x} y={at.y} trigger={trigger} onClose={() => setAt(null)} items={[
        ...(draws ? [
          { id: 'draw', icon: <Sparkles size={14} />, label: words('drawOne'), ...(one ? { note: one } : {}), onSelect: () => void drawInto(role, { views: [at.says.view!], look: at.says.look, name }, t) },
          ...(missing.length > 1 ? [{ id: 'all', icon: <Sparkles size={14} />, label: words('fillAll', { n: missing.length }), ...(all ? { note: all } : {}), onSelect: () => { if (name) for (const one of missing) void drawInto(role, { views: [at.says.view!], look: at.says.look, name: one }, t); else void drawInto(role, { views: missing, look: at.says.look }, t); } }] : []),
          { id: 'line', separator: true as const },
        ] : []),
        { id: 'library', icon: <Images size={14} />, label: words('fromLibrary'), onSelect: () => morePhotosOf(role, {}, at.says) },
        { id: 'computer', icon: <FolderOpen size={14} />, label: words('fromComputer'), onSelect: () => computer.pick(at.says, !at.says.view || at.says.view === 'shot') },
      ]} /> : null}
    </>,
  };
}

/** Another look with a name already (morning, worn, black): made as it is drawn, or as a picture of it is brought. */
export function useLookMenu(role: Role, onMade: (id: string) => void): { open: (event: React.MouseEvent, name: string) => void; node: React.ReactNode } {
  const { t, words } = useSaid();
  const [at, setAt] = React.useState<{ x: number; y: number; name: string } | null>(null);
  const trigger = React.useRef<HTMLElement>(null);
  const computer = useFromComputer(role);
  const subject = subjectIs(role);
  const cost = useDrawCost(1, subject === 'place' ? '16:9' : '1:1', Boolean(at));
  const make = async (then: (id: string) => void) => { const id = await addLook(role, at!.name, words, t); if (id) { onMade(id); then(id); } };
  return {
    open: (event, name) => { trigger.current = event.currentTarget as HTMLElement; setAt({ ...under(event), name }); },
    node: <>
      {computer.input}
      {at ? <ContextMenu x={at.x} y={at.y} trigger={trigger} onClose={() => setAt(null)} items={[
        ...(role.pictures.length ? [{ id: 'draw', icon: <Sparkles size={14} />, label: words('drawOne'), ...(cost ? { note: cost } : {}), onSelect: () => void make((id) => void drawInto(role, { views: [VIEWS[subject][0]!], look: id, words: at.name }, t)) }, { id: 'line', separator: true as const }] : []),
        { id: 'library', icon: <Images size={14} />, label: words('fromLibrary'), onSelect: () => void make((id) => morePhotosOf(role, {}, { look: id })) },
        { id: 'computer', icon: <FolderOpen size={14} />, label: words('fromComputer'), onSelect: () => void make((id) => computer.pick({ look: id }, true)) },
      ]} /> : null}
    </>,
  };
}

/** A few of them, or one in one's own words. */
function Chosen({ of, picked, onPick, typed, onTyped, onEnter, placeholder }: { of: readonly string[]; picked: readonly string[]; onPick: (next: readonly string[]) => void; typed: string; onTyped: (words: string) => void; onEnter: () => void; placeholder: string }) {
  return <>
    <div className={css.choices}>{of.map((one) => <button key={one} type="button" aria-pressed={picked.includes(one)} onClick={() => onPick(picked.includes(one) ? picked.filter((each) => each !== one) : [...picked, one])}>{one}</button>)}</div>
    <input value={typed} maxLength={60} placeholder={placeholder} aria-label={placeholder} onChange={(event) => onTyped(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); onEnter(); } }} />
  </>;
}
const Own = ({ onLibrary, onComputer }: { onLibrary: () => void; onComputer: () => void }) => {
  const { words } = useSaid();
  return <div className={css.own}><button type="button" onClick={onLibrary}><Images size={14} strokeWidth={1.7} />{words('fromLibrary')}</button><button type="button" onClick={onComputer}><FolderOpen size={14} strokeWidth={1.7} />{words('fromComputer')}</button></div>;
};

/** Faces, or poses: several at once, each its own picture. */
export function MoreOf({ role, look, view, children }: { role: Role; look: string; view: 'expression' | 'pose'; children: (open: boolean, turn: () => void) => React.ReactNode }) {
  const { t, words } = useSaid();
  const [open, setOpen] = React.useState(false);
  const [picked, setPicked] = React.useState<readonly string[]>([]);
  const [typed, setTyped] = React.useState('');
  const computer = useFromComputer(role);
  const all = [...picked, ...(typed.trim() ? [typed.trim()] : [])];
  const cost = useDrawCost(Math.max(1, all.length), view === 'pose' ? '2:3' : '1:1', open);
  const says = { view, look };
  const go = () => {
    if (!all.length) return;
    setOpen(false); setPicked([]); setTyped('');
    for (const name of all) void drawInto(role, { views: [view], look, name }, t);
  };
  return <>
    {computer.input}
    <Popover open={open} onOpenChange={setOpen} placement="auto" clampToViewport trigger={children(open, () => setOpen(!open))}>
      <div className={css.pop} role="dialog" aria-label={words(view === 'pose' ? 'poses' : 'faces')} data-library-role-more-of={view}>
        <b>{words(view === 'pose' ? 'poses' : 'faces')}</b>
        <Chosen of={choices(words(view === 'pose' ? 'poseNames' : 'faceNames'))} picked={picked} onPick={setPicked} typed={typed} onTyped={setTyped} onEnter={() => {}} placeholder={words('otherOne')} />
        <button type="button" className={`${page.button} ${page.full} ${css.go}`} disabled={!all.length} data-library-role-draw-these="" onClick={go}><Sparkles size={14} />{[words('drawN', { n: Math.max(1, all.length) }), cost].filter(Boolean).join(' · ')}</button>
        <Own onLibrary={() => { setOpen(false); morePhotosOf(role, {}, says); }} onComputer={() => { setOpen(false); computer.pick(says, true); }} />
      </div>
    </Popover>
  </>;
}

/** Another look: what is another in it, after one it has; drawn, or from a photo of it. */
export function NewLook({ role, onMade, children }: { role: Role; onMade: (id: string) => void; children: (open: boolean, turn: () => void) => React.ReactNode }) {
  const { t, words } = useSaid();
  const subject = subjectIs(role) as 'person' | 'place' | 'object' | 'product';
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const computer = useFromComputer(role);
  const [first] = looksIn(role)[0]!.pictures;
  const cost = useDrawCost(1, subject === 'person' ? '2:3' : subject === 'place' ? '16:9' : '1:1', open);
  const said = typed.trim();
  /* it is called by the first of what was said */
  const name = said.split(/[，,。.；;\n]/)[0]!.trim().slice(0, 20);
  const make = async (then: (id: string) => void, called = name) => {
    if (!called || busy) return;
    setBusy(true);
    const id = await addLook(role, called, words, t);
    setBusy(false);
    if (!id) return;
    setOpen(false); setTyped('');
    onMade(id);
    then(id);
  };
  /* a picture one has says enough: it is called by its number until it is named */
  const plain = `${words(`look_${subject}` as SubjectWord)} ${looksIn(role).length + 1}`;
  const view = VIEWS[subject][0]!;
  return <>
    {computer.input}
    <Popover open={open} onOpenChange={setOpen} placement="auto" clampToViewport trigger={children(open, () => setOpen(!open))}>
      <div className={css.pop} role="dialog" aria-label={words(`look_${subject}` as SubjectWord)} data-library-role-new-look="">
        <div className={css.after}>{first ? <Cell picture={first} subject={subject} wide={320} /> : null}
          <textarea autoFocus value={typed} maxLength={200} placeholder={words(`other_${subject}` as SubjectWord)} aria-label={words('lookName')} data-library-role-look-words="" onChange={(event) => setTyped(event.target.value)} /></div>
        <div className={css.choices}>{choices(words(`looks_${subject}` as SubjectWord)).map((one) => <button key={one} type="button" aria-pressed={said === one} onClick={() => setTyped(said === one ? '' : one)}>{one}</button>)}</div>
        <button type="button" className={`${page.button} ${page.full} ${css.go}`} disabled={!name || busy} data-library-role-look-draw="" onClick={() => void make((id) => void drawInto(role, { views: [view], look: id, words: said }, t))}><Sparkles size={14} />{[words('drawOne'), cost].filter(Boolean).join(' · ')}</button>
        <div className={css.own}>
          <button type="button" onClick={() => void make((id) => morePhotosOf(role, {}, { look: id }), name || plain)}><Images size={14} strokeWidth={1.7} />{words('fromLibrary')}</button>
          <button type="button" onClick={() => void make((id) => computer.pick({ look: id }, true), name || plain)}><FolderOpen size={14} strokeWidth={1.7} />{words('fromComputer')}</button>
        </div>
      </div>
    </Popover>
  </>;
}
