import type { StudioHost } from '../../../lib/host';
import { sameFile, type Copy, type Draft, type Source, type Target } from './model.ts';

export const textFields = ['title', 'body', 'tags'] as const;
export type TextField = (typeof textFields)[number];

/** Targets that left the editor are history, including those still waiting for confirmation. */
export function changeTarget(draft: Draft, id: string, change: (target: Target) => Target): Draft {
  const target = draft.targets.find((item) => item.account.id === id);
  if (!target || target.status !== 'draft') return draft;
  return { ...draft, targets: draft.targets.map((item) => item === target ? change(target) : item) };
}

/** Empty text is deliberate. Only an explicit reset removes an override. */
export function changeCopy(draft: Draft, id: string | undefined, patch: Partial<Copy>): Draft {
  const changed = <T extends Partial<Copy>>(current: T) => {
    const next = { ...current, ...patch };
    if ('cover' in patch) {
      if (!patch.covers) delete next.covers;
      if (!patch.coverRatio) delete next.coverRatio;
    }
    return next;
  };
  if (id === undefined) return { ...draft, common: changed(draft.common) };
  return changeTarget(draft, id, (target) => ({ ...target, overrides: changed(target.overrides) }));
}

export function followCommon(draft: Draft, id: string, field: keyof Copy): Draft {
  return changeTarget(draft, id, (target) => {
    const overrides = { ...target.overrides };
    delete overrides[field];
    if (field === 'cover') { delete overrides.coverRatio; delete overrides.covers; }
    return { ...target, overrides };
  });
}

/**
 * A desktop export can be outside the project. Only the desktop host gets its path.
 * Check the file before and after sampling. An interrupted or stale set is never sent.
 */
export async function writingFrames(
  source: Source, media: Pick<NonNullable<StudioHost['social']>, 'inspect' | 'frame'>,
  encode: (frame: string) => Promise<string>, signal: AbortSignal,
): Promise<string[] | null> {
  const unchanged = async () => {
    const current = await media.inspect(source.path);
    return !signal.aborted && current && sameFile(source, current);
  };
  if (signal.aborted || !await unchanged()) return null;
  const frames: string[] = [];
  const seconds = source.duration;
  for (const at of seconds < 1 ? [seconds / 2] : [seconds * 0.12, seconds * 0.5, seconds * 0.85]) {
    if (signal.aborted) return null;
    const frame = await media.frame(source.path, at);
    if (!frame || signal.aborted) return null;
    frames.push(await encode(frame));
  }
  return !signal.aborted && await unchanged() ? frames : null;
}

/** Only adopt text, never account choices, time, URLs or permissions from model output. */
export function suggestedText(answer: string): Partial<Pick<Copy, TextField>> {
  const data: unknown = JSON.parse(answer.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Missing suggestion');
  const values: Record<string, unknown> = data as Record<string, unknown>;
  const result: Partial<Pick<Copy, TextField>> = {};
  for (const field of textFields) {
    const value = values[field];
    const text = field === 'tags' && Array.isArray(value)
      ? value.filter((item) => typeof item === 'string').join(' ') : value;
    if (typeof text === 'string' && text.trim()) {
      result[field] = field === 'body' ? text.trim() : text.trim().replace(/[\n\r]+/g, ' ');
    }
  }
  if (!Object.keys(result).length) throw new Error('Missing suggestion');
  return result;
}
