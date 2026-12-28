import type * as React from 'react';

/**
 * The Model Context Protocol's own mark. Its outline is the protocol's; its line is as heavy as lucide's at the same
 * `size` and `strokeWidth` (a 24 grid there, 200 here), so it sits beside those icons.
 */
export function McpMark({ size = 24, strokeWidth = 2, ...rest }: Omit<React.SVGProps<SVGSVGElement>, 'strokeWidth'> & { size?: number; strokeWidth?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="-10 -10 200 200" fill="none" stroke="currentColor"
      strokeWidth={(strokeWidth * 200) / 24} strokeLinecap="round" strokeLinejoin="round" aria-hidden data-mcp-mark="" {...rest}>
      <path d="M18 84.853 85.882 16.971c9.373-9.373 24.569-9.373 33.941 0s9.373 24.568 0 33.941l-51.265 51.265" />
      <path d="m69.265 101.47 50.558-50.558c9.373-9.373 24.569-9.373 33.942 0l.353.353c9.373 9.373 9.373 24.569 0 33.941L92.725 146.6a8 8 0 0 0 0 11.313l12.606 12.607" />
      <path d="M102.853 33.941 52.648 84.146c-9.372 9.372-9.372 24.568 0 33.941s24.569 9.373 33.941 0l50.205-50.205" />
    </svg>
  );
}
