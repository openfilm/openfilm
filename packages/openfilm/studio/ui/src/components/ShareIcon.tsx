/**
 * The Community's mark for sharing, in the shape X gives its share mark: an arrow going up out of an open tray, the
 * tray's corners round (River, 2026-12-05: the share button as X's). Drawn as lucide draws its icons (a 24 grid, a
 * stroke of `strokeWidth`, round ends and joins), so it sits beside them at any size, as ReplyIcon does.
 */
import * as React from 'react';

export function ShareIcon({ size = 24, strokeWidth = 2, ...rest }: React.SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" data-share-icon="" {...rest}>
      <path d="M12 3.5v11.75" />
      <path d="M7.25 8.25 12 3.5l4.75 4.75" />
      <path d="M3.75 14.75v3.5a2.5 2.5 0 0 0 2.5 2.5h11.5a2.5 2.5 0 0 0 2.5-2.5v-3.5" />
    </svg>
  );
}
