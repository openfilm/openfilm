/**
 * A project's conversations (the session bar's list), kept with the project (lib/chat-store.ts: its .openfilm/chat), in
 * the shape of lib/project-sessions.ts; the turns of each are kept beside them. Every one is kept, however many: the
 * list once kept the 200 talked in last and let the rest go, unsaid.
 */
import type { ProjectSessionItem } from '@/lib/project-sessions';
import { chatSessions, lastSession, setLastSession, updateChatSessions, useChatSessions } from '@/lib/chat-store';

export function loadSessions(project: string): ProjectSessionItem[] {
  return chatSessions(project).filter((s): s is ProjectSessionItem => Boolean(s && typeof s.id === 'string' && typeof s.createdAt === 'string'));
}

/** The list changed from what it is now: the one list the chat reads (`change` returning it as it is: no change). */
export const updateSessions = updateChatSessions;
/** The project's conversations, the chat drawn again as they change. */
export const useSessions = useChatSessions;

export function newSession(): ProjectSessionItem {
  const now = new Date().toISOString();
  return { id: `s${Date.now().toString(36)}${crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36).slice(0, 6)}`, title: '', createdAt: now, updatedAt: now, turns: 0 };
}

/** The one shown last in this project, remembered across launches. */
export const loadLastSession = (project: string): string | null => lastSession(project);
export const saveLastSession = (project: string, id: string): void => setLastSession(project, id);
