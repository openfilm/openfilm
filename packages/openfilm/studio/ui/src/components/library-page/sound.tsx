/** A sound of the library's, drawn: its waveform, quiet as it waits and lit as far as it has been heard. */
import * as React from 'react';
import { waveUrl, type LibraryItem } from '@/lib/library';
import { useMediaImage } from '@/lib/media-queue';

export function ItemWave({ item, className, style, quiet = 'currentColor' }: { item: LibraryItem; className?: string | undefined; style?: React.CSSProperties; quiet?: string }) {
  /* eighty of them may be asked for at once: in turn with the other pictures, so the one pressed is heard first */
  const image = useMediaImage(waveUrl(item));
  const mask = image ? `url(${image})` : undefined;
  /* until it is there, a thread where it will be, so that a name does not stand over nothing */
  const drawn: React.CSSProperties = mask ? { WebkitMaskImage: mask, maskImage: mask, WebkitMaskSize: '100% 100%', maskSize: '100% 100%', background: quiet } : { background: `linear-gradient(${quiet}, ${quiet}) center / 100% 1px no-repeat`, opacity: 0.5 };
  return <span aria-hidden className={className} style={{ display: 'block', width: '100%', height: '100%', ...drawn, ...style }} />;
}
