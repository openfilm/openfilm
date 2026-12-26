/** A website's own mark on its own colour, as an app has its icon: drawn for those known, the site's own icon for the rest, its first letter until there is one. */
import * as React from 'react';
import type { Website } from '@/lib/library-places';
import { SocialLogo } from '../SocialLogo';
import { siteAt } from '../chat-home/sites';
import { hostOf, useMark } from './site-list';
import css from './sites.module.css';

/* Simple Icons (CC0), of 24 × 24; two in letters of their own names, as they write them */
const DRAWN: Readonly<Record<string, { colour: string; path?: string; word?: string; ink?: string; size?: number }>> = {
  'behance.net': { colour: '#0b63f6', size: .62, path: 'M16.969 16.927a2.561 2.561 0 0 0 1.901.677 2.501 2.501 0 0 0 1.531-.475c.362-.235.636-.584.779-.99h2.585a5.091 5.091 0 0 1-1.9 2.896 5.292 5.292 0 0 1-3.091.88 5.839 5.839 0 0 1-2.284-.433 4.871 4.871 0 0 1-1.723-1.211 5.657 5.657 0 0 1-1.08-1.874 7.057 7.057 0 0 1-.383-2.393c-.005-.8.129-1.595.396-2.349a5.313 5.313 0 0 1 5.088-3.604 4.87 4.87 0 0 1 2.376.563c.661.362 1.231.87 1.668 1.485a6.2 6.2 0 0 1 .943 2.133c.194.821.263 1.666.205 2.508h-7.699c-.063.79.184 1.574.688 2.187ZM6.947 4.084a8.065 8.065 0 0 1 1.928.198 4.29 4.29 0 0 1 1.49.638c.418.303.748.711.958 1.182.241.579.357 1.203.341 1.83a3.506 3.506 0 0 1-.506 1.961 3.726 3.726 0 0 1-1.503 1.287 3.588 3.588 0 0 1 2.027 1.437c.464.747.697 1.615.67 2.494a4.593 4.593 0 0 1-.423 2.032 3.945 3.945 0 0 1-1.163 1.413 5.114 5.114 0 0 1-1.683.807 7.135 7.135 0 0 1-1.928.259H0V4.084h6.947Zm-.235 12.9c.308.004.616-.029.916-.099a2.18 2.18 0 0 0 .766-.332c.228-.158.411-.371.534-.619.142-.317.208-.663.191-1.009a2.08 2.08 0 0 0-.642-1.715 2.618 2.618 0 0 0-1.696-.505h-3.54v4.279h3.471Zm13.635-5.967a2.13 2.13 0 0 0-1.654-.619 2.336 2.336 0 0 0-1.163.259 2.474 2.474 0 0 0-.738.62 2.359 2.359 0 0 0-.396.792c-.074.239-.12.485-.137.734h4.769a3.239 3.239 0 0 0-.679-1.785l-.002-.001Zm-13.813-.648a2.254 2.254 0 0 0 1.423-.433c.399-.355.607-.88.56-1.413a1.916 1.916 0 0 0-.178-.891 1.298 1.298 0 0 0-.495-.533 1.851 1.851 0 0 0-.711-.274 3.966 3.966 0 0 0-.835-.073H3.241v3.631h3.293v-.014ZM21.62 5.122h-5.976v1.527h5.976V5.122Z' },
  'vimeo.com': { colour: '#19b1e3', size: .56, path: 'M23.9765 6.4168c-.105 2.338-1.739 5.5429-4.894 9.6088-3.2679 4.247-6.0258 6.3699-8.2898 6.3699-1.409 0-2.578-1.294-3.553-3.881l-1.9179-7.1138c-.719-2.584-1.488-3.878-2.312-3.878-.179 0-.806.378-1.8809 1.132l-1.129-1.457a315.06 315.06 0 003.501-3.1279c1.579-1.368 2.765-2.085 3.5539-2.159 1.867-.18 3.016 1.1 3.447 3.838.465 2.953.789 4.789.971 5.5069.5389 2.45 1.1309 3.674 1.7759 3.674.502 0 1.256-.796 2.265-2.385 1.004-1.589 1.54-2.797 1.612-3.628.144-1.371-.395-2.061-1.614-2.061-.574 0-1.167.121-1.777.391 1.186-3.8679 3.434-5.7568 6.7619-5.6368 2.4729.06 3.6279 1.664 3.4929 4.7969z' },
  'artstation.com': { colour: '#13aff0', size: .54, path: 'M0 17.723l2.027 3.505h.001a2.424 2.424 0 0 0 2.164 1.333h13.457l-2.792-4.838H0zm24 .025c0-.484-.143-.935-.388-1.314L15.728 2.728a2.424 2.424 0 0 0-2.142-1.289H9.419L21.598 22.54l1.92-3.325c.378-.637.482-.919.482-1.467zm-11.129-3.462L7.428 4.858l-5.444 9.428h10.887z' },
  'unsplash.com': { colour: '#141519', size: .46, path: 'M7.5 6.75V0h9v6.75h-9zm9 3.75H24V24H0V10.5h7.5v6.75h9V10.5z' },
  'huaban.com': { colour: '#e8374a', word: '花' },
  'zcool.com.cn': { colour: '#fce300', word: 'Z', ink: '#141519' },
  'xinpianchang.com': { colour: '#e7203a', word: '新' },
  'pexels.com': { colour: '#07a081', word: 'P' },
};

