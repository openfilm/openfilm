/** Beginning a film from Chat's home (lib/scene-begin), and leaving the page for its conversation. */
import * as React from 'react';
import { ApiError } from '@/api';
import { useT } from '@/i18n';
import { letGo } from '@/lib/held-files';
import { beginFilm, type Begin } from '@/lib/scene-begin';
import { sideHistory } from '@/lib/side-history';

/* the refusals of studio/server/begin.mjs that say what to do */
const REFUSALS = new Set(['too-many-files', 'file-gone', 'template-unavailable']);

/** `begin` makes the film (once what it is to be is known) and shows its conversation, `begun` called in between; `failed`: why it could not, in words. */
export function useBegin(): { busy: boolean; failed: string | null; begin: (what: Begin | Promise<Begin>, begun: () => void) => void } {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const begin = (what: Begin | Promise<Begin>, begun: () => void) => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    void Promise.resolve(what).then((is) => beginFilm(is).then(() => { letGo(is.files); })).then(() => {
      begun();
      sideHistory.leave();
    }, (error: unknown) => {
      const code = error instanceof ApiError ? String(error.body?.code ?? '') : '';
      setFailed(REFUSALS.has(code) ? t(`chatHome.failed_${code}`) : t('chatHome.failed').replace('{error}', error instanceof Error ? error.message : String(error)));
    }).finally(() => setBusy(false));
  };
  return { busy, failed, begin };
}
