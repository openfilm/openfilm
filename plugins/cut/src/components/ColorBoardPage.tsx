/**
 * The color board, a page of the color: the field (adjust/ColorBoard) with its four pucks, and under it the same numbers
 * to be typed. Its color is the log wheels' and the whole picture's white balance (lib/color-board), its brightness the
 * exposure, shadows, brilliance and highlights sliders; its saturation has the saturation slider for the whole picture,
 * and a number of its own for each part (src/color/adjust zoneSaturationOf).
 */
import * as React from 'react';
import type { useT } from 'openfilm/studio/react';
import { ADJUST_RANGE, type Adjust, type AdjustKey, type Wheel, type Zone } from 'openfilm/color';
import { ColorBoard, type BoardKind } from '../adjust/ColorBoard';
import { hueColor } from '../adjust/Wheels';
import { BOARD_ZONES, REST, pushOf, pushed, type BoardZone, type Push } from '../lib/color-board';
import type { ColorWrite } from '../lib/clip-color';
import { colorProp, type ColorProp } from '../lib/color-keys';
import { FieldRow, NumField, Segmented, fieldStyles } from './inspector-fields';

export const BOARD_KINDS: readonly BoardKind[] = ['color', 'saturation', 'exposure'];
/** Which slider the brightness of each part is. */
const LINE: Record<BoardZone, AdjustKey> = { overall: 'exposure', shadows: 'shadows', midtones: 'brilliance', highlights: 'highlights' };
/** What each puck changes, by the names its keyframes have. */
export const boardParts = (kind: BoardKind, zone: BoardZone): ColorProp[] => (
  kind === 'exposure' ? [colorProp(LINE[zone])]
  : kind === 'saturation' ? [colorProp(zone === 'overall' ? 'saturation' : `saturation-${zone}`)]
  : zone === 'overall' ? [colorProp('temperature'), colorProp('tint')] : [colorProp(`wheel-${zone}`)]);
export const BOARD_PARTS: readonly ColorProp[] = BOARD_KINDS.flatMap((k) => BOARD_ZONES.flatMap((z) => boardParts(k, z)));
/** Where the pucks stand across, when across says nothing: the whole picture apart from its parts. */
const PLACE: Record<BoardZone, number> = { overall: 0.12, shadows: 0.43, midtones: 0.66, highlights: 0.89 };

const kept = (): BoardKind => { try { const k = localStorage.getItem('openfilm.inspector.board') as BoardKind; return BOARD_KINDS.includes(k) ? k : 'color'; } catch { return 'color'; } };

