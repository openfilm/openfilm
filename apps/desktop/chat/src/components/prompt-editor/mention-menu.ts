/**
 * The `@` and `/` menus: when typing counts as one, which items show, and in what order. `@` points at things (this
 * moment, the project's files), `/` names a skill: each provider says which character opens it.
 *
 * Pure logic; the Lexical half is in MentionMenuPlugin. Kept apart so these rules can be
 * tested on plain strings: an email address opening the menu, or the best match ranked
 * eighth, raises no error.
 */
import type { PromptReference, PromptReferenceKind } from './prompt-text';

/**
 * One menu item.
 *
 * It does not know whether it stands for a moment, a file or a skill; the provider does.
 * Here it is only an icon, a label, what typing finds it, and the reference it yields.
 */
export interface MentionItem {
  /** Unique in the menu. The id of the reference it will become is simplest. */
  id: string;
  /** The kind of reference it yields; the menu draws the same icon as the pill. */
  kind: PromptReferenceKind;
  icon?: 'folder' | 'audio' | 'image';
  label: string;
  /** Its own picture, in the icon's place: a role's face. */
  image?: string;
  /** The small text after the label: a file size, a timecode. */
  detail?: string;
  /** Other words that find it besides the label: English aliases, the full path. */
  keywords?: string[];
  /** Not usable now; with no film yet, there is no current time. */
  disabled?: boolean;
  /** Why it is not usable; a gray item without a reason looks broken. */
  disabledHint?: string;
  /** The detail is a description (a skill's): the label keeps its width, the detail is cut. */
  describes?: boolean;
  /** A short word after the label: where it comes from (this project's, the agent's own). */
  badge?: string;
  /** Something to do rather than to name (Manage skills): picked, the typed `/…` goes and `select` does it. */
  action?: boolean;
  /**
   * Picks it: records what it needs and returns how it appears in the sentence, possibly
   * several references (the current selection is every selected thing). Null or empty
   * means it failed (too many references, or the thing is gone).
   */
  select: () => PromptReference | PromptReference[] | null;
}

/**
 * A group of things `@` can pick.
 *
 * The menu only knows groups, not moments or files. Something new to mention is a new
 * provider in the array.
 */
export interface MentionProvider {
  /** The group's id, used as the render key; unique within one menu. */
  id: string;
  /** The group title, already localized; this layer has no i18n. */
  groupLabel: string;
  /** The most rows it shows (MENTION_MENU_LIMIT); Infinity for a group a person scrolls through whole. */
  limit?: number;
  /** Show only a few suggestions until someone types, without limiting the searchable set. */
  emptyLimit?: number;
  /** The character typed to open it: `@` (the default) or `/`. */
  trigger?: MentionTriggerChar;
  items: MentionItem[];
  /** What the menu says at its top in place of the group's title, while the query is empty: that typing finds one. */
  search?: string;
  /** Its rows are a name over a line about it (a skill's): the name and its badge, then the detail under them. */
  detailed?: boolean;
  /** A last row of the group, after what matches, shown while something matches: a thing to do (Manage skills). */
  footer?: { id: string; label: string; run: () => void };
}

export type MentionTriggerChar = '@' | '/';

/** One menu row: the item, its group, and whether the group title goes above it. */
export interface MentionEntry {
  item: MentionItem;
  providerId: string;
  groupLabel: string;
  firstOfGroup: boolean;
  /** The group's rows are a name over a line (MentionProvider `detailed`). */
  detailed?: boolean;
  /** The group's last row, a thing to do (MentionProvider `footer`): drawn at the menu's foot. */
  footer?: boolean;
}

/** The longest query after `@`; anything longer is an ordinary @ in the text. */
const MAX_QUERY_CHARS = 32;

/* ASCII characters of an email local part: after one of them, `@` does not open the
   menu, so typing a@b.com is not taken as a mention.
   Deliberately looser than "`@` must follow whitespace or line start": Chinese and
   Japanese text has no spaces, so `@` must work right after a word there. */
const EMAIL_LOCAL_CHAR = /[A-Za-z0-9._%+-]/;

export interface MentionTrigger {
  /** Which character opened it. */
  char: MentionTriggerChar;
  /** The index of `@` in the text; the popup anchors there and replacement starts there. */
  leadOffset: number;
  /** What has been typed after `@`, used to filter. */
  query: string;
  /** The text replaced on pick, including `@`. */
  replaceableString: string;
}

/**
 * Whether the text before the caret ends in an `@` (or `/`) being typed: of the two, the one nearer the caret.
 *
 * Only the last one counts: earlier ones are already pills or ordinary characters.
 */
