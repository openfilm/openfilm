/** How the subjects' cards are shown: how large, and in what order. */
import * as React from 'react';
import { kept } from '@/lib/sidebar-state';

export const CARD = { min: 0.7, max: 1.5 } as const;
export type SubjectOrder = 'new' | 'name';
export interface SubjectView { size: number; order: SubjectOrder }
const store = kept<SubjectView>('openfilm.library.subjects-view', (raw) => {
  try {
    const had = JSON.parse(raw ?? '{}') as Partial<SubjectView>;
    return { size: Math.min(CARD.max, Math.max(CARD.min, Number(had.size) || 1)), order: had.order === 'name' ? 'name' : 'new' };
  } catch { return { size: 1, order: 'new' }; }
}, (view) => JSON.stringify(view));
export const useSubjectView = (): SubjectView => React.useSyncExternalStore(store.subscribe, store.get, store.get);
export const setSubjectView = (change: Partial<SubjectView>): void => store.set({ ...store.get(), ...change });
