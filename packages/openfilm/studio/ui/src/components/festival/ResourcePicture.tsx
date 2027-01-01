import { ChevronsLeftRight } from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import type { makerExamples } from './i18n/makers';
import s from './ResourcePicture.module.css';
import valley from './art/stills/makers-valley.webp';
import horse from './art/stills/makers-horse.webp';
import dusk from './art/stills/makers-dusk.webp';
import trail from './art/stills/makers-trail.webp';
import dropbox from './art/stills/makers-dropbox.svg';

const waveform = Array.from({ length: 102 }, (_, i) => {
  const w = 1.8 + Math.abs(Math.sin(i * .14) * Math.cos(i * 1.24)) * 8;
  return 'M' + (i * 2) + ' ' + (10 - w).toFixed(1) + 'v' + (2 * w).toFixed(1);
}).join('');

function Timeline() {
  return <span className={s.timeline}>
    <span className={s.ruler} />
    <span className={s.captions}><i/><i/><i/></span>
    <span className={s.clips}>{[dusk, horse, trail].map(src =>
      <span key={src} style={{ backgroundImage: 'url(' + src + ')' }} />
    )}</span>
    <svg className={s.wave} viewBox="0 0 204 20" preserveAspectRatio="none">
      <path d={waveform} stroke="currentColor" strokeWidth="1.4" />
    </svg>
    <span className={s.head} />
  </span>;
}

export function ResourcePicture({ kind }: { kind: (typeof makerExamples)[number]['kind'] }) {
  return <span className={s.picture} aria-hidden="true">
    {kind === 'asset' && <>
      <img className={s.still} src={dusk} alt="" draggable={false}/>
      <span className={s.scrub}><i/></span>
    </>}
    {kind === 'subject' && <>
      <img className={s.still} src={horse} alt="" draggable={false}/>
      <span className={s.focus}><i/><i/><i/><i/></span>
    </>}
    {kind === 'skill' && <>
      <img className={s.still} src={valley} alt="" draggable={false}/>
      <img className={s.before} src={valley} alt="" draggable={false}/>
      <span className={s.divide}><ChevronsLeftRight /></span>
    </>}
    {kind === 'workbench' && <Timeline/>}
    {kind === 'connector' && <>
      <img className={s.backdrop} src={trail} alt="" draggable={false}/>
      <span className={s.connection}>
        <img src={dropbox} alt="" draggable={false}/>
        <span className={s.path}/>
        <span className={s.app}><BrandLogo /></span>
      </span>
    </>}
  </span>;
}
