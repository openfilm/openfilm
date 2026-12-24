import type { Role, RoleKind } from '@/lib/library-roles';
import { cell } from './cell';

/** Photos in hand as it opens, picked in it already: `files` of the computer, `own` of one's library (`saved/…`). */
interface Photos { files?: readonly File[]; own?: readonly string[] }
/** The small window a new person, thing or place is made in (RoleNew.tsx); null: closed. `to`: more photos of one that is kept. */
export const newRoleCell = cell<(Photos & { kind: RoleKind; to?: Role }) | null>(null);
export const newRole = (kind: RoleKind, photos: Photos = {}): void => newRoleCell.set({ kind, ...(photos.files?.length || photos.own?.length ? photos : {}) });
export const morePhotosOf = (role: Role, photos: Photos = {}): void => newRoleCell.set({ kind: role.kind, to: role, ...(photos.files?.length || photos.own?.length ? photos : {}) });
