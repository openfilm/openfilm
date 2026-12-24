/**
 * The place to say it, at the top of Chat's home: a sentence, with photos and videos dropped, pasted or picked into it.
 * Enter makes it. It is the app's own composer (lib/host.ts `composer`), with the buttons, the agents and the skills a
 * project's conversation has; what it holds is shown over the words. Files with no word about them are sent too: the
 * plainest film to make of them is asked for. What is made may be picked already (`use`): it says what to write, and is
 * sent as it is; what is picked has its own place, under this one (Tray).
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { heldAs, type HeldFile } from '@/lib/held-files';
import { studioHost, type HostDraft, type HostComposerProps } from '@/lib/host';
import { AssetPicker } from './AssetPicker';
import { HeldLine, useFilesSaid } from './HeldFiles';

export function Composer({ draft, onDraft, files, onFiles, onAssets, onFolder, onRemove, busy, slim, onSend, control, use }: {
  draft: HostDraft; onDraft: (draft: HostDraft) => void;
  files: readonly HeldFile[]; onFiles: HostComposerProps['onFiles']; onFolder: HostComposerProps['onFolder']; onRemove: (file: HeldFile) => void;
  onAssets: (files: readonly HeldFile[]) => void;
  busy: boolean;
  /** on one line while there is no more to it than that */
  slim: boolean;
  onSend: (draft: HostDraft) => void;
  control: React.RefObject<{ focus: () => void; say: (words: string) => void } | null>;
  /** what stands in the empty place to write, while something is picked */
  use?: string | undefined;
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
    <Field draft={draft} onDraft={onDraft} placeholder={use ?? t(held ? 'chatHome.placeholderHeld' : 'chatHome.placeholder')} label={t('chatHome.title')} sendLabel={t('chatHome.send')} busy={busy} wordless={held || use !== undefined} slim={slim && !held}
      assets={<AssetPicker held={files} onPick={onAssets} onFiles={onFiles} onReturn={() => control.current?.focus()} />}
      onFiles={onFiles} onFolder={onFolder} onAssets={onAssets} onSend={send} control={control}>
      {held ? <HeldLine files={files} onRemove={onRemove} /> : null}
    </Field>
  );
}
