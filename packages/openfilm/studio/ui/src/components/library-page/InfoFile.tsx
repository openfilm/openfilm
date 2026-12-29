/**
 * What is known of one of one's files. Its picture in its own shape and the colours it is made of, in the middle; its name,
 * a line of one's own and the page of the web it is of, each in a field where it stands. Then, a line between each and the
 * next: its tags, its folder, what the file itself says, the films it is in, and what this computer found out by itself: what can be seen in it, which finds the others like it, and what is
 * said in it, heard from the line that is pressed. What is done with it stands at the end.
 */
import * as React from 'react';
import { Copy, ExternalLink, Film, Folder, FolderInput, FolderOpen, Plus, Star, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useFileSpaces } from '@/lib/file-spaces';
import { useSpaceText } from '@/i18n/library-files';
import { diskOf } from '@/lib/library-away';
import { folderPlace, tagPlace } from '@/lib/library-kinds';
import { libraryMeta } from '@/lib/library-meta';
import { conditionWord, type Condition, type Tone } from '@/lib/library-search';
import { say, sayError } from '@/lib/library-undo';
import { ownLookKind } from '@/lib/own-look';
import { isOwnPage } from '@/lib/own-page';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { takeWhole } from '@/lib/name-in-place';
import { openProject } from '@/lib/navigate';
import { savedActions } from '@/lib/saved';
import { shapeOf } from '@/lib/wall-layout';
import { Tooltip } from '../Tooltip';
import { useAbout, type About } from './about';
import { useDesk, useTarget } from './desk';
import { FilmPicture } from './put-into';
import { Along, Sheet, Small, WaveOf } from './FileCell';
import { hear, useLineHeard } from './listen';
import { Runs } from './InfoActs';
import { nameOfDir, useFolders } from './folders';
import { jumpCell } from './jump';
import css from './info.module.css';
import { middleOf, momentsCell } from './moments';
import { narrowCell, pressCondition } from './narrow';
import { moveFiles, nameFile } from './own-files';
import { Picture } from './Picture';
import { takeStretch, useStretch } from './stretch';
import { useStanding } from './standing';
import { subjectWord } from '@/i18n/subject-pages';
import { bareName, fileThing, materialOf, type ThingOf } from './things';
import { useWait } from './wait';
import { Whose } from './Whose';
import { bytes, clock, fillIn, listed, seconds, stampOf, toldOf } from './words';

type File = ThingOf<'file'>;
/** As high as its picture is at the most: the words under it are to be in sight. */
const HIGH = 200;

/** A part of it, under its name. */
export function Part({ name, children }: { name: string; children: React.ReactNode }) {
  return <section className={css.part}><h4>{name}</h4>{children}</section>;
}

/** One of the colours in a row of them: its name with the pointer, and pressed, those like it. */
export function Shade({ tone, hex, says, on, onPress }: { tone: Tone; hex: string; says: string; on?: boolean; onPress?: (() => void) | undefined }) {
  const style = { background: hex };
  return <Tooltip label={says} side="top">{onPress ? <button type="button" style={style} aria-label={says} aria-pressed={on} data-tone={tone} onClick={onPress} /> : <span role="img" style={style} aria-label={says} data-tone={tone} />}</Tooltip>;
}

export function InfoFile({ thing }: { thing: File }) {
  const { file } = thing;
  const about = useAbout(file);
  const material = materialOf(thing) !== null;
  return <>
    {file.kind === 'audio' ? <Runs thing={thing} /> : <View thing={thing} />}
    {file.kind === 'video' ? <Runs thing={thing} /> : null}
    {file.kind === 'image' || file.kind === 'video' ? <Colours made={about?.made ?? []} /> : null}
    <Name file={file} material={material} />
    <Note key={file.path} file={file} />
    {material ? null : <Page key={'page-' + file.path} file={file} />}
    <FileTags file={file} key={'tags-' + file.path} />
    {material ? null : <Where file={file} />}
    <Facts file={file} material={material} />
    <Films file={file} />
    {about ? <Found thing={thing} about={about} /> : null}
    {file.from ? <div className={css.part}><dl className={css.facts}><Whose from={file.from} /></dl></div> : null}
  </>;
}

/** The colours it is made of, close under it; pressed, those that have it. Their room is kept while they are not known yet. */
function Colours({ made }: { made: About['made'] }) {
  const lang = useLanguage();
  const pressed = narrowCell.use();
  return <div className={css.dots} data-library-info-colours="">
    {made.map(([hex, share, tone]) => { const id: Condition = `color:${tone}`; return <Shade key={hex} tone={tone} hex={hex} says={`${conditionWord(id, lang)} ${share}%`} on={pressed.includes(id)} onPress={() => pressCondition(id, lang)} />; })}
  </div>;
}

