/** Files held on the page (lib/held-files): their small pictures, the line they stand on over the words, and the words that say them in a sentence. */
import * as React from 'react';
import { ChevronUp, File as FileIcon, Folder, Music2, Video, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { drawsHere, madeFor, type HeldFile } from '@/lib/held-files';
import styles from './ChatHome.module.css';

/**
 * An address that draws `held`, a picture the page cannot draw itself (a HEIC photo: lib/held-files `drawsHere`): a JPEG
 * Studio made of it, asked for once and let go with the file; null where Studio cannot read it either.
 */
export function drawnBy({ url, file, kind }: HeldFile): Promise<string | null> {
  if (!url || !file || kind !== 'image') return Promise.resolve(null);
  let made = madeFor.get(url);
  if (!made) madeFor.set(url, (made = api.pictureOf(file).then((picture) => (picture ? URL.createObjectURL(picture) : null))));
  return made;
}

/** One file held: its picture, a video's first frame, or its kind and name; × lets it go (none: that is said beside it). */
export function HeldThumb({ file, onRemove }: { file: HeldFile; onRemove?: () => void }) {
  const t = useT();
  /* what draws it: its own address, or for a picture the page cannot draw the one Studio makes of it (undefined while
     that is made); null: nothing does, and its kind and name stand there */
  const [src, setSrc] = React.useState<string | null | undefined>(() => (file.file && file.kind === 'image' && file.url && !drawsHere(file.name) ? undefined : file.url));
  const made = () => { setSrc(undefined); void drawnBy(file).then(setSrc); };
  React.useEffect(() => { if (src === undefined) made(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /* its own would not draw: a picture's is asked of Studio, once */
  const failed = () => (file.kind === 'image' && src === file.url ? made() : setSrc(null));
  return (
    <span className={styles.thumb} title={file.name} data-held-file={file.name} data-drawing={src === undefined || undefined}>
      {src && file.kind === 'image' ? <img src={src} alt={file.name} draggable={false} onError={failed} /> : null}
      {src && file.kind === 'video' ? <><video src={`${src}#t=0.1`} muted preload="metadata" onError={failed} /><Video className={styles.thumbKind} size={13} strokeWidth={2} aria-hidden /></> : null}
      {src !== null ? null : <span className={styles.thumbPlain}>{React.createElement(file.folder ? Folder : file.kind === 'audio' ? Music2 : FileIcon, { size: 17, strokeWidth: 1.7, 'aria-hidden': true })}<small>{file.name}</small></span>}
      {onRemove ? <button type="button" aria-label={t('chatHome.remove').replace('{name}', file.name)} onClick={onRemove}><X size={12} strokeWidth={2.4} aria-hidden /></button> : null}
    </span>
  );
}

/* pictures and videos first, then what is heard, what is read, and folders */
const rank = ({ kind, folder }: HeldFile) => (folder ? 3 : kind === 'image' || kind === 'video' ? 0 : kind === 'audio' ? 1 : 2);
/* how many stand on the line before the rest wait behind a number */
const ON_LINE = 9;

/** One that has no picture: its name, and what it is. */
function Named({ file, onRemove }: { file: HeldFile; onRemove: () => void }) {
  const t = useT();
  const sort = file.folder ? t('homePage.one_folder') : /\.([^.]{1,5})$/.exec(file.name)?.[1]?.toUpperCase() ?? t('chatHome.what_file');
  return (
    <span className={styles.named} title={file.path || file.name} data-held-file={file.name}>
      <i aria-hidden>{React.createElement(file.folder ? Folder : file.kind === 'audio' ? Music2 : FileIcon, { size: 18, strokeWidth: 1.7 })}</i>
      <span><b>{file.name}</b><small>{sort}</small></span>
      <button type="button" aria-label={t('chatHome.remove').replace('{name}', file.name)} onClick={onRemove}><X size={12} strokeWidth={2.4} aria-hidden /></button>
    </span>
  );
}

/** The files one brought, on a line of their own over the words, each as high as the next; of many, the rest are a press away. */
export function HeldLine({ files, onRemove }: { files: readonly HeldFile[]; onRemove: (file: HeldFile) => void }) {
  const t = useT();
  const [all, setAll] = React.useState(false);
  const sorted = [...files].sort((a, b) => rank(a) - rank(b)), folds = sorted.length > ON_LINE + 1, shown = folds && !all ? sorted.slice(0, ON_LINE) : sorted;
  return (
    <div className={styles.line} data-all={(folds && all) || undefined} data-home-files="">
      {shown.map((file) => (rank(file) ? <Named key={file.key} file={file} onRemove={() => onRemove(file)} /> : <HeldThumb key={file.key} file={file} onRemove={() => onRemove(file)} />))}
      {folds ? <button type="button" className={styles.rest} aria-expanded={all} aria-label={t(all ? 'homePage.fewer' : 'homePage.allFiles').replace('{n}', String(sorted.length))} onClick={() => setAll(!all)} data-home-files-all="">{all ? <ChevronUp size={18} strokeWidth={1.8} aria-hidden /> : `+${sorted.length - ON_LINE}`}</button> : null}
    </div>
  );
}

/** The files given, as a sentence says them: "these 3 photos"; '' for none. `talk`: sound in them is someone talking. */
export function useFilesSaid(): (files: readonly HeldFile[], talk?: boolean) => string {
  const t = useT();
  return (files, talk = false) => {
    const first = files[0];
    if (!first) return '';
    const kind = files.some((f) => f.kind !== first.kind) ? 'mixed' : talk && first.kind === 'audio' ? 'sound' : first.kind;
    return t(`chatHome.${files.length === 1 ? 'this' : 'these'}_${kind}`).replace('{n}', String(files.length));
  };
}

/** The system's file dialog: `open` offers the files it is asked for, and `onFiles` is given those picked. */
export function useFileDialog(onFiles: (files: File[]) => void): { open: (offer: { accept: string; many: boolean }) => void; input: React.ReactNode } {
  const input = React.useRef<HTMLInputElement>(null);
  return {
    open: ({ accept, many }) => { const el = input.current; if (el) { el.accept = accept; el.multiple = many; el.click(); } },
    input: <input ref={input} type="file" hidden onChange={(event) => {
      const files = [...(event.currentTarget.files ?? [])];
      /* the same file picked again is a change too */
      event.currentTarget.value = '';
      if (files.length) onFiles(files);
    }} />,
  };
}
