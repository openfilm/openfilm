import { useEffect, useState } from 'react';
import { Check, Copy, Download, Mail } from 'lucide-react';
import { encode } from 'uqr';
import { useLanguage } from '@/i18n';
import { linkLabels } from './i18n/screening-link';
import links from './ScreeningLink.module.css';

// Keep the private URL, including its fragment, entirely on this device.
function makeCode(url: string, ready: (png: Blob | null) => void) {
  const { data, size } = encode(url, { border: 4, ecc: 'M' });
  const canvas = document.createElement('canvas');
  const scale = 12;
  canvas.width = canvas.height = size * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return ready(null);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#21181a';
  data.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) ctx.fillRect(x * scale, y * scale, scale, scale);
  }));
  canvas.toBlob(ready, 'image/png');
}

export function ScreeningInvite({ url, locked, invite, copy, copied, failed }: {
  url: string; locked: boolean; invite: () => void; copy: (png: Blob) => void; copied: boolean; failed: boolean;
}) {
  const labels = linkLabels[useLanguage()];
  const [code, setCode] = useState<{ png: Blob; src: string } | null>();
  useEffect(() => {
    let active = true, src = '';
    try {
      makeCode(url, png => {
        if (!active) return;
        if (!png) return setCode(null);
        src = URL.createObjectURL(png);
        setCode({ png, src });
      });
    } catch { setCode(null); }
    return () => { active = false; if (src) URL.revokeObjectURL(src); };
  }, [url]);
  return <div className={links.invite}>
    {code ? <img src={code.src} width={126} height={126} alt={labels.code}/> :
      <small role="status">{code === null && labels.missingQR}</small>}
    <div>
      <p>{labels.message}</p>
      {locked && <small>{labels.separate}</small>}
      <div className={links.share}>
        <button type="button" onClick={invite}><Mail size={14}/>{labels.invitation}</button>
        {code && <>
          <button type="button" onClick={() => copy(code.png)}>
            {copied ? <Check size={14}/> : <Copy size={14}/>}
            <span aria-live="polite">{copied ? labels.copiedQR : labels.copyQR}</span>
          </button>
          <a href={code.src} download="OpenFilm-screening.png" title={labels.saveQR} aria-label={labels.saveQR}>
            <Download size={15}/>
          </a>
        </>}
      </div>
      {failed && <small role="status">{labels.failedQR}</small>}
    </div>
  </div>;
}
