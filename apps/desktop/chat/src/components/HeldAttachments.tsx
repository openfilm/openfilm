/**
 * The files a message brings, over its words: a picture or a video's frame as itself, anything else as a card with its
 * name. Pressed, one opens to look at; × takes it out. (One let go on the words, or picked with `@`, is a tag in them.)
 */
import React from 'react';
import { File as FileIcon, FolderOpen, Loader2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { formatFileSize, type AttachmentRecord } from '@/lib/attachment-pills';
import { PlayMark } from './AttachmentCard';

export function HeldAttachments({ files, onOpen, onRemove }: {
  files: ReadonlyArray<AttachmentRecord & { error?: string; mediaType?: string }>;
  onOpen: (file: AttachmentRecord) => void;
  onRemove: (id: string) => void;
}) {
  const t = useT();
  if (!files.length) return null;
  return (
    <div data-held-files="" className="openfilm-held">
      {files.map((file) => {
        const picture = file.folder ? undefined : file.kind === 'image' ? file.previewUrl ?? file.thumb : file.thumb;
        const pending = file.state === 'pending', failed = file.state === 'failed';
        return (
          <span key={file.id} data-held-file={file.name} data-state={file.state} className="openfilm-held-file" title={failed && file.error ? `${file.name}: ${file.error}` : file.name}>
            <button type="button" aria-label={file.name} aria-busy={pending} onClick={() => onOpen(file)} className={picture ? 'openfilm-held-picture' : 'openfilm-held-card'}>
              {picture ? <>
                <img src={picture} alt="" draggable={false} />
                {file.kind === 'image' ? null : <PlayMark />}
              </> : <>
                <i aria-hidden>{file.folder ? <FolderOpen size={16} strokeWidth={1.75} /> : <FileIcon size={16} strokeWidth={1.75} />}</i>
                <span><b>{file.name}</b>{file.folder || pending || !file.size ? null : <small>{formatFileSize(file.size)}</small>}</span>
              </>}
              {pending ? <em aria-hidden><Loader2 size={15} className="animate-spin" /></em> : null}
            </button>
            <button type="button" aria-label={`${t('library.removeReference')}: ${file.name}`} data-held-remove="" onClick={() => onRemove(file.id)} className="openfilm-held-x"><X size={12} strokeWidth={2.2} /></button>
          </span>
        );
      })}
    </div>
  );
}
