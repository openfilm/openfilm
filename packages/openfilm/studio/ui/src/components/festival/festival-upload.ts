/** Sends one private file in parts over a line that may be slow or break. What was sent is kept on the server for a
 * while (`next` in its answers says how much), so the file goes on from there: after a failed part, after the form was
 * closed and opened again, and after a pause. */
export type Sent = { next: number; ref?: string };
type Part = { upload: string; offset: string; total: string; data: string };
type Failure = { code: string; status?: number; retryAfter?: number };
/** A file chosen in a form. `ref`: the server took the whole file, `at` this time. */
export type Slot = { file: File; upload: string; next: number; part: number; ref?: string; at?: number };
export type Line = {
  send: (part: Part, limit: number) => Promise<Sent>;
  /** The form is gone or the account changed. */
  stopped: () => boolean;
  /** Waits this long, or less when the connection comes back or the form closes. */
  pause: (ms: number) => Promise<void>;
  progress: () => void;
};

// Use the same four-gigabyte boundary as a Community film. Process pictures keep their own decimal limit.
export const filmBytes = 4 * 1024 ** 3;
export function acceptsMedia(file: Pick<File, 'name' | 'size'>, proof: boolean) {
  return file.size > 0 && file.size <= (proof ? 10_000_000 : filmBytes) &&
    (proof ? /\.(jpe?g|png|webp)$/i : /\.mp4$/i).test(file.name);
}

export const largest = 3 * 1024 * 1024, smallest = largest / 16;
/** The server gives up unused files after six hours at the earliest, so a finished one is not relied on for longer. */
const finishedLasts = 4 * 3_600_000;
const waits = [1, 2, 4, 8, 15, 30, 30, 30].map(seconds => seconds * 1000);
/** One part's limit, and the last one's: the server checks and stores the whole film before it answers that. */
const partLimit = 120_000, lastLimit = 15 * 60_000;

const files = new Map<string, Slot>();
const at = (owner: string, event: string, kind: string) => JSON.stringify([owner, event, kind]);
export const keptFile = (owner: string, event: string, kind: string) => files.get(at(owner, event, kind));
/** The same file chosen again goes on where it was. */
export function keepFile(owner: string, event: string, kind: string, file?: File) {
  const key = at(owner, event, kind), before = files.get(key)?.file;
  if (!file) files.delete(key);
  else if (before?.name !== file.name || before.size !== file.size || before.lastModified !== file.lastModified) {
    files.set(key, { file, upload: crypto.randomUUID(), next: 0, part: largest / 4 });
  }
}
export function forgetFiles() { files.clear(); }

const failureOf = (error: unknown): Failure => {
  const { code, status, retryAfter } = (error ?? {}) as Partial<Failure>;
  // A request that was cut off or ran out of time has no answer, nor a code in words.
  return { code: typeof code === 'string' ? code : 'network', status, retryAfter };
};
const passing = ({ code, status }: Failure) => code === 'network' || code === 'upload_busy' ||
  status === 408 || status === 429 || (status !== undefined && status >= 500);

export async function base64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(text);
}

/** Sends what is left of the file and answers its reference. Throws `{code}` for what the server refused, `stopped`
 * once the form is gone, and `upload_paused` when the line stayed bad: calling it again goes on. */
export async function sendFile(slot: Slot, { send, stopped, pause, progress }: Line): Promise<string> {
  const { file } = slot;
  if (slot.ref && Date.now() - slot.at! < finishedLasts) return slot.ref;
  if (slot.ref) restart(slot);
  let failed = 0, restarts = 0, finalWait = 0;
  while (true) {
    if (stopped()) throw { code: 'stopped' };
    // The last answer can be lost with the whole file held: its end is asked for once more.
    const offset = Math.min(slot.next, Math.max(0, file.size - 1));
    const blob = file.slice(offset, offset + slot.part), last = offset + blob.size === file.size;
    const data = await base64(blob).catch(() => { throw { code: 'file_unreadable' }; });
    if (stopped()) throw { code: 'stopped' };
    const began = Date.now(), upload = slot.upload;
    try {
      const result = await send({ upload, offset: String(offset), total: String(file.size), data }, last ? lastLimit : partLimit);
      if (upload !== slot.upload) continue;
      if (!Number.isSafeInteger(result.next) || result.next < 0 || result.next > file.size) throw { code: 'network' };
      if (result.next > slot.next) failed = finalWait = 0;
      slot.next = result.next;
      if (result.ref?.startsWith('private:')) {
        slot.next = file.size;
        slot.ref = result.ref;
        slot.at = Date.now();
      } else if (result.next <= offset && ++failed > waits.length) throw { code: 'upload_paused' };
      progress();
      if (slot.ref) return slot.ref;
      const took = Date.now() - began;
      if (took > 25_000) slot.part = Math.max(smallest, slot.part / 2);
      else if (took < 5_000) slot.part = Math.min(largest, slot.part * 2);
    } catch (error) {
      const failure = failureOf(error);
      if (stopped()) throw { code: 'stopped' };
      if (failure.code === 'upload_retry' && restarts < 2) {
        // The server no longer has the beginning: a new version of it went out, or the pause was too long.
        restarts++;
        failed = finalWait = 0;
        restart(slot);
        progress();
        continue;
      }
      if (failure.code === 'upload_retry') throw { code: 'upload_paused' };
      if (!passing(failure)) throw failure;
      const asked = (failure.retryAfter ?? 0) * 1000;
      if (asked > 60_000) throw failure;
      // A gateway may time out while the server is still checking and storing a large film.
      // A retry can be smaller than the original last part. Keep using the same upload and offset.
      const finishing = failure.code === 'upload_busy' && file.size - offset <= largest;
      if (finishing ? finalWait >= lastLimit : failed >= waits.length) throw { code: 'upload_paused' };
      if (failure.code !== 'upload_busy' && failure.status !== 429) slot.part = Math.max(smallest, slot.part / 2);
      const delay = Math.max(asked, waits[Math.min(failed++, waits.length - 1)]!);
      if (finishing) finalWait += delay;
      await pause(delay);
    }
  }
}
function restart(slot: Slot) {
  slot.upload = crypto.randomUUID();
  slot.next = 0;
  delete slot.ref;
}

/** Whether pressing the button again goes on with what was sent. */
export const canContinue = (code: string) => code === 'upload_paused' || code === 'rate_limited';
