/**
 * The names someone goes by in the Community. A rename leaves what they shared under the name they had then (its
 * address, likes and comments hold it), and their page tells those names (`formerNames`), so a work is theirs when its
 * owner is any of them (issue 718).
 */
import type { CommunityProfile } from './community-share.ts';

/** Every name someone goes by, lowercase: the one they have now, then those they had before; none for no one. */
export function namesOf(profile: Pick<CommunityProfile, 'name' | 'formerNames'> | null | undefined): ReadonlySet<string> {
  return new Set(profile ? [profile.name, ...(profile.formerNames ?? [])].map((n) => n.toLowerCase()) : []);
}
