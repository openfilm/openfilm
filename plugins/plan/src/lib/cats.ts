/**
 * The task types (the eight rows of the board, in this order from the top) and the subcategories of each: a key, kept
 * in the file, and the icon shown with its abbreviation on a card. The words themselves are the plugin's i18n
 * (`plugin.plan.cat.<key>`, `plugin.plan.sub.<key>.<sub>`, `plugin.plan.subName.<key>.<sub>`), so a type is renamed
 * in one place. Subcategories never leave their type's colour family: a card shows one by its border's tone, its icon
 * and two characters (type dot subcategory), never by a fill of another hue.
 */
import type { CategoryKey, Status } from './types';
import { CAT_HUE, type Hue } from './palette';

export interface CategoryDef {
  key: CategoryKey;
  hue: Hue;
  /** A lucide-react component's name. */
  icon: string;
}

export interface SubDef {
  key: string;
  /** A lucide-react component's name. */
  icon: string;
}

/** Top to bottom of the board. `grade` has no row of its own when the board is tight: it shares `fx`'s. */
export const CATS: readonly CategoryDef[] = [
  { key: 'plan', hue: CAT_HUE.plan, icon: 'ClipboardList' },
  { key: 'shoot', hue: CAT_HUE.shoot, icon: 'Clapperboard' },
  { key: 'edit', hue: CAT_HUE.edit, icon: 'Scissors' },
  { key: 'fx', hue: CAT_HUE.fx, icon: 'WandSparkles' },
  { key: 'grade', hue: CAT_HUE.grade, icon: 'SlidersHorizontal' },
  { key: 'sound', hue: CAT_HUE.sound, icon: 'Music' },
  { key: 'sub', hue: CAT_HUE.sub, icon: 'Captions' },
  { key: 'deliver', hue: CAT_HUE.deliver, icon: 'Send' },
];

export const CAT_KEYS: readonly CategoryKey[] = CATS.map((c) => c.key);
export const isCategory = (key: string): key is CategoryKey => CAT_KEYS.includes(key as CategoryKey);

export const SUBS: Record<CategoryKey, readonly SubDef[]> = {
  plan: [
    { key: 'write', icon: 'SquarePen' },
    { key: 'board', icon: 'ClipboardList' },
    { key: 'research', icon: 'Search' },
    { key: 'brief', icon: 'BookOpen' },
  ],
  shoot: [
    { key: 'shoot', icon: 'Clapperboard' },
    { key: 'collect', icon: 'Globe' },
    { key: 'sort', icon: 'Layers' },
  ],
  edit: [
    { key: 'rough', icon: 'Scissors' },
    { key: 'fine', icon: 'Scissors' },
    { key: 'broll', icon: 'Film' },
  ],
  fx: [
    { key: 'motion', icon: 'WandSparkles' },
    { key: 'sticker', icon: 'Sparkles' },
    { key: 'comp', icon: 'Combine' },
  ],
  grade: [
    { key: 'grade', icon: 'SlidersHorizontal' },
    { key: 'look', icon: 'Palette' },
  ],
  sound: [
    { key: 'voice', icon: 'Mic' },
    { key: 'music', icon: 'Music' },
    { key: 'mix', icon: 'AudioLines' },
  ],
  sub: [
    { key: 'zh', icon: 'Captions' },
    { key: 'en', icon: 'Captions' },
    { key: 'soft', icon: 'Type' },
  ],
  deliver: [
    { key: 'review', icon: 'Eye' },
    { key: 'export', icon: 'Download' },
    { key: 'publish', icon: 'Send' },
  ],
};

/** A subcategory by key, or the type's first when the key is unknown. */
export const subOf = (cat: CategoryKey, key: string | undefined): SubDef =>
  SUBS[cat].find((s) => s.key === key) ?? SUBS[cat][0]!;

/** The icon of a state, drawn beside its word on a card: all three (border, icon, word) say the state at once. */
export const STATUS_ICON: Record<Status, string> = {
  todo: 'Circle',
  doing: 'LoaderCircle',
  done: 'Check',
  stuck: 'TriangleAlert',
  review: 'Eye',
};

export const STATUSES: readonly Status[] = ['todo', 'doing', 'done', 'stuck', 'review'];

/** The default stage bands' names, as i18n keys (`plugin.plan.stage.<key>`): planning, footage prep, post, delivery. */
export const DEFAULT_STAGES = ['prep', 'footage', 'post', 'deliver'] as const;
