/**
 * How a thing moves, one way at a time: as it comes in, as it goes out, while it shows; a caption's words as they are
 * said come before those. A dot marks each that has a motion. The one looked at last is there again for the next thing.
 */
import * as React from 'react';
import { useT } from 'openfilm/studio/react';
import { Segmented } from './inspector-fields';

export type MotionPart = 'words' | 'in' | 'out' | 'loop';
export const MOTION_PARTS: readonly MotionPart[] = ['in', 'out', 'loop'];
export const CAPTION_MOTION_PARTS: readonly MotionPart[] = ['words', ...MOTION_PARTS];

/* captions open on their words, anything else on how it comes in */
const last = { captions: 'words' as MotionPart, others: 'in' as MotionPart };

export function useMotionPart(captions = false): [MotionPart, (next: MotionPart) => void] {
  const kind = captions ? 'captions' : 'others';
  const [part, setPart] = React.useState<MotionPart>(last[kind]);
  return [part, (next) => { last[kind] = next; setPart(next); }];
}

export function MotionSwitch({ parts = MOTION_PARTS, part, has, onChange }: {
  parts?: readonly MotionPart[];
  part: MotionPart;
  /** Whether it has a motion there. */
  has: (part: MotionPart) => boolean;
  onChange: (next: MotionPart) => void;
}) {
  const t = useT();
  return (
    <Segmented
      label={t('plugin.cut.clipMotion.title')}
      value={part}
      options={parts.map((one) => ({
        value: one,
        label: (
          <span data-motion-slot={one} className="inline-flex items-center gap-1">
            {t(`plugin.cut.clipMotion.${one}`)}
            {has(one) ? <span className="h-1 w-1 rounded-full bg-[var(--accent)]" /> : null}
          </span>
        ),
      }))}
      onChange={(v) => onChange(v as MotionPart)}
    />
  );
}
