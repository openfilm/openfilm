/**
 * A clip picked, laid out from its beginning to its end at the foot of the page: what is in it is seen at a glance, and
 * the part that was taken of it stands out, the rest of it dimmed, or else where what was looked for is. Pressed
 * anywhere, it is seen large from there.
 */
import * as React from 'react';
import { useMediaImage } from '@/lib/media-queue';
import type { OwnFile } from '@/lib/library-wall';
import { useDesk } from './desk';
import css from './parts.module.css';
import { momentsCell } from './moments';
import { useStretch } from './stretch';
import type { ThingOf } from './things';
import { clock } from './words';

const FRAMES = 11;
/** Shorter ones are seen whole in their picture. */
const LONG = 3000;
export const hasStrip = (file: OwnFile): boolean => file.kind === 'video' && !file.bundle && !file.link?.missing && (file.durationMs ?? 0) >= LONG;

function Still({ file, ms }: { file: OwnFile; ms: number }) {
  const shown = useMediaImage(`/api/saved/media?what=frame&ms=${ms}&w=160&path=${encodeURIComponent(file.path)}&v=${Math.round(file.mtimeMs)}`, true, 'visible');
  return <span>{shown ? <img src={shown} alt="" draggable={false} /> : null}</span>;
}

export function Strip({ thing }: { thing: ThingOf<'file'> }) {
  const desk = useDesk();
  const { file } = thing;
  const long = file.durationMs ?? 0;
  const part = useStretch(file.path);
  const found = momentsCell.use().get(file.path);
  const moment = part ? { at: part.from * 1000, until: part.to * 1000, all: [[part.from * 1000, part.to * 1000] as const] } : found;
  const [over, setOver] = React.useState<number | null>(null);
  const at = (event: React.PointerEvent | React.MouseEvent): number => { const box = event.currentTarget.getBoundingClientRect(); return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)); };
  /* what lies between them */
  const between = moment ? [...moment.all.map(([from]) => from), long].map((to, i) => [i ? moment.all[i - 1]![1] : 0, to] as const).filter(([from, to]) => to - from > 0) : [];
  const share = (ms: number) => `${(Math.min(1, Math.max(0, ms / long)) * 100).toFixed(2)}%`;
  return (
    <span className={css.strip}>
      <span role="button" tabIndex={0} aria-label={thing.name} data-library-strip="" onPointerMove={(event) => setOver(at(event))} onPointerLeave={() => setOver(null)}
        onClick={(event) => desk.enlarge(thing, (at(event) * long) / 1000)} onKeyDown={(event) => { if (event.key === 'Enter') desk.enlarge(thing, (moment?.at ?? 0) / 1000); }}>
        <span className={css.frames}>{Array.from({ length: FRAMES }, (_, i) => <Still key={i} file={file} ms={Math.round(((i + 0.5) / FRAMES) * long)} />)}</span>
        {between.map(([from, to]) => <i key={from} style={{ left: share(from), width: share(to - from) }} />)}
        {moment?.all.map(([from, to]) => <em key={from} data-taken={part ? '' : undefined} style={{ left: share(from), width: share(to - from) }} />)}
        {over !== null ? <b style={{ left: `${over * 100}%` }}><small>{clock(over * long)}</small></b> : null}
      </span>
      <small>{moment ? `${clock(moment.at)}–${clock(moment.until)}` : clock(long)}</small>
    </span>
  );
}
