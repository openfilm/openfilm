import { SourceError } from './project-sources';

/**
 * Why a plugin or skill of the Community was not installed, updated or moved to the one that takes its place, in the
 * person's language when Studio said which by its code (skill-catalog.mjs installSkill), else in Studio's words. A 0.5.4
 * report showed "没能安装：This skill could not be refreshed. Try Discover again before installing it." (2026-12-08).
 */
export function installError(e: unknown, t: (path: string) => string): string {
  const code = e instanceof SourceError ? e.code : null;
  const needs = e instanceof SourceError && typeof e.detail.needsOpenFilm === 'string' ? e.detail.needsOpenFilm : null;
  const why = code === 'not-fetched' ? t('gallery.notFetched')
    : code === 'not-listed' ? t('gallery.notListed')
    : code === 'needs-openfilm' && needs ? t('gallery.verNeeds').replace('{version}', needs)
    : e instanceof Error ? e.message : String(e);
  return t('gallery.installFailed').replace('{why}', why);
}
