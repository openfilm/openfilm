import { festivalLabels } from './i18n/labels';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Download, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { getEvent } from './catalog';
import { demoMode } from './campaign';
import { currentOwner, useOwner, useRecord } from './festival-client';
import { festivalModal } from './dialog';
import beta from './art/stills/beta-badge.webp';
import betaBack from './art/stills/beta-back.webp';
import debut from './art/stills/debut-badge.webp';
import debutBack from './art/stills/debut-back.webp';
import invite from './art/stills/invite-badge.webp';
import inviteBack from './art/stills/invite-back.webp';
import maker from './art/stills/contribute-badge.webp';
import makerBack from './art/stills/contribute-back.webp';
import betaRelief from './art/relief/beta.glb.gz?url';
import debutRelief from './art/relief/debut.glb.gz?url';
import inviteRelief from './art/relief/invite.glb.gz?url';
import makerRelief from './art/relief/contribute.glb.gz?url';
import { BadgeRelief, type Drawn } from './BadgeRelief';
import styles from './FestivalBadge.module.css';

// Downsampled faces and a thinned relief ship with this viewer, the originals do not. The front's photograph shows until
// the relief is there, which at rest is the same picture. The coin drawn here from the two faces and a rim is for where
// there is no 3D.
const faces = { beta: [beta, betaBack], debut: [debut, debutBack], invite: [invite, inviteBack], contribute: [maker, makerBack] } as const;
const reliefs = { beta: betaRelief, debut: debutRelief, invite: inviteRelief, contribute: makerRelief };
const artworks = { beta: 'prelude', debut: 'premiere', invite: 'ambassador', contribute: 'makers' };
const segments = 144;
const edge = Array.from({ length: segments }, (_, i) => {
  const angle = i * 2 * Math.PI / segments;
  // A narrow highlight catches the rounded shoulder above the etched edge.
  const light = .55 + .29 * Math.cos(angle + .3) + .38 * Math.pow(Math.sin(angle + .4), 8);
  return <i key={i} style={{
    transform: 'rotateZ(' + angle + 'rad) translateY(-49.9cqw) rotateX(90deg)',
    width: 'calc(' + (100 * Math.PI / segments) + 'cqw + .7px)',
    backgroundColor: 'hsl(37 63% ' + Math.round(light * 69) + '%)',
  }} />;
});
type Drag = { pointer: number; x: number; y: number; turn: number; tilt: number; scale: number };
type Props = { id: keyof typeof faces; en: boolean; onClose: () => void };

const initial = { turn: 0, tilt: 0 };
const deadZone = 4;
// Ease into each drag for fine adjustments, then follow the pointer without momentum.
function travel(pixels: number) {
  const distance = Math.max(0, Math.abs(pixels) - deadZone);
  return Math.sign(pixels) * (distance - 12 * (1 - Math.exp(-distance / 20)));
}
const clampTilt = (angle: number) => Math.max(-64, Math.min(64, angle));
const nearest = (turn: number, side: number) => Math.round((turn - side) / 360) * 360 + side;

