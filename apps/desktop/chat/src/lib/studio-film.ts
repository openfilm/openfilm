/**
 * The project as Studio has it, read through Studio's own API (this page is Studio's, so the API is ours too): where its
 * files are served from, for audio links in replies; and what Studio kept of the person's changes for the agent.
 */
import React from 'react';

/** how long a read may take before it is given up */
const READ_WAIT_MS = 4000;

/** The current project's file-serving URL, passed down by ChatPane after reading Studio's project API. */
export const ProjectFolderContext = React.createContext<string | null>(null);

/** The project's file-serving URL. */
export async function readStudioProject(projectId: string): Promise<string | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), READ_WAIT_MS);
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { signal: stop.signal });
    if (!res.ok) return null;
    const { folder } = await res.json() as { folder?: string };
    return typeof folder === 'string' ? folder : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the person changed in Studio while the agent worked that its writes would have undone, kept by Studio, as a
 * block for the next message to the agent of `conversation` (empty when nothing), and `said`, to call once the agent
 * has the message (its turn started): only then does Studio count it told. Studio gives it once to each agent: to its
 * `openfilm` commands or here, whichever asks first.
 */
export async function keptNote(projectId: string, conversation: string): Promise<{ text: string; said: () => void }> {
  const none = { text: '', said: () => {} };
  try {
    const agent = encodeURIComponent(`app:${conversation}`);
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/kept?agent=${agent}`, { signal: AbortSignal.timeout(READ_WAIT_MS) });
    if (!res.ok) return none;
    const { id, line } = await res.json() as { id?: string; line?: string | null };
    if (!line || !id) return none;
    const said = () => {
      void fetch('/api/kept/said', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {});
    };
    return { text: `\n\n<studio_note>${line}</studio_note>`, said };
  } catch {
    return none;
  }
}
