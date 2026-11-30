/**
 * The plugins' actions (openfilm/src/actions.mjs), for a page: what there are for a project now, and one run as a
 * page or another plugin asks (Studio's /api/actions: apart, in the project's folder). The same actions an agent calls
 * as tools and a person runs as commands, by the same input.
 */
import { call } from '../api';

/** An action, as the page is told it. */
export interface ActionInfo {
  /** `<plugin>.<name>` */
  id: string;
  plugin: string;
  name: string;
  title: Readonly<Record<string, string>>;
  description: string;
  /** What asking for it does: read, write (the version history takes it back), spend, send (the person agrees first). */
  effects: 'read' | 'write' | 'spend' | 'send';
  /** Its input's JSON Schema. */
  input: Readonly<Record<string, unknown>>;
  /** The word `openfilm <word>` runs it by too. */
  command?: string;
}

/** An action's answer: lines for a person, data for a caller that reads it, and what it said meanwhile. */
export interface ActionAnswer { ok: boolean; lines: string[]; data?: unknown; usage?: boolean; said: string[] }

const query = (projectId: string) => `project=${encodeURIComponent(projectId)}`;

export const actions = {
  /** The actions there are for the project now (its plugins on). */
  list: (projectId: string): Promise<ActionInfo[]> => call<{ actions: ActionInfo[] }>(`actions?${query(projectId)}`).then((r) => r.actions),
  /**
   * Run one: `id` is `<plugin>.<name>` (`cut.add`; one someone made, `alice/grade.tint`). One that spends or sends runs
   * once the person agreed: ask them first, then say `confirmed: true`.
   */
  run: (projectId: string, id: string, input: Record<string, unknown> = {}, { confirmed = false }: { confirmed?: boolean } = {}): Promise<ActionAnswer> => {
    const at = id.lastIndexOf('.');
    const plugin = id.slice(0, at), name = id.slice(at + 1);
    return call<ActionAnswer>(`actions/${plugin.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(name)}?${query(projectId)}`, { method: 'POST', json: { input, confirmed } });
  },
};
