import type { LocalAgentId } from './desktop-bridge';
import type { SkillsGiven } from './skill-pages';

/**
 * A project's sessions: their shape on the client.
 */

export interface ProjectSessionItem {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** How many turns the session has. 0: just opened, nothing said yet. */
  turns: number;
  /** The Studio workbench last shown with this conversation. */
  workbench?: string;
  /** The agent this conversation goes on with: the one it used last, after a restart too (lib/conversation-agent). */
  agent?: LocalAgentId;
  /** The options (model, effort) it used each agent with, by agent: they stand over the ones picked last. */
  agentPrefs?: Partial<Record<LocalAgentId, Record<string, unknown>>>;
  /** Each agent's own id of this conversation (by agent): its next turn goes on with it, after a restart too. */
  agentSessions?: Record<string, string>;
  /** Codex retains its initial instructions on resume. This session was opened with support for local attachments. */
  codexLocalSourcesSession?: string;
  /** The skills whose SKILL.md each agent's session has had in this conversation (lib/skill-pages), by agent. */
  skillsGiven?: SkillsGiven;
  /** The part of the project Studio showed at its last message ('' the project's own; lib/shown-part): another is told. */
  studioShown?: string;
  /** The parts its last message was for, when not the one Studio showed (their folders, lib/shown-part partsNote). */
  studioMeant?: string[];
  /** Kept on top of the history. */
  pinned?: boolean;
  /** Out of the history's list, under Archived at its foot; still opened from there. */
  archived?: boolean;
  /** Not read since its agent last answered while another was shown, or marked unread: a dot in the sidebar until it
      is opened. */
  unread?: boolean;
  /** Forked from this conversation (src/conversation-fork.mjs): its first message to an agent tells what was said. */
  forkedFrom?: string;
  /** Reopening the same interrupted turn should show its continuation, not send it again. */
  continuedFromTurn?: string;
}

/** Keep the conversation, but give an older Codex session the new instructions on its first explicit local input. */
export function renewForLocalSources(session: ProjectSessionItem | undefined, agent: LocalAgentId, localSources: string): boolean {
  const previous = session?.agentSessions?.codex;
  return agent === 'codex' && Boolean(localSources && previous && previous !== session?.codexLocalSourcesSession);
}
