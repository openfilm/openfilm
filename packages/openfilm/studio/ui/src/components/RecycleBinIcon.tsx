/**
 * The recycle bin as a place to go: a bin with what is in it coming back out, as "restore from trash" is drawn
 * (Material's restore_from_trash, Font Awesome's trash-arrow-up). A bin alone read as Delete (a user, 2026-12-02), and
 * the recycling arrows alone did not say a bin either (River, 2026-12-02).
 */
import { createLucideIcon } from 'lucide-react';

export const RecycleBinIcon = createLucideIcon('recycle-bin', [
  ['path', { d: 'M3 6h18', key: 'lid' }],
  ['path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', key: 'handle' }],
  ['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', key: 'bin' }],
  ['path', { d: 'M12 18v-7', key: 'stem' }],
  ['path', { d: 'm9 14 3-3 3 3', key: 'head' }],
]);
