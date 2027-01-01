/** How a thing of one's own stands in the Community (in review, published, sent back), in a word; nothing for one that was never given. */
import * as React from 'react';
import { useT } from '@/i18n';
import { worksApi, type Work } from '@/lib/community-share';
import { sharedNameOf, useOwnPacks } from '@/lib/own-packs';
import { packName } from '@/lib/subject-share';
import { isKeptLook } from './kept-look';
import { materialOf, type Thing } from './things';
import { namesOf, profilesSeen, useOwnProfileSeen } from '@/lib/community-profiles';
import { localAssetKey, workType } from '../library/my-works';

let works: readonly Work[] = [];
let readAt = 0;
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();
/** Asked again (one was just given, or taken back). */
export function worksAgain(): Promise<void> {
  reading ??= worksApi.mine().then((read) => { works = read.works.filter(w => w.kind === 'media' || workType(w) === 'subject'); }, () => { /* signed out, or no line: as if none were there */ })
    .finally(() => { readAt = Date.now(); reading = null; for (const fn of listeners) fn(); });
  return reading;
}
const OLD_MS = 120_000;

/** A look kept from a film has no file: it goes by its own id. */
export const keptLookName = (id: string): string => `look-${id.split('/').at(-1)!.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30)}`;
/** The name it was given to the Community under; none: it never was, as far as is known here. */
export const givenAs = (thing: Thing): string | undefined => (thing.kind === 'role' && !thing.role.ready ? packName(thing.role.id) : thing.kind === 'brand' && !thing.brand.ready ? packName(thing.brand.id) : thing.kind === 'file' ? sharedNameOf(thing.file.path) : thing.kind === 'item' && isKeptLook(thing) ? keptLookName(thing.item.id) : undefined);

/** The names of all one has given, so that something new does not become the next version of another. */
export const givenNames = (): ReadonlySet<string> => {
  const owners = namesOf(profilesSeen.own()?.profile);
  return new Set(works.map(({ key, by }) => localAssetKey(key, owners, by).split('/').at(-1)!));
};

export function useStanding(thing: Thing): { work: Work; word: string } | null {
  const t = useT();
  /* its name is known with the packs */
  useOwnPacks();
  const name = givenAs(thing);
  const all = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => works, () => works);
  React.useEffect(() => { if (name && Date.now() - readAt > OLD_MS) void worksAgain(); }, [name]);
  const profile = useOwnProfileSeen()?.profile;
  const subject = thing.kind === 'role' || thing.kind === 'brand';
  const category = subject ? 'packs' : materialOf(thing);
  const work = React.useMemo(() => {
    if (!name || !category) return;
    const owners = namesOf(profile);
    return all.find(row => (workType(row) === 'subject') === subject && localAssetKey(row.key, owners, row.by) === category + '/' + name);
  }, [all, category, name, profile, subject]);
  return work ? { work, word: t(`homeTools.made_${work.state === 'listed' && work.pending ? `next_${work.pending}` : work.state}`) } : null;
}
export function Standing({ thing, className }: { thing: Thing; className?: string }) {
  const standing = useStanding(thing);
  return standing ? <small className={className} data-standing={standing.work.state}>{standing.word}</small> : null;
}