export function matchMentionTrigger(textBeforeCursor: string, chars: readonly MentionTriggerChar[] = ['@']): MentionTrigger | null {
  const found = chars
    .map((char) => ({ char, at: textBeforeCursor.lastIndexOf(char) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => b.at - a.at)[0];
  if (!found) return null;
  const { char, at } = found;
  const before = at > 0 ? textBeforeCursor[at - 1]! : '';
  if (char === '@' && EMAIL_LOCAL_CHAR.test(before)) return null;
  // Keep /skill at a word boundary. After a path component, require the explicit "/ " delimiter.
  const tail = textBeforeCursor.slice(at + 1);
  const spaced = char === '/' && tail.startsWith(' ');
  if (char === '/' && tail && !spaced && before && !/\s/.test(before)) return null;
  const query = spaced ? tail.slice(1) : tail;
  /* Whitespace ends the mention: file names can have spaces, but what follows a space is
     usually the next word, and a lingering menu would cover it. */
  if (query.length > MAX_QUERY_CHARS || /\s/.test(query)) return null;
  return { char, leadOffset: at, query, replaceableString: textBeforeCursor.slice(at) };
}

/* Ranking: prefix < word start < substring < subsequence (other characters in between).
   Within a tier, an earlier match ranks higher: "video" at position 3 of my-video.mp4
   beats position 20 of a-really-long-name-video.mp4.
   Both are packed into one number: tier × TIER_STEP + match position. */
const TIER_STEP = 1000;
const TIER_PREFIX = 0;
const TIER_WORD = 1;
const TIER_SUBSTRING = 2;
const TIER_SUBSEQUENCE = 3;

/** Characters that separate words in file names: `-`, `_`, `.` and path separators start a word. */
const WORD_BOUNDARY = /[\s._\-/\\]/;

/**
 * How well the text matches the query; lower is better, null is no match.
 *
 * The last tier is a subsequence (`bgm` matches `background-music.mp3`): file names are
 * long and hard to remember, so a few remembered letters should be enough.
 */
export function scoreMentionText(text: string, query: string): number | null {
  if (!query) return TIER_PREFIX * TIER_STEP;
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  if (haystack.startsWith(needle)) return TIER_PREFIX * TIER_STEP;
  const index = haystack.indexOf(needle);
  if (index >= 0) {
    const tier = WORD_BOUNDARY.test(haystack[index - 1] ?? '') ? TIER_WORD : TIER_SUBSTRING;
    return tier * TIER_STEP + Math.min(index, TIER_STEP - 1);
  }
  const start = subsequenceStart(haystack, needle);
  return start == null ? null : TIER_SUBSEQUENCE * TIER_STEP + Math.min(start, TIER_STEP - 1);
}

/** Matches if every character of the query appears in order; returns where the first one is. */
function subsequenceStart(haystack: string, needle: string): number | null {
  let start: number | null = null;
  let cursor = 0;
  for (const char of needle) {
    const found = haystack.indexOf(char, cursor);
    if (found < 0) return null;
    if (start == null) start = found;
    cursor = found + 1;
  }
  return start;
}

/** Tries the label and every keyword and keeps the best score. */
export function scoreMentionItem(item: MentionItem, query: string): number | null {
  if (!query) return 0;
  let best: number | null = null;
  for (const text of [item.label, ...(item.keywords ?? [])]) {
    const score = scoreMentionText(text, query);
    if (score === 0) return 0;
    if (score != null && (best == null || score < best)) best = score;
  }
  return best;
}

/** The most rows a group shows unless it says; with hundreds of files, typing a little more beats scrolling. */
export const MENTION_MENU_LIMIT = 20;

/**
 * Flattens the providers into the menu's rows.
 *
 * Groups stay together, each one kind of thing. Each
 * group is cut on its own, so a long one (files) never pushes a later one out of the menu.
 */
export function buildMentionMenu(providers: MentionProvider[], query: string, char: MentionTriggerChar = '@'): MentionEntry[] {
  const groups: Array<{ rank: number; entries: MentionEntry[] }> = [];
  for (const provider of providers.filter((p) => (p.trigger ?? '@') === char)) {
    const limit = (!query ? provider.emptyLimit : undefined) ?? provider.limit ?? MENTION_MENU_LIMIT;
    if (!limit) continue;
    const entries: MentionEntry[] = [];
    const rows = provider.items
      .map((item, order) => ({ item, order, score: scoreMentionItem(item, query) }))
      .filter((row): row is { item: MentionItem; order: number; score: number } => row.score != null)
      .sort((a, b) => {
        /* Disabled items sink to the bottom of their group: they must not push down a
           usable item or be picked by Enter. */
        if (!!a.item.disabled !== !!b.item.disabled) return a.item.disabled ? 1 : -1;
        if (a.score !== b.score) return a.score - b.score;
        // Ties keep the provider's order (files come newest first).
        return a.order - b.order;
      })
      .slice(0, limit);
    if (!rows.length) continue;
    rows.forEach((row, index) => {
      entries.push({
        item: row.item,
        providerId: provider.id,
        groupLabel: provider.groupLabel,
        firstOfGroup: index === 0,
        ...(provider.detailed ? { detailed: true } : {}),
      });
    });
    /* its action, after what matched; with nothing matched, no menu (an open one takes the arrow keys) */
    const { footer } = provider;
    if (footer) {
      entries.push({
        item: { id: footer.id, kind: 'skill', label: footer.label, action: true, select: () => { footer.run(); return null; } },
        providerId: provider.id, groupLabel: provider.groupLabel, firstOfGroup: false, footer: true,
      });
    }
    // At @, a matching name wins over a parent folder, tag or other keyword in another group.
    const first = rows[0]!;
    const rank = first.item.disabled ? Infinity : first.item.label.toLowerCase() === query.toLowerCase() ? -1
      : scoreMentionText(first.item.label, query) ?? TIER_STEP * 4 + first.score;
    groups.push({ rank, entries });
  }
  if (query && char === '@') groups.sort((a, b) => a.rank - b.rank);
  return groups.flatMap(group => group.entries);
}
