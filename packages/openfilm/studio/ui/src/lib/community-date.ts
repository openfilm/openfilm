/** The local calendar date of a film or post, including the year even for recent work. */
export function publicationDay(at: string | undefined, language: string): string | null {
  const when = at ? new Date(at) : null;
  if (!when || Number.isNaN(when.getTime())) return null;
  return when.toLocaleDateString(language, { year: 'numeric', month: 'short', day: 'numeric' });
}
