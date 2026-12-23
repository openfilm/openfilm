/**
 * A project's chat record, kept by the app in the project's own folder (`.openfilm/chat`, src/chat-store.mjs): its
 * conversations, the one shown last, and each finished turn with what the chat shows of it. Read once when the
 * project opens (openProjectChat), held here as the one list the chat reads and changes (useChatSessions,
 * updateChatSessions), and written back as it changes.
 *
 * A record that could not be read is never shown as an empty one (River, 2026-12-05, on a person's chat history going
 * missing now and then): the chat says so, with a way to read it again, and nothing is written for it, as a list
 * written then would hold none of the conversations it could not read. The app joins what is written with the list
 * on disk (keepSessions), so a list here that is behind takes none off it.
 */
import React from 'react';
import type { Turn } from '@openfilm/shared';
import type { TranscriptItem } from '@/lib/agent-transcript';
import type { ProjectSessionItem } from '@/lib/project-sessions';
import { app } from '../app-bridge';

export interface SavedTurn { turn: Turn; items: TranscriptItem[] }
export interface ProjectChat { sessions: ProjectSessionItem[]; last: string | null; turns: SavedTurn[] }

const projects = new Map<string, ProjectChat>();
const loading = new Map<string, Promise<void>>();
/** which project each folder's record was read for: a project deleted and another made in its folder (a new
 * "Untitled" where the last one was) is not the same project, and does not get its chat */
const readFor = new Map<string, string>();
/** the folders whose record was read from disk this launch: only those are written */
const loaded = new Set<string>();
/** the folders whose record could not be read, with why (shown until it is read) */
const failed = new Map<string, string>();
const EMPTY: ProjectChat = { sessions: [], last: null, turns: [] };
const NO_SESSIONS: ProjectSessionItem[] = [];
/** a record that could not be read is asked again once, after this, before the chat says so */
const READ_AGAIN_MS = 1000;

const listeners = new Set<() => void>();
const changed = () => { for (const listener of [...listeners]) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const valid = (list: unknown): ProjectSessionItem[] => (Array.isArray(list) ? list : [])
  .filter((s): s is ProjectSessionItem => Boolean(s && typeof s.id === 'string' && typeof s.createdAt === 'string'));

function isSavedTurn(value: unknown): value is SavedTurn {
  const entry = value as Partial<SavedTurn> | null;
  return typeof entry?.turn?.id === 'string' && !!entry.turn.id && Array.isArray(entry.items);
}

/**
 * Read the project's record from its folder (once a launch, and again when another project takes the folder, or after
 * it could not be read); the chat waits for it before it shows the project. `project`: its folder; `id`: Studio's id
 * for it. One that cannot be read is asked again once a moment later, then said (`failed`) until read again.
 */
export function openProjectChat(project: string, id: string): Promise<void> {
  if (readFor.get(project) !== id) {
    readFor.set(project, id);
    /* a change of the project before, still to be written, is that project's: not written over this one's */
    clearTimeout(sessionWrites.get(project));
    sessionWrites.delete(project);
    projects.delete(project);
    loaded.delete(project);
    failed.delete(project);
  }
  if (loaded.has(project)) return Promise.resolve();
  const key = `${id}\0${project}`;
  const inFlight = loading.get(key);
  if (inFlight) return inFlight;
  const mine = () => readFor.get(project) === id;
  const read = () => app.chat.load(project);
  const pending: Promise<void> = read()
    .catch(() => new Promise((done) => setTimeout(done, READ_AGAIN_MS)).then(read))
    .then((chat) => {
      if (!mine()) return;
      /* turns kept here meanwhile (one ending as the record was read) stay beside the ones read */
      const held = projects.get(project)?.turns ?? [];
      const turns = Array.isArray(chat?.turns) ? chat.turns.filter(isSavedTurn) : [];
      const ids = new Set(turns.map((t) => t.turn.id));
      projects.set(project, {
        sessions: valid(chat?.sessions),
        last: typeof chat?.last === 'string' ? chat.last : null,
        turns: [...turns, ...held.filter((t) => !ids.has(t.turn.id))],
      });
      loaded.add(project);
      failed.delete(project);
    }, (error: unknown) => {
      if (!mine()) return;
      failed.set(project, error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error));
    })
    .finally(() => { loading.delete(key); changed(); });
  loading.set(key, pending);
  return pending;
}

const record = (project: string): ProjectChat => {
  let chat = projects.get(project);
  if (!chat) { chat = { ...EMPTY, sessions: [], turns: [] }; projects.set(project, chat); }
  return chat;
};

