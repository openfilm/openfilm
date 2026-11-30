import { ApiError } from '@/api';

/**
 * Why a project was not renamed, said so the person can act on it: an agent or an export at work in it, Windows still
 * holding its folder (a program has it or one of its files open), the name taken. Every place that renames a project
 * says the same: the sidebar once said only "Couldn't rename", whatever stood in the way (2026-11-30, a Windows report).
 */
export function renameProjectError(e: unknown, name: string, t: (path: string) => string): string {
  const code = e instanceof ApiError ? e.body.code : undefined;
  if (code === 'agent-running') return t('projects.agentRunningRename');
  if (code === 'export-running') return t('projects.exportRunningRename');
  if (code === 'folder-busy') return t('projects.folderBusyRename');
  if (e instanceof ApiError && e.status === 409) return t('projects.renameTaken').replace('{name}', name.trim());
  return t('project.renameFailed');
}
