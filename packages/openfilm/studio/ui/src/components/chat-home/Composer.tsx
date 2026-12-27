/**
 * The place to say it, at the top of Chat's home: a sentence, with photos and videos dropped, pasted or picked into it.
 * Enter makes it. It is the app's own composer (lib/host.ts `composer`): what goes into it at its left (files, the assets,
 * the tools: ToolMenu), the model and Send at its right; what it holds is shown over the words. The assets and the tools
 * each open a card, and so do an `@` and a `/` typed in the words, which what follows them looks in (`Asking`). Files with
 * no word about them are sent too: the plainest film to make of them is asked for. What is made may be picked already (`use`): it says what to write, and is
 * sent as it is; what is picked has its own place, under this one (Tray).
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { heldAs, type HeldFile } from '@/lib/held-files';
import { studioHost, type ComposerAsk, type HostAsks, type HostComposerControl, type HostDraft, type HostComposerProps, type NamedSkill } from '@/lib/host';
import { sideHistory } from '@/lib/side-history';
import { HomeMic } from './HomeMic';
import { useHomeMode, type HomeMode } from './home-mode';
import { HeldLine, useFilesSaid } from './HeldFiles';
import type { Hearing } from './hearing';
import { AssetMenu } from './tools/AssetMenu';
import type { CardKeys } from './tools/CardPair';
import type { Asking } from './tools/shared';

export function Composer({ draft, onDraft, files, onFiles, onAssets, onFolder, onRemove, busy, mode, slim, tools, hearing, onSend, control, card, use }: {
  draft: HostDraft; onDraft: (draft: HostDraft) => void;
  files: readonly HeldFile[]; onFiles: HostComposerProps['onFiles']; onFolder: HostComposerProps['onFolder']; onRemove: (file: HeldFile) => void;
  onAssets: (files: readonly HeldFile[]) => void;
  busy: boolean;
  mode: HomeMode;
  /** its words one line high while they are no more than that */
  slim: boolean;
  /** the tools' button and its card; `own`: the skills the agent has of its own, named in the words by `onOwn` */
  tools: (asking: Asking, own: readonly NamedSkill[], onOwn: (skill: NamedSkill) => void, onRecord: () => void) => React.ReactNode;
  hearing: Hearing;
  onSend: (draft: HostDraft) => void;
  control: React.RefObject<HostComposerControl | null>;
  /** `shut` puts away the card that is open, and what was typed for it; `record` begins a recording */
  card: React.RefObject<{ shut: () => void; record: () => void } | null>;
  /** what stands in the empty place to write, while something is picked */
  use?: string | undefined;
}) {
  const t = useT();
  const said = useFilesSaid();
  /* a moment after the switch: its own movement goes first */
  const active = React.useDeferredValue(useHomeMode(mode)) === 'chat';
  const Field = studioHost?.composer;
  const [recording, setRecording] = React.useState(false);
  const mic = React.useRef<{ start: () => void }>(null);
  // Revealing Home after browsing the community also runs effects. Only a new
  // composer should move focus (and the scroll position) back to the top.
  const firstVisit = React.useRef(true);
  React.useEffect(() => {
    if (!firstVisit.current || !control.current) return;
    firstVisit.current = false;
    control.current.focus();
  }, [control]);
  /* ── what is asked for: by a `/` or an `@` in the words, or in the card its button opened (`own`) ── */
  const [ask, setAsk] = React.useState<(ComposerAsk & { own?: true }) | null>(null);
  const [agentOwn, setAgentOwn] = React.useState<readonly NamedSkill[]>([]);
  const keys = React.useRef<CardKeys>(null);
  /* closed with what was typed left there as words: it stays closed until something else is asked for */
  const left = React.useRef(false);
  const asks = React.useMemo((): HostAsks => ({
    on: (next) => { if (!next || !next.query) left.current = false; if (!left.current) setAsk((now) => next ?? (now?.own ? now : null)); },
    key: (key) => keys.current?.key(key) ?? false,
    own: setAgentOwn,
  }), []);
  const shut = () => { if (ask && !ask.own) control.current?.take?.(); setAsk(null); };
  const record = () => mic.current?.start();
  React.useImperativeHandle(card, () => ({ shut, record }));
  const asking = (char: ComposerAsk['char']): Asking => ({
    open: active && ask?.char === char, asked: ask?.char === char ? ask.query : '', keys,
    own: Boolean(ask?.own),
    /* typed in the card: what was typed for it in the words is no longer needed there */
    onAsked: (query) => { if (ask && !ask.own) control.current?.take?.(); setAsk({ char, query, own: true }); },
    onPress: () => {
      if (ask) shut();
      if (ask?.char === char) return;
      setAsk({ char, query: '', own: true });
    },
    onClose: (why) => {
      if (ask && !ask.own && (ask.char === '/' || ask.query)) { left.current = true; setAsk(null); } else shut();
      if (why === 'escape') control.current?.focus();
    },
    onTaken: shut,
  });
  const as = heldAs(files);
  const held = as !== 'nothing';
  const send = () => {
    if (busy || recording) return;
    if (use || draft.text.trim() || !held) { onSend(draft); return; }
    const text = t(`chatHome.justSay_${as === 'footage' ? 'pictures' : as}`).replace('{files}', said(files))
      .replace('{seconds}', as === 'photo' ? '10' : '30');
    /* the project is named by its first words */
    onSend({ ...draft, text, words: text.split(/[,.:，。：、]/)[0] ?? text });
  };
  if (!Field) return null;
  return (
    <Field draft={draft} onDraft={onDraft} placeholder={use ?? t(held ? 'chatHome.placeholderHeld' : 'chatHome.placeholder')} label={t('chatHome.title')} sendLabel={t('chatHome.send')} busy={busy || recording} wordless={held || use !== undefined} slim={slim && !held}
      tools={tools(asking('/'), agentOwn, (skill) => { shut(); control.current?.name?.(skill); }, () => { shut(); record(); })} asks={asks}
      actions={<HomeMic control={mic} onFiles={onFiles} onBusy={setRecording} disabled={!active || busy} />}
      assets={<AssetMenu asking={asking('@')} hearing={hearing} control={control} onHold={onAssets} onAll={(place) => sideHistory.open({ page: 'library', place, at: '' })} />}
      onFiles={onFiles} onFolder={onFolder} onAssets={onAssets} onSend={send} control={control}>
      {held ? <HeldLine files={files} onRemove={onRemove} /> : null}
    </Field>
  );
}
