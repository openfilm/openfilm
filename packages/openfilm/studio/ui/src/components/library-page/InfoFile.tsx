/**
 * What is known of one of one's files. Its picture in its own shape, its name, written over where it stands, and what the
 * file itself says; a line of one's own; which films it is in. Then what this computer found out by itself: what can be
 * seen in it and the colours it is made of, each of which finds the others like it, and what is said in it, heard from
 * the line that is pressed.
 */
import * as React from 'react';
import { Copy, Film, Folder, FolderOpen, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { LIKED } from '@/lib/library-kept';
import { folderPlace, LOOSE, REFS } from '@/lib/library-kinds';
import { libraryMeta } from '@/lib/library-meta';
import { conditionWord, type Condition, type Tone } from '@/lib/library-search';
import { dayOf, whenOf } from '@/lib/library-shoots';
import { say, sayError } from '@/lib/library-undo';
import type { OwnFile } from '@/lib/library-wall';
import { openProject } from '@/lib/navigate';
import { savedActions } from '@/lib/saved';
import { shapeOf } from '@/lib/wall-layout';
import { Tooltip } from '../Tooltip';
import { useAbout } from './about';
import { useDesk, useTarget } from './desk';
import { FilmPicture } from './Dock';
import { Along, Sheet, Small, WaveOf } from './FileCell';
import { hear, useLineHeard } from './listen';
import css from './info.module.css';
import { middleOf, momentsCell } from './moments';
import { narrowCell, pressCondition } from './narrow';
import { nameFile } from './own-files';
import { takeStretch, useStretch } from './stretch';
import type { ThingOf } from './things';
import { useWait } from './wait';
import { Whose } from './Whose';
import { bytes, clock, fillIn, listed, seconds, toldOf } from './words';

type File = ThingOf<'file' | 'liked'>;
/** As high as its picture is at the most: the words under it are to be in sight. */
const HIGH = 260;

export function Part({ name, children }: { name: string; children: React.ReactNode }) {
  return <section className={css.part}><h4>{name}</h4>{children}</section>;
}

/** One of the colours in a strip of them, as wide as there is of it: its name with the pointer, and pressed, those like it. */
export function Shade({ tone, hex, share, says, on, onPress }: { tone: Tone; hex: string; share: number; says: string; on?: boolean; onPress?: (() => void) | undefined }) {
  const style = { flexGrow: share, background: hex };
  return <Tooltip label={says} side="top">{onPress ? <button type="button" style={style} aria-label={says} aria-pressed={on} data-tone={tone} onClick={onPress} /> : <span role="img" style={style} aria-label={says} data-tone={tone} />}</Tooltip>;
}

export function InfoFile({ thing }: { thing: File }) {
  const { file } = thing;
  const aside = thing.kind === 'liked';
  return <>
    <View thing={thing} />
    <Name file={file} />
    <Facts file={file} aside={aside} />
    <Note key={file.path} file={file} />
    {aside ? null : <Films file={file} />}
    <Found thing={thing} />
    {file.from ? <dl className={css.facts}><Whose from={file.from} /></dl> : null}
  </>;
}

/** Its picture: a clip is looked through as the pointer goes along it, a recording is its sound. Pressed, it is large, or heard. */
function View({ thing }: { thing: File }) {
  const t = useT();
  const desk = useDesk();
  const { file } = thing;
  const box = React.useRef<HTMLButtonElement>(null);
  const [over, setOver] = React.useState(false);
  const rests = useWait(over && file.kind === 'video' && !file.bundle && !file.link?.missing, 90);
  const moment = momentsCell.use().get(file.path);
  const heard = file.kind === 'audio';
  const shape = heard ? 3 : file.kind === 'other' ? 1.5 : shapeOf(file.w, file.h, file.kind === 'image' ? 4 / 3 : 16 / 9);
  return (
    <button ref={box} type="button" className={css.view} style={{ aspectRatio: shape, width: `min(100%, ${Math.round(HIGH * shape)}px)` }} aria-label={t(heard ? 'assetDrawer.play' : 'libraryPage.enlarge')} data-library-info-view=""
      onClick={() => { if (heard && thing.kind === 'file') hear(thing); else desk.enlarge(thing, moment && moment.at / 1000); }} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      {heard ? <span className={css.wave}><WaveOf file={file} bars={56} /></span> : file.kind === 'other' ? <Sheet name={file.name} /> : <Small file={file} at={moment && middleOf(moment)} />}
      {rests ? <Along file={file} box={box} /> : null}
    </button>
  );
}

/** Its name, as long as it is: written over where it stands, kept with Enter or as one goes on, left as it was with Esc. */
function Name({ file }: { file: OwnFile }) {
  const t = useT();
  const [text, setText] = React.useState(file.name);
  const leave = React.useRef(false);
  React.useEffect(() => setText(file.name), [file.name]);
  const keep = () => {
    const next = text.trim();
    if (leave.current || !next || next === file.name) setText(file.name);
    else void nameFile(file, next).catch((error: unknown) => { setText(file.name); sayError(toldOf(error, t('libraryPage.failed'))); });
    leave.current = false;
  };
  return (
    <textarea className={css.name} rows={1} value={text} maxLength={200} spellCheck={false} aria-label={t('libraryPage.rename')} data-library-file-name="" onBlur={keep}
      onChange={(event) => setText(event.target.value.replace(/[\r\n]+/g, ' '))}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation();
        leave.current = event.key === 'Escape';
        event.currentTarget.blur();
      }} />
  );
}

