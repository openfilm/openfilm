/**
 * What a card's dialog asks for, each with the one thing to do about it in sight: files to drop or pick, a link to
 * paste, words to write, and choices with one of them taken already.
 */
import * as React from 'react';
import { Check, FileText, Image, Images, Link2, Mic, Music2, Plus, Video, X, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { TAKES, type HeldFile } from '@/lib/held-files';
import { choicesOf, languageSaid, type PickId } from '@/lib/scene-picks';
import { linkIn, siteOf, type FileBlank, type FileCalled } from '@/lib/scenes';
import { timeOf } from '@/lib/film-pages';
import { HeldThumb } from './HeldFiles';
import styles from './Dialog.module.css';

const ICONS: Readonly<Record<FileBlank, LucideIcon>> = { photo: Image, pictures: Images, footage: Video, video: Video, song: Music2, sound: Mic, file: FileText };

/** A field: what it is called, whether it can be left empty, and what stands at the end of that line. */
function Field({ name, htmlFor, optional = false, end, wrong, grows = false, children }: { name: string; htmlFor?: string; optional?: boolean; end?: React.ReactNode; wrong?: string | null | undefined; /** it takes the room the others leave */ grows?: boolean; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className={styles.field} data-grows={grows || undefined}>
      <div className={styles.fieldHead}>{htmlFor ? <label htmlFor={htmlFor}>{name}</label> : <b>{name}</b>}{optional ? <small>{t('chatHome.optional')}</small> : null}{end}</div>
      {children}
      {wrong ? <p role="alert" className={styles.wrong}>{wrong}</p> : null}
    </div>
  );
}

/** A file that is only a name: a song, a recording, something to read. `onChange`: it stands alone, and large, with a way to another. */
function FileRow({ file, icon: Icon, onRemove, onChange, change }: { file: HeldFile; icon: LucideIcon; onRemove: () => void; onChange?: (() => void) | undefined; change?: React.ReactNode }) {
  const t = useT();
  const [length, setLength] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!file.file || (file.kind !== 'audio' && file.kind !== 'video')) return undefined;
    const url = URL.createObjectURL(file.file), media = document.createElement(file.kind);
    media.preload = 'metadata';
    media.onloadedmetadata = () => { if (Number.isFinite(media.duration)) setLength(media.duration); };
    media.src = url;
    return () => { media.removeAttribute('src'); URL.revokeObjectURL(url); };
  }, [file]);
  return (
    <span className={styles.fileRow} title={file.name} data-large={onChange ? '' : undefined} data-held-file={file.name}>
      <i><Icon size={17} strokeWidth={1.8} aria-hidden /></i>
      <b>{file.name}</b>
      {length ? <small>{timeOf(length)}</small> : null}
      {onChange ? <button type="button" data-change="" onClick={onChange}>{change}</button> : null}
      <button type="button" aria-label={t('chatHome.remove').replace('{name}', file.name)} onClick={onRemove}><X size={15} strokeWidth={2} aria-hidden /></button>
    </span>
  );
}

