/**
 * A Community page made for someone the moment they need one (signed in, about to publish): a name of OpenFilm's
 * picking (`user-…`, theirs to change on their page), their account's name shown, their account's picture. As the
 * profile and the creator studio make one (library/PluginsPane useOwnProfile); here for the article editor.
 */
import { shareApi } from './community-share';
import { SourceError } from './project-sources';

export const randomHandle = (): string => `user-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;

/**
 * Makes the signed-in account's Community page: the name OpenFilm's service suggested first (`name`), else names of its
 * own picking; true once made, false when none could be had.
 */
export async function makeOwnProfile({ name: wanted, displayName, avatar }: { name?: string | undefined; displayName?: string | undefined; avatar?: string | null | undefined } = {}): Promise<boolean> {
  for (const name of [...(wanted && /^[a-z0-9][a-z0-9_-]{2,29}$/.test(wanted) ? [wanted] : []), ...Array.from({ length: 4 }, randomHandle)]) {
    for (const picture of avatar ? [avatar, undefined] : [undefined]) {
      try {
        await shareApi.saveProfile({ name, displayName: displayName || name, ...(picture ? { avatar: picture } : {}) });
        return true;
      } catch (e) {
        if (e instanceof SourceError && e.code === 'name_taken') break;
      }
    }
  }
  return false;
}
