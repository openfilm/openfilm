/**
 * One part of a brand (its opening, its ending, its mark in a corner, a name strap, a caption) as a film of it has it,
 * in a box of any size: the very markup a film gets (openfilm/src brand-pages.mjs), in a root of its own so nothing of
 * this page reaches it. It is held at the moment it is best seen at; played, it goes from its beginning, again and again.
 */
import * as React from 'react';
import { BRAND_LASTS, BRAND_REST, brandPart, wayOf } from '../../../../../src/brand-pages.mjs';
import { useT } from '@/i18n';
import { brandFile, markUrl, type Brand, type BrandPart } from '@/lib/library-brands';
import css from './brands.module.css';

/** In a small box, what is little in a film is seen from nearer: where it is, and how much. */
const NEAR: Readonly<Partial<Record<BrandPart, { by: number; small: number; at: (way: string) => string }>>> = {
  corner: { by: 1.5, small: 2, at: (way) => `${way.startsWith('t') ? 'top' : 'bottom'} ${way.endsWith('r') ? 'right' : 'left'}` },
  strap: { by: 1.45, small: 2.3, at: () => 'bottom left' },
  captions: { by: 1.6, small: 1.9, at: () => '50% 94%' },
};
/** A moment of rest before it begins again (ms). */
const BETWEEN = 900;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const covers = (part: BrandPart, way: string) => (part === 'opening' ? way === 'full' : part === 'ending' && way !== 'over');
export const BrandStage = React.memo(function BrandStage({ brand, part, way, on, plays = false, near = false }: {
  brand: Brand; part: BrandPart;
  /** drawn this way instead of its own */
  way?: string | undefined;
  /** the picture it is over */
  on: string;
  plays?: boolean;
  /** 'small': in a cell no wider than a thumb */
  near?: boolean | 'small';
}) {
  const t = useT();
  const host = React.useRef<HTMLSpanElement>(null);
  const says = { person: t('libraryPage.brandPerson'), role: t('libraryPage.brandPersonRole'), words: t('libraryPage.captionSample') };
  const drawn = React.useMemo(() => {
    const mark = markUrl(brand);
    return brandPart(part, way ? { ...brand, ways: { ...brand.ways, [part]: way } } : brand, { ...(mark ? { mark } : {}), ...says });
  }, [brand, part, way, says.person, says.role, says.words]); // eslint-disable-line react-hooks/exhaustive-deps
  const { html, css: look } = drawn;
  React.useLayoutEffect(() => {
    const el = host.current!;
    (el.shadowRoot ?? el.attachShadow({ mode: 'open' })).innerHTML = `<style>${look}</style>${html}`;
  }, [html, look]);
  React.useLayoutEffect(() => {
    const root = host.current?.shadowRoot;
    if (!root) return undefined;
    const rest = () => { for (const one of root.getAnimations()) { one.pause(); one.currentTime = BRAND_REST[part] * 1000; } };
    if (!plays || still()) { rest(); return undefined; }
    let again: ReturnType<typeof setTimeout>;
    const go = () => { for (const one of root.getAnimations()) { one.currentTime = 0; one.play(); } again = setTimeout(go, (BRAND_LASTS[part] ?? 1.6) * 1000 + BETWEEN); };
    go();
    return () => { clearTimeout(again); rest(); };
  }, [html, look, part, plays]);
  const nearer = near ? NEAR[part] : undefined;
  return (
    <span className={css.stage} style={nearer ? { transform: `scale(${near === 'small' ? nearer.small : nearer.by})`, transformOrigin: nearer.at(way ?? wayOf(brand, part)) } : undefined}>
      {/* what covers all of it has nothing of it at its round corners */}
      <img src={on} alt="" draggable={false} style={!plays && covers(part, way ?? wayOf(brand, part)) ? { visibility: 'hidden' } : undefined} />
      <span ref={host} />
    </span>
  );
});

/** An opening or an ending of the person's own: its still, playing while `plays`. */
export function BrandFilm({ brand, file, plays }: { brand: Brand; file: string; plays: boolean }) {
  const video = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (plays && !still()) { el.currentTime = 0; void el.play().catch(() => {}); } else { el.pause(); if (el.duration) el.currentTime = Math.min(1, el.duration / 3); }
  }, [plays, file]);
  return <video ref={video} className={css.film} src={brandFile(brand, file)} muted loop playsInline preload="metadata" onLoadedMetadata={(event) => { if (!plays) event.currentTarget.currentTime = Math.min(1, event.currentTarget.duration / 3); }} />;
}
