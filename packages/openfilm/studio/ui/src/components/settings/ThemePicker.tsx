/** Light, dark or the system's: each drawn as OpenFilm's own window in it, so the choice is seen before it is made. */
import React from 'react';
import { useT } from '@/i18n';
import type { ThemeMode } from './theme';
import css from './settings.module.css';

const LIGHT = { ground: '#dcdce0', pane: '#ffffff', line: '#c9c9cf', words: '#a9a9b0', picture: '#dedee2', clips: ['#77777e', '#a6a6ad', '#c4c4ca'] };
const DARK = { ground: '#101011', pane: '#2a2a2c', line: '#434347', words: '#6a6a70', picture: '#434347', clips: ['#a4a4ab', '#7b7b82', '#5c5c62'] };

/** The window: its sidebar, the picture and the clips under it. */
function Look({ of: c }: { of: typeof LIGHT }) {
  return (
    <>
      <rect width="84" height="54" fill={c.ground} />
      <rect x="4" y="4" width="18" height="46" rx="2.5" fill={c.pane} />
      <rect x="7" y="8" width="8" height="2" rx="1" fill={c.words} />
      <rect x="7" y="13" width="12" height="2" rx="1" fill={c.line} />
      <rect x="7" y="18" width="10" height="2" rx="1" fill={c.line} />
      <rect x="24" y="4" width="56" height="28" rx="2.5" fill={c.pane} />
      <rect x="34" y="7" width="36" height="20" rx="1.5" fill={c.picture} />
      <path d="M50 13.5v7l6-3.5z" fill={c.clips[0]} />
      <rect x="24" y="34" width="56" height="16" rx="2.5" fill={c.pane} />
      <rect x="27" y="37" width="24" height="4" rx="1.2" fill={c.clips[0]} />
      <rect x="52.5" y="37" width="17" height="4" rx="1.2" fill={c.clips[1]} />
      <rect x="27" y="43" width="36" height="4" rx="1.2" fill={c.clips[2]} />
    </>
  );
}

const MODES: ThemeMode[] = ['system', 'light', 'dark'];

export function ThemePicker({ value, onChange }: { value: ThemeMode; onChange: (mode: ThemeMode) => void }) {
  const t = useT();
  const half = React.useId();
  const list = React.useRef<HTMLDivElement>(null);
  /* as radio buttons go: one stop for Tab, the arrows choose */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (MODES.indexOf(value) + step + MODES.length) % MODES.length;
    onChange(MODES[next]!);
    list.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div ref={list} role="radiogroup" aria-label={t('settings.appearance.theme')} className={css.looks} onKeyDown={onKeyDown}>
      {MODES.map((mode) => (
        <button key={mode} type="button" role="radio" aria-checked={mode === value} tabIndex={mode === value ? 0 : -1} className={css.look} onClick={() => onChange(mode)}>
          <span>
            <svg viewBox="0 0 84 54" aria-hidden>
              {mode === 'dark' ? <Look of={DARK} /> : <Look of={LIGHT} />}
              {mode === 'system' ? (
                <>
                  <clipPath id={half}><path d="M50 0h34v54H34z" /></clipPath>
                  <g clipPath={`url(#${half})`}><Look of={DARK} /></g>
                </>
              ) : null}
            </svg>
          </span>
          {t(`settings.appearance.${mode}`)}
        </button>
      ))}
    </div>
  );
}
