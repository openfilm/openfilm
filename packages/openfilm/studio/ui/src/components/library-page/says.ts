/** What is said in one's files, and what they show, by words: asked of the server (studio/server library-words) as they settle. */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import { AGAIN_MS, type Shown } from '@/lib/library-seen';
import { useSavedRevision } from '@/lib/saved';

export interface Line { path: string; /** ms */ at: number; until: number; text: string }
/** `left` of `of`: pictures and clips not looked at yet. */
export interface Says { shown: readonly Shown[]; said: readonly Line[]; left: number; of: number }
const NOTHING: Says = { shown: [], said: [], left: 0, of: 0 };
/** `settled`: the answer is to these words, not to those before them. */
export function useSays(words: string): Says & { settled: boolean } {
  const lang = useLanguage();
  const revision = useSavedRevision();
  const [now, setNow] = React.useState<{ of: string; says: Says }>({ of: '', says: NOTHING });
  React.useEffect(() => {
    if (!words) return undefined;
    const stop = new AbortController();
    const ask = () => {
      fetch(`/api/saved/says?lang=${lang}&q=${encodeURIComponent(words)}`, { cache: 'no-store', signal: stop.signal })
        .then((response) => (response.ok ? response.json() as Promise<Says> : NOTHING)).catch(() => NOTHING)
        .then((says) => { if (!stop.signal.aborted) { setNow({ of: words, says }); if (says.left) soon = setTimeout(ask, AGAIN_MS); } });
    };
    /* more is seen while one looks: it comes up by itself */
    let soon = setTimeout(ask, 140);
    return () => { clearTimeout(soon); stop.abort(); };
  }, [words, lang, revision]);
  const near = words && now.of && (words.startsWith(now.of) || now.of.startsWith(words));
  return { ...(near ? now.says : NOTHING), settled: !words || now.of === words };
}
