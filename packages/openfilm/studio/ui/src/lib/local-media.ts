import { api } from '@/api';
import { dragLocalMedia, localMediaPaths } from './resource-drag';

/** Resolve in the source window only on drop, never while the person is dragging. */
export function carryLocalMedia(data: DataTransfer, keys: readonly string[], project?: string) {
  dragLocalMedia(data, async () => {
    const source = project ? (await api.projects()).find(p => p.id === project)?.path : (await api.locations()).saved.path;
    const paths = localMediaPaths(source ?? '', keys, !project);
    return paths.length === keys.length ? paths : [];
  });
}
