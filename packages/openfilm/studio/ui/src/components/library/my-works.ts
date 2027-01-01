import type { Work } from '@/lib/community-share';
import { MATERIALS, SUBJECTS } from '../../lib/asset-sections.ts';

export const SECTIONS = ['all', 'assets', 'tools', 'film', 'tutorial'] as const;
export const ASSETS = ['pack', 'subject', 'material'] as const;
export const WORK_TYPES = {
  pack: ['image', 'video', 'audio'],
  subject: SUBJECTS,
  material: MATERIALS,
  tools: ['skill', 'connector', 'plugin'],
} as const;
export type WorkSubtype = (typeof WORK_TYPES)[keyof typeof WORK_TYPES][number];
export const STATES = ['all', 'drafts', 'uploading', 'reviewing', 'changes', 'interrupted', 'listed', 'rejected', 'withdrawn'] as const;
export type WorkFilter = (typeof SECTIONS)[number] | (typeof ASSETS)[number];
export type WorkState = (typeof STATES)[number];

/** These are list destinations. Entries like pack:owner/key and packs/key still open the work itself. */
const focusByFilter: Record<WorkFilter, string | null> = {
  all: null, assets: 'assets', pack: 'packs', subject: 'subjects', material: 'materials', tools: 'tools',
  film: 'films', tutorial: 'articles',
};

export const workFocus = (filter: WorkFilter, subtype?: WorkSubtype) =>
  subtype ? `${focusByFilter[filter]}:${subtype}` : focusByFilter[filter];

// Only known pairs are list destinations. Other keys (including pack:... and skill:...) open a work.
const destinations = new Map<string, { kind: WorkFilter; subtype?: WorkSubtype }>();
for (const kind of [...SECTIONS, ...ASSETS]) {
  const focus = workFocus(kind);
  if (focus) destinations.set(focus, { kind });
  if (kind in WORK_TYPES) {
    for (const subtype of WORK_TYPES[kind as keyof typeof WORK_TYPES]) {
      destinations.set(workFocus(kind, subtype)!, { kind, subtype });
    }
  }
}
export function workFilterForFocus(focus?: string | null): WorkFilter | undefined {
  return focus ? destinations.get(focus)?.kind : 'all';
}
export const subtypeForFocus = (focus?: string | null) => focus ? destinations.get(focus)?.subtype : undefined;

type Classified = Pick<Work, 'kind' | 'key' | 'category' | 'subjectKind' | 'mediaKinds'>;
export type WorkType = Exclude<WorkFilter, 'all' | 'assets'>;

export function workType(work: Classified): WorkType {
  if (work.kind === 'film' || work.kind === 'tutorial') return work.kind;
  if (work.kind !== 'pack' && work.kind !== 'media') return 'tools';
  // A saved copy predating category can still identify a lone asset or a subject by its key.
  if (work.category) return work.category === 'subject' ? 'subject' : work.category === 'media' ? 'pack' : 'material';
  if (/^(subject\/|packs\/[^/]+-subject-)/.test(work.key)) return 'subject';
  return /^(template|text|music|sound|sticker|effect|transition|filter)\//.test(work.key) ? 'material' : 'pack';
}

/** The catalog prepends the author's name with underscores converted to dashes.
 * Only strip a known account prefix, and preserve the category so names shared by different materials cannot collide. */
function ownerOf(slug: string, owners: ReadonlySet<string>): string {
  let owner = '';
  for (const name of owners) {
    if (name.length > owner.length && slug.startsWith(name.replaceAll('_', '-') + '-')) owner = name;
  }
  return owner;
}

export function localAssetKey(key: string, owners: ReadonlySet<string>, by?: string): string {
  if (key.startsWith('openfilm.')) return key;
  const slash = key.indexOf('/');
  if (slash < 0) return key;
  const slug = key.slice(slash + 1);
  const owner = by || ownerOf(slug, owners);
  return owner && slug.startsWith(owner.replaceAll('_', '-') + '-') ? key.slice(0, slash + 1) + slug.slice(owner.length + 1) : key;
}

/** Older responses and cached rows shortened the entry's author at the first dash. */
export function withPackOwner(work: Work, owners: ReadonlySet<string>): Work {
  if (work.by || work.kind !== 'pack' || !work.entry?.startsWith('pack:')) return work;
  const slug = work.key.slice('packs/'.length);
  const owner = ownerOf(slug, owners);
  if (!owner || !work.entry.startsWith('pack:' + slug.split('-')[0] + '/')) return work;
  return { ...work, by: owner, entry: 'pack:' + owner + '/' + slug };
}

export const inAssets = (filter: WorkFilter) => filter === 'assets' || ASSETS.some(key => filter === key);

export function matchesType(work: Classified, filter: WorkFilter, subtype?: WorkSubtype) {
  if (filter === 'all') return true;
  const type = workType(work);
  if (filter === 'assets') return inAssets(type);
  if (type !== filter) return false;
  if (!subtype) return true;
  switch (type) {
    case 'tools': return (work.kind === 'workbench' ? 'plugin' : work.kind) === subtype;
    case 'subject': return work.subjectKind === subtype;
    case 'material': return (work.category ?? work.key.split('/')[0]) === subtype;
    case 'pack': return !!work.mediaKinds?.some(kind => kind === subtype);
    default: return false;
  }
}

/** A listed work can also have a revision to correct, review or resume. It appears once in each applicable list. */
export function matchesState(work: Pick<Work, 'state' | 'pending'>, state: WorkState) {
  return state === 'all' || work.state === state || work.pending === state;
}
