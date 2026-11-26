/**
 * Another project's media, looked at from here (the drawer's Media › Projects, the Library's Projects): its files as
 * its own media pane lists them, nothing of them changed from here. Dragged onto the timeline or the canvas, or added
 * from its right-click (`onAdd`; Enter too), a file is copied into this film's assets first (lib/other-projects); Save
 * to Library keeps a copy in Saved.
 */
import * as React from 'react';
import { BookmarkPlus, Plus } from 'lucide-react';
import { api } from '@/api';
import { refreshSaved } from '@/lib/saved';
import { useT } from '@/i18n';
import { projectMediaSources, useProjectMedia } from '@/lib/other-projects';
import type { ResourceKind } from '@/lib/resource-drag';
import type { MediaResult, MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import { MediaPool } from './MediaPool';

const refused = async (): Promise<MediaResult> => 'failed';
const nothing = () => {};

export function OtherProjectMedia({ projectId, name, kinds = null, onAdd, onSelectFile = nothing, onOpen, selectedPath = null, browser }: {
  projectId: string; name?: string;
  /** what of its files is shown (null: all) */
  kinds?: readonly ResourceKind[] | null;
  onAdd?: (file: WorkspaceResource) => void;
  /** a file picked (a click), with how its files are reached (the Library's details show it) */
  onSelectFile?: (file: WorkspaceResource | null, sources: MediaSources) => void;
  /** a file opened (a double click, Enter or Space): those shown, the one opened, how they are reached */
  onOpen?: (files: readonly WorkspaceResource[], file: WorkspaceResource, sources: MediaSources) => void;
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
      selectedPath={selectedPath} onSelectFile={(file) => onSelectFile(file, sources)}
      onImport={refused} onMove={refused} onDelete={refused} onNewFolder={refused}
      {...(onAdd ? { onAdd } : {})}
      browser={{ ...browser, gathered: true, fromProject: projectId, protectedPath: () => true, protectedEntry: () => true, menu,
        ...(onOpen ? { onOpen: (file: WorkspaceResource) => onOpen(listing?.files ?? [file], file, sources) } : {}),
        empty: media && 'failed' in media ? { title: t('assetDrawer.otherProjectFailed') }
          : { title: t('assetDrawer.otherProjectEmpty'), body: t('assetDrawer.otherProjectEmptyNote') } }} />
  );
}
