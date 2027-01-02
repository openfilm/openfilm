/**
 * The names and search words of what is shared with the Community (lib/community-share): what the person typed, made
 * into what the Community's library takes. Kept apart from the calls so that it runs anywhere.
 */

/** A name for an item from its title: its Latin letters and digits as a slug; '' when it has none (the server's slugOf). */
export function slugOf(words: string): string {
  return words.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
}

/**
 * Names for the items of one share, each its own: from its title where that has Latin letters or digits, else its
 * kind with a mark of the moment (`video-m3k9x2a`), so two things shared on two days never get one name and one
 * never takes the other's place as its next version. `stamp`: the moment, for the tests.
 */
export function namesFor(items: { title: string; media: string | null }[], stamp = Date.now().toString(36)): string[] {
  const taken = new Set<string>();
  return items.map((item, i) => {
    /* a pack's name is at most 30 (the Community's rule for packs), cut where a word ends; an item's as it always was
       (its name is what makes its next version its own, so it never changes) */
    const full = slugOf(item.title);
    const cut = item.media !== 'pack' || full.length <= 30 ? full : full[30] === '-' ? full.slice(0, 30) : full.slice(0, 30).replace(/-[^-]*$/, '') || full.slice(0, 30);
    const base = cut.replace(/-+$/, '') || `${item.media ?? 'media'}-${stamp}${i ? i.toString(36) : ''}`;
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base.slice(0, 36)}-${n}`;
    taken.add(name);
    return name;
  });
}

/* the service's limit for a shared thing's name */
const NAME_MAX = 40;

/**
 * Names for the items of a pack. A shared item's name must survive renaming (`shared`): all such are reserved before any
 * addition is named. `own`: new names carry the pack's mark. A name is one thing in the whole account, so the `01` of two
 * file packs was one picture: the later pack took it from the earlier, and deleting one took the other with it.
 */
export function itemNames(items: { title: string; media: string | null; shared?: string }[], mark: string, own: boolean): string[] {
  const end = own ? `-${mark}` : '', room = NAME_MAX - end.length;
  const names = namesFor(items, mark);
  const taken = new Set(items.flatMap((it) => (it.shared ? [it.shared] : [])));
  return items.map((it, i) => {
    if (it.shared) return it.shared;
    const base = names[i]!.replace(/-+/g, '-').slice(0, room).replace(/-+$/, '');
    let name = base + end;
    for (let n = 2; taken.has(name); n += 1) name = `${base.slice(0, room - 4).replace(/-+$/, '')}-${n}${end}`;
    taken.add(name);
    return name;
  });
}

/** Search words as typed, split at commas (either kind) and trimmed; at most eight. */
export const wordsOf = (typed: string) => [...new Set(typed.split(/[,，、]/).map((w) => w.trim()).filter(Boolean))].slice(0, 8);
