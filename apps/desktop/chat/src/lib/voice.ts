/**
 * Voice input: a recording from the microphone, read as text by OpenFilm's service, or by the model on this computer
 * chosen in Settings (Studio's /api/speech), and put into what is being written. Sent at once only where the person said so (`finish(true)`).
 *
 * What was said is kept until it is text: when the service could not be reached, it is asked again with the same
 * recording, and nothing has to be said twice.
 */
import React from 'react';
import { encodeWav, endingOf, startRecording, type Recording } from 'openfilm/studio-ui/lib/recorder.ts';

/** Why there is no text: of the microphone, nobody spoke, or what the service answered (Studio's speech.mjs). */
const PROBLEMS = ['denied', 'missing', 'failed', 'quiet', 'signIn', 'credits', 'dailyLimit', 'freeLimit', 'busy', 'down', 'offline', 'unavailable', 'local'] as const;
export type VoiceProblem = typeof PROBLEMS[number];
export type VoicePhase = 'idle' | 'starting' | 'recording' | 'hearing';

/** The service hears five minutes at most: finished a little before, so nothing said is refused. */
export const VOICE_LONGEST_MS = 290_000;

export interface Voice {
  phase: VoicePhase;
  /** there is a microphone to ask for */
  available: boolean;
  problem: VoiceProblem | null;
  /** the recording is still here: `retry` asks for its text again */
  kept: boolean;
  /** what is being turned into text is to be sent once it is there */
  sending: boolean;
  /** how loud it is now (0…1), and since when it records (performance.now()) */
  level: () => number;
  since: () => number;
  /** how loud it was, the newest last: kept by who draws it (VoiceRow), as long as the recording */
  past: number[];
  start: () => void;
  /** no more is said; `send`: its text is sent at once. Asked again while it is turned into text, only that changes */
  finish: (send: boolean) => void;
  retry: () => void;
  /** stops whatever is under way, and nothing comes of it */
  cancel: () => void;
  /** puts the problem away, and with it the recording kept for it */
  dismiss: () => void;
}

const base64 = (blob: Blob) => new Promise<string>((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result).replace(/^[^,]*,/, ''));
  reader.onerror = () => fail(reader.error);
  reader.readAsDataURL(blob);
});

/** What hears now, and whether it can; `wav`: it is a model here, which reads no other recording. */
async function hearing(signal: AbortSignal): Promise<{ problem: VoiceProblem | null; wav: boolean }> {
  const now = await fetch('/api/speech', { signal }).then((r) => r.json()).catch(() => null) as { ready?: unknown; code?: unknown; wav?: unknown } | null;
  return { problem: now?.ready === false ? PROBLEMS.find((one) => one === now.code) ?? 'signIn' : null, wav: now?.wav === true };
}

/** The recording as models hear: 16 kHz, one channel, WAV. */
async function asWav(sound: Blob): Promise<Blob> {
  const heard = await new OfflineAudioContext(1, 1, 16_000).decodeAudioData(await sound.arrayBuffer());
  return new Blob([encodeWav(Array.from({ length: heard.numberOfChannels }, (_, i) => heard.getChannelData(i)), 16_000)], { type: 'audio/wav' });
}

/** The recording's text; throws a VoiceProblem. */
async function textOf(made: Blob, signal: AbortSignal): Promise<string> {
  /* asked again: another may have been chosen since it was said */
  const { wav } = await hearing(signal);
  const sound = wav ? await asWav(made) : made;
  const ending = wav ? '.wav' : endingOf(sound.type);
  const audio = await base64(sound);
  let answer: Response;
  try {
    answer = await fetch('/api/speech', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal,
      body: JSON.stringify({ audio, format: ending === '.weba' ? 'webm' : ending.slice(1) }),
    });
  } catch { throw 'offline' satisfies VoiceProblem; }
  const body = await answer.json().catch(() => null) as { text?: unknown; code?: unknown } | null;
  if (answer.ok && typeof body?.text === 'string') {
    if (body.text) return body.text;
    throw 'quiet' satisfies VoiceProblem;
  }
  throw PROBLEMS.find((one) => one === body?.code) ?? 'failed';
}

/** One under way: `current` tells it from one cancelled or begun since. */
type Session = { recording: Recording | null; asking: AbortController; send: boolean; ends?: ReturnType<typeof setTimeout> };

