import { receiptOf, type ModelSpec } from 'openfilm/make';
import { resourceKindOf } from 'openfilm/studio';

/** Rough reading time for a preflight quote only. The recording sets the real duration. */
export function readingSeconds(script: string): number {
  const cjk = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
  const characters = script.match(cjk)?.length ?? 0;
  const words = script.replace(cjk, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  return Math.ceil(characters / 4 + words / 2.5);
}

/** A recording drives the lips. Some models take an existing clip instead of a portrait (refs: 0). */
export function avatarModel(spec?: ModelSpec): boolean {
  return spec?.needs === 'audio' && (spec.refs ?? 0) > 0;
}

/** Check the actual recording, never clamp it to a duration that would cut off the speaker. */
export function fitsDuration(spec: ModelSpec | undefined, durationMs?: number | null): boolean {
  if (durationMs == null) return true;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return false;
  const seconds = durationMs / 1000;
  if (spec?.only?.length) return spec.only.includes(seconds);
  return !spec?.seconds || (seconds >= spec.seconds[0] && seconds <= spec.seconds[1]);
}

/** Keep this name for a retry of the same request. New takes get new files. */
export function avatarName(): string {
  return `avatar-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
}

/** The speech is a separate take so a preview can be reused for any number of portraits. */
export function speechRequest(input: { text: string; voice?: string; workflowAudio?: boolean; out?: string }) {
  const text = input.text.trim();
  const voice = input.workflowAudio ? undefined : input.voice?.trim();
  if (!text || (!voice && !input.workflowAudio)) return null;
  return { verb: 'tts' as const, args: { out: input.out ?? avatarName(), text, ...(voice ? { voice } : {}) } };
}

function projectPath(path: string): boolean {
  return !/[\\:\u0000-\u001f]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..');
}

/** `audio` supplies the exact words, timing and soundtrack. `voice` would only provide a reference voice. */
export function videoRequest(input: { picture: string; audio: string; prompt?: string; out?: string }) {
  const { picture, audio } = input;
  if (!projectPath(picture) || resourceKindOf(picture) !== 'image') return null;
  if (!projectPath(audio) || audio.split('/').some(part => part.startsWith('.'))) return null;
  // A recording can be audio alone in a video container.
  const kind = resourceKindOf(audio);
  if (kind !== 'audio' && kind !== 'video') return null;
  const prompt = input.prompt?.trim() || 'The person speaks naturally to the camera with subtle head movements and a steady gaze.';
  return { verb: 'video' as const, args: { out: input.out ?? avatarName(), prompt, 'first-frame': picture, audio } };
}

/** Only hand a generated project asset of the expected kind to the next step. */
export function mediaResult(text: string, verb: 'tts' | 'video'): { src: string; durationMs?: number } | null {
  let receipt;
  try {
    receipt = receiptOf<{ src?: unknown; dur?: unknown } | null>(text);
  } catch {
    return null;
  }
  const { src, dur } = receipt ?? {};
  if (typeof src !== 'string' || !src.startsWith('assets/') || !projectPath(src)) return null;
  if (resourceKindOf(src) !== (verb === 'tts' ? 'audio' : 'video')) return null;
  return typeof dur === 'number' && Number.isFinite(dur) && dur > 0 ? { src, durationMs: Math.round(dur * 1000) } : { src };
}
