/**
 * The flyout reads session names and activity dates. A project's turns and agent-specific records stay in the chat.
 * A conversation nothing was said in yet (a new one, shown but not sent in) is not on the list: it is there once its
 * first message is sent. An archived one is listed with `archived`: the sidebar folds those under Archived, where
 * each is opened, put back or deleted. `live`: what the chat that has them open knows of each as it runs (an agent working
 * in it, `running`; one waiting on the person's answer, a question or a permission, `waiting`), said as `state`.
 * @param {Array<{id: string; title?: string; pinned?: boolean; archived?: boolean; unread?: boolean; updatedAt?: string; turns?: number}>} sessions
 * @param {string | null} current
 * @param {Record<string, 'running' | 'waiting'>} [live]
 */
export function navigationSessions(sessions, current, live = {}) {
  return {
    current,
    sessions: sessions.filter(session => !(typeof session.turns === 'number' && session.turns <= 0)).map(session => ({
      id: session.id, title: typeof session.title === 'string' ? session.title : '',
      pinned: Boolean(session.pinned), ...(session.unread ? { unread: true } : {}), ...(session.archived ? { archived: true } : {}),
      ...(live[session.id] === 'running' || live[session.id] === 'waiting' ? { state: live[session.id] } : {}),
      updatedAt: typeof session.updatedAt === 'string' ? session.updatedAt : '',
    })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt)),
  };
}
