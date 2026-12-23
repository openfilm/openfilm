/**
 * The flyout reads session names and activity dates. A project's turns and agent-specific records stay in the chat.
 * A new conversation appears once it has a draft or a sent message. Only draft IDs cross into navigation.
 * An archived one is listed with `archived`: the sidebar folds those under Archived, where
 * each is opened, put back or deleted. `live`: what the chat that has them open knows of each as it runs (an agent working
 * in it, `running`; one waiting on the person's answer, a question or a permission, `waiting`), said as `state`.
 * @param {Array<{id: string; title?: string; pinned?: boolean; archived?: boolean; unread?: boolean; updatedAt?: string; turns?: number}>} sessions
 * @param {string | null} current
 * @param {Record<string, 'running' | 'waiting'>} [live]
 * @param {readonly string[]} [drafts]
 */
export function navigationSessions(sessions, current, live = {}, drafts = []) {
  const pending = new Set(drafts.filter(id => id.trim()));
  const listed = sessions.filter(session => !(typeof session.turns === 'number' && session.turns <= 0)).map(session => ({
    id: session.id, title: typeof session.title === 'string' ? session.title : '',
    pinned: Boolean(session.pinned), ...(session.unread ? { unread: true } : {}), ...(session.archived ? { archived: true } : {}),
    ...(pending.delete(session.id) ? { hasDraft: true } : {}),
    ...(live[session.id] === 'running' || live[session.id] === 'waiting' ? { state: live[session.id] } : {}),
    updatedAt: typeof session.updatedAt === 'string' ? session.updatedAt : '',
  })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  // The remaining IDs belong to drafts without history, including sessions omitted from the saved list.
  return {
    current,
    sessions: [...Array.from(pending, id => ({ id, title: '', hasDraft: true, draftOnly: true })), ...listed],
  };
}
