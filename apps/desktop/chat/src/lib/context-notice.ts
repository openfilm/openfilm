export interface ContextTokens { used: number; size: number }

/** how full the agent's context gets before the chat says a new conversation would work better */
export const CONTEXT_NOTICE_SHARE = 0.85;

const NEVER_SHOW_KEY = 'openfilm:context-full-never-show';

export function contextNoticeShown(context: ContextTokens | null, contextNoticeOff: string | null, sessionId: string, neverShow = false): boolean {
  return !neverShow && Boolean(context && context.size > 0 && context.used / context.size >= CONTEXT_NOTICE_SHARE) && contextNoticeOff !== sessionId;
}

/** Session-level only: survives page reloads and unmounts, gone when the browser session ends. */
export function contextNoticeNeverSaved(): boolean {
  try { return globalThis.sessionStorage?.getItem(NEVER_SHOW_KEY) === '1'; } catch { return false; }
}

export function saveContextNoticeNever(): void {
  try { globalThis.sessionStorage?.setItem(NEVER_SHOW_KEY, '1'); } catch { /* memory state in the page still hides it */ }
}
