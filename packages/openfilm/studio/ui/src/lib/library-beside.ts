/**
 * What lies beside a recording and is a part of it: the words said in it (`talk.vtt` beside `talk.m4a`), and those in
 * other languages (`talk.zh.vtt`), as studio/server transcripts.mjs keeps them. The Library shows the recording, finds
 * it by them, and throws them away with it: they are no documents of one's own. A caption file on its own is one.
 */
interface Listed { path: string; kind: string }

const stemOf = (path: string): string => path.replace(/\.[^./]+$/, '');

/** The words beside each recording, by the recording's path. One that two recordings share (`talk.mov`, `talk.m4a`) is both's. */
export function wordsBeside(files: readonly Listed[]): Map<string, string[]> {
  const recordings = new Map<string, string[]>();
  for (const file of files) if (file.kind === 'audio' || file.kind === 'video') { const stem = stemOf(file.path); recordings.set(stem, [...(recordings.get(stem) ?? []), file.path]); }
  const words = new Map<string, string[]>();
  for (const { path } of files) {
    if (!/\.vtt$/i.test(path)) continue;
    const stem = stemOf(path);
    const of = recordings.get(stem) ?? recordings.get(stem.replace(/\.[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, '')) ?? [];
    for (const recording of of) words.set(recording, [...(words.get(recording) ?? []), path]);
  }
  return words;
}
