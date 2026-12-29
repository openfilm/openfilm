/**
 * The microphone of a composer: its button while nothing is written, and beside Send (or Stop, or Continue) once
 * something is, so a sentence more can be said. Pressed, the composer's buttons are the voice's until it is over
 * (VoiceRow), and this one is not there. The same in all three composers (App, HomeComposer, HomeChat); `round`, as
 * Send is on Chat's home.
 *
 * `children`: the composer's own button where it is what is wanted now, null where the microphone is. `also`: the
 * microphone stands beside it.
 */
import React from 'react';
import { Loader2, Mic } from 'lucide-react';
import { useT } from '@/i18n';
import { desktopBridge } from '@/lib/desktop-bridge';
import { isSpeaking, type Voice } from '@/lib/voice';
import { ComposerAction } from './ComposerTools';
import { Popover } from './Popover';
import { Tooltip } from './Tooltip';

/** What stands where one would write, while it is spoken instead; null: what always does. */
export function voicePlaceholder(voice: Voice, t: (path: string) => string): string | null {
  return voice.phase === 'recording' ? t('voice.listening') : voice.phase === 'hearing' ? t('voice.hearing') : null;
}

export function VoiceButton({ voice, round = false, also = true, children }: { voice: Voice; round?: boolean; also?: boolean; children: React.ReactNode }) {
  const t = useT();
  const { phase, problem } = voice;
  const starting = phase === 'starting';
  /* the microphone may take a while to open (the system asks first): Esc takes it back */
  const cancel = React.useRef(voice.cancel);
  cancel.current = voice.cancel;
  React.useEffect(() => {
    if (!starting) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const at = event.target as Element;
      if (event.key !== 'Escape' || !(at === document.body || at.closest?.('[data-prompt-shell]'))) return;
      event.preventDefault();
      event.stopPropagation();
      cancel.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [starting]);
  if (isSpeaking(voice)) return null;
  /* not `disabled` while it opens: that would take the focus from who came to it with the keyboard */
  const props = { 'aria-busy': starting, 'aria-disabled': starting, onClick: starting ? undefined : voice.start };
  const icon = (size: number) => (starting ? <Loader2 size={size} className="animate-spin" /> : <Mic size={size} />);
  /* Send and the microphone share the trigger slot. Give the microphone its own key so clearing
     the draft cannot animate its background from Send's color. */
  const microphone = (beside: boolean) => (round ? (
    <Tooltip key="mic" label={problem ? undefined : t('voice.start')}>
      <button type="button" aria-label={t('voice.start')} {...props} data-home-voice={beside ? 'beside' : 'main'} data-voice-action={beside ? 'beside' : 'main'}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition duration-150 active:scale-95 aria-disabled:cursor-default">
        {icon(17)}
      </button>
    </Tooltip>
  ) : <ComposerAction key="mic" label={t('voice.start')} {...props} data-voice-action={beside ? 'beside' : 'main'}>{icon(17)}</ComposerAction>);
  /* where what is wrong is put right: Settings › Services, its account or its voice input */
  const settings = problem === 'signIn' ? 'voice.toSignIn' : problem === 'credits' || problem === 'dailyLimit' ? 'voice.toAccount' : problem === 'freeLimit' || problem === 'local' ? 'voice.toSettings' : null;
  const button = 'inline-flex h-7 items-center rounded-[7px] px-2.5 text-[12.5px] font-medium transition-colors duration-150';
  return (
    <div className={`flex shrink-0 items-center ${round ? 'gap-1' : 'gap-1.5'}`} data-voice={phase}>
      {children && also && voice.available ? microphone(true) : null}
      <Popover open={Boolean(problem)} placement="auto" align="end"
        /* a recording still here is let go only by its own buttons, not by a press beside the card */
        onOpenChange={(open) => { if (!open && !voice.kept) voice.dismiss(); }}
        trigger={children ?? microphone(false)}>
        {problem ? (
          <div role="alert" data-voice-problem={problem} className="w-[268px] p-3">
            <p className="text-[13px] leading-[20px] text-[var(--text)]">{t(`voice.${problem}`)}</p>
            {settings || voice.kept ? (
              <div className="mt-2.5 flex justify-end gap-1.5">
                {voice.kept ? <button type="button" data-voice-drop="" onClick={voice.dismiss} className={`${button} text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]`}>{t('voice.drop')}</button> : null}
                {settings ? <button type="button" data-voice-settings="" onClick={() => { if (!voice.kept) voice.dismiss(); desktopBridge()?.openSettings?.('providers'); }}
                  className={`${button} bg-[var(--bg-hover)] text-[var(--text)]`}>{t(settings)}</button> : null}
                {voice.kept ? <button type="button" data-voice-again="" onClick={voice.retry} className={`${button} bg-[var(--text)] text-[var(--bg-panel)]`}>{t('voice.again')}</button> : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </Popover>
    </div>
  );
}
