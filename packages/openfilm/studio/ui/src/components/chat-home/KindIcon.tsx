/**
 * The icon of what stands on Chat's home with no picture of its own, a folder, a voice, words one says often (KindIcon), and
 * of a site (LinkIcon): a mark cut out of white, solid and in two layers, on a plain colour. It is fixed, the same in
 * light and dark. Skills have none: they are known by their covers (things.tsx SkillFace).
 *
 * A mark is drawn 48 by 48 with these: `a` what is white, `b` what stands behind it, half as bright, `o` what is cut out
 * (the colour under it shows), `s` a white line, `t` a line behind, `c` a line cut out.
 */
import * as React from 'react';
import type { KeptKind } from '@/lib/home-page';
import { AppIcon } from '../AppIcon';
import { SocialLogo } from '../SocialLogo';
import { siteAt } from './sites';
import styles from './Home.module.css';

const MARKS = {
  film: '<path class="a" d="M11.4 22.4h25.2v10.2a4.4 4.4 0 0 1-4.4 4.4H15.8a4.4 4.4 0 0 1-4.4-4.4z"/><g transform="rotate(-11 11.4 20.6)"><rect class="a" x="11.4" y="13.6" width="25.2" height="6.4" rx="2"/><path class="c" d="M19.2 13l-3.2 7.6M26.8 13l-3.2 7.6M34.4 13l-3.2 7.6" stroke-width="2.1"/></g><path class="o" d="M21.4 25.6v7.6l6.5-3.8z" stroke-width="1"/>',
  shapes: '<circle class="b" cx="18" cy="18.4" r="7.8"/><path class="a" d="M28.9 21.4 37 35H20.8z" stroke-width="3"/><rect class="s" x="29.6" y="11" width="7.2" height="7.2" rx="2"/>',
  music: '<ellipse class="a" cx="16.6" cy="33.2" rx="5" ry="4.2"/><ellipse class="a" cx="31.6" cy="30.2" rx="5" ry="4.2"/><path class="s" d="M20.4 33.2V16M35.4 30.2V13"/><path class="a" d="M19 14.8 36.8 11v6.4L19 21.2z"/>',
  voice: '<rect class="a" x="18.6" y="10" width="10.8" height="18" rx="5.4"/><path class="s" d="M14 23.8a10 10 0 0 0 20 0M24 33.8v4"/>',
  people: '<circle class="b" cx="32" cy="18.8" r="4.7"/><path class="b" d="M29.6 26.3c.8-.3 1.6-.4 2.5-.4 4 0 6.7 2.6 7.3 7.4.1 1-.6 1.7-1.6 1.7h-6z"/><circle class="a" cx="19.6" cy="17.6" r="6"/><path class="a" d="M8.8 34.4c.6-6.2 4.7-9.6 10.8-9.6s10.2 3.4 10.8 9.6c.1 1.1-.7 2-1.8 2h-18c-1.1 0-1.9-.9-1.8-2z"/>',
  face: '<circle class="a" cx="22.4" cy="25.6" r="12.2"/><circle class="o" cx="17.9" cy="23.6" r="1.6"/><circle class="o" cx="26.9" cy="23.6" r="1.6"/><path class="c" d="M17.4 29.4c2.7 3 7.3 3 10 0" stroke-width="2.4"/><path class="o" d="M34.4 6.8c.9 4.9 2.6 6.6 7.4 7.4-4.8.9-6.5 2.6-7.4 7.4-.8-4.8-2.5-6.5-7.4-7.4 4.9-.8 6.6-2.5 7.4-7.4z" stroke-width="4.4"/><path class="a" d="M34.4 8.6c.8 3.8 2 5 5.8 5.7-3.8.7-5 1.9-5.8 5.7-.7-3.8-1.9-5-5.7-5.7 3.8-.7 5-1.9 5.7-5.7z" stroke-width="1"/>',
  globe: '<circle class="a" cx="24" cy="24" r="13.8"/><ellipse class="c" cx="24" cy="24" rx="5.8" ry="13.8" stroke-width="2.1"/><path class="c" d="M11 19.4h26M11 28.6h26" stroke-width="2.1"/>',
  house: '<path class="a" d="M21.8 11a3.5 3.5 0 0 1 4.4 0l10.6 8.7a3.6 3.6 0 0 1 1.3 2.8v11a3.9 3.9 0 0 1-3.9 3.9H13.8a3.9 3.9 0 0 1-3.9-3.9v-11c0-1.1.5-2.1 1.3-2.8z"/><path class="o" d="M20 37.6v-7.2a2.6 2.6 0 0 1 2.6-2.6h2.8a2.6 2.6 0 0 1 2.6 2.6v7.2z"/>',
  beat: '<path class="t" d="M11.6 21v6M36.4 21v6" stroke-width="4.2"/><path class="s" d="M17.8 15.6v16.8M24 11v26M30.2 17.6v12.8" stroke-width="4.2"/>',
  folder: '<path class="b" d="M10.4 24V16.2a4.2 4.2 0 0 1 4.2-4.2h4.9c1.2 0 2.3.5 3.1 1.3l2 2h8.8a4.2 4.2 0 0 1 4.2 4.2V24z"/><rect class="o" x="6.8" y="18" width="34.4" height="22" rx="6.4"/><rect class="a" x="9" y="20.2" width="30" height="16.6" rx="4.6"/>',
  quote: '<path class="a" d="M10.4 16.4a5.4 5.4 0 0 1 5.4-5.4h16.4a5.4 5.4 0 0 1 5.4 5.4v10.2a5.4 5.4 0 0 1-5.4 5.4h-7.4l-7 6v-6h-2a5.4 5.4 0 0 1-5.4-5.4z"/><path class="c" d="M17.2 18.4h13.6M17.2 24.8h8.2" stroke-width="2.6"/>',
} as const;
type Mark = keyof typeof MARKS;

