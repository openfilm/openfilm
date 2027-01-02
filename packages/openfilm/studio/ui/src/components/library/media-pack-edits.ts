import type { PackDraft } from './PackPublishPage';
import type { Work } from '@/lib/community-share';

/** A title is editable and two local folders can share it. Remember the actual source of the
 * latest submitted version on this computer. Permission is always confirmed anew. */
interface PackEdit {
  submission: string;
  paths: string[];
  fields: PackDraft;
}

const keyOf = (work: string) => 'openfilm.pack-edit:' + work;

/** Keep revisions separate from new submissions, even if both start from the same files. */
export function packDraftScope(account: string | null, sub: string, paths: string[]) {
  return 'media-pack:' + JSON.stringify([account, sub, paths]);
}

export function packDraftSource(scope: string, account: string | null) {
  if (!account || !scope.startsWith('media-pack:')) return null;
  try {
    const [owner, sub, paths] = JSON.parse(scope.slice('media-pack:'.length)) as [unknown, unknown, unknown];
    if (owner !== account || typeof sub !== 'string' || (sub !== 'media' && !sub.startsWith('packs/'))) return null;
    if (!Array.isArray(paths) || !paths.length || !paths.every(p => typeof p === 'string' && p.startsWith('saved/'))) return null;
    return { sub, paths: paths as string[] };
  } catch { return null; }
}

export function keepPackEdit(work: string, edit: PackEdit) {
  try { localStorage.setItem(keyOf(work), JSON.stringify(edit)); } catch { /* local storage unavailable */ }
}

export function forgetPackEdit(work: string) {
  try { localStorage.removeItem(keyOf(work)); } catch { /* local storage unavailable */ }
}

export function packEdit(work: string): PackEdit | null {
  if (!work.startsWith('packs/')) return null;
  try {
    const edit = JSON.parse(localStorage.getItem(keyOf(work)) ?? 'null') as PackEdit | null;
    if (!edit?.fields?.revision || !edit.paths?.length || !edit.paths.every(path => path.startsWith('saved/'))) return null;
    return edit;
  } catch { return null; }
}

export function editOf(work: Work) {
  const edit = packEdit(work.key);
  return edit?.submission === work.latest ? edit : null;
}
