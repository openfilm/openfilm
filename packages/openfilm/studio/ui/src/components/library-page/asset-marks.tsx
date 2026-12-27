/**
 * The marks of what is in Assets, as the sidebar lists it (components/LibraryNavigation): one hand for all of them, a
 * 24 px grid and round strokes of one weight, so the three groups and everything under them read as one tree.
 */
const STROKE = 1.65;
/** A point drawn as a stroke of no length. */
const DOT = 2.4;
const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const box = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

/** Its lines, and the points on it. */
const MARKS = {
  /* the three groups: a folder, somebody's card, a pile of sheets */
  files: ['M3 7a2.4 2.4 0 0 1 2.4-2.4h3.8a2 2 0 0 1 1.6.8L12.2 7h6.4A2.4 2.4 0 0 1 21 9.4v7.8a2.4 2.4 0 0 1-2.4 2.4H5.4A2.4 2.4 0 0 1 3 17.2Z'],
  subjects: [box(4, 3.2, 16, 17.6, 3.6) + circle(12, 9.4, 2.3) + 'M7.8 17.2c.5-2.3 2.2-3.6 4.2-3.6s3.7 1.3 4.2 3.6'],
  materials: ['M11 3.4 4 6.9a.9.9 0 0 0 0 1.6l7 3.5a2.2 2.2 0 0 0 2 0l7-3.5a.9.9 0 0 0 0-1.6l-7-3.5a2.2 2.2 0 0 0-2 0ZM3.7 12.4 11 16a2.2 2.2 0 0 0 2 0l7.3-3.6M3.7 16.5 11 20.1a2.2 2.2 0 0 0 2 0l7.3-3.6'],
  /* one library: a box with its lid */
  library: [box(2.8, 3.8, 18.4, 5, 1.6) + 'M4.4 10.6h15.2v7a2.6 2.6 0 0 1-2.6 2.6H7a2.6 2.6 0 0 1-2.6-2.6ZM10 14h4'],
  person: [circle(12, 7.8, 4) + 'M4.4 19.2c.7-3.7 3.7-5.9 7.6-5.9s6.9 2.2 7.6 5.9c.2.9-.5 1.6-1.3 1.6H5.7c-.8 0-1.5-.7-1.3-1.6Z'],
  avatar: [box(3.8, 3.8, 16.4, 16.4, 5) + 'M9 9.6v1.6M15 9.6v1.6M8.6 14.6c.9 1 2.1 1.5 3.4 1.5s2.5-.5 3.4-1.5'],
  place: [box(3, 4.4, 18, 15.2, 3.4) + 'M5.8 16.6l4.2-4.8 3 3.2 2-2 3.2 3.4M15.9 8.9h.01'],
  object: ['M10.9 3.1 4.7 6.7a2 2 0 0 0-1 1.7v7.2a2 2 0 0 0 1 1.7l6.2 3.6a2.2 2.2 0 0 0 2.2 0l6.2-3.6a2 2 0 0 0 1-1.7V8.4a2 2 0 0 0-1-1.7l-6.2-3.6a2.2 2.2 0 0 0-2.2 0ZM4.6 7.9 12 12.1l7.4-4.2M12 12.1v8.4'],
  product: ['M6.7 7.6h10.6a1.9 1.9 0 0 1 1.9 1.7l.8 8.6a2.6 2.6 0 0 1-2.6 2.9H6.6A2.6 2.6 0 0 1 4 17.9l.8-8.6a1.9 1.9 0 0 1 1.9-1.7ZM8.8 11.2a3.2 3.2 0 0 0 6.4 0M8.6 7.4V6.6a3.4 3.4 0 0 1 6.8 0v.8'],
  brand: [circle(12, 12, 8.8) + 'M9.6 16V8.2h2.9a2.4 2.4 0 0 1 0 4.8H9.6M12.4 13l2.3 3'],
  style: ['M12 3.2c-5 0-9 3.9-9 8.8s4 8.8 9 8.8c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.6-.4-1 0-.9.7-1.6 1.6-1.6h1.9c2.6 0 4.7-2.1 4.7-4.7 0-4.2-4.1-7.6-9-7.6Z', 'M7.4 12.4h.01M9.2 8h.01M14 7.4h.01M17.4 10.4h.01'],
  other: [circle(12, 12, 8.8), 'M8 12h.01M12 12h.01M16 12h.01'],
  template: [box(3, 3.9, 18, 16.2, 3) + 'M13 4v16M13 12h8'],
  text: ['M5 7.4V5h14v2.4M12 5v14M9 19h6'],
  music: [circle(7.2, 17.4, 3) + circle(17.4, 15.4, 3) + 'M10.2 17.4V6.4l10.2-2.2v11.2'],
  sound: ['M4 10.2v3.6M8 7v10M12 9.4v5.2M16 4.8v14.4M20 10.2v3.6'],
  sticker: ['M20.4 12.6V7A3.4 3.4 0 0 0 17 3.6H7A3.4 3.4 0 0 0 3.6 7v10A3.4 3.4 0 0 0 7 20.4h5.6ZM12.8 20c0-4 3.2-7.2 7.2-7.2M8.6 9v.4M13 9v.4M8.2 13c.9 1 2.3 1.3 3.5.8'],
  effect: ['M9.8 3.2 11.8 8a1 1 0 0 0 .5.5l4.8 2-4.8 2a1 1 0 0 0-.5.5l-2 4.8-2-4.8a1 1 0 0 0-.5-.5l-4.8-2 4.8-2A1 1 0 0 0 7.8 8ZM17.6 14.2l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1Z'],
  transition: ['M5.6 5.2h8L10 18.8H5.6A2.6 2.6 0 0 1 3 16.2V7.8a2.6 2.6 0 0 1 2.6-2.6ZM16.8 5.2h1.6A2.6 2.6 0 0 1 21 7.8v8.4a2.6 2.6 0 0 1-2.6 2.6h-5.2'],
  filter: [circle(12, 8.6, 5) + circle(8.2, 15, 5) + circle(15.8, 15, 5)],
} as const satisfies Record<string, readonly [string, string?]>;

