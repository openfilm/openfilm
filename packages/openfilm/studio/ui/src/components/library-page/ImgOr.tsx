/** A picture, or what stands for it where it can not be had: the browser's own mark of a broken one is never seen. */
import * as React from 'react';

export function ImgOr({ src, or = null, ...rest }: Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'alt' | 'draggable' | 'onError'> & { src: string; or?: React.ReactNode }) {
  const [lost, setLost] = React.useState('');
  return lost === src ? <>{or}</> : <img {...rest} src={src} alt="" draggable={false} onError={() => setLost(src)} />;
}
