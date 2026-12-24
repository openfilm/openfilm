/**
 * A picture looked at from near (components/viewer/PictureStage): how large it is drawn and where, worked out apart from
 * what draws it. How large is of its own size: 1 is one of its dots on one of the page's.
 */
export interface Size { w: number; h: number }
/** `x`, `y`: how far its middle is from the middle of the room it is in. */
export interface Look { scale: number; x: number; y: number }

/** All of it in sight, and never larger than it is. */
export const wholeOf = (picture: Size, room: Size): number => Math.min(1, room.w / picture.w, room.h / picture.h);
/** What one goes to from all of it: its own size, or twice that where all of it is about that already. */
export const nearOf = (whole: number): number => (whole < 0.75 ? 1 : 2);
/** As near as one can come to it. */
export const mostOf = (whole: number): number => Math.max(4, whole * 8);

const within = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));

/** Whether there is more of it than the room shows. */
export const isLarger = ({ scale }: Look, picture: Size, room: Size): boolean => picture.w * scale > room.w + 1 || picture.h * scale > room.h + 1;

/** Where it can be: an edge of it never comes further in than the room's own. */
export function held({ scale, x, y }: Look, picture: Size, room: Size): Look {
  const spare = (size: number, of: number) => Math.max(0, (size * scale - of) / 2);
  const [w, h] = [spare(picture.w, room.w), spare(picture.h, room.h)];
  return { scale, x: within(x, -w, w), y: within(y, -h, h) };
}

/** Drawn `to` its size, with what is under `at` (from the middle of the room) staying there. */
export function nearer(look: Look, to: number, at: { x: number; y: number }, picture: Size, room: Size): Look {
  const whole = wholeOf(picture, room);
  const scale = within(to, whole, mostOf(whole));
  const by = scale / look.scale;
  return held({ scale, x: at.x - (at.x - look.x) * by, y: at.y - (at.y - look.y) * by }, picture, room);
}

const STEP = 1.25;
/** One press nearer, or further: on the way past its own size it stops there. */
export function stepped(scale: number, nearer: boolean): number {
  const next = nearer ? scale * STEP : scale / STEP;
  return (scale - 1) * (next - 1) < -1e-6 ? 1 : next;
}
