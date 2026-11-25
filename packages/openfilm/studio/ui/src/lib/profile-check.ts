/**
 * A profile's words checked as the Community checks them (cloud: communityProfileRequestSchema), before they are sent:
 * each word its own rule, said on that word. The @name has the @name's rule; the display name only its length.
 */
export type ProfileField = 'name' | 'displayName' | 'headline' | 'pronouns' | 'location' | 'bio' | 'links' | 'banner' | 'avatar';

/** The Community's own limits (cloud: COMMUNITY_LINKS_MAX and the profile schema). `headline` holds the organisation
    (机构, ProfileSettings): the Community's 60-character line, once a signature. */
export const PROFILE_LIMITS = { displayName: 60, headline: 60, pronouns: 24, location: 40, bio: 160, links: 10 } as const;
/** A name in the Community: 3 to 30 lowercase letters and digits, words joined by single underscores, a letter at least. */
export const PROFILE_NAME = /^(?=.{3,30}$)(?=[a-z0-9_]*[a-z])[a-z0-9]+(?:_[a-z0-9]+)*$/;
/** A link the Community keeps: https, at most 200 characters after it, none of the characters a page could break on. */
export const PROFILE_LINK = /^https:\/\/[^\s<>"']{3,200}$/;

const length = (text: string) => [...text.trim()].length;

/** What is wrong with a profile's words, each word by its name (none: it may be saved). */
export function profileProblems(w: { name: string; displayName: string; headline: string; pronouns: string; location: string; bio: string }, links: readonly string[]): Partial<Record<ProfileField, true>> {
  const out: Partial<Record<ProfileField, true>> = {};
  if (!PROFILE_NAME.test(w.name)) out.name = true;
  for (const key of ['displayName', 'headline', 'pronouns', 'location', 'bio'] as const) if (length(w[key]) > PROFILE_LIMITS[key]) out[key] = true;
  if (links.length > PROFILE_LIMITS.links || links.some((l) => !PROFILE_LINK.test(l))) out.links = true;
  return out;
}

/** The word a refusal of the Community names (`invalid_<field>`), if it names one. */
export function refusedField(code: string | null | undefined): ProfileField | null {
  const field = code?.startsWith('invalid_') ? code.slice('invalid_'.length) : '';
  return (['name', 'displayName', 'headline', 'pronouns', 'location', 'bio', 'links', 'banner', 'avatar'] as const).find((f) => f === field) ?? null;
}
