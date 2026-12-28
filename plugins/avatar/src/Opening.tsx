import * as React from 'react';
import { Type, X } from 'lucide-react';
import { openingTitleBox, openingTitleVars, type OpeningTitle } from 'openfilm/studio';
import { useT } from 'openfilm/studio/react';
import './opening.css';

const styles = ['classic', 'bold', 'label'] as const;

export function TitleEditor({ value, onChange }: { value: OpeningTitle; onChange: (title: OpeningTitle) => void }) {
  const t = useT();
  const w = (key: string) => t('plugin.avatar.' + key);
  const id = React.useId();
  const input = React.useRef<HTMLInputElement>(null);
  return <section className="av-opening">
    <label htmlFor={id}><Type size={16} />{w('opening')}<small>{w('firstSeconds')}</small></label>
    <div className="av-opening-input">
      <input id={id} ref={input} data-avatar-title="" type="text" maxLength={48} value={value.text} placeholder={w('titlePlaceholder')}
        onChange={e => onChange({ ...value, text: e.target.value })} />
      {value.text && <button type="button" className="av-icon" aria-label={w('clearTitle')}
        onClick={() => onChange({ ...value, text: '' })}><X /></button>}
    </div>
    <div className="av-styles">
      {styles.map(style => <button type="button" key={style} data-avatar-style={style}
        aria-pressed={value.style === style} onClick={() => {
          onChange({ ...value, style });
          if (!value.text) input.current?.focus();
        }}>
        <span aria-hidden="true" className="av-type" style={openingTitleVars(style) as React.CSSProperties}>{w('styleSample')}</span>
        {w(style)}
      </button>)}
    </div>
    {value.text.trim() && <small>{w('titleLayer')}</small>}
  </section>;
}

/** Match Cut's text component on the visible media, excluding the preview's letterbox. */
export function Opening({ title, source }: {
  title: OpeningTitle; source: React.RefObject<HTMLVideoElement | HTMLImageElement | null>;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const media = source.current;
    const node = ref.current;
    if (!media || !node) return;
    // Show changes immediately when editing a paused frame past the opening.
    if (media instanceof HTMLVideoElement && media.currentTime >= 3) {
      media.pause();
      media.currentTime = 0;
    }
    const show = () => { node.hidden = media instanceof HTMLVideoElement && media.currentTime >= 3; };
    const fit = () => {
      const w = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
      const h = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
      if (!w || !h) return;
      const scale = Math.min(media.clientWidth / w, media.clientHeight / h);
      const box = openingTitleBox({ w, h });
      const font = box.h * .53;
      node.style.top = (media.clientHeight - h * scale) / 2 + (box.y + box.h / 2) * scale + 'px';
      node.style.fontSize = font + 'px';
      const shrink = Math.min(1, (box.w - .46 * font) / node.offsetWidth);
      node.style.transform = 'translate(-50%, -50%) scale(' + scale * shrink + ')';
      node.style.visibility = 'visible';
    };
    media.addEventListener('load', fit);
    media.addEventListener('loadedmetadata', fit);
    media.addEventListener('timeupdate', show);
    const resize = new ResizeObserver(fit);
    resize.observe(media);
    resize.observe(node);
    show();
    fit();
    return () => {
      resize.disconnect();
      media.removeEventListener('load', fit);
      media.removeEventListener('loadedmetadata', fit);
      media.removeEventListener('timeupdate', show);
    };
  }, [source, title.text, title.style]);
  return <span ref={ref} className="av-opening-preview av-type" data-avatar-title-preview=""
    style={openingTitleVars(title.style) as React.CSSProperties}>{title.text.trim()}</span>;
}
