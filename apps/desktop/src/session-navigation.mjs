/**
 * The flyout reads session names and activity dates. A project's turns and agent-specific records stay in the chat.
 * A conversation nothing was said in yet (a new one, shown but not sent in) is not on the list: it is there once its
 * first message is sent. An archived one is listed with `archived`: the sidebar folds those under Archived, where
 * each is opened, put back or deleted.
 * @param {Array<{id: string; title?: string; pinned?: boolean; archived?: boolean; unread?: boolean; updatedAt?: string; turns?: number}>} sessions
 * @param {string | null} current
 */
export function navigationSessions(sessions, current) {
  return {
    current,
    sessions: sessions.filter(session => !(typeof session.turns === 'number' && session.turns <= 0)).map(session => ({
      id: session.id, title: typeof session.title === 'string' ? session.title : '',
      pinned: Boolean(session.pinned), ...(session.unread ? { unread: true } : {}), ...(session.archived ? { archived: true } : {}),
      updatedAt: typeof session.updatedAt === 'string' ? session.updatedAt : '',
    })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt)),
  };
}
