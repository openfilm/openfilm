/** The question where to: which folder one wants to go to, or which these files are to go into (FolderJump asks it). */
import type { OwnFile } from '@/lib/library-wall';
import { cell } from './cell';

export const jumpCell = cell<{ files?: readonly OwnFile[] } | null>(null);