/* a colour, and what is cut out of a mark on it; on white the mark is dark */
const ORANGE = '#fb7b18', AMBER = '#f2a20c', GREEN = '#17a254', TEAL = '#0a9d8c', SKY = '#159ee4', BLUE = '#2d6af5', INDIGO = '#4a57dc', VIOLET = '#7f4bf0', PINK = '#e54a85', INK = '#20232b', SLATE = '#5d6778', WHITE = '#ffffff';

/* what has no picture of its own, by what it is; a thing of the library or a character, by what sort of one */
const KINDS: Readonly<Record<string, readonly [Mark, string]>> = {
  film: ['film', INK], project: ['film', SLATE], music: ['music', PINK], sound: ['beat', ORANGE], sticker: ['face', AMBER], voice: ['voice', GREEN],
  person: ['people', INDIGO], object: ['shapes', INDIGO], place: ['house', INDIGO], folder: ['folder', SKY], link: ['globe', BLUE], words: ['quote', VIOLET],
};

/* the colour of one of many that bring none, a site, a voice: always the same one */
const COLOURS = [BLUE, TEAL, VIOLET, ORANGE, PINK, GREEN, INDIGO, SLATE] as const;
const numberOf = (id: string): number => [...id].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) >>> 0, 7);
const colourOf = (id: string): string => COLOURS[numberOf(id) % COLOURS.length]!;

/** What is heard, as it would be seen: five bars, as high as its id has it, so that no two beside each other are the same. */
function waveOf(id: string): string {
  const n = numberOf(id), high = [0, 1, 2, 3, 4].map((i) => 7 + ((n >>> (i * 5)) % 8) * 2.4 + (i === 2 ? 5 : 0));
  return high.map((h, i) => `<path class="${i % 4 ? 's' : 't'}" d="M${11.6 + i * 6.2} ${24 - h / 2}v${h}" stroke-width="3.9"/>`).join('');
}
const HEARD: ReadonlySet<string> = new Set(['voice', 'sound']);

/** `of`: which one it is, for a kind of which there are many. */
export function KindIcon({ kind, sort, of: id = '', size }: { kind: KeptKind; sort?: string | undefined; of?: string; size: number }) {
  const what = sort && KINDS[sort] ? sort : kind;
  return <Drawn icon={KINDS[what] ?? ['film', INK]} id={what} size={size} {...(HEARD.has(what) && id ? { drawn: waveOf(id), colour: colourOf(id) } : {})} />;
}

/**
 * One people look for ideas on has its mark here (sites.ts). Another has its own icon, as it gives it to a phone's home
 * screen, else the small one of its tab on a plain tile, else the letter its name begins with. It is asked of the site
 * itself and of nobody else.
 */
export function LinkIcon({ address, name, size }: { address: string; name: string; size: number }) {
  const [small, setSmall] = React.useState<'coming' | 'here' | 'none'>('coming');
  const { origin, hostname } = React.useMemo(() => { try { return new URL(address); } catch { return { origin: '', hostname: address }; } }, [address]);
  const letter = <span className={styles.ours} aria-hidden style={{ width: size, height: size, '--ground': colourOf(hostname) } as React.CSSProperties}><b style={{ fontSize: size * 0.46 }}>{[...name][0]?.toLocaleUpperCase()}</b></span>;
  const known = siteAt(hostname);
  if (known) return <span className={styles.ours} aria-hidden data-site={known.logo} style={{ width: size, height: size, '--ground': known.colour } as React.CSSProperties}><u><SocialLogo platform={known.logo} size={Math.round(size * 0.52)} /></u></span>;
  if (!origin) return letter;
  return (
    <AppIcon src={`${origin}/apple-touch-icon.png`} kind="skill" size={size} instead={small === 'none' ? letter : (
      <span className={styles.ours} aria-hidden data-white="" style={{ width: size, height: size, '--ground': WHITE } as React.CSSProperties}>
        <img src={`${origin}/favicon.ico`} alt="" draggable={false} style={{ width: '56%', height: '56%', objectFit: 'contain', visibility: small === 'here' ? undefined : 'hidden' }} onLoad={({ currentTarget }) => setSmall(currentTarget.naturalWidth > 1 ? 'here' : 'none')} onError={() => setSmall('none')} />
      </span>
    )} />
  );
}

function Drawn({ icon: [mark, usual], id, size, drawn, colour = usual }: { icon: readonly [Mark, string]; id: string; size: number; drawn?: string; colour?: string }) {
  return (
    <span className={styles.ours} aria-hidden data-scene-icon={id} data-white={colour === WHITE || undefined} style={{ width: size, height: size, '--ground': colour } as React.CSSProperties}>
      <svg viewBox="0 0 48 48" dangerouslySetInnerHTML={{ __html: drawn ?? MARKS[mark] }} />
    </span>
  );
}