/** What its name ends with, as one calls the kind of file by it: JPG. */
const endingOf = (file: OwnFile): string => (file.bundle ? '' : /\.([a-z\d]{1,5})$/i.exec(file.path)?.[1]?.toUpperCase() ?? '');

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
  /* a filter, a look for words, an effect of one's own: as what it does */
  const own = Boolean(ownLookKind(file)) || isOwnPage(file);
  const shape = heard ? 3 : own ? 16 / 9 : file.kind === 'other' ? 1.5 : shapeOf(file.w, file.h, file.kind === 'image' ? 4 / 3 : 16 / 9);
  return (
    <div className={css.look}><button ref={box} type="button" className={css.view} style={{ aspectRatio: shape, width: `min(100%, ${Math.round(HIGH * shape)}px)` }} aria-label={t(heard ? 'assetDrawer.play' : 'libraryPage.enlarge')} data-library-info-view=""
      onClick={() => { if (heard) hear(thing); else desk.enlarge(thing, moment && moment.at / 1000); }} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      {heard ? <span className={css.wave}><WaveOf file={file} bars={56} /></span> : own ? <span style={{ position: 'absolute', inset: 0, display: 'grid' }}><Picture thing={thing} large /></span> : file.kind === 'other' ? <Sheet name={file.name} file={file} /> : <Small file={file} at={moment && middleOf(moment)} />}
      {rests ? <Along file={file} box={box} /> : null}
      {!own && file.kind !== 'other' && endingOf(file) ? <i className={css.ending} aria-hidden>{endingOf(file)}</i> : null}
      {file.durationMs && !heard ? <time>{moment ? `${clock(moment.at)}–${clock(moment.until)}` : clock(file.durationMs)}</time> : null}
    </button></div>
  );
}

/** Its name, as long as it is: written over where it stands, kept with Enter or as one goes on, left as it was with Esc. */
function Name({ file, material }: { file: OwnFile; material: boolean }) {
  const t = useT();
  /* what kind of file it is made of says nothing to who only wants the filter */
  const name = material ? bareName(file.name) : file.name;
  const [text, setText] = React.useState(name);
  const leave = React.useRef(false);
  React.useEffect(() => setText(name), [name]);
  const keep = () => {
    const next = text.trim();
    if (leave.current || !next || next === name) setText(name);
    else void nameFile(file, next + file.name.slice(name.length)).catch((error: unknown) => { setText(name); sayError(toldOf(error, t('libraryPage.failed'))); });
    leave.current = false;
  };
  return (
    <textarea className={`of-rename ${css.name}`} rows={1} value={text} maxLength={200} spellCheck={false} aria-label={t('libraryPage.rename')} data-name-field="" data-library-file-name="" onBlur={keep} onMouseDown={(event) => takeWhole(event, true)}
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

/** One's own words for it: each a press away from all that has it, or taken off with its ×. */
function FileTags({ file }: { file: OwnFile }) {
  const words = useSpaceText();
  const t = useT();
  const desk = useDesk();
  const [text, setText] = React.useState('');
  const change = (patch: Parameters<typeof libraryMeta.edit>[1]) => void libraryMeta.edit([file.path], patch).catch(() => sayError(t('libraryPage.failed')));
  const commit = () => {
    const add = text.split(/[,，]/).map(s => s.trim()).filter(Boolean);
    if (add.length) change({ tags: { add } });
    setText('');
  };
  return <Part name={words('tags')}>
    <div className={css.tags} data-none={file.tags?.length ? undefined : ''}>
      {file.tags?.map(tag => <Tagged key={tag} says={tag} out={words('removeSite')} data={{ 'data-tag': tag }} onGo={() => desk.go({ kind: 'files', at: tagPlace(tag) })} onOut={() => change({ tags: { remove: [tag] } })}>{tag}</Tagged>)}
      {/* while there are none it is a button as wide as the column; then a ＋ after them, and as wide as what is typed */}
      <label title={words('addTag')}><Plus size={14} strokeWidth={1.8} aria-hidden /><input aria-label={words('addTag')} placeholder={words('addTag')} data-asset-tag="" value={text} maxLength={120}
        onChange={event => setText(event.target.value)} onBlur={commit}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); commit(); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setText(''); }
        }} /></label>
    </div>
  </Part>;
}
/** A small word that leads somewhere, with the × that takes it off; without `onOut` it can not be. */
function Tagged({ says, out, data, onGo, onOut, children }: { says: string; out: string; data: Readonly<Record<`data-${string}`, string>>; onGo: () => void; onOut?: (() => void) | undefined; children: React.ReactNode }) {
  return <span className={css.tagged}>
    <button type="button" title={says} {...data} onClick={onGo}><span>{children}</span></button>
    {onOut ? <button type="button" title={out} aria-label={`${out} ${says}`} data-library-info-out="" onClick={onOut}><X size={12} strokeWidth={1.9} aria-hidden /></button> : null}
  </span>;
}

