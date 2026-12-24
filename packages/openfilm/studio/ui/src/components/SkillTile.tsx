import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { SKILL_ICON } from './feature-kinds';

/**
 * A skill's mark in a rounded tile: a piece of its cover filling it (`picture`), else the mark it names (`mark`, its
 * openfilm.json `icon`), else the one every skill has, a book of instructions.
 */
export function SkillTile({ size = 48, picture, mark: Mark = SKILL_ICON }: { size?: number; picture?: string | undefined; mark?: LucideIcon | undefined }) {
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => { setFailed(false); }, [picture]);
  const shown = picture && !failed;
  return (
    <span aria-hidden data-skill-tile={shown ? 'picture' : ''} className="relative inline-grid shrink-0 place-items-center overflow-hidden text-[var(--text)]"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27), border: `${size >= 64 ? 1.5 : 1}px solid color-mix(in srgb, var(--text) ${shown ? 12 : 20}%, transparent)`, background: 'color-mix(in srgb, var(--text) 3%, var(--bg-panel, var(--bg-raised)))' }}>
      {shown ? <img src={picture} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} className="absolute inset-0 h-full w-full object-cover" />
        : <Mark size={Math.round(size * 0.42)} strokeWidth={size >= 64 ? 1.6 : 1.8} />}
    </span>
  );
}
