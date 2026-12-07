/**
 * The Community's mark for comments and replies (how many, a reply, none yet), in the shape X gives its reply mark: a
 * speech bubble wider than it is tall, round at its left, its right running down into a tail that hangs straight
 * under its middle-left. Drawn as lucide draws its icons (a 24 grid, a stroke of `strokeWidth`, round ends and joins),
 * so it sits beside them at any size. Chats keep lucide's own.
 */
import * as React from 'react';

/** An icon as the app's places take one: lucide's, or this one. */
export type IconComponent = React.ComponentType<{ size?: number; strokeWidth?: number; 'aria-hidden'?: boolean }>;

export function ReplyIcon({ size = 24, strokeWidth = 2, ...rest }: React.SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" data-reply-icon="" {...rest}>
      <path d="M9.75 3h4.37a7.13 7.13 0 0 1 3.48 13.36L10.9 20.4V17H9.75a7 7 0 0 1 0-14Z" />
    </svg>
  );
}
