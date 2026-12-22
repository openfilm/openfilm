/** Only recognize the service's fixed diagnostic. Keep free-form reviewer notes verbatim.
 * The path is from the submitted project, never a local path to open or resolve. */
export function reviewNote(note: string | null | undefined, t: (key: string) => string) {
  const match = /^Project verification failed at (.+)\. Check the source files and publish again\.$/.exec(note?.trim() ?? '');
  const file = match?.[1]?.split(/[\\/]/).pop()?.trim();
  if (!file || file === '.' || file === '..') return { summary: note || t('works.changesNone'), original: null };
  return { summary: t('works.checkSource').replace('{file}', () => file), original: note };
}
