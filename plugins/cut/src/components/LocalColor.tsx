import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { localLimits, localSteps, localValue, pickedHue, readLocalColor } from '@openfilm/film/page';
import type { ColorHost } from '../lib/color-files';
import type { Look } from '../lib/look';
import { MIXED } from '../lib/mixed';
import { SliderField, fieldStyles } from './inspector-fields';

type Selection = NonNullable<ReturnType<typeof readLocalColor>>;
const button = 'rounded-md bg-[var(--bg-field)] px-2 py-1 hover:bg-[var(--bg-hover)] disabled:opacity-40';
const point = (e: React.PointerEvent<SVGSVGElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  const pct = (v: number) => Math.min(100, Math.max(0, v * 100));
  return { x: pct((e.clientX - r.left) / r.width), y: pct((e.clientY - r.top) / r.height) };
};

/** The still is a picking surface only. The stage previews each gesture on the actual clip. */
export function LocalColor({ host, look, id, zh }: { host: ColorHost; look: Look; id: string; zh: boolean }) {
  const label = (cn: string, en: string) => zh ? cn : en;
  const current = look.common(read => read('--of-local'));
  const saved = readLocalColor(current === MIXED ? undefined : current);
  const [draft, setDraft] = React.useState<Selection | null>(null);
  const [frame, setFrame] = React.useState<{ canvas: HTMLCanvasElement; url: string } | null>(null);
  const [picking, setPicking] = React.useState(false);
  const [highlight, setHighlight] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const filter = 'selection-' + React.useId().replace(/[^a-z0-9]/gi, '');
  const v = draft ?? saved;
  const edit = (value: Selection | null) => () => ({ '--of-local': value ? localValue(value) : null });
  const pending = React.useRef<Look | null>(null);
  const preview = (value: Selection | null) => { pending.current = look; setDraft(value); look.preview(edit(value)); };
  const revert = () => { setDraft(null); pending.current?.revert(); pending.current = null; };
  React.useEffect(() => () => { pending.current?.revert(); }, []);
  const commit = (value: Selection | null) => {
    if ((value ? localValue(value) : undefined) === current) { revert(); return; }
    pending.current = null;
    setDraft(null);
    look.commit(edit(value));
  };
  const captureId = React.useRef(0);
  React.useLayoutEffect(() => {
    const clear = () => {
      captureId.current++;
      setFrame(null);
      setPicking(false);
      setHighlight(false);
      setBusy(false);
      setNotice('');
    };
    const unsubscribe = host.playhead?.store.subscribe(clear);
    return () => { captureId.current++; unsubscribe?.(); };
  }, [host.playhead, id]);
  const capture = async (pick = true) => {
    const seq = ++captureId.current;
    setBusy(true);
    setNotice('');
    const result = await host.captureFrame?.(id, 'picker').catch(() => null);
    if (seq !== captureId.current) return;
    setBusy(false);
    if (!result || result.frame.clipId !== id || result.frame.purpose !== 'picker') {
      setFrame(null);
      setNotice(label(gradeZh.localWait, 'Pause on this clip and wait for a frame.'));
      return;
    }
    const { canvas } = result;
    setFrame({ canvas, url: canvas.toDataURL() });
    setPicking(pick);
    setHighlight(!pick);
  };
  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !frame) return;
    const { x, y } = point(e);
    if (!picking && v?.mask) {
      e.currentTarget.setPointerCapture(e.pointerId);
      preview({ ...v, x, y });
      return;
    }
    if (!picking) return;
    const c = frame.canvas;
    const pixel = c.getContext('2d')!.getImageData(Math.min(c.width - 1, Math.floor(x * c.width / 100)), Math.min(c.height - 1, Math.floor(y * c.height / 100)), 1, 1).data;
    const hue = pickedHue(pixel[0], pixel[1], pixel[2]);
    if (hue == null || !pixel[3]) { setNotice(label(gradeZh.invalidHue, 'Choose a more colourful, opaque point.')); return; }
    setNotice('');
    setPicking(false);
    setHighlight(true);
    commit({ range: 24, rx: 18, ry: 32, feather: 28, shift: 0, lightness: 0, saturation: 0, mask: 0, ...v, hue, x, y });
  };
  const slider = (key: keyof Selection, cn: string, en: string, neutral = 0) => {
    if (!saved) return null;
    const [min, max] = localLimits[key];
    const changed = (apply: (base: number) => number) => ({ ...saved, [key]: Math.min(max, Math.max(min, Math.round(apply(saved[key])))) });
    return <SliderField label={label(cn, en)} row={`local-${key}`} min={min} max={max} neutral={neutral} step={1}
      unit={key === 'shift' || key === 'range' ? '°' : '%'} value={saved[key]}
      onPreview={(_, apply) => preview(changed(apply))} onCommit={(_, apply) => commit(changed(apply))} onRevert={revert} />;
  };
  React.useEffect(() => {
    if (!picking && !draft) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setPicking(false);
      setNotice('');
      setDraft(null);
      pending.current?.revert();
      pending.current = null;
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [picking, !!draft]);
  const w = frame?.canvas.width ?? 1, h = frame?.canvas.height ?? 1;
  return <div data-local-color="" className="mt-2 flex flex-col gap-2 border-t border-[var(--border)] pt-2 text-[11px]">
    <div className={fieldStyles.part}><h4>{label('局部调色', 'Local color')}</h4>
      {saved && <button type="button" className={button} onClick={() => { setFrame(null); setPicking(false); setHighlight(false); commit(null); }}>{label('重置局部', 'Reset local')}</button>}
    </div>
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" className={button} disabled={busy} onClick={() => void capture()}>{label('吸管取色', 'Pick color')}</button>
      {saved && <><span className="size-3 rounded-full border border-white/25" style={{ background: `hsl(${saved.hue} 78% 52%)` }} />
        <button type="button" className={button} aria-pressed={highlight && !picking} onClick={() => { if (!frame) { void capture(false); return; } setPicking(false); setHighlight(!highlight); }}>{label('范围高亮', 'Highlight')}</button>
        <button type="button" className={button} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); preview(null); }} onLostPointerCapture={revert}>{label('按住看原图', 'Hold before')}</button></>}
    </div>
    {frame && <svg viewBox={`0 0 ${w} ${h}`} className="w-full touch-none rounded-md" style={{ cursor: picking ? 'crosshair' : v?.mask ? 'move' : 'default' }}
      onPointerDown={down} onPointerMove={e => { if (v && pending.current && e.currentTarget.hasPointerCapture(e.pointerId)) preview({ ...v, ...point(e) }); }}
      onPointerUp={e => { if (v && pending.current && e.currentTarget.hasPointerCapture(e.pointerId)) commit({ ...v, ...point(e) }); }} onPointerCancel={revert}>
      {v && !picking && <defs><filter id={filter} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB"
        dangerouslySetInnerHTML={{ __html: localSteps(v, { x: 0, y: 0, w, h }, null, highlight) }} /></defs>}
      <image href={frame.url} width={w} height={h} filter={v && !picking ? `url(#${filter})` : undefined} />
      {!!v?.mask && !picking && <ellipse cx={v.x*w/100} cy={v.y*h/100} rx={v.rx*w/100} ry={v.ry*h/100} fill="none" stroke="white" vectorEffect="non-scaling-stroke" strokeDasharray="5 3" />}
    </svg>}
    <span className="text-[var(--text-muted)]">{notice || (picking ? label(gradeZh.pickHue, 'Click a color above.') : v?.mask ? label(gradeZh.fixedWindow, 'Static window. Drag to position.') : saved ? label(gradeZh.sameHue, 'All matching colors selected.') : label(gradeZh.chooseColor, 'Sample a hue from this frame.'))}</span>
    {saved && <>
      {slider('range', '颜色范围', 'Hue range', 24)}
      <label className="flex items-center gap-2"><input type="checkbox" checked={!!saved.mask} onChange={e => commit({ ...saved, mask: Number(e.target.checked) })} />{label('柔边区域', 'Soft window')}</label>
      {slider('shift', '局部色相', 'Local hue')}
      {slider('saturation', '局部饱和度', 'Local saturation')}
      {slider('lightness', '局部明度', 'Local lightness')}
      {!!saved.mask && <>
        {slider('feather', '羽化', 'Feather', 28)}
        {slider('rx', '水平半径', 'Horizontal radius', 18)}{slider('ry', '垂直半径', 'Vertical radius', 32)}
        {slider('x', '中心 X', 'Centre X', 50)}{slider('y', '中心 Y', 'Centre Y', 50)}
      </>}
    </>}
  </div>;
}