/* the conversations are written a moment after the last change: renaming one, or a turn touching it, is a burst */
const sessionWrites = new Map<string, ReturnType<typeof setTimeout>>();
function flushSessions(project: string) {
  clearTimeout(sessionWrites.get(project));
  sessionWrites.delete(project);
  /* a record not read from disk is never written: what it holds is not the project's list */
  if (!loaded.has(project)) return;
  const chat = record(project);
  void app.chat.saveSessions(project, chat.sessions, chat.last).catch(() => { /* written next time */ });
}

// Switching workbenches and closing a tab can happen just before a reload.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => {
  for (const project of sessionWrites.keys()) flushSessions(project);
});

function writeSessions(project: string) {
  clearTimeout(sessionWrites.get(project));
  sessionWrites.set(project, setTimeout(() => flushSessions(project), 150));
}

export const chatSessions = (project: string): ProjectSessionItem[] => projects.get(project)?.sessions ?? NO_SESSIONS;
export function setChatSessions(project: string, sessions: ProjectSessionItem[]) {
  const chat = record(project);
  if (chat.sessions === sessions) return;
  chat.sessions = sessions;
  writeSessions(project);
  changed();
}
/** The list changed from what it is now (`change` given the list as it is, the same list back: nothing changed). */
export function updateChatSessions(project: string, change: (list: ProjectSessionItem[]) => ProjectSessionItem[]) {
  setChatSessions(project, change(chatSessions(project)));
}
/** The project's conversations as held here, the chat drawn again as they change. */
export function useChatSessions(project: string): ProjectSessionItem[] {
  return React.useSyncExternalStore(subscribe, () => chatSessions(project), () => NO_SESSIONS);
}

export const lastSession = (project: string): string | null => projects.get(project)?.last ?? null;
export function setLastSession(project: string, id: string) {
  const chat = record(project);
  if (chat.last === id) return;
  chat.last = id;
  writeSessions(project);
}

export const chatTurns = (project: string): SavedTurn[] => projects.get(project)?.turns ?? [];

/** A malformed row in a saved transcript must not take the rest of the reply with it. Only the reader gets this
 * view: forks and undo still have the original record, and opening a conversation never writes a repair to disk. */
export function readableTranscript(items: TranscriptItem[]): TranscriptItem[] {
  const readable = (item: TranscriptItem) => typeof item?.kind === 'string'
    && (item.text == null || typeof item.text === 'string')
    && (item.detail == null || typeof item.detail === 'string')
    && (item.query == null || typeof item.query === 'string')
    && (item.plan == null || (Array.isArray(item.plan) && item.plan.every(step => typeof step?.content === 'string')));
  if (items.every(item => readable(item) && typeof item.id === 'string')) return items;
  return items.flatMap((item, index) => {
    if (!readable(item)) return [];
    /* A reply saved without a merge key still has its text. */
    return typeof item.id === 'string' ? item : { ...item, id: `saved:${index}` };
  });
}

/** A conversation deleted: its turns out of the record held here (the app takes their files, src/chat-store.mjs
 * deleteConversation; the list without it is written as any change to it is). */
export function dropChatTurns(project: string, sessionId: string) {
  const chat = record(project);
  chat.turns = chat.turns.filter((t) => t.turn.sessionId !== sessionId);
}
export function putChatTurn(project: string, entry: SavedTurn) {
  const chat = record(project);
  chat.turns = [...chat.turns.filter((t) => t.turn.id !== entry.turn.id), entry];
  void app.chat.saveTurn(project, entry.turn, entry.items).catch(() => { /* kept for this launch */ });
}

export type ProjectChatState =
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'failed'; error: string; retry: () => void };

/**
 * Whether `project`'s record has been read (reading it if not): the chat shows the project once it has, and, when it
 * could not be read, says so with a way to read it again (never an empty conversation a message would write over).
 */
export function useProjectChat(project: { id: string; path: string } | null): ProjectChatState {
  const key = project ? `${project.id}\0${project.path}` : null;
  const now = React.useSyncExternalStore(subscribe, () => (
    !project || readFor.get(project.path) !== project.id ? 'loading'
      : loaded.has(project.path) ? 'ready'
        : failed.has(project.path) && !loading.has(key!) ? 'failed' : 'loading'
  ), () => 'loading' as const);
  React.useEffect(() => {
    if (!project) return;
    void openProjectChat(project.path, project.id);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = React.useCallback(() => {
    if (!project) return;
    failed.delete(project.path);
    changed();
    void openProjectChat(project.path, project.id);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (now === 'failed') return { state: 'failed', error: (project && failed.get(project.path)) ?? '', retry };
  return { state: now };
}
