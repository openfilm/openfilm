import { wheelAt, wheelColor, type Wheel } from 'openfilm/color';

export type WheelLock = 'free' | 'hue' | 'strength';
export type WheelPart = 'disc' | 'line';

/** Screen angle, counterclockwise from the right, with red at 103° as on the vectorscope. */
const RED_AT = (103 / 180) * Math.PI;
export const angleOf = (hue: number) => RED_AT + hue * 2 * Math.PI;
export const hueOf = (angle: number) => ((((angle - RED_AT) / (2 * Math.PI)) % 1) + 1) % 1;

/** Project the pointer in wheel radii onto the original ray or circle, never onto the last preview. */
export function dragColor(lock: WheelLock, hue: number, far: number, x: number, y: number) {
  if (lock === 'hue') {
    const a = angleOf(hue);
    return { hue, far: Math.max(0, Math.min(1, x * Math.cos(a) + y * Math.sin(a))) };
  }
  const distance = Math.hypot(x, y);
  return { hue: distance < 1e-6 ? hue : hueOf(Math.atan2(y, x)), far: lock === 'strength' ? far : Math.min(1, distance) };
}

/** The inspector displays the first shot. Keep the untouched parts of each shot and keyframe. */
export function editWheel(old: Wheel, target: Wheel, part: WheelPart, lock: WheelLock): Wheel {
  if (part === 'line') return { ...old, m: target.m };
  const to = wheelColor(target);
  if (!to.far) return wheelAt(old, 0, 0);
  if (lock === 'free') return { ...target, m: old.m };
  const own = wheelColor(old);
  if (!own.far) return old;
  return wheelAt(old, lock === 'hue' ? own.hue : to.hue, lock === 'strength' ? own.far : to.far);
}