/* ── beside one's files (FolderColumn): a 16 pt grid, one thin round stroke ── */
const COLUMN_MARKS = {
  all: ['M4.7 2.4h6.6a2.5 2.5 0 0 1 2.5 2.5v6.2a2.5 2.5 0 0 1-2.5 2.5H4.7a2.5 2.5 0 0 1-2.5-2.5V4.9a2.5 2.5 0 0 1 2.5-2.5ZM2.3 8.7h2.5c.5 0 .8.3 1 .7a2.5 2.5 0 0 0 4.4 0c.2-.4.6-.7 1-.7h2.5'],
  /* into the project: a tray, and what comes down into it */
  import: ['M5.3 6H4.4a2.1 2.1 0 0 0-2.1 2.1v3.4a2.1 2.1 0 0 0 2.1 2.1h7.2a2.1 2.1 0 0 0 2.1-2.1V8.1A2.1 2.1 0 0 0 11.6 6h-.9M8 2.2v7.3M5.7 7.3 8 9.6l2.3-2.3'],
  recent: ['M8 2.1a5.9 5.9 0 1 0 0 11.8A5.9 5.9 0 0 0 8 2.1ZM8 4.9v3.3h2.6'],
  starred: ['M8 13.5S2 10.2 2 6.3a3.1 3.1 0 0 1 5.5-2l.5.6.5-.6a3.1 3.1 0 0 1 5.5 2C14 10.2 8 13.5 8 13.5Z'],
  board: ['M3.4 2.3h3.9c.6 0 1.1.5 1.1 1.1v3.4c0 .6-.5 1.1-1.1 1.1H3.4c-.6 0-1.1-.5-1.1-1.1V3.4c0-.6.5-1.1 1.1-1.1ZM11.6 2.3h1c.6 0 1.1.5 1.1 1.1v5.4c0 .6-.5 1.1-1.1 1.1h-1c-.6 0-1.1-.5-1.1-1.1V3.4c0-.6.5-1.1 1.1-1.1ZM3.4 10h1.2c.6 0 1.1.5 1.1 1.1v1.5c0 .6-.5 1.1-1.1 1.1H3.4c-.6 0-1.1-.5-1.1-1.1v-1.5c0-.6.5-1.1 1.1-1.1ZM8.9 12h3.7c.6 0 1.1.4 1.1.9s-.5.9-1.1.9H8.9c-.6 0-1.1-.4-1.1-.9s.5-.9 1.1-.9Z'],
  sites: ['M8 2.1a5.9 5.9 0 1 0 0 11.8A5.9 5.9 0 0 0 8 2.1ZM2.2 8h11.6M8 2.1c1.6 1.6 2.5 3.7 2.5 5.9S9.6 12.3 8 13.9C6.4 12.3 5.5 10.2 5.5 8S6.4 3.7 8 2.1'],
  tags: ['M4.8 2.5h6.4a1.5 1.5 0 0 1 1.5 1.5v9c0 .6-.7 1-1.2.6l-3-2a.9.9 0 0 0-1 0l-3 2c-.5.4-1.2 0-1.2-.6V4a1.5 1.5 0 0 1 1.5-1.5Z'],
  disk: ['M3.7 8.3h8.6a1.6 1.6 0 0 1 1.6 1.6v1.7a1.6 1.6 0 0 1-1.6 1.6H3.7a1.6 1.6 0 0 1-1.6-1.6V9.9a1.6 1.6 0 0 1 1.6-1.6ZM2.3 9.2l1.6-5.3a1.5 1.5 0 0 1 1.4-1.1h5.4a1.5 1.5 0 0 1 1.4 1.1l1.6 5.3', 'M9.5 10.8h.01M11.6 10.8h.01'],
  folder: ['M3.7 13.3a1.8 1.8 0 0 1-1.8-1.8V4.5a1.8 1.8 0 0 1 1.8-1.8h2.2c.5 0 1 .2 1.3.6l.7.8c.2.3.6.5 1 .5h3.4a1.8 1.8 0 0 1 1.8 1.8v5.1a1.8 1.8 0 0 1-1.8 1.8ZM2 7.1h12'],
  open: ['M13.1 7V6.4a1.8 1.8 0 0 0-1.8-1.8H8.8c-.4 0-.7-.2-1-.5l-.7-.8c-.3-.4-.8-.6-1.3-.6H3.7a1.8 1.8 0 0 0-1.8 1.8v6.6c0 1.2.8 2.2 1.9 2.2h7.9c.8 0 1.5-.5 1.7-1.3l1.1-3.5c.2-.8-.3-1.5-1.1-1.5H5.7c-.7 0-1.3.4-1.5 1.1l-1.3 4.3'],
} as const satisfies Record<string, readonly [string, string?]>;
export type ColumnMarkName = keyof typeof COLUMN_MARKS;
/** `color`: one it was given, with a ground of it inside; `id`: that colour's name. */
export function ColumnMark({ name, size = 16, color, id }: { name: ColumnMarkName; size?: number; color?: string | undefined; id?: string | undefined }) {
  const [lines, points]: readonly [string, string?] = COLUMN_MARKS[name];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.2 * (16 / size)} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...(color ? { 'data-color': id, style: { color, fill: `color-mix(in srgb, ${color} 26%, transparent)` } } : {})}>
      <path d={lines} />
      {points ? <path d={points} strokeWidth={1.6} /> : null}
    </svg>
  );
}

export type AssetMarkName = keyof typeof MARKS;
export const isAssetMark = (name: string): name is AssetMarkName => name in MARKS;

export function AssetMark({ name, size = 16 }: { name: AssetMarkName; size?: number }) {
  const [lines, points]: readonly [string, string?] = MARKS[name];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={lines} />
      {points ? <path d={points} strokeWidth={DOT} /> : null}
    </svg>
  );
}
