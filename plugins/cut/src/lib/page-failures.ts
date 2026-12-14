/**
 * The film's pages that could not be drawn: Studio's probe of them failed (`media?what=probe` answered 422: the page's
 * `film.ready` rejected, an image it loads not there), so their length is not known and the picture fails at them.
 * Their clips stay on the timeline, marked, with the reason a person can act on: the files the page asked for that are
 * not in the project, else what the page said.
 */

/** What the shell knows of a page that failed (studio/ui lib/media-probes PageFailure). */
export type PageFailure = { error: string; missing: readonly string[] };

type Say = (key: string) => string;

/** The file a clip's `src` names, without its fragment or query. */
const fileOf = (src: string) => src.split(/[?#]/)[0] ?? src;

/** Why a page failed, in words for the person: the files it missed when it says them, else its own words. */
export function pageFailureWhy(failure: PageFailure, t: Say): string {
  if (failure.missing.length) return t('plugin.cut.project.pageFilesMissing').replace('{files}', failure.missing.join(', '));
  return failure.error.replace(/^film\.ready failed: /, '');
}

/**
 * The failed pages the film's clips play, by the clip's `src` (as the timeline keys its trouble), each with why.
 * @param blocks the timeline's clips
 */
export function failedPagesOf(blocks: readonly { src?: string }[], failures: ReadonlyMap<string, PageFailure>, t: Say): Map<string, string> {
  const out = new Map<string, string>();
  if (!failures.size) return out;
  for (const block of blocks) {
    if (!block.src || out.has(block.src)) continue;
    const failure = failures.get(fileOf(block.src));
    if (failure) out.set(block.src, pageFailureWhy(failure, t));
  }
  return out;
}

/**
 * The failed page a clip under the playhead plays, on a track that is seen, for the viewer to say: its file's name
 * and why. Null when there is none.
 */
export function failedPageAt(
  tracks: readonly { hidden?: boolean; blocks: readonly { src?: string; off?: boolean; startMs: number; endMs: number }[] }[],
  failed: ReadonlyMap<string, string>,
  timeMs: number,
): { file: string; why: string } | null {
  if (!failed.size) return null;
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const block of track.blocks) {
      if (block.off || !block.src || timeMs < block.startMs || timeMs >= block.endMs) continue;
      const why = failed.get(block.src);
      if (why != null) return { file: fileOf(block.src).split('/').pop() || block.src, why };
    }
  }
  return null;
}