/** What the file says: how good one finds it; how long, how large and what kind of file; when it came in, was made and was changed last; with what it was taken; on which disk it lies. */
function Facts({ file, material }: { file: OwnFile; material: boolean }) {
  const lang = useLanguage();
  const words = useSpaceText();
  const t = useT();
  const wall = useLibraryWall();
  const reveal = t('exportTray.reveal');
  const part = useStretch(file.path);
  const allOfIt = t('viewer.allOfIt');
  /* kept elsewhere, and only pointed at: itself, or a folder it is in */
  const standing = useStanding(fileThing(file));
  const to = (file.link ?? Object.entries(wall.links).find(([path]) => file.path.startsWith(`${path}/`))?.[1])?.to ?? '';
  return (
    <Part name={words('facts')}>
      <dl className={css.kv}>
        {material ? null : <Fact name={words('stars')}><Stars file={file} /></Fact>}
        {part ? <Fact name={t('libraryPage.length')}><span className={css.taken} data-library-info-part=""><span>{fillIn(t('libraryPage.onlyPart'), { from: clock(part.from * 1000), to: clock(part.to * 1000) })} · {seconds((part.to - part.from) * 1000, t)}</span><Tooltip label={allOfIt} side="top"><button type="button" aria-label={allOfIt} onClick={() => takeStretch(file.path, null)}><X size={12} strokeWidth={2} /></button></Tooltip></span></Fact>
          : <Fact name={t('libraryPage.length')}>{file.durationMs ? clock(file.durationMs) : ''}</Fact>}
        <Fact name={words('dimensions')}>{file.w && file.h ? `${file.w} × ${file.h}` : ''}</Fact>
        <Fact name={t('libraryPage.size')}>{bytes(file.size)}</Fact>
        {material ? null : <Fact name={words('kinds')}>{endingOf(file)}</Fact>}
        <Fact name={words('imported')}>{stampOf(file.addedMs ?? file.mtimeMs)}</Fact>
        {/* the file says when it was made; one that does not is known only by when it was changed */}
        <Fact name={words('created')}>{file.takenMs === file.mtimeMs ? '' : stampOf(file.takenMs)}</Fact>
        <Fact name={words('modified')}>{stampOf(file.mtimeMs)}</Fact>
        <Fact name={words('camera')} says>{file.by}</Fact>
        <Fact name={subjectWord(lang, 'standing')} says>{standing?.word}</Fact>
        <Fact name={words('keptOn')} says><button type="button" className={css.kept} title={to || reveal} aria-label={reveal} data-library-info-reveal="" onClick={() => savedActions.reveal(file.path)}><span>{diskOf(to) || words('thisComputer')}</span><FolderOpen size={13} strokeWidth={1.7} aria-hidden /></button></Fact>
      </dl>
    </Part>
  );
}
/** A line of what is known; `says`: in words, not in figures. */
export const Fact = ({ name, says, children }: { name: string; says?: boolean; children: React.ReactNode }) => (children ? <><dt>{name}</dt><dd data-words={says ? '' : undefined}>{children}</dd></> : null);

function Stars({ file }: { file: OwnFile }) {
  const words = useSpaceText();
  const t = useT();
  const rate = (rating: number) => void libraryMeta.edit([file.path], { rating }).catch(() => sayError(t('libraryPage.failed')));
  return <span className={css.stars} aria-label={words('stars')} role="group">
    {[1, 2, 3, 4, 5].map(n => <button type="button" key={n} aria-label={words('stars') + ' ' + n} aria-pressed={(file.rating ?? 0) >= n} onClick={() => rate(file.rating === n ? 0 : n)}><Star size={14} fill="currentColor" strokeWidth={0} aria-hidden /></button>)}
  </span>;
}