export function ColorBoardPage({ wheels, adjust, saturation, ready, held, moves, mark, nav, slider, setWheel, setSliders, setSaturation, show, write, revert, t }: {
  /** The first clip's, as the wheels show them; what is set is written to all of those picked. */
  wheels: Record<BoardZone, Wheel>; adjust: Adjust; saturation: Record<Zone, number>;
  ready: boolean; held: (parts: readonly ColorProp[]) => boolean; moves: (parts: readonly ColorProp[]) => boolean;
  mark: (parts: readonly ColorProp[]) => React.ReactNode; nav: (parts: readonly ColorProp[]) => React.ReactNode;
  /** The row of a slider the board shows too, under the part's name. */
  slider: (zone: BoardZone, kind: Exclude<BoardKind, 'color'>, label: string) => React.ReactNode;
  setWheel: (zone: BoardZone, w: Wheel) => ColorWrite | null;
  setSliders: (set: Partial<Adjust>) => ColorWrite | null; setSaturation: (zone: Zone, v: number) => ColorWrite | null;
  show: (w: ColorWrite | null) => void; write: (w: ColorWrite | null) => Promise<boolean>; revert: () => void; t: ReturnType<typeof useT>;
}) {
  const [kind, setKindState] = React.useState<BoardKind>(kept);
  const setKind = (k: string) => { setKindState(k as BoardKind); try { localStorage.setItem('openfilm.inspector.board', k); } catch { /* this time only */ } };
  /* how each puck was last set here: a wheel keeps no angle at nothing, nor which side it was pushed from */
  const [set, setSet] = React.useState<Readonly<Record<BoardZone, Push>>>(REST);
  const name = (z: BoardZone) => t(`plugin.cut.inspector.wheelKeys.${z}`);
  const pushes = Object.fromEntries(BOARD_ZONES.map((z) => [z, pushOf(z, wheels[z], set[z])])) as Record<BoardZone, Push>;

  const push = (z: BoardZone, next: Push) => { const p = { angle: Math.round(next.angle), amount: Math.round(next.amount) }; setSet((s) => ({ ...s, [z]: p })); return setWheel(z, pushed(z, wheels[z], p)); };
  const range = (z: BoardZone) => ADJUST_RANGE[LINE[z]];
  const level = (z: BoardZone) => (kind === 'exposure' ? adjust[LINE[z]] / range(z).max : (z === 'overall' ? adjust.saturation : saturation[z]) / 100);
  const setLevel = (z: BoardZone, y: number) => {
    if (kind === 'exposure') { const r = range(z); return setSliders({ [LINE[z]]: Math.round(y * r.max / r.step) * r.step }); }
    return z === 'overall' ? setSliders({ saturation: Math.round(y * 100) }) : setSaturation(z, Math.round(y * 100));
  };
  const change = (z: BoardZone, x: number, y: number) => (kind === 'color' ? push(z, { angle: x * 360, amount: y * 100 }) : setLevel(z, y));
  const parts = BOARD_ZONES.flatMap((z) => boardParts(kind, z));
  const amount = (z: BoardZone) => (kind === 'exposure' && z === 'overall' ? `${adjust.exposure} EV` : `${Math.round(level(z) * 100)}%`);

  return (
    <>
      <div className={fieldStyles.part}>
        <Segmented label={t('plugin.cut.inspector.workspace.pages.board')} value={kind} onChange={setKind}
          options={BOARD_KINDS.map((k) => ({ value: k, label: t(`plugin.cut.inspector.boardKinds.${k}`), changed: moves(BOARD_ZONES.flatMap((z) => boardParts(k, z))) }))} />
        {nav(parts)}
      </div>
      <ColorBoard kind={kind} label={t(`plugin.cut.inspector.boardKinds.${kind}`)} disabled={!ready || held(parts)} step={[1 / 360, 0.01]}
        pucks={BOARD_ZONES.map((z) => (kind === 'color'
          ? { zone: z, label: name(z), x: pushes[z].angle / 360, y: pushes[z].amount / 100, said: `${pushes[z].angle}°, ${pushes[z].amount}%` }
          : { zone: z, label: name(z), x: PLACE[z], y: level(z), said: amount(z) }))}
        onPreview={(z, x, y) => show(change(z, x, y))} onCommit={(z, x, y) => { void write(change(z, x, y)); }} onRevert={revert}
        onReset={(z) => { void write(kind === 'color' ? push(z, { angle: REST[z].angle, amount: 0 }) : setLevel(z, 0)); }} />
      {BOARD_ZONES.map((z) => {
        if (kind !== 'color') return <React.Fragment key={z}>{slider(z, kind, name(z))}</React.Fragment>;
        const of = boardParts('color', z), now = pushes[z], [r, g, b] = hueColor(now.angle / 360), off = !ready || held(of);
        const set = (next: Partial<Push>) => push(z, { ...now, ...next });
        return (
          <FieldRow key={z} label={name(z)} nav={mark(of)} data-board-row={z} onNameDoubleClick={() => { if (!off) void write(push(z, { angle: REST[z].angle, amount: 0 })); }}>
            <NumField label={`${name(z)} · ${t('plugin.cut.inspector.boardAngle')}`} value={ready ? now.angle : undefined} min={0} max={360} unit="°" disabled={off}
              prefix={<span className="h-2.5 w-2.5 rounded-full" style={{ background: `rgb(${[r, g, b].map((v) => Math.round(70 + v * 160)).join(' ')})` }} />}
              onPreview={(v) => show(set({ angle: v }))} onCommit={(v) => { void write(set({ angle: v })); }} onRevert={revert} />
            <NumField label={`${name(z)} · ${t('plugin.cut.inspector.boardAmount')}`} value={ready ? now.amount : undefined} min={-100} max={100} unit="%" prefix="±" disabled={off}
              onPreview={(v) => show(set({ amount: v }))} onCommit={(v) => { void write(set({ amount: v })); }} onRevert={revert} />
          </FieldRow>
        );
      })}
    </>
  );
}