/** `of`: what is being written (a conversation's id); another one, and what was being said for the last is let go. */
export function useVoice(onText: (text: string, send: boolean) => void, of = ''): Voice {
  const [phase, setPhase] = React.useState<VoicePhase>('idle');
  const [problem, setProblem] = React.useState<VoiceProblem | null>(null);
  const [sending, setSending] = React.useState(false);
  const current = React.useRef<Session | null>(null);
  const past = React.useRef<number[]>([]);
  const sound = React.useRef<Blob | null>(null);
  const said = React.useRef(onText);
  React.useLayoutEffect(() => { said.current = onText; });

  const release = React.useCallback(() => {
    const session = current.current;
    current.current = null;
    if (!session) return;
    clearTimeout(session.ends);
    session.recording?.cancel();
    session.asking.abort();
  }, []);
  const cancel = React.useCallback(() => { release(); sound.current = null; past.current.length = 0; setProblem(null); setPhase('idle'); }, [release]);
  React.useEffect(() => cancel, [of, cancel]);

  const failed = (session: Session, why: unknown) => {
    if (current.current !== session) return;
    release();
    setProblem(PROBLEMS.find((one) => one === why) ?? 'failed');
    setPhase('idle');
  };
  const hear = async (session: Session) => {
    setPhase('hearing');
    try {
      const text = await textOf(sound.current!, session.asking.signal);
      if (current.current !== session) return;
      cancel();
      said.current(text, session.send);
    } catch (why) {
      /* nothing was said in it: nothing to ask again with */
      if (why === 'quiet' && current.current === session) sound.current = null;
      failed(session, why);
    }
  };
  const finish = async (send: boolean) => {
    const session = current.current;
    if (!session) return;
    session.send = send;
    setSending(send);
    if (!session.recording) return;
    const { recording } = session;
    session.recording = null;
    clearTimeout(session.ends);
    setPhase('hearing');
    try {
      const made = await recording.heard();
      if (current.current !== session) return;
      sound.current = made;
    } catch (why) { recording.cancel(); failed(session, why); return; }
    await hear(session);
  };
  const start = async () => {
    if (current.current) return;
    cancel();
    const session: Session = current.current = { recording: null, asking: new AbortController(), send: false };
    setPhase('starting');
    try {
      /* told before one speaks, not after */
      const { problem: why } = await hearing(session.asking.signal);
      if (current.current !== session) return;
      if (why) throw why;
      const recording = await startRecording({ speech: true });
      /* the permission may come after it was taken back */
      if (current.current !== session) { recording.cancel(); return; }
      session.recording = recording;
      session.ends = setTimeout(() => { void finish(false); }, VOICE_LONGEST_MS);
      setPhase('recording');
    } catch (why) { failed(session, why === 'failed' ? 'missing' : why); }
  };
  const retry = () => {
    if (current.current || !sound.current) return;
    /* more may have been written since: it is read before it is sent */
    const session: Session = current.current = { recording: null, asking: new AbortController(), send: false };
    setSending(false);
    setProblem(null);
    void hear(session);
  };
  /* pressed again while its last trouble is shown, it listens already: only the trouble goes */
  const dismiss = () => { if (!current.current) cancel(); };
  return {
    phase, problem, sending, past: past.current, kept: Boolean(problem && sound.current),
    available: Boolean(navigator.mediaDevices) && typeof MediaRecorder !== 'undefined',
    level: () => current.current?.recording?.level() ?? 0,
    since: () => current.current?.recording?.startedAt ?? performance.now(),
    start: () => { void start(); }, finish: (send) => { void finish(send); }, retry, cancel, dismiss,
  };
}

/** Whether one is speaking, or what was said is being turned into text: the composer's buttons are the voice's (VoiceRow). */
export const isSpeaking = ({ phase }: Voice) => phase === 'recording' || phase === 'hearing';

/**
 * The microphone of a composer: what is said stands where one writes, and is sent as what is typed is, where asked.
 * `written`: what stands there now; `send`: sends it, as it is by then.
 */
export function useSpoken(editor: React.RefObject<{ focus: () => void; insertSpoken: (text: string) => void } | null>, written: string, send: () => void, of = ''): Voice {
  /* the editor tells a moment later what was put in it: sent once that is known */
  const unsent = React.useRef<{ of: string; written: string } | null>(null);
  const voice = useVoice((text, now) => {
    if (now) unsent.current = { of, written };
    editor.current?.insertSpoken(text);
    editor.current?.focus();
  }, of);
  React.useEffect(() => {
    const waits = unsent.current;
    if (!waits || (waits.of === of && waits.written === written)) return;
    unsent.current = null;
    if (waits.of === of) send();
  });
  /* what only had to be said is put away once one writes; a recording waiting for its text is not */
  React.useEffect(() => { if (voice.problem && !voice.kept) voice.dismiss(); }, [written]); // eslint-disable-line react-hooks/exhaustive-deps
  /* one may type while one speaks */
  const { phase } = voice;
  React.useEffect(() => { if (phase === 'recording') editor.current?.focus(); }, [phase, editor]);
  return voice;
}