/** The folder it is in: pressed, one is there; its × takes it out, and what stands after it puts it into another. For one in none, the way into one. */
function Where({ file }: { file: OwnFile }) {
  const { scope: { active } } = useFileSpaces();
  const words = useSpaceText();
  const desk = useDesk();
  const t = useT();
  const { links } = useLibraryWall();
  const { loose, inbox } = useFolders();
  const dir = loose(file) ? '' : active.dir ? file.dir.slice(active.dir.length + 1) : file.dir;
  const [first = '', ...rest] = dir.split('/');
  const name = [nameOfDir(first, t), ...rest].join(' / ');
  const into = () => jumpCell.set({ files: [file] });
  /* what lies in a folder kept elsewhere is where the person has it on their own disk: no × beside its name takes it from there */
  const elsewhere = Object.keys(links).some((path) => file.path.startsWith(`${path}/`));
  return <Part name={words('inFolder')}>
    {name ? <div className={css.tags}>
      <Tagged says={name} out={t('libraryPage.outOfFolder')} data={{ 'data-library-info-folder': '' }} onGo={() => desk.go({ kind: 'files', at: folderPlace(file.dir) })} onOut={inbox && !elsewhere ? () => void moveFiles([file], inbox, t('libraryKinds.files')) : undefined}><Folder size={13} strokeWidth={1.7} aria-hidden />{name}</Tagged>
      <button type="button" className={css.other} title={t('libraryPage.moveTo')} aria-label={t('libraryPage.moveTo')} data-library-info-into="" onClick={into}><FolderInput size={15} strokeWidth={1.7} aria-hidden /></button>
    </div> : <button type="button" className={css.out} data-library-info-into="" onClick={into}><Plus size={14} strokeWidth={1.8} aria-hidden />{words('intoFolder')}</button>}
  </Part>;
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
    <textarea className={css.note} rows={1} value={note} maxLength={2000} placeholder={t('libraryPage.notePlaceholder')} aria-label={t('libraryPage.note')} data-library-note="" onChange={(event) => setNote(event.target.value)} onBlur={keep}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey))) return;
        event.preventDefault();
        event.stopPropagation();
        leave.current = event.key === 'Escape';
        event.currentTarget.blur();
      }} />
  );
}

/** An address as it is typed, with or without what it begins with; null: it is none. */
function pageOf(typed: string): string | null {
  try {
    const page = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`);
    return /^https?:$/.test(page.protocol) && /[^.]\.[^.]/.test(page.hostname) ? page.href : null;
  } catch { return null; }
}
/** The page of the web it is of: where it came from, until one writes another. */
function Page({ file }: { file: OwnFile }) {
  const words = useSpaceText();
  const t = useT();
  const was = file.url ?? file.from?.page ?? '';
  const [text, setText] = React.useState(was);
  const leave = React.useRef(false);
  React.useEffect(() => setText(was), [was]);
  const keep = () => {
    const typed = text.trim();
    const next = typed && pageOf(typed);
    if (leave.current || next === was) setText(was);
    else if (next === null) { setText(was); sayError(words('siteWrong')); }
    else { setText(next); void libraryMeta.edit([file.path], { url: next }).catch(() => { setText(was); sayError(t('libraryPage.failed')); }); }
    leave.current = false;
  };
  return <div className={css.web}>
    <input type="text" inputMode="url" value={text} maxLength={2000} placeholder="http://" spellCheck={false} autoComplete="off" aria-label={words('siteAddress')} data-library-page-of="" onChange={(event) => setText(event.target.value)} onBlur={keep}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation();
        leave.current = event.key === 'Escape';
        event.currentTarget.blur();
      }} />
    {was ? <a href={was} target="_blank" rel="noreferrer" title={words('siteOutside')} aria-label={words('siteOutside')}><ExternalLink size={13} strokeWidth={1.8} aria-hidden /></a> : null}
  </div>;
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
function Found({ thing, about }: { thing: File; about: About }) {
  const t = useT();
  const lang = useLanguage();
  const pressed = narrowCell.use();
  /* the others like it are looked for among one's own files, which what is only to be looked at is not one of */
  const own = thing.kind === 'file';
  const { shows, lines, how } = about;
  return <>
    {shows.length ? (
      <Part name={t('libraryPage.facet_sees')}>
        {own ? <div className={css.words}>{shows.map(({ id, word }) => <button key={id} type="button" data-library-info-sees={id} aria-pressed={pressed.includes(`sees:${id}`)} onClick={() => pressCondition(`sees:${id}`, lang)}>{word}</button>)}</div> : <p>{listed(shows.map(({ word }) => word), lang)}</p>}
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
