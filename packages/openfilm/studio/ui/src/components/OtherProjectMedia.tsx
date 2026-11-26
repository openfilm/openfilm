/**
 * Another project's media, looked at from here (the drawer's Media › Other projects, the Library's Projects): its files
 * as its own media pane lists them, nothing of them changed from here, none dragged out. Its right-click: Add to this
 * film (`onAdd`, copied into its assets first, lib/other-projects; Enter too), Save to Library (a copy in Saved).
 */
import * as React from 'react';
import { BookmarkPlus, Plus } from 'lucide-react';
import { api } from '@/api';
import { refreshSaved } from '@/lib/saved';
import { useT } from '@/i18n';
import { projectMediaSources, useProjectMedia } from '@/lib/other-projects';
import type { ResourceKind } from '@/lib/resource-drag';
import type { MediaResult, WorkspaceResource } from '@/lib/workspace-resources';
import { MediaPool } from './MediaPool';

const refused = async (): Promise<MediaResult> => 'failed';
const nothing = () => {};

export function OtherProjectMedia({ projectId, name, kinds = null, onAdd, onSelectFile = nothing, selectedPath = null, browser }: {
  projectId: string; name?: string;
  /** what of its files is shown (null: all) */
  kinds?: readonly ResourceKind[] | null;
  onAdd?: (file: WorkspaceResource) => void;
  onSelectFile?: (file: WorkspaceResource | null) => void;
  selectedPath?: string | null;
  /** the Library page's own bar and view, as for its other places */
  browser?: React.ComponentProps<typeof MediaPool>['browser'];
}) {
  const t = useT();
  const media = useProjectMedia(projectId);
  const read = media && 'listing' in media ? media : null;
  const listing = read ? (kinds ? { ...read.listing, files: read.listing.files.filter((f) => kinds.includes(f.kind)) } : read.listing) : null;
  const sources = React.useMemo(() => read?.sources ?? projectMediaSources(projectId, ''), [read?.sources, projectId]);
  const menu = (files: WorkspaceResource[]) => files.length ? [
    ...(onAdd ? [{ id: 'add', icon: <Plus size={14} />, label: t('desktopNavigation.libAddHere'), onSelect: () => { for (const f of files) onAdd(f); } }] : []),
    { id: 'keep', icon: <BookmarkPlus size={14} />, label: t('desktopNavigation.libSaveToLibrary'),
      onSelect: () => { void api.save(projectId, { files: files.map((f) => ({ path: f.path, name: f.name })) }).then(refreshSaved, () => {}); } },
    { id: 'other-sep', separator: true } as const,
  ] : [];
  return (
    <MediaPool key={projectId} projectId={projectId} rootName={name} listing={listing} sources={sources}
      selectedPath={selectedPath} onSelectFile={onSelectFile}
      onImport={refused} onMove={refused} onDelete={refused} onNewFolder={refused}
      {...(onAdd ? { onAdd } : {})}
      browser={{ ...browser, gathered: true, noDrag: true, protectedPath: () => true, protectedEntry: () => true, menu,
        empty: media && 'failed' in media ? { title: t('assetDrawer.otherProjectFailed') }
          : { title: t('assetDrawer.otherProjectEmpty'), body: t('assetDrawer.otherProjectEmptyNote') } }} />
  );
}
