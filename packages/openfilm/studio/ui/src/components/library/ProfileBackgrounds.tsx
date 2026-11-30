/**
 * The backgrounds a profile's page may have at its top (lib/profile-backgrounds), to choose from: each style a row of
 * its palettes, the one chosen ticked. Used by Edit profile and by the page's own "Change background".
 */
import React from 'react';
import { Check } from 'lucide-react';
import { useT } from '@/i18n';
import { BACKGROUNDS, backgroundCss, type Background } from '@/lib/profile-backgrounds';

/* the styles, in the order they are offered, each with its backgrounds */
const STYLES = [...new Set(BACKGROUNDS.map((b) => b.split('-')[0]!))].map((style) => ({ style, backgrounds: BACKGROUNDS.filter((b) => b.startsWith(`${style}-`)) }));

/** A background drawn in a box (its picture fills it, cut to its middle). */
export function BackgroundView({ background, className, children, ...rest }: { background: Background; className?: string; children?: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={className} style={{ ...backgroundCss(background), ...rest.style }}>{children}</div>;
}

export function BackgroundPicker({ value, onPick }: { value: Background; onPick: (background: Background) => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-5" role="radiogroup" aria-label={t('communityHome.backgroundTitle')} data-background-picker="">
      {STYLES.map(({ style, backgrounds }) => (
        <section key={style}>
          <h4 className="mb-2 text-[12.5px] font-medium text-[var(--text-muted)]">{t(`communityHome.backgroundStyle_${style}`)}</h4>
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
            {backgrounds.map((b) => {
              const on = b === value;
              return (
                <button key={b} type="button" role="radio" aria-checked={on} aria-label={`${t(`communityHome.backgroundStyle_${style}`)} ${backgrounds.indexOf(b) + 1}`} onClick={() => onPick(b)} data-background={b}
                  className={`relative aspect-[3/1] overflow-hidden rounded-[8px] outline-none ring-offset-2 ring-offset-[var(--bg-raised)] transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${on ? 'ring-2 ring-[var(--text)]' : 'hover:brightness-110'}`}
                  style={backgroundCss(b)}>
                  {on ? <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-[var(--text)] text-[var(--bg-raised)]"><Check size={12} strokeWidth={3} aria-hidden /></span> : null}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
