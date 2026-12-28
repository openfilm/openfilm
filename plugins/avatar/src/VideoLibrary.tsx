import * as React from 'react';
import { Clapperboard, Film, Upload } from 'lucide-react';
import { formatClipDuration, type ProjectFile, type ProjectState } from 'openfilm/studio';
import { useT } from 'openfilm/studio/react';

/** Existing takes and partner renders use the same player. Selecting one never runs a model. */
export function VideoLibrary({ state, selected, disabled, choose, browse }: {
  state: ProjectState; selected?: ProjectFile; disabled: boolean; choose: (file: ProjectFile) => void; browse: () => void;
}) {
  const t = useT();
  const w = (key: string) => t('plugin.avatar.' + key);
  const files = React.useMemo(() => state.files.filter(f => f.kind === 'video')
    .sort((a, b) => (b.addedMs ?? b.mtimeMs) - (a.addedMs ?? a.mtimeMs)), [state.files]);
  return <aside className="av-cast av-videos" aria-label={w('projectVideos')}>
    <header className="av-bar"><h2><Film />{w('projectVideos')} <small>{files.length}</small></h2></header>
    <button type="button" className="av-button" data-avatar-browse-video="" disabled={disabled} onClick={browse}>
      <Upload />{w('importVideo')}
    </button>
    <div className="av-video-list">
      {files.map(file => {
        const poster = state.sources.poster?.(file);
        return <button type="button" key={file.path} title={file.path} data-avatar-clip={file.path}
          disabled={disabled} aria-pressed={file === selected} onClick={() => choose(file)}>
          <span className="av-video-poster">
            {poster ? <img src={poster} loading="lazy" alt="" /> : <Clapperboard />}
            {file.durationMs ? <time>{formatClipDuration(file.durationMs)}</time> : null}
          </span>
          <span className="av-video-name">{file.name}</span>
        </button>;
      })}
    </div>
  </aside>;
}
