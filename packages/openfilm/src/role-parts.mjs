// @ts-check
/**
 * How what is kept of a person, a place or a thing is laid out, for the page that shows it, the server that keeps it and
 * whoever draws more of it: the views each sort of subject is known by, the looks it comes in (another coat, the same
 * street at night, the lamp lit), and which pictures stand for it. Nothing here reads a file.
 */

/**
 * @typedef {'person' | 'avatar' | 'place' | 'object' | 'product' | 'style' | 'other'} Subject
 * @typedef {{ id: string, name: string }} Look
 * @typedef {{ role: string, file: string, view?: string, look?: string, name?: string, cut?: string, half?: boolean, plain?: boolean, ratio?: number }} Picture
 */

/** What a picture of each can show, in the order it is laid out in; the first is the one it is known by. */
export const VIEWS = /** @type {Readonly<Record<Subject, readonly string[]>>} */ ({
  person: ['front', 'three', 'side', 'back', 'expression', 'pose', 'shot'],
  avatar: ['shot', 'half', 'full', 'backdrop'],
  place: ['wide', 'mid', 'detail', 'above', 'reverse'],
  object: ['front', 'side', 'back', 'top', 'detail', 'held'],
  product: ['front', 'used', 'model', 'pack', 'detail', 'side', 'back'],
  style: ['color', 'light', 'texture', 'line', 'comp', 'mood'],
  other: [],
});
/** Someone turned round, on one floor. */
export const TURN = /** @type {const} */ (['front', 'three', 'side', 'back']);
/** Those that are still missing are offered to be drawn; what a photo alone can show (a reference, one's own mood) is not. */
export const LACKS = /** @type {Readonly<Record<Subject, readonly string[]>>} */ ({
  person: TURN, avatar: [], place: ['wide', 'mid', 'detail'], object: ['front', 'side', 'back'], product: ['front', 'used', 'detail'], style: [], other: [],
});
/** Which come in looks: another coat, another hour, another state, another colour. */
export const HAS_LOOKS = /** @type {readonly Subject[]} */ (['person', 'place', 'object', 'product']);
/** What more is known of each, in the order it is written. */
export const FACTS = /** @type {Readonly<Record<Subject, readonly string[]>>} */ ({
  person: ['age', 'tall', 'temper', 'speech'], avatar: ['good', 'tone'], place: ['weather', 'where'], object: ['owner', 'size', 'stuff'],
  product: ['point1', 'point2', 'point3', 'size', 'text', 'say'], style: ['light', 'texture', 'line', 'comp', 'avoid'], other: ['use'],
});
export const FACT_KEYS = /** @type {readonly string[]} */ ([...new Set(Object.values(FACTS).flat())]);
export const LOOKS_MOST = 24;

/** @param {{ kind: string, subtype?: string | undefined }} role @returns {Subject} */
export const subjectOf = ({ kind, subtype }) => /** @type {Subject} */ (subtype ?? kind);

/**
 * What a picture shows. One kept before that was said is told by its place: the first is what it is known by.
 * @param {Subject} subject @param {Picture} picture @param {number} at its place among those of its look
 */
export function viewOf(subject, picture, at) {
  if (picture.view && VIEWS[subject].includes(picture.view)) return picture.view;
  if (subject === 'person') return picture.role === 'expressions' ? 'expression' : at === 0 && picture.role !== 'turnaround' ? 'front' : 'shot';
  if (subject === 'avatar') return 'shot';
  /* what a style takes from a picture is only what was said of it */
  if (subject === 'style') return '';
  return at === 0 ? VIEWS[subject][0] ?? '' : '';
}

/**
 * Its looks, each with its own pictures; what belongs to none that is there is of the first. One without any has one, with no name.
 * @template {Picture} P
 * @param {{ kind: string, subtype?: string | undefined, looks?: readonly Look[] | undefined, pictures: readonly P[] }} role
 * @returns {{ id: string, name: string, pictures: (P & { shows: string })[] }[]}
 */
export function looksOf(role) {
  const subject = subjectOf(role);
  const looks = HAS_LOOKS.includes(subject) && role.looks?.length ? role.looks : [{ id: '', name: '' }];
  const known = new Set(looks.map(({ id }) => id));
  const first = looks[0].id;
  return looks.map(({ id, name }) => ({
    id, name,
    pictures: role.pictures.filter((picture) => (picture.look && known.has(picture.look) ? picture.look : first) === id).map((picture, at) => ({ ...picture, shows: viewOf(subject, picture, at) })),
  }));
}

/** The views one look still lacks, in their order. @param {Subject} subject @param {readonly { shows: string, half?: boolean | undefined }[]} pictures */
export const lacks = (subject, pictures) => LACKS[subject].filter((view) => !pictures.some(({ shows }) => shows === view));

/**
 * The one it is known by, and those beside it on its card: the next view, another look, a face, as they are there.
 * @template {Picture} P
 * @param {{ kind: string, subtype?: string | undefined, looks?: readonly Look[] | undefined, pictures: readonly P[] }} role @param {number} [most]
 */
export function cardOf(role, most = 2) {
  const [first, ...more] = looksOf(role);
  const own = first.pictures;
  const main = own.find(({ shows }) => shows === VIEWS[subjectOf(role)][0]) ?? own[0] ?? more.flatMap(({ pictures }) => pictures)[0];
  if (subjectOf(role) === 'avatar') return { main, beside: [] };
  const wants = subjectOf(role) === 'person'
    ? [own.find(({ shows }) => shows === 'three'), more[0]?.pictures[0], own.find(({ shows }) => shows === 'expression'), own.find(({ shows }) => shows === 'side'), ...own.filter(({ shows }) => shows === 'shot'), own.find(({ shows }) => shows === 'back')]
    : [...more.map(({ pictures }) => pictures[0]), ...own];
  const beside = [...new Set([...wants, ...own])].filter((one) => one && one !== main).slice(0, most);
  return { main, beside: /** @type {typeof own} */ (beside) };
}
