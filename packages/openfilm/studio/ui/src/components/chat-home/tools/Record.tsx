/** One's own voice recorded as it is, in the window of all the tools: heard before it goes into the conversation. */
import * as React from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { useT } from '@/i18n';
import { recordingName, startRecording, type Recording } from '@/lib/recorder';
import bits from './bits.module.css';
import css from './Bring.module.css';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function Record({ onGive }: { onGive: (file: File) => void }) {
  const t = useT();
  const [phase, setPhase] = React.useState<'idle' | 'starting' | 'recording' | 'saving'>('idle'), [seconds, setSeconds] = React.useState(0);
  const [made, setMade] = React.useState<{ file: File; src: string } | null>(null), [wrong, setWrong] = React.useState('');
  const current = React.useRef<Recording | null>(null), live = React.useRef(true);
  React.useEffect(() => { live.current = true; return () => { live.current = false; current.current?.cancel(); current.current = null; }; }, []);
  React.useEffect(() => () => { if (made) URL.revokeObjectURL(made.src); }, [made]);
  React.useEffect(() => {
    if (phase !== 'recording') return undefined;
    const from = Date.now(), tick = window.setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 250);
    return () => window.clearInterval(tick);
  }, [phase]);
  const start = () => {
    setMade(null); setWrong(''); setSeconds(0); setPhase('starting');
    void startRecording().then((recording) => {
      /* allowed only after the page was left */
      if (!live.current) { recording.cancel(); return; }
      current.current = recording; setPhase('recording');
    }, (error: unknown) => { if (live.current) { setPhase('idle'); setWrong(t(`record.${error === 'denied' || error === 'missing' ? error : 'failed'}`)); } });
  };
  const stop = () => {
    const recording = current.current;
    if (!recording) return;
    current.current = null; setPhase('saving');
    void recording.stop(recordingName(t('record.fileName'), new Date())).then((file) => { if (live.current) { setMade({ file, src: URL.createObjectURL(file) }); setPhase('idle'); } },
      () => { recording.cancel(); if (live.current) { setPhase('idle'); setWrong(t('record.failed')); } });
  };
  return (
    <div className={css.record} data-record-page={made ? 'made' : phase}>
      {made ? <>
        <audio src={made.src} controls />
        <div><button type="button" className={bits.second} data-round="" onClick={start}>{t('homeTools.recordAgain')}</button><button type="button" className={bits.main} data-round="" data-record-give="" onClick={() => onGive(made.file)}>{t('homeTools.give')}</button></div>
      </> : <>
        <button type="button" data-record-go="" aria-label={t(phase === 'recording' ? 'myVoices.stopRecording' : 'homeTools.recordStart')} disabled={phase === 'starting' || phase === 'saving'} onClick={phase === 'recording' ? stop : start}>
          {phase === 'recording' ? <Square fill="currentColor" strokeWidth={0} aria-hidden /> : phase === 'idle' ? <Mic strokeWidth={1.7} aria-hidden /> : <Loader2 className="animate-spin" aria-hidden />}
        </button>
        <b>{phase === 'recording' ? clock(seconds) : t('homeTools.recordStart')}</b><p>{t('homeTools.recordNote')}</p>
      </>}
      {wrong ? <p role="alert" className={bits.wrong}>{wrong}</p> : null}
    </div>
  );
}
