/** Only the active editor needs to match a reference to the change an assistant made. No chat
 * text, stills or captions join the event. These coordinates stay in the desktop window. */
import type { Reference } from '../app-bridge.ts';
import { keepsakeScope } from 'openfilm/studio-ui/lib/keepsakes.ts';

const fields = ['kind', 'id', 'clipId', 'clipKind', 'src', 'path', 'duration', 'start', 'end', 'in', 'time', 'index', 'track', 'speed'];
export function assistantReference(kind: 'click' | 'send' | 'finish', projectId: string, turnId: string, references: Reference[], changed = false) {
  if (!projectId || !keepsakeScope()) return;
  const refs = references.flatMap(ref => {
    const data = ref.data;
    if (!data || data.kind !== ref.kind || !['file', 'clip', 'layer', 'range', 'region', 'time', 'track', 'subtitle'].includes(ref.kind)) return [];
    const item: Record<string, unknown> = {};
    for (const key of fields) {
      const value = data[key];
      if (typeof value === 'string' || typeof value === 'number') item[key] = value;
    }
    if (Array.isArray(data.clipIds)) item.clipIds = data.clipIds.filter(id => typeof id === 'string');
    return [item];
  });
  window.dispatchEvent(new CustomEvent('openfilm:assistant-reference', { detail: { projectId, kind, turnId, refs, changed } }));
}