export function FilesField({ ask, calls, files, places, optional, behind, wrong, onPick, onRemove, onMove }: {
  ask: FileBlank;
  /** what it is called here */
  calls?: FileCalled | undefined; files: readonly HeldFile[];
  /** how many its film has places for; 0: as many as there are */
  places: number;
  optional: boolean;
  /** a picture of the only one, to stand it on */
  behind?: string | undefined;
  /** what was wrong with files just given */
  wrong: string | null; onPick: () => void; onRemove: (file: HeldFile) => void;
  /** a file put where another is, the order being the film's */
  onMove: (from: number, to: number) => void;
}) {
  const t = useT();
  const Icon = ICONS[ask];
  const seen = ask === 'photo' || ask === 'pictures' || ask === 'footage' || ask === 'video';
  const { many } = TAKES[ask];
  const dragged = React.useRef<number | null>(null);
  const [moving, setMoving] = React.useState<number | null>(null);
  const as = calls ?? ask, name = t(`chatHome.ask_${as}`), empty = Math.max(0, places - files.length);
  /* what the film is made of is seen large, in the place it was dropped on: nothing under it moves */
  const grows = !optional;
  const count = places ? <em>{Math.min(files.length, places)}/{places}</em> : files.length > 1 ? <em>{files.length}</em> : null;

  if (!files.length) {
    return (
      <Field name={name} optional={optional} end={count} wrong={wrong} grows={grows}>
        <button type="button" className={styles.drop} data-small={optional || undefined} onClick={onPick} data-scene-pick={ask}>
          <i><Icon strokeWidth={1.7} aria-hidden /></i>
          <span><b>{t(`chatHome.drop_${as}`)}</b>{optional ? null : <small>{places ? t('chatHome.fits_places').replace('{n}', String(places)) : t(`chatHome.fits_${as}`)}</small>}</span>
        </button>
      </Field>
    );
  }
  /* one alone is seen whole; with places to fill it is the first of them */
  const only = files.length === 1 && !places ? files[0] : undefined;
  const change = many ? <><Plus size={14} strokeWidth={2.2} aria-hidden />{t('chatHome.more_files')}</> : t('chatHome.change');
  /* several fill its room together, in as many columns as leave the fewest gaps */
  const tiles = Math.max(files.length + (many ? 1 : 0), places), across = tiles < 5 ? tiles : tiles < 7 ? 3 : tiles < 9 ? 4 : 5;
  return (
    <Field name={name} optional={optional} end={count} wrong={wrong} grows={grows}>
      {seen && only ? (
        <div className={styles.one} data-large={grows || undefined}>
          {grows && behind ? <img src={behind} alt="" aria-hidden draggable={false} /> : null}
          <HeldThumb key={only.key} file={only} />
          <b>{only.name}</b>
          <button type="button" onClick={onPick} data-scene-pick={ask}>{change}</button>
          <button type="button" data-remove="" aria-label={t('chatHome.remove').replace('{name}', only.name)} onClick={() => onRemove(only)}><X size={15} strokeWidth={2} aria-hidden /></button>
        </div>
      ) : seen ? (
        <div className={styles.thumbs} style={grows ? { '--across': across } as React.CSSProperties : undefined}>
          {files.map((file, i) => (
            <span key={file.key} className={styles.thumb} data-moving={moving === i || undefined} data-spare={(places > 0 && i >= places) || undefined} draggable={many && files.length > 1}
              onDragStart={(event) => { dragged.current = i; setMoving(i); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', file.name); }}
              onDragEnter={() => { const from = dragged.current; if (from === null || from === i) return; onMove(from, i); dragged.current = i; setMoving(i); }}
              onDragOver={(event) => { if (dragged.current !== null) event.preventDefault(); }}
              onDragEnd={() => { dragged.current = null; setMoving(null); }}>
              <HeldThumb file={file} onRemove={() => onRemove(file)} />
              {places ? <small>{i + 1}</small> : null}
            </span>
          ))}
          {many ? <button type="button" className={styles.more} onClick={onPick} aria-label={t(`chatHome.pick_${as}`)} data-scene-pick={ask}><Plus size={19} strokeWidth={1.8} aria-hidden /></button> : null}
          {Array.from({ length: Math.max(0, empty - 1) }, (_, i) => <span key={i} className={styles.place} aria-hidden>{files.length + i + 2}</span>)}
        </div>
      ) : grows && only ? <FileRow file={only} icon={Icon} onRemove={() => onRemove(only)} onChange={onPick} change={change} /> : <div className={styles.fileRows}>
        {files.map((file) => <FileRow key={file.key} file={file} icon={Icon} onRemove={() => onRemove(file)} />)}
        {many ? <button type="button" className={styles.add} onClick={onPick} data-scene-pick={ask}><Plus size={15} strokeWidth={2} aria-hidden />{t(`chatHome.pick_${as}`)}</button> : null}
      </div>}
      {places && files.length > places ? <p className={styles.said}>{t('chatHome.spare').replace('{n}', String(files.length - places))}</p> : null}
    </Field>
  );
}

/* the names of the sites that are the same in every language; the rest are the app's words */
const SITES: Readonly<Record<string, string>> = { tiktok: 'TikTok', x: 'X' }, SAID = new Set(['rednote', 'bilibili', 'douyin', 'wechat', 'instagram', 'youtube']);

/** A video to follow, by a link pasted (an app's whole share text will do) or its file; or a page, by its link or its text. */
export function PasteField({ ask, pasted, file, shake, wrong, onPasted, onPick, onRemove }: {
  ask: 'video' | 'page'; pasted: string; file: HeldFile | undefined; shake: number; wrong: string | null;
  onPasted: (pasted: string) => void; onPick: () => void; onRemove: (file: HeldFile) => void;
}) {
  const t = useT();
  const site = siteOf(linkIn(pasted));
  const name = t(`chatHome.ask_${ask}`);
  return (
    <Field name={name} htmlFor={file ? '' : 'scene-link'} wrong={wrong} end={site ? <span className={styles.site} data-scene-site={site}><Check size={13} strokeWidth={2.6} aria-hidden />{SAID.has(site) ? t(`appMenu.social.${site}`) : SITES[site] ?? site}</span> : null}>
      {file ? <FileRow file={file} icon={Video} onRemove={() => onRemove(file)} /> : (
        <>
          <span key={shake} className={styles.paste} data-asked={shake || undefined}>
            <Link2 size={17} strokeWidth={1.9} aria-hidden />
            <textarea id="scene-link" rows={1} value={pasted} placeholder={t(`chatHome.paste_${ask}`)} autoFocus spellCheck={false} onChange={(event) => onPasted(event.target.value)} data-scene-link=""
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
            {pasted ? <button type="button" aria-label={t('chatHome.clear')} onClick={() => onPasted('')}><X size={15} strokeWidth={2} aria-hidden /></button> : null}
          </span>
          {ask === 'video' ? <button type="button" className={styles.or} onClick={onPick} data-scene-pick="video"><Video size={15} strokeWidth={1.8} aria-hidden />{t('chatHome.orFile')}</button> : null}
        </>
      )}
    </Field>
  );
}

/** Words to write, with some that someone could have written to start from. */
export function LineField({ id, name, optional, value, example = '', hint = example, shake, wrong, focused, onChange, field }: {
  id: string; name: string; /** what is said under it: it is needed, and empty */ wrong?: string | null; optional: boolean; value: string; example?: string; /** what stands in it while it is empty */ hint?: string; shake: number; focused: boolean; onChange: (value: string) => void; field: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useT();
  return (
    <Field name={name} htmlFor={id} optional={optional} wrong={wrong} end={value.trim() || !example ? null : <button type="button" className={styles.example} onClick={() => { onChange(example); field.current?.focus(); }} data-scene-example="">{t('chatHome.example')}</button>}>
      <textarea key={shake} ref={field} id={id} className={styles.line} rows={1} data-large={optional ? undefined : ''} value={value} placeholder={hint} autoFocus={focused} data-asked={shake || undefined} data-scene-line=""
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }} />
    </Field>
  );
}

/** One choice of a few, the first taken already. */
export function PickField({ id, value, onPick }: { id: PickId; value: string | undefined; onPick: (choice: string) => void }) {
  const t = useT();
  const language = useLanguage();
  return (
    <div role="radiogroup" aria-label={t(`chatPick.${id}`)} className={styles.pick} data-scene-choice={id}>
      <b>{t(`chatPick.${id}`)}</b>
      <div>{choicesOf(id, language).map((choice) => (
        <label key={choice}>
          <input type="radio" name={`scene-${id}`} value={choice} checked={choice === value} onChange={() => onPick(choice)} />
          {id === 'shape' || id === 'frame' ? <i data-shape={choice} aria-hidden /> : null}{id === 'language' ? languageSaid(choice, language) : t(`chatPick.${id}_${choice}`)}
        </label>
      ))}</div>
    </div>
  );
}
