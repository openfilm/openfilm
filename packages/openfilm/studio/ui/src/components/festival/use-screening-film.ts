import { useEffect, useRef, useState } from 'react';
import { watchKeepsakeScope } from '@/lib/keepsakes';
import { currentOwner, explain } from './festival-client';
import { demoMode } from './campaign';
import { screeningLabels } from './i18n/screening';
import { type Parts, usePart } from '../../studio/parts';
import { screeningFormat } from './screening-export';

type ScreeningProjects = Awaited<ReturnType<Parts['festival.screening']['list']>>;

function shareIssue(error: unknown, en: boolean) {
  const t = screeningLabels(en);
  const {code, status} = (error ?? {}) as {code?: string; status?: number};
  if (code === 'export_in_progress') return t.inProgress;
  if (code === 'account_changed') return t.accountChanged;
  if (code === 'too_large' || status === 413) return t.tooLarge;
  if (code === 'upload_storage_limit') return t.storageFull;
  if (code === 'invalid_media' || code === 'invalid_video') return t.invalidFilm;
  if (code === 'invalid_project' || status === 404) return t.invalidProject;
  if (code === 'sign_in_required' || code === 'sign-in' || status === 401 || status === 403) return explain({code:'sign-in'}, en);
  if (code && ['media_unavailable','rate_limited','not_open','disabled'].includes(code)) return explain(error, en);
  return t.exportError;
}

// Changing the project or account invalidates even a late, otherwise successful export.
export function useScreeningFilm(owner: string, en: boolean) {
  const screening = usePart('festival.screening');
  const [projects, listed] = useState<ScreeningProjects>();
  const [listFailed, listError] = useState(false);
  const [revision, refresh] = useState(0);
  const [selected, select] = useState('');
  const [video, ready] = useState('');
  const [progress, report] = useState<number>();
  const [error, fail] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = () => active.current?.abort();
    const stop = watchKeepsakeScope(abort);
    return () => { stop(); abort(); };
  }, []);
  useEffect(() => {
    const list = new AbortController();
    listed(undefined); listError(false);
    select(''); ready(''); fail(''); report(undefined);
    if (demoMode) listed([]);
    else if (!screening) {
      // Library modules can activate after the first paint. A later activation will reload this list.
      const timer = setTimeout(() => listError(true), 5000);
      return () => clearTimeout(timer);
    } else void screening.list(list.signal).then(items => {
      if (!list.signal.aborted && currentOwner() === owner) listed(items);
    }).catch(() => { if (!list.signal.aborted) listError(true); });
    return () => { list.abort(); active.current?.abort(); };
  }, [owner, revision, screening]);

  async function choose(projectId = '') {
    active.current?.abort();
    select(''); ready(''); fail(''); report(undefined);
    if (demoMode || !screening || currentOwner() !== owner || !projects?.some(item => item.id === projectId)) return;
    select(projectId);
    const job = active.current = new AbortController();
    try {
      const ref = await screening.share(projectId, owner, report, job.signal);
      if (job.signal.aborted || currentOwner() !== owner) return;
      screeningFormat(ref);
      ready(ref);
    } catch (err) {
      if (!job.signal.aborted && currentOwner() === owner) fail(shareIssue(err, en));
    } finally {
      if (active.current === job) report(undefined);
    }
  }

  function reload() {
    void choose();
    refresh(n => n + 1);
  }
  return { projects, listFailed, reload, selected, progress, exporting: progress !== undefined, video, error, choose };
}
