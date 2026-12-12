import React from 'react';
import { useT } from 'openfilm/studio/react';

/** The requested range rendered at preview size, including its actual output framing and mix. */
export function ExportSelectionPreview({ projectId, request, size }: {
  projectId: string; request: string; size: { w: number; h: number };
}) {
  const t = useT();
  const [src, setSrc] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    const abort = new AbortController();
    let url = '';
    const render = async () => {
      try {
        const response = await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/export-preview`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: request, signal: abort.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const movie = await response.blob();
        if (!abort.signal.aborted) { url = URL.createObjectURL(movie); setSrc(url); }
      } catch { if (!abort.signal.aborted) setFailed(true); }
    };
    void render();
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url); };
  }, [projectId, request]);
  return <div className="flex items-center justify-center overflow-hidden rounded-md bg-black text-xs text-white"
    style={{ width: size.w, height: size.h }}>
    {failed ? <span role="alert">{t('plugin.cut.exportCenter.selectionFailed')}</span>
      : src ? <video className="h-full w-full object-contain" aria-label={t('plugin.cut.exportCenter.stagePreview')}
        src={src} autoPlay playsInline controls onError={() => setFailed(true)} />
      : <span role="status">{t('plugin.cut.exportCenter.selectionPreparing')}</span>}
  </div>;
}
