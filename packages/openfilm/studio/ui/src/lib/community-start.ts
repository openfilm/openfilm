/**
 * A Community page made for someone the moment they need one (signed in through the sign-in window, about to like,
 * comment or publish): an @name of OpenFilm's picking (`user-…`, nothing of the person in it: not their email, not
 * their name; theirs to change on their page), their account's name shown, their account's picture. As the profile
 * and the creator studio make one (library/PluginsPane useOwnProfile).
 */
import { shareApi } from './community-share';
import { profilesSeen, refreshOwnProfile } from './community-profiles';
import { SourceError } from './project-sources';

export const randomHandle = (): string => `user-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;

/* the account's picture, when it is the sign-in's own (Clerk's): the Community takes that one */
const accountPicture = (url: string | null | undefined): string | undefined => (url && /^https:\/\/img\.clerk\.com\//.test(url) ? url : undefined);

/** Makes the signed-in account's Community page under a name of OpenFilm's picking; true once made, false when none could be had. */
export async function makeOwnProfile({ displayName, avatar }: { displayName?: string | null | undefined; avatar?: string | null | undefined } = {}): Promise<boolean> {
  const picture = accountPicture(avatar);
  for (const name of Array.from({ length: 4 }, randomHandle)) {
    for (const given of picture ? [picture, undefined] : [undefined]) {
      try {
        await shareApi.saveProfile({ name, displayName: displayName?.trim() || name, ...(given ? { avatar: given } : {}) });
        return true;
      } catch (e) {
        if (e instanceof SourceError && e.code === 'name_taken') break;
      }
    }
  }
  return false;
}

/**
 * Their Community page there, made if they have none (`account`: the OpenFilm account's name and picture, as its
 * website shows them): true once there is one; false when the Community does not see them signed in or none could be made.
 */
export async function ensureOwnProfile(account?: { name: string | null; avatar: string | null } | undefined): Promise<boolean> {
  await refreshOwnProfile({ force: true });
  const seen = profilesSeen.own();
  if (seen?.profile) return true;
  if (!seen?.signedIn) return false;
  if (!(await makeOwnProfile({ displayName: account?.name, avatar: account?.avatar }))) return false;
  await refreshOwnProfile({ force: true });
  return Boolean(profilesSeen.own()?.profile);
}
