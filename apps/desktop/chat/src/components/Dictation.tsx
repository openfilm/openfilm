import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Mic, Square, X } from 'lucide-react';
import { Toast, useToast } from 'openfilm/studio-ui/components/Toast.tsx';
import { lookup } from 'openfilm/studio-ui/i18n/index.ts';
import { useT } from '@/i18n';
import { dictate, MAX_SECONDS } from '@/lib/dictation';
import { escTaken } from '@/lib/esc-stop';
import { Tooltip } from './Tooltip';

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing';

/** One instance per draft. Leaving it releases the microphone and discards any pending result. */
export function Dictation({ onText }: { onText: (text: string) => void }) {
  const t = useT();
  const toast = useToast();
  const [phase, setPhase] = React.useState<Phase>('idle');
  const [seconds, setSeconds] = React.useState(MAX_SECONDS);
  const button = React.useRef<HTMLButtonElement>(null);
  const session = React.useRef<{ controller: AbortController; stop?: () => void } | null>(null);
  const cancel = React.useCallback(() => {
    session.current?.controller.abort();
    session.current = null;
    setPhase('idle');
  }, []);
  React.useLayoutEffect(() => cancel, [cancel]);

  const start = async () => {
    if (session.current) return;
    toast.clear();
    const controller = new AbortController();
    const { signal } = controller;
    session.current = { controller };
    setPhase('starting');
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      escTaken(event);
      cancel();
    };
    window.addEventListener('keydown', escape, { capture: true, signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); }, { signal });
    let started = 0;
    const tick = setInterval(() => {
      // Switching home to Canvas hides the composer without unmounting it.
      if (!button.current?.checkVisibility({ visibilityProperty: true })) cancel();
      else if (started) setSeconds(Math.max(0, MAX_SECONDS - Math.floor((performance.now() - started) / 1000)));
    }, 500);
    signal.addEventListener('abort', () => clearInterval(tick), { once: true });
    try {
      const text = await dictate(signal, stop => {
        session.current = { controller, stop };
        started = performance.now();
        setSeconds(MAX_SECONDS);
        setPhase('recording');
      }, () => {
        started = 0;
        setPhase('transcribing');
      });
      if (!signal.aborted) onText(text);
    } catch (error) {
      if (signal.aborted) return;
      if (error === 'denied' || error === 'missing' || error === 'recording') {
        toast.showError(lookup(error === 'recording' ? 'record.failed' : `record.${error}`));
      } else if (error === 'empty' || error === 'busy' || error === 'too_long') toast.showError(t(`dictation.${error}`));
      else toast.show(t(error === 'setup' ? 'dictation.setup' : 'dictation.failed'), {
        label: lookup('settings.local.name'),
        run: () => window.dispatchEvent(new CustomEvent('openfilm:open-settings', { detail: 'local' })),
      });
    } finally {
      if (!signal.aborted) cancel();
    }
  };

  const live = phase === 'recording';
  const waiting = phase === 'starting' || phase === 'transcribing';
  const label = t(`dictation.${phase}`);
  return <>
    {phase !== 'idle' && (
      <Tooltip label={t('dictation.cancel')} shortcut="Esc">
        <button type="button" className="openfilm-composer-tool" aria-label={t('dictation.cancel')}
          onMouseDown={e => e.preventDefault()} onClick={cancel}>
          <X size={15} aria-hidden />
        </button>
      </Tooltip>
    )}
    <Tooltip label={label}>
      <button type="button" ref={button} data-dictation={phase} className="openfilm-composer-tool"
        aria-label={label} aria-busy={waiting} disabled={waiting}
        onMouseDown={e => e.preventDefault()} onClick={live ? () => session.current?.stop?.() : start}>
        {waiting ? <Loader2 size={16} className="animate-spin" aria-hidden />
          : live ? <><Square size={11} fill="currentColor" aria-hidden /><span>{seconds}s</span></>
            : <Mic size={17} aria-hidden />}
      </button>
    </Tooltip>
    {toast.current && createPortal(<Toast toast={toast.current} />, document.body)}
  </>;
}
