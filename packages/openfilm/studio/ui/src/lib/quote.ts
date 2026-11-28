/**
 * What a run would cost before it runs, as the Make buttons say it (studio/server/get.mjs `quoteGet`): with the person's
 * OpenFilm credits, the service's quote (the most it holds; `settles`: settled to what it made afterwards); with their
 * own key, who bills them; on this computer or with a service that needs no key, nothing.
 *
 *   const quote = useMediaQuote('video', args, pick);   // asked again half a second after what it is asked for changes
 *   quoteWords(t, quote)                                // "About 30 credits", "Billed by Google", "Free", or ''
 */
import React from 'react';

export type MediaQuote = { pays: 'credits'; credits?: number; settles?: boolean } | { pays: 'key'; by: string } | { pays: 'free' } | { pays: null };

/** Ask what a run would cost now. */
export async function quoteMedia(verb: string, args: Record<string, unknown>, pick: { via?: string; model?: string } = {}, signal?: AbortSignal): Promise<MediaQuote> {
  const res = await fetch('/api/get/quote', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ verb, args, ...pick }) });
  if (!res.ok) return { pays: null };
  return await res.json() as MediaQuote;
}

/** What a run would cost, asked again half a second after the run it is for changes; null while asking or off. */
export function useMediaQuote(verb: string | null | undefined, args: Record<string, unknown>, pick: { via?: string; model?: string } = {}, on = true): MediaQuote | null {
  const ask = verb && on ? JSON.stringify([verb, args, pick.via ?? '', pick.model ?? '']) : '';
  const [quote, setQuote] = React.useState<{ ask: string; quote: MediaQuote } | null>(null);
  React.useEffect(() => {
    if (!ask) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void quoteMedia(verb!, args, pick, abort.signal).then((q) => setQuote({ ask, quote: q }), () => {});
    }, 500);
    return () => { window.clearTimeout(timer); abort.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);
  return quote && quote.ask === ask ? quote.quote : null;
}

/** A quote in words, or '' when there is nothing to say. */
export function quoteWords(t: (path: string) => string, quote: MediaQuote | null): string {
  if (!quote) return '';
  if (quote.pays === 'credits') {
    if (typeof quote.credits !== 'number') return t('models.pays.credits');
    return t(quote.settles ? 'models.quote.most' : 'models.quote.credits').replace('{n}', quote.credits.toLocaleString());
  }
  if (quote.pays === 'key') return t('models.quote.key').replace('{name}', quote.by);
  if (quote.pays === 'free') return t('models.pays.free');
  return '';
}
