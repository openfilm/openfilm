// @ts-check
/**
 * The files by which a folder tells a coding agent what to do or what to run: its instructions (AGENTS.md, CLAUDE.md),
 * and its settings, whose hooks and MCP servers are programs started as soon as the agent opens the folder. An agent
 * in OpenFilm works with full access, so a film that came from somebody else brings none of them: they are left out as
 * it is fetched (fetch-repo.mjs, fetch-hosted.mjs), as its `.git` is. The person's own projects keep theirs.
 */
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

/* folders of an agent's own, and of the editors that start programs from one */
const FOLDERS = new Set(['.agent', '.agents', '.atomcode', '.claude', '.claude-plugin', '.codebuddy', '.codex', '.codex-plugin', '.copilot', '.cursor', '.devin', '.gemini',
  '.github', '.grok', '.hermes', '.kimi', '.kiro', '.mimo', '.minimax', '.opencode', '.pi', '.qoder', '.qwen', '.vscode', '.windsurf', '.zcode', '.zed']);
const FILES = /^(?:\.mcp\.json|\.hooks\.json|\.(?:cursor|windsurf|cline)rules|opencode\.jsonc?|(?:agents|\.?atomcode|claude|codebuddy|gemini|qwen|kimi)(?:\.[\w-]+)?\.md)$/;

/** Whether `path` (in a film's folder, with slashes) is one of them or in a folder of theirs, at any depth, whatever its case. */
export function steersAgents(/** @type {string} */ path) {
  const parts = path.normalize('NFC').toLowerCase().split('/');
  return parts.some((part) => FOLDERS.has(part)) || FILES.test(parts[parts.length - 1]);
}

/** Take them out of `folder`, one fetched whole (git's). A link is never followed. @param {string} folder */
export async function dropAgentFiles(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const at = join(folder, entry.name);
    if (steersAgents(entry.name)) await rm(at, { recursive: true, force: true });
    else if (entry.isDirectory()) await dropAgentFiles(at);
  }
}
