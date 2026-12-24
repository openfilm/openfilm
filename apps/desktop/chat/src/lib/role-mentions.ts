/**
 * The people, things and places the person keeps for their films (the Library's 角色), by name in a message: `@`, then
 * the name. In a project the one picked is a pill with its picture, and the agent is told where its looks and its voice
 * are. On Chat's home, where there is no project to point into yet, its name is written in the sentence: the
 * conversation the message begins knows the names (../../../src/agent-context.mjs).
 *
 * What a row is and what it gives is pure (../../../src/role-mentions.test.mjs); the hook reads them, again each time
 * the menu opens.
 */
import React from 'react';
import { roleReference, type KeptRole } from 'openfilm/studio-ui/lib/library-references.ts';
import type { Reference } from 'openfilm/studio-ui/lib/references.ts';
import { lookup } from 'openfilm/studio-ui/i18n/index.ts';
import { useUiLocale } from '@/i18n';
import type { MentionItem, MentionProvider } from '@/components/prompt-editor';
import type { PromptReference } from '@/components/prompt-editor/prompt-text';

/** The menu's rows. `take`: a project's composer, which makes a pill of what is pointed at; `write`: one without a project. */
export function roleItems(roles: readonly KeptRole[], kindName: (kind: KeptRole['kind']) => string, to: { take: (refs: Reference[]) => PromptReference[] } | { write: (words: string) => void }): MentionItem[] {
  return roles.map((role) => {
    const kind = kindName(role.kind);
    return {
      id: `role:${role.id}`, kind: 'thing' as const, label: role.name, detail: kind, ...(role.pictures[0] ? { image: role.pictures[0].url } : {}),
      keywords: [kind, ...(role.about ? [role.about] : [])],
      ...('take' in to ? { select: () => to.take([roleReference(role, kind)]) } : { action: true, select: () => { to.write(`@${role.name} `); return null; } }),
    };
  });
}

/** The group for the menu (none of them: no group), and what reads them again. */
export function useRoleMentions(to: Parameters<typeof roleItems>[2]): { groups: MentionProvider[]; load: () => Promise<void> } {
  const locale = useUiLocale();
  const [roles, setRoles] = React.useState<readonly KeptRole[]>([]);
  const target = React.useRef(to);
  target.current = to;
  const load = React.useCallback(async () => {
    const answer = await fetch('/api/library/roles', { cache: 'no-store' }).catch(() => null);
    const said = answer?.ok ? await answer.json().catch(() => null) as { roles?: KeptRole[] } | null : null;
    if (Array.isArray(said?.roles)) setRoles(said.roles);
  }, []);
  React.useEffect(() => { void load(); }, [load]);
  const pill = 'take' in to;
  const groups = React.useMemo<MentionProvider[]>(() => (roles.length ? [{
    id: 'roles',
    groupLabel: lookup('libraryKinds.role', locale) ?? '',
    items: roleItems(roles, (kind) => lookup(`libraryPage.role_${kind}`, locale) ?? '', pill
      ? { take: (refs) => ('take' in target.current ? target.current.take(refs) : []) }
      : { write: (words) => { if ('write' in target.current) target.current.write(words); } }),
  }] : []), [roles, locale, pill]);
  return { groups, load };
}