const drawnOf = (host: string) => DRAWN[host] ?? DRAWN[host.split('.').slice(-2).join('.')];
/** Whether it is drawn here: its own icon need not be asked for. */
export const isDrawn = (url: string): boolean => Boolean(siteAt(hostOf(url)) ?? drawnOf(hostOf(url)));

export function SiteMark({ site, size = 40 }: { site: Pick<Website, 'url' | 'name' | 'icon'>; size?: number }) {
  const host = hostOf(site.url);
  const known = siteAt(host);
  const drawn = drawnOf(host);
  const found = useMark(site.url);
  const icon = site.icon ?? found;
  const box = { width: size, height: size, borderRadius: Math.round(size * .235) };
  if (known) return <span className={css.mark} style={{ ...box, background: known.colour }} data-dark={known.colour === '#141519' || undefined} aria-hidden><SocialLogo platform={known.logo} size={Math.round(size * .56)} /></span>;
  if (drawn) return (
    <span className={css.mark} style={{ ...box, background: drawn.colour, color: drawn.ink, fontSize: Math.round(size * .5) }} data-dark={drawn.colour === '#141519' || undefined} aria-hidden>
      {drawn.path ? <svg width={Math.round(size * drawn.size!)} height={Math.round(size * drawn.size!)} viewBox="0 0 24 24" fill="currentColor"><path d={drawn.path} /></svg> : drawn.word}
    </span>
  );
  if (icon) return <Own icon={icon} size={size} box={box} />;
  return <span className={css.mark} style={{ ...box, fontSize: Math.round(size * .46) }} data-letter="" aria-hidden>{(site.name.match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toLocaleUpperCase()}</span>;
}

/** How a site's own icon is laid: one with a ground of its own fills the mark; one that is only a figure stands on a light ground, or, being light itself, on a dark one, with room about it, as does one on white that runs to the edge; a small one is not blown up. */
const laid = new Map<string, { fills: boolean; dark: boolean; px: number }>();
function look(image: HTMLImageElement): { fills: boolean; dark: boolean; px: number } {
  const px = Math.max(image.naturalWidth, image.naturalHeight) || 64, n = 24;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = n; canvas.height = n;
    const on = canvas.getContext('2d', { willReadFrequently: true })!;
    on.drawImage(image, 0, 0, n, n);
    const { data } = on.getImageData(0, 0, n, n);
    let seen = 0, light = 0, clear = 0, white = 0, edge = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3]! / 255;
      if (alpha < .5) { clear += 1; continue; }
      const bright = (data[i]! * .3 + data[i + 1]! * .59 + data[i + 2]! * .11) / 255, x = (i / 4) % n;
      seen += 1;
      light += bright;
      if (bright > .94) white += 1;
      else if (x < 1 || x >= n - 1) edge += 1;
    }
    /* rounded corners of its own are not a figure's shape */
    return { fills: clear / (n * n) < .1 && !(white / (n * n) > .45 && edge > 0), dark: clear / (n * n) >= .1 && seen > 0 && light / seen > .82, px };
  } catch { return { fills: true, dark: false, px }; }
}
function Own({ icon, size, box }: { icon: string; size: number; box: React.CSSProperties }) {
  const [how, setHow] = React.useState(() => laid.get(icon) ?? null);
  React.useEffect(() => { setHow(laid.get(icon) ?? null); }, [icon]);
  const small = size <= 20;
  const wide = !how || small ? size : how.px < size ? Math.min(Math.max(how.px, 20), Math.round(size * .62)) : how.fills ? size : Math.round(size * .7);
  return (
    <span className={css.mark} style={box} data-own={how?.dark ? 'dark' : ''} aria-hidden>
      <img src={icon} alt="" width={wide} height={wide} draggable={false} style={{ width: wide, height: wide }} onLoad={(event) => { const found = laid.get(icon) ?? look(event.currentTarget); laid.set(icon, found); setHow(found); }} />
    </span>
  );
}
