/**
 * A document of the person's, large (AssetViewer): its words on a sheet in the middle, to read through and copy from.
 * Markdown is laid out as it is meant to be read; subtitles, tables and plain text as they are written.
 *
 * Read as far as anyone reads one here: a script is a fraction of it, a log goes on for ever.
 */
import * as React from 'react';
import { lettersOf } from '@/lib/file-words';

const MARKDOWN = /\.(md|markdown)$/i;
const MOST = 400_000;

/* what a README may hold is a large part of the app: read when one is shown */
const Markdown = React.lazy(() => import('../library/GithubMarkdown').then((m) => ({ default: m.GithubMarkdown })));
const nowhere = () => null;

export function WordsStage({ src, name, onUnread }: { src: string; name: string; onUnread: () => void }) {
  const [words, setWords] = React.useState<string | null>(null);
  const sheet = React.useRef<HTMLDivElement>(null);
  const unread = React.useRef(onUnread);
  unread.current = onUnread;
  /* the arrows and the page keys go through it at once */
  React.useEffect(() => sheet.current?.focus({ preventScroll: true }), []);
  React.useEffect(() => {
    const gone = new AbortController();
    void fetch(src, { signal: gone.signal, headers: { range: `bytes=0-${MOST - 1}` } }).then(async (response) => {
      /* an empty file has no such part */
      if (response.status === 416) { setWords(''); return; }
      if (!response.ok) throw new Error(String(response.status));
      const bytes = new Uint8Array(await response.arrayBuffer());
      setWords(lettersOf(bytes.subarray(0, MOST), bytes.length >= MOST));
    }).catch(() => { if (!gone.signal.aborted) unread.current(); });
    return () => gone.abort();
  }, [src]);
  return (
    <div ref={sheet} className="h-full w-[min(760px,100%)] select-text overflow-y-auto outline-none [&_.gh-anchor]:!hidden overscroll-contain rounded-[12px] bg-[var(--bg-panel)] px-14 py-12 text-[15px] leading-[1.75] text-[var(--text)] shadow-[0_20px_60px_rgba(0,0,0,0.5)]" data-words-sheet="" tabIndex={0}>
      {words === null ? null : MARKDOWN.test(name)
        ? <React.Suspense fallback={null}><Markdown text={words} file={nowhere} /></React.Suspense>
        : <div className="whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:4]">{words}</div>}
    </div>
  );
}
