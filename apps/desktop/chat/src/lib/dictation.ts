/** Dictation never goes through a provider, an attachment, or the chat agent. */
import { recordProblemOf } from 'openfilm/studio-ui/lib/recorder.ts';

type Model = { id: string; kind: string; installed: boolean; on: boolean };
type Catalog = { models: Model[]; preferredAsr: string | null };

export const MAX_SECONDS = 60;

/** Check for an enabled local model before asking to use the microphone. */
async function speechModel(signal: AbortSignal) {
  const response = await fetch('/api/local-models', { signal, cache: 'no-store', mode: 'same-origin', redirect: 'error' });
  if (!response.ok) throw 'failed';
  const { models, preferredAsr } = await response.json() as Catalog;
  const model = models.find(m => m.id === preferredAsr && m.kind === 'asr' && m.installed && m.on);
  if (!model) throw 'setup';
  return model;
}

/** Keep only the encoder output in memory. Film voice-overs use WAV instead. */
async function record(signal: AbortSignal, onStart: (stop: () => void) => void): Promise<Blob> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw 'missing';
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(error => {
    const problem = recordProblemOf(error);
    throw problem === 'failed' ? 'recording' : problem;
  });
  try {
    // Permission may have arrived after closing the composer.
    signal.throwIfAborted();
    const mimeType = 'audio/webm;codecs=opus';
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];
    const stop = () => { if (recorder.state === 'recording') recorder.stop(); };
    const limit = setTimeout(stop, MAX_SECONDS * 1000);
    signal.addEventListener('abort', stop, { once: true });
    try {
      return await new Promise<Blob>((resolve, reject) => {
        recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        recorder.onerror = () => reject('recording');
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
        recorder.start();
        onStart(stop);
      });
    } finally {
      clearTimeout(limit);
      signal.removeEventListener('abort', stop);
    }
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}

export async function dictate(signal: AbortSignal, onRecording: (stop: () => void) => void, onTranscribing: () => void) {
  const model = await speechModel(signal);
  signal.throwIfAborted();
  const body = await record(signal, onRecording);
  signal.throwIfAborted();
  if (!body.size) throw 'empty';
  onTranscribing();
  const response = await fetch(`/api/local-models/${encodeURIComponent(model.id)}/dictate`, {
    method: 'POST', mode: 'same-origin', redirect: 'error', signal, body,
  });
  const { text, code } = await response.json();
  signal.throwIfAborted();
  if (!response.ok) {
    if (code === 'unavailable') throw 'setup';
    throw code === 'busy' || code === 'too_long' ? code : 'failed';
  }
  if (typeof text !== 'string' || !text.trim()) throw 'empty';
  return text.trim();
}
