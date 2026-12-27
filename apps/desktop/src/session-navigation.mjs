/** whether anything was sent in a conversation: until then it is a new one, on no list (an older record counts no turns) */
export const hasMessages = session => !(typeof session.turns === 'number' && session.turns <= 0);

/**
 * The flyout reads session names and activity dates. A project's turns and agent-specific records stay in the chat.
 * A new conversation appears with its first message. What is being written in one makes no row and no mark
 * (River, 2026-12-25): it stays in the composer, and New conversation goes back to it (chat App.tsx `newConversationId`).
 * An archived one is listed with `archived`: the sidebar folds those under Archived, where
 * each is opened, put back or deleted. `live`: what the chat that has them open knows of each as it runs (an agent working
 * in it, `running`; one waiting on the person's answer, a question or a permission, `waiting`), said as `state`.
 * @param {Array<{id: string; title?: string; pinned?: boolean; archived?: boolean; unread?: boolean; updatedAt?: string; turns?: number}>} sessions
 * @param {string | null} current
 * @param {Record<string, 'running' | 'waiting'>} [live]
 */
export function navigationSessions(sessions, current, live = {}) {
  const listed = sessions.filter(hasMessages).map(session => ({
    id: session.id, title: typeof session.title === 'string' ? session.title : '',
    pinned: Boolean(session.pinned), ...(session.unread ? { unread: true } : {}), ...(session.archived ? { archived: true } : {}),
    ...(live[session.id] === 'running' || live[session.id] === 'waiting' ? { state: live[session.id] } : {}),
    updatedAt: typeof session.updatedAt === 'string' ? session.updatedAt : '',
  })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  return { current, sessions: listed };
}
