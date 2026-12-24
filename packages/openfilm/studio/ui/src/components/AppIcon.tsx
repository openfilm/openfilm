/**
 * An app icon, as every plugin and skill has one: the square picture its folder brings
 * (icon.svg, icon.png or icon.webp at its root, full bleed, as an app icon is made: openfilm/src/skills.mjs appIconIn)
 * in the continuous rounded square every icon shares, with a hairline round it. One that brings none, or whose
 * picture does not load, has its kind's default (assets/app-icons); one still to come may show its own mark on that
 * default's grey. A picture that does not fill the square, a mark with nothing behind it or one with corners of its own,
 * is set on a tile (lib/icon-fit), so that all of them are one size and one shape wherever they stand together. A picture
 * that is no icon, a film's cover or someone's photo, fills the tile (`photo`).
 */
import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import pluginIcon from '@/assets/app-icons/plugin.svg';
import skillIcon from '@/assets/app-icons/skill.svg';
import { fitSeen, lookAt, type IconFit } from '@/lib/icon-fit';

export type AppKind = 'plugin' | 'skill';

const DEFAULTS: Record<AppKind, string> = { plugin: pluginIcon, skill: skillIcon };

/** The rounded square every icon is drawn in: a continuous (squircle) corner, where the browser draws one. How far it goes
 *  round (--icon-corner), and by which curve (--icon-shape), is said by a page that shows icons large, else it is this. */
const shape = (size: number): React.CSSProperties => ({ borderRadius: `var(--icon-corner, ${Math.round(size * 0.3)}px)`, cornerShape: 'var(--icon-shape, squircle)' } as React.CSSProperties);

export function AppIcon({ src, kind, size = 40, mark: Mark, instead, photo, className = '' }: {
  /** its picture (none: the default for its kind) */
  src?: string | undefined;
  kind: AppKind;
  size?: number;
  /** a mark of its own on the default's grey, for one that has no picture yet */
  mark?: LucideIcon | undefined;
  /** what stands in its place where its picture cannot be shown (none: the default for its kind) */
  instead?: React.ReactNode;
  /** its picture is a photo or a cover, no icon: it fills the tile, whatever its shape */
  photo?: boolean | undefined;
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => { setFailed(false); }, [src]);
  const own = src && !failed;
  /* what its picture stands on; not looked at yet (undefined), it is drawn once it was, and there is a quiet tile till then */
  const [, look] = React.useReducer((n: number) => n + 1, 0);
  const shown = own ? src : DEFAULTS[kind], fit: IconFit | null | undefined = own && !photo ? fitSeen(shown) : null;
  if (failed && instead) return <>{instead}</>;
  return (
    <span aria-hidden data-app-icon={own ? 'own' : kind}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      style={{ width: size, height: size, ...shape(size), ...(own || !Mark ? (fit ? { background: fit.ground } : own && (photo || fit === undefined) ? { background: 'color-mix(in srgb, currentColor 9%, transparent)' } : {}) : { background: 'linear-gradient(180deg, #b4b4bb 0%, #6e6e75 100%)' }) }}>
      {own || !Mark
        ? <img src={shown} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} onLoad={fit === undefined ? ({ currentTarget }) => { lookAt(shown, currentTarget); look(); } : undefined}
            className={`absolute inset-0 h-full w-full ${fit ? 'object-contain' : 'object-cover'}`}
            style={fit === undefined ? { visibility: 'hidden' } : fit ? { transform: `translate(${fit.x * 100}%, ${fit.y * 100}%) scale(${fit.scale})` } : undefined} />
        : <Mark size={Math.round(size * 0.5)} strokeWidth={2} color="#fff" />}
      {/* a hairline round it, so a white icon keeps its edge on a white page */}
      <span className="pointer-events-none absolute inset-0" style={{ ...shape(size), boxShadow: 'inset 0 0 0 0.5px rgb(0 0 0 / 0.14)' }} />
    </span>
  );
}
