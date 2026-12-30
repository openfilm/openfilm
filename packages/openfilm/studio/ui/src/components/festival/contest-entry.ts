import type { Entry, Work } from './festival-client';

// A contribution's work id is its slot on the server. Changing it would update another
// entry, even when the user is editing a returned submission.
export function contributionWorks(works: Work[], entries: Entry[], editing: Entry | null) {
  if (editing) return works.filter(item => item.id === editing.work);
  const used = new Set(entries.map(item => item.work));
  return works.filter(item => !used.has(item.id));
}

export function initialDraft(event: string, entry: Entry | null) {
  const work = entry?.work ?? '';
  const https = work.startsWith('https://');
  return {
    private: event !== 'contribute' && event !== 'promo' && (!entry || https),
    link: entry?.link ?? '', proof: entry?.proof ?? '',
    url: https ? work : '', choice: https ? '' : work,
    title: entry?.title ?? '', author: entry?.author ?? '', description: entry?.description ?? '',
  };
}

type Draft = ReturnType<typeof initialDraft>;

// Switching to Community publishing unmounts the festival. Never write private
// screening URLs or personal credits to disk, and always ask for consent anew.
const drafts = new Map<string, Draft>();
export function clearDrafts() { drafts.clear(); }

export function entryDraft(owner: string, event: string, entry: Entry | null) {
  const key = JSON.stringify([owner, event, entry?.id]);
  return {
    read: () => drafts.get(key) ?? initialDraft(event, entry),
    save: (draft: Draft) => { drafts.set(key, draft); },
    discard: () => { drafts.delete(key); },
  };
}

export function pickWork(draft: Draft, choice: string, works: Work[]) {
  const previous = works.find(item => item.id === draft.choice)?.title;
  const title = draft.title && draft.title !== previous
    ? draft.title : works.find(item => item.id === choice)?.title ?? '';
  return { choice, title };
}