/** What the file says: how long, how large; when and with what it was taken; where it lies. */
function Facts({ file, aside }: { file: OwnFile; aside: boolean }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const now = Date.now();
  /* today and yesterday by their names, and the time with any day of this year */
  const near = ['', dayOf(now), dayOf(now - 86_400_000)].includes(dayOf(file.takenMs));
  const time = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(file.takenMs);
  const when = near || new Date(file.takenMs).getFullYear() === new Date(now).getFullYear() ? `${whenOf(file.takenMs, file.takenMs, lang, now)} ${time}` : whenOf(file.takenMs, file.takenMs, lang, now);
  const reveal = t('exportTray.reveal');
  const part = useStretch(aside ? null : file.path);
  const allOfIt = t('viewer.allOfIt');
  return (
    <div className={css.lines}>
      <p>{[file.durationMs ? clock(file.durationMs) : '', file.w && file.h ? `${file.w} × ${file.h}` : '', bytes(file.size)].filter(Boolean).join(' · ')}</p>
      <p>{[when, file.by].filter(Boolean).join(' · ')}</p>
      {part ? <p className={css.taken} data-library-info-part=""><span>{fillIn(t('libraryPage.onlyPart'), { from: clock(part.from * 1000), to: clock(part.to * 1000) })} · {seconds((part.to - part.from) * 1000, t)}</span><Tooltip label={allOfIt} side="top"><button type="button" aria-label={allOfIt} onClick={() => takeStretch(file.path, null)}><X size={12} strokeWidth={2} /></button></Tooltip></p> : null}
      <div className={css.where}>
        <button type="button" data-library-info-folder="" onClick={() => desk.go({ kind: 'files', at: aside ? REFS : file.dir ? folderPlace(file.dir) : LOOSE })}><Folder size={14} strokeWidth={1.7} aria-hidden /><span>{aside ? t('libraryKinds.ref') : file.dir ? file.dir.split('/').join(' / ') : t('libraryKinds.files')}</span></button>
        <Tooltip label={reveal} side="top"><button type="button" aria-label={reveal} onClick={() => savedActions.reveal(file.path)}><FolderOpen size={14} strokeWidth={1.7} /></button></Tooltip>
      </div>
    </div>
  );
}

/** A line of one's own: the search finds it by that. */
function Note({ file }: { file: OwnFile }) {
  const t = useT();
  const [note, setNote] = React.useState(file.note ?? '');
  const was = React.useRef(file.note ?? '');
  const leave = React.useRef(false);
  const keep = () => {
    const next = note.trim();
    if (leave.current) { leave.current = false; setNote(was.current); return; }
    if (next === was.current) return;
    const before = was.current;
    was.current = next;
    void libraryMeta.edit([file.path], { note: next }).catch(() => { was.current = before; sayError(t('libraryPage.failed')); });
  };
  /* gone on to another file with the words still in hand */
  const last = React.useRef(keep);
  last.current = keep;
  React.useEffect(() => () => last.current(), []);
  return (
    <textarea className={css.note} rows={1} value={note} maxLength={2000} placeholder={t(file.path.startsWith(`${LIKED}/`) ? 'libraryPage.whyHint' : 'libraryPage.notePlaceholder')} aria-label={t('libraryPage.note')} data-library-note="" onChange={(event) => setNote(event.target.value)} onBlur={keep}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey))) return;
        event.preventDefault();
        event.stopPropagation();
        leave.current = event.key === 'Escape';
        event.currentTarget.blur();
      }} />
  );
}

