import type { CSSProperties } from 'react';

// The same name has the same swatch in the tree and inspector, regardless of sort order.
const tints = ['#82bdff', '#b8a2fa', '#71cebd', '#ffb891', '#ee9db4', '#93cfe7', '#e9c07d', '#aacf88'];
export function fileTint(name: string): CSSProperties {
  let hash = 0;
  for (const char of name) hash = (Math.imul(31, hash) + char.codePointAt(0)!) | 0;
  return { '--file-tint': tints[Math.abs(hash) % tints.length] } as CSSProperties;
}
