/**
 * The safe area over the picture: a line 5% in (what is to be seen) and one 10% in (words). Shown and hidden by a key
 * alone (`safe-area`), and only here: never in the film, an export or a picture taken for the chat (`data-capture-hide`).
 */
import type React from 'react';

const LINE: React.CSSProperties = { borderColor: 'rgba(255,255,255,.9)', boxShadow: '0 0 0 1px rgba(0,0,0,.18)' };

export function SafeArea() {
  return (
    <div data-safe-area="" data-capture-hide="" aria-hidden className="pointer-events-none absolute inset-0 z-[4]">
      <span className="absolute border" style={{ inset: '5%', ...LINE }} />
      <span className="absolute border" style={{ inset: '10%', ...LINE }} />
    </div>
  );
}
