/**
 * Studio's things carried into the composer, dropped or pasted: what Studio drags out (STUDIO_REF_TYPE, a JSON array
 * of references) and a file dragged from its media pane (RESOURCE_DRAG_TYPE), which becomes a reference to that file.
 */
import { STUDIO_REF_TYPE } from 'openfilm/studio-ui/lib/host.ts';
import { RESOURCE_DRAG_TYPE, readResourceDragData } from 'openfilm/studio-ui/lib/resource-drag.ts';
import { plainReference, readReference } from 'openfilm/studio-ui/lib/references.ts';
import type { Reference } from '@/app-bridge';

/** Whether a drag or a paste carries Studio's things (a drag shows only its types until the drop). */
export function transferHasStudioRefs(data: Pick<DataTransfer, 'types'>): boolean {
  const types = [...data.types];
  return types.includes(STUDIO_REF_TYPE) || types.includes(RESOURCE_DRAG_TYPE);
}

/**
 * The references a drop or a paste carries, none when it carries none. The data comes from outside the chat and may
 * not be what Studio put there: anything not shaped as a reference is left out (lib/references readReference). A file
 * dragged from the media pane without them is a plain reference to that file, which Studio describes when it is sent.
 */
export function studioRefsFromTransfer(data: Pick<DataTransfer, 'getData' | 'types'>): Reference[] {
  const types = [...data.types];
  if (types.includes(STUDIO_REF_TYPE)) {
    try {
      const list: unknown = JSON.parse(data.getData(STUDIO_REF_TYPE));
      return (Array.isArray(list) ? list : [list]).flatMap((value) => {
        const owner = value && typeof value === 'object' && typeof (value as { owner?: unknown }).owner === 'string' ? (value as { owner: string }).owner : '';
        const read = readReference(value, owner);
        return 'reference' in read ? [read.reference] : [];
      });
    } catch {
      return [];
    }
  }
  const file = types.includes(RESOURCE_DRAG_TYPE) ? readResourceDragData(data) : null;
  // Paths from other roots require the same-window resolver in the chat's drop handler.
  const reference = file && !file.saved && !file.fromProject ? plainReference(file.path) : null;
  return reference ? [reference] : [];
}
