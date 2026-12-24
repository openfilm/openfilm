/** Files held on the page (lib/held-files): their small pictures, and the words that say them in a sentence. */
import * as React from 'react';
import { File as FileIcon, Folder, Music2, Video, X } from 'lucide-react';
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