/** The films it is in, each a press away; or that it waits to be used. */
function Films({ file }: { file: OwnFile }) {
  const t = useT();
  const { list } = useTarget();
  const films = (file.used ?? []).flatMap((id) => list?.find((film) => film.id === id) ?? []);
  if (!list) return null;
  return (
    <Part name={t('libraryPage.films')}>
      {films.length ? films.map((film) => <button key={film.id} type="button" className={css.row} data-library-info-film={film.id} onClick={() => openProject(film.id)}><FilmPicture film={film} /><span className={css.text}>{film.name}</span></button>)
        : <p className={css.idle}><Film size={14} strokeWidth={1.7} aria-hidden />{t('libraryPage.neverUsed')}</p>}
    </Part>
  );
}

/** What this computer found out by itself. */
function Found({ thing }: { thing: File }) {
  const t = useT();
  const lang = useLanguage();
  const about = useAbout(thing.file);
  const pressed = narrowCell.use();
  /* the others like it are looked for among one's own files, which what is only to be looked at is not one of */
  const own = thing.kind === 'file';
  if (!about) return null;
  const { shows, made, lines, how } = about;
  return <>
    {shows.length ? (
      <Part name={t('libraryPage.facet_sees')}>
        {own ? <div className={css.words}>{shows.map(({ id, word }) => <button key={id} type="button" data-library-info-sees={id} aria-pressed={pressed.includes(`sees:${id}`)} onClick={() => pressCondition(`sees:${id}`, lang)}>{word}</button>)}</div> : <p>{listed(shows.map(({ word }) => word), lang)}</p>}
      </Part>
    ) : null}
    {made.length ? (
      <Part name={t('libraryPage.colours')}>
        <div className={css.strip} data-library-info-colours="">
          {made.map(([hex, share, tone]) => { const id: Condition = `color:${tone}`; return <Shade key={hex} tone={tone} hex={hex} share={share} says={`${conditionWord(id, lang)} ${share}%`} on={pressed.includes(id)} onPress={own ? () => pressCondition(id, lang) : undefined} />; })}
        </div>
      </Part>
    ) : null}
    {lines.length ? <Said thing={thing} lines={lines} /> : null}
    {how?.words ? (
      <Part name={t('libraryPage.askedWith')}>
        <Long>{how.words}</Long>
        <p className={css.idle}>{[how.by, how.model].filter(Boolean).join(' · ')}
          <button type="button" className={css.copy} aria-label={t('libraryPage.copyWords')} title={t('libraryPage.copyWords')} onClick={() => void navigator.clipboard.writeText(how.words).then(() => say(t('libraryPage.wordsCopied')), () => sayError(t('libraryPage.failed')))}><Copy size={13} strokeWidth={1.8} /></button></p>
      </Part>
    ) : null}
  </>;
}

/** Words as long as they are: the first few lines of them, all of them once they are pressed for. */
function Long({ children }: { children: React.ReactNode }) {
  const t = useT();
  const text = React.useRef<HTMLParagraphElement>(null);
  const [more, setMore] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  React.useLayoutEffect(() => { const el = text.current; if (el && !open) setMore(el.scrollHeight > el.clientHeight + 2); }, [children, open]);
  return <>
    <p ref={text} className={css.long} data-open={open || undefined}>{children}</p>
    {more ? <button type="button" className={css.more} onClick={() => setOpen(!open)}>{t(open ? 'libraryPage.foldBack' : 'libraryPage.showAll')}</button> : null}
  </>;
}
/** What is said in it, one line running into the next as it is said. */
function Said({ thing, lines }: { thing: File; lines: readonly { at: number; text: string }[] }) {
  const t = useT();
  const desk = useDesk();
  const now = useLineHeard(thing.key, lines);
  return (
    <Part name={t('libraryPage.said')}>
      <Long>{lines.map(({ at, text }, i) => <React.Fragment key={at}><span role="button" tabIndex={0} title={clock(at)} data-library-info-line={at} data-now={i === now || undefined}
        onClick={() => { if (thing.kind === 'file') desk.press(thing, { from: at / 1000 }); }} onKeyDown={(event) => { if (event.key === 'Enter' && thing.kind === 'file') { event.stopPropagation(); desk.press(thing, { from: at / 1000 }); } }}>{text}</span>{/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? '' : ' '}</React.Fragment>)}</Long>
    </Part>
  );
}
