import * as React from 'react';
import { Loader2, Square, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { HostComposerProps } from '@/lib/host';
import { recordingName, startRecording, type Recording } from '@/lib/recorder';
import { Toast, useToast } from '../Toast';
import { Tooltip } from '../Tooltip';

type Session = { recording: Recording | null };

/** A recording under way, begun from the add menu (`control`): a draft attachment only after the person presses Stop. */
export function HomeMic({ control, onFiles, onBusy, disabled }: {
  control: React.Ref<{ start: () => void }>;
  onFiles: HostComposerProps['onFiles'];
  onBusy: (busy: boolean) => void;
  disabled: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const [phase, setPhase] = React.useState<'idle' | 'starting' | 'recording' | 'saving'>('idle');
  const current = React.useRef<Session | null>(null);
  const latest = React.useRef({ onFiles, onBusy });
  React.useLayoutEffect(() => { latest.current = { onFiles, onBusy }; });

  const release = React.useCallback(() => {
    const session = current.current;
    if (!session) return;
    current.current = null;
    session.recording?.cancel();
    latest.current.onBusy(false);
  }, []);
  React.useLayoutEffect(() => {
    if (disabled) setPhase('idle');
    return release;
  }, [disabled, release]);

  const cancel = () => { release(); setPhase('idle'); };
  const start = async () => {
    if (disabled || current.current) return;
    const session: Session = { recording: null };
    current.current = session;
    toast.clear();
    onBusy(true);
    setPhase('starting');
    try {
      const recording = await startRecording();
      // Permission may arrive after Cancel, switching to Canvas, or leaving the page.
      if (current.current !== session) { recording.cancel(); return; }
      session.recording = recording;
      setPhase('recording');
    } catch (error) {
      if (current.current !== session) return;
      cancel();
      toast.showError(t(`record.${error === 'denied' || error === 'missing' ? error : 'failed'}`));
    }
  };
  const stop = async () => {
    const session = current.current;
    if (!session?.recording) return;
    const recording = session.recording;
    session.recording = null;
    setPhase('saving');
    try {
      const file = await recording.stop(recordingName(t('record.fileName'), new Date()));
      if (current.current === session) latest.current.onFiles([file]);
    } catch {
      recording.cancel();
      if (current.current === session) toast.showError(t('record.failed'));
    } finally {
      if (current.current === session) cancel();
    }
  };

  React.useImperativeHandle(control, () => ({ start: () => { void start(); } }));

  const live = phase === 'recording';
  const waiting = phase === 'starting' || phase === 'saving';
  const label = live ? t('myVoices.stopRecording') : phase === 'saving' ? t('record.saving') : t('record.start');
  return <>
    {phase !== 'idle' && <>
      <Tooltip label={t('record.cancel')}>
        <button type="button" data-home-mic-cancel="" aria-label={t('record.cancel')} onClick={cancel}>
          <X size={16} aria-hidden />
        </button>
      </Tooltip>
      <Tooltip label={label}>
        <button type="button" data-home-mic="" data-state={phase} aria-label={label} aria-busy={waiting}
          disabled={disabled || waiting} onClick={stop}>
          {waiting ? <Loader2 className="animate-spin" size={15} aria-hidden /> : <Square size={12} fill="currentColor" aria-hidden />}
          {live ? <span>{t('record.recording')}</span> : null}
        </button>
      </Tooltip>
    </>}
    <Toast toast={toast.current} />
  </>;
}