export function FestivalBadge({ id, en, onClose }: Props) {
  const t = festivalLabels(en);
  const owner = useOwner();
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLButtonElement>(null);
  const disc = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const [view, setView] = useState(initial);
  const [zoom, setZoom] = useState(false);
  const [drawn, setDrawn] = useState<Drawn>('photo');
  const magnification = zoom ? 1.18 : 1;
  const titleId = useId(), helpId = useId();
  const title = id === 'contribute' ? t.makerBadge : getEvent(id, en).title;
  const [front, back] = faces[id];
  const yaw = view.turn * Math.PI / 180;
  const rear = Math.cos(yaw) < 0;
  const frontText = t.front, backText = t.back;
  const resetText = t.resetView;
  const zoomText = zoom ? t.zoomOut : t.zoomIn;
  const transform = {
    '--turn': view.turn + 'deg',
    '--tilt': view.tilt + 'deg',
    '--zoom': magnification,
    '--shine': (50 + 47 * Math.sin(yaw) - view.tilt * .35) + '%',
    '--shade': 1 - Math.abs(Math.cos(yaw)) * Math.cos(view.tilt * Math.PI / 180),
    '--shadow': .22 + .78 * Math.abs(Math.cos(yaw)),
  } as CSSProperties;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    stage.current?.focus({ preventScroll: true });
    return () => el.close();
  }, []);

  function face(reverse: boolean) {
    setView(old => ({ turn: nearest(old.turn, reverse ? 180 : 0), tilt: 0 }));
  }
  function reset() {
    face(false);
    setZoom(false);
  }
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || !disc.current) return;
    const el = event.currentTarget;
    el.setPointerCapture(event.pointerId);
    moved.current = false;
    // The unrotated face is the reference even at an edge-on angle.
    const diameter = disc.current.getBoundingClientRect().width * magnification;
    const halfTurn = Math.max(140, Math.min(265, diameter * .68));
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY,
      ...view, scale: 180 / travel(halfTurn) };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const hold = drag.current;
    if (!hold || hold.pointer !== event.pointerId) return;
    const x = event.clientX - hold.x, y = event.clientY - hold.y;
    if (!moved.current && Math.hypot(x, y) < deadZone) return;
    moved.current = true;
    event.currentTarget.dataset.dragging = '';
    // Ignore small cross-axis motion and make tilt less sensitive than the full rotation.
    setView({
      turn: hold.turn + travel(x) * hold.scale,
      tilt: clampTilt(hold.tilt - travel(y) * hold.scale * .38),
    });
  }
  function stop(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    if (event.type === 'pointerup') move(event);
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
  }
  function keys(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? 45 : 5;
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowRight':
        setView(old => ({ ...old, turn: old.turn + (event.key === 'ArrowLeft' ? -step : step) }));
        break;
      case 'ArrowUp': case 'ArrowDown':
        setView(old => ({ ...old, tilt: clampTilt(old.tilt + (event.key === 'ArrowUp' ? step : -step)) }));
        break;
      case 'Home': reset(); break;
      case '=': case '+': setZoom(true); break;
      case '-': setZoom(false); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  return (
    <dialog {...festivalModal} ref={dialog} className={styles.viewer} data-badge-preview={id}
      lang={en ? 'en' : 'zh-CN'} aria-labelledby={titleId} onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div>
        <header>
          <div>
            <p>{t.festivalBadge}</p>
            <h2 id={titleId}>{title}</h2>
          </div>
          <button type="button" aria-label={t.close} onClick={onClose}><X size={18} /></button>
        </header>
        <button type="button" ref={stage} className={styles.stage} style={transform}
          aria-label={(rear ? backText : frontText) + t.flipBadge}
          aria-description={id === 'contribute' && !rear ? t.makersFrontDescription : undefined}
          aria-describedby={helpId} onKeyDown={keys} onPointerDown={start} onPointerMove={move}
          onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
          onContextMenu={event => event.preventDefault()} onDragStart={event => event.preventDefault()}
          onClick={event => { if (event.detail === 0 || !moved.current) face(!rear); }}>
          <span ref={disc} className={styles.disc} data-drawn={drawn} aria-hidden>
            <span className={styles.coin}>
              {edge}
              <span className={styles.face}><img src={front} draggable={false} alt="" /></span>
              <span className={styles.face} data-back=""><img src={back} draggable={false} alt="" /></span>
            </span>
            <BadgeRelief badge={artworks[id]} model={reliefs[id]} front={front} back={back}
              view={{ ...view, zoom: magnification }} held={drag.current !== null} onDrawn={setDrawn} />
            <img className={styles.photo} src={front} decoding="sync" draggable={false} alt="" />
          </span>
        </button>
        <p id={helpId} className={styles.help}>{t.rotateHelp}</p>
        <footer>
          <button type="button" title={resetText} aria-label={resetText} onClick={reset}><RotateCcw size={16} /></button>
          <div role="group" aria-label={t.badgeView}>
            <button type="button" aria-pressed={!rear} onClick={() => face(false)}>{frontText}</button>
            <button type="button" aria-pressed={rear} onClick={() => face(true)}>{backText}</button>
          </div>
          <button type="button" title={zoomText} aria-label={zoomText} onClick={() => setZoom(!zoom)}>
            {zoom ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
          </button>
        </footer>
        {!demoMode && owner && <Originals key={owner + id} owner={owner} id={id} rear={rear} en={en} />}
      </div>
    </dialog>
  );
}

// Only the service decides who earned an original. An account change unmounts this component.
function Originals({ owner, id, rear, en }: Omit<Props, 'onClose'> & { owner: string; rear: boolean }) {
  const { data, error, run } = useRecord<{badges: string[]}>('badges', en);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const t = festivalLabels(en);
  const name = artworks[id];
  useLayoutEffect(() => () => { active.current?.abort(); }, []);
  if (error) return <div className={styles.originals}><button type="button" onClick={() => void run()}>{t.badgeCheck}</button></div>;
  if (!data?.badges?.includes(name)) return null;
  async function download(model: boolean) {
    if (active.current || currentOwner() !== owner) return;
    const controller = active.current = new AbortController();
    setBusy(true);
    setFailed(false);
    const filename = name + (model ? '.glb' : rear ? '-back.webp' : '.webp');
    try {
      const response = await fetch('/api/festival/badges/' + filename, {
        headers: { 'x-openfilm-account': owner }, redirect: 'error', cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (controller.signal.aborted || currentOwner() !== owner) return;
      if (!blob.size || blob.type !== (model ? 'model/gltf-binary' : 'image/webp')) throw new Error();
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = 'OpenFilm-' + filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className={styles.originals} aria-busy={busy}>
    <button type="button" disabled={busy} onClick={() => void download(false)}>
      <Download size={14} />{t.originalImage} · {rear ? t.back : t.front}
    </button>
    <button type="button" disabled={busy} onClick={() => void download(true)}>
      <Download size={14} />{t.originalModel} · GLB
    </button>
    {failed && <span role="alert">{t.originalUnavailable}</span>}
  </div>;
}
