/**
 * The place to say it, at the top of Chat's home: a sentence, with photos and videos dropped, pasted or picked into it.
 * Enter makes it. It is the app's own composer (lib/host.ts `composer`), with the buttons, the agents and the skills a
 * project's conversation has; what it holds is shown over the words. Files with no word about them are sent too: the
 * plainest film to make of them is asked for. What is made may be picked already (`use`): it says what to write and what it
 * needs, has what is to choose for it among the buttons, and is sent as it is.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { heldAs, type HeldFile } from '@/lib/held-files';
import { studioHost, type HostDraft } from '@/lib/host';
import { HeldThumb, useFilesSaid } from './HeldFiles';
import styles from './ChatHome.module.css';

export function Composer({ draft, onDraft, files, onFiles, onFolder, onRemove, busy, slim, onSend, control, use }: {
  draft: HostDraft; onDraft: (draft: HostDraft) => void;
  files: readonly HeldFile[]; onFiles: (files: File[]) => void; onFolder: (path: string) => void; onRemove: (file: HeldFile) => void;
  busy: boolean;
  /** on one line while there is no more to it than that */
  slim: boolean;
  onSend: (draft: HostDraft) => void;
  control: React.RefObject<{ focus: () => void; say: (words: string) => void } | null>;
  use?: { placeholder: string; need: React.ReactNode; tools: React.ReactNode } | undefined;
}) {
  const t = useT();
  const said = useFilesSaid();
  const Field = studioHost?.composer;
  React.useEffect(() => { control.current?.focus(); }, [control]);
  const as = heldAs(files);
  const held = as !== 'nothing';
  const send = () => {
    if (use || draft.text.trim() || !held) { onSend(draft); return; }
    const text = t(`chatHome.justSay_${as === 'footage' ? 'pictures' : as}`).replace('{files}', said(files));
    /* the project is named by its first words */
    onSend({ ...draft, text, words: text.split(/[,.:，。：、]/)[0] ?? text });
  };
  if (!Field) return null;
  return (
    <Field draft={draft} onDraft={onDraft} placeholder={use?.placeholder ?? t(held ? 'chatHome.placeholderHeld' : 'chatHome.placeholder')} label={t('chatHome.title')} sendLabel={t('chatHome.send')} busy={busy} wordless={held || Boolean(use)} slim={slim && !held && !use}
      tools={use?.tools}
      onFiles={onFiles} onFolder={onFolder} onSend={send} control={control}>
      {held || use?.need ? <div className={styles.thumbs}>{files.map((file) => <HeldThumb key={file.key} file={file} onRemove={() => onRemove(file)} />)}{use?.need}</div> : null}
    </Field>
  );
}
