/**
 * One milestone column: a thin amber dashed line top to bottom at the column centre of a
 * task that needs the person's yes, with a small amber chip saying which. The chip leans left of the line. All
 * sizes ride on --plan-zoom so the line keeps its screen width and the chip its screen size at every zoom.
 */
import { Flag } from 'lucide-react';

export function MilestoneLine({ x, label, top, bottom, zoom }: { x: number; label: string; top: number; bottom: number; zoom: number }) {
  const z = zoom > 0 ? zoom : 1;
  return (
    <div
      aria-hidden
      style={{
        position: 'absolute',
        left: x,
        top,
        height: Math.max(0, bottom - top),
        width: 0,
        borderLeft: 'calc(1.5px / var(--plan-zoom, 1)) dashed color-mix(in srgb, var(--warn) 70%, transparent)',
      }}
    >
      <span
        className="plan-ms-label"
        style={{ top: -26 / z, transform: `translateX(calc(-100% + ${8 / z}px))` }}
      >
        <Flag size={12 / z} />
        {label}
      </span>
    </div>
  );
}
