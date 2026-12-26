import * as React from 'react';
import { Loader2, Play, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { setPluginOn, usePlugins } from '@/lib/plugins';
import { pictureUrl } from './sample/Sample';
import styles from './CanvasStart.module.css';

/** The canvas's own templates a board can begin with (plugins/canvas lib/canvas-templates), each with a drawing of it. */
const TEMPLATES = [
  { id: 'builtin:clip', name: 'homePage.canvasVideo', Art: VideoArt },
  { id: 'builtin:picture', name: 'homePage.canvasImage', Art: ImageArt },
] as const;

const picture = (name: string) => <img src={pictureUrl(name)} alt="" draggable={false} />;

/** A picture and the shots of the clip made from it. */
function VideoArt() {
  return <>
    <svg viewBox="0 0 294 158" fill="none" stroke="currentColor"><path d="M-4 118C44 118 48 68 98 68M254 68C276 68 280 40 300 34" /><circle cx="98" cy="68" r="3" /><circle cx="254" cy="68" r="3" /></svg>
    <span className={styles.shot}>{picture('train')}<Play size={20} fill="currentColor" strokeWidth={0} /></span>
    <span className={styles.strip}>{['coast', 'train', 'hiker', 'sunrise'].map(name => <React.Fragment key={name}>{picture(name)}</React.Fragment>)}</span>
  </>;
}

/** What is asked for, and the picture made of it. */
function ImageArt() {
  const t = useT();
  return <>
    <svg viewBox="0 0 294 158" fill="none" stroke="currentColor"><path d="M134 80C158 80 156 70 178 70M260 70C278 70 282 44 300 38" /><circle cx="134" cy="80" r="3" /><circle cx="178" cy="70" r="3" /><circle cx="260" cy="70" r="3" /></svg>
    <span className={styles.note}><q>{t('homePage.canvasPrompt')}</q></span>
    <span className={styles.made}>{picture('coast')}</span>
  </>;
}

/* always there, unseen while one writes (HomeStage): its pictures are drawn before the canvas is first come to */
export function CanvasStart({ busy, onCreate }: { busy: boolean; onCreate: (workbench: string, template?: string) => void }) {
  const t = useT();
  /* the workbench whose plugin says the home starts projects on it (its manifest's `home`) */
  const canvas = usePlugins().find(plugin => plugin.home && plugin.workbench && !plugin.soon);
  const [enabling, setEnabling] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const pending = busy || enabling;
  const create = (template?: string) => async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (pending || !canvas || event.detail > 1) return;
    setFailed(false);
    if (!canvas.on) {
      const button = event.currentTarget;
      setEnabling(true);
      try { await setPluginOn(canvas.id, true); }
      catch { setFailed(true); return; }
      finally { setEnabling(false); }
      if (!button.isConnected) return;
    }
    onCreate(canvas.workbench!, template);
  };
  const wrong = failed ? 'assetDrawer.pluginFailed' : !canvas ? 'homePage.canvasUnavailable' : null;

  return (
    <section data-home-canvas="" className={styles.start}>
      <button data-home-new-canvas="" type="button" className={styles.blank} disabled={!canvas || pending} aria-busy={pending} onClick={create()}>
        <i>{pending ? <Loader2 size={19} className="animate-spin" aria-hidden /> : <Plus size={20} strokeWidth={2.2} aria-hidden />}</i>
        <b>{t(pending ? 'projects.creating' : canvas && !canvas.on ? 'homePage.enableCanvas' : 'homePage.newCanvas')}</b>
        {wrong ? <small role={failed ? 'alert' : undefined}>{t(wrong)}</small> : null}
      </button>
      {TEMPLATES.map(({ id, name, Art }) => (
        <button key={id} type="button" className={styles.template} disabled={!canvas || pending} onClick={create(id)} data-home-canvas-template={id}>
          <span className={styles.art} aria-hidden><Art /></span>
          <small>{t('homePage.one_template')}</small>
          <b>{t(name)}</b>
        </button>
      ))}
    </section>
  );
}
