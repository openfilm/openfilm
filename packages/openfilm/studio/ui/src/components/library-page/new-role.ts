import type { PictureSays, Role, SubjectType } from '@/lib/library-roles';
import { subjectType } from '@/lib/library-roles';
import { withAccount } from '@/lib/sign-in-gate';
import { cell } from './cell';
import type { ThingOf } from './things';

/** Photos in hand as it opens, picked in it already: `files` of the computer, `own` of one's library (`saved/…`). */
interface Photos { files?: readonly File[]; own?: readonly string[] }
/** The small window a new person, thing or place is made in (RoleNew.tsx); null: closed. `to`: more photos of one that is kept, and what they show (`says`). */
export const newRoleCell = cell<(Photos & { kind: SubjectType; to?: Role; says?: PictureSays; /** described, and not of photos */ words?: boolean }) | null>(null);
export const newRole = (kind: SubjectType, photos: Photos = {}): void => newRoleCell.set({ kind, ...(photos.files?.length || photos.own?.length ? photos : {}) });
/** One described in words, and drawn. */
export const describeRole = (kind: SubjectType): void => newRoleCell.set({ kind, words: true });
/** What the words alone cannot give: a style is what one likes, and what is anything else is not known. */
export const canDescribe = (type: SubjectType): boolean => type !== 'style' && type !== 'other';
export const morePhotosOf = (role: Role, photos: Photos = {}, says: PictureSays = {}): void => newRoleCell.set({ kind: subjectType(role), to: role, says, ...(photos.files?.length || photos.own?.length ? photos : {}) });

/** What of one's own can be given to the Community in one's own name: not a ready-made one that was only added. */
export type Given = ThingOf<'role'> | ThingOf<'brand'>;
export const canGiveSubject = (thing: Given): boolean => (thing.kind === 'role' ? !thing.role.ready && !thing.role.of : !thing.brand.ready && !thing.brand.of);
/** The window one is given to the Community in (SubjectPublish.tsx): this one, or one still to be picked of a kind (`''`: of any). */
export const subjectPublishCell = cell<{ type: SubjectType | 'brand' | ''; thing?: Given } | null>(null);
export const publishSubject = (type: SubjectType | 'brand' | '', thing?: Given): void => withAccount('publish', () => subjectPublishCell.set({ type, ...(thing ? { thing } : {}) }));
