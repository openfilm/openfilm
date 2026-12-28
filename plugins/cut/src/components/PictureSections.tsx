/**
 * What a video or a still has on the stage besides its place, its crop and its color: turned over, the stage behind it
 * filled, and its finish (sharpness, clarity, grain, a vignette). Each is a declaration of the clip's own style
 * (SPEC.md `--of-flip`, `--of-fill`, `--of-sharpen`…), read and written through a Look.
 */
import * as React from 'react';
import { CopyCheck, FlipHorizontal2, FlipVertical2, RotateCw } from 'lucide-react';
import type { useT } from 'openfilm/studio/react';
import { FINISH, finishCss, finishOf, inLayer, stageFill, type Flip, type FinishKey } from '@openfilm/film/page';
import type { ClipKeys, ClipsKeys } from '../lib/clip-keys';
import { editNumber, numbersAt, stillColor, type ColorProp } from '../lib/color-keys';
import type { Look, LookEdit } from '../lib/look';
import { MIXED, type Mixed } from '../lib/mixed';
import { ColorField, FieldRow, ICON, IconGroup, Note, Section, Segmented, SliderField, fieldStyles, type FieldApply } from './inspector-fields';

type T = ReturnType<typeof useT>;

/* ───────────── turned, and turned over ───────────── */

/** A quarter turn, and, for what can be turned over, across and down. */
export function TurnButtons({ t, onTurn, flip, onFlip }: {
  t: T;
  onTurn: () => void;
  flip?: Flip | null | Mixed;
  onFlip?: (axis: 'x' | 'y', to: boolean) => void;
}) {
  const over = (axis: 'x' | 'y') => flip !== MIXED && Boolean(flip?.[axis]);
  return (
    <IconGroup label={t('plugin.cut.inspector.turn')} items={[
      { id: 'turn', label: t('plugin.cut.inspector.turn90'), icon: <RotateCw size={ICON} />, onClick: onTurn },
      ...(onFlip ? [
        { id: 'flip-x', label: t('plugin.cut.inspector.flipX'), icon: <FlipHorizontal2 size={ICON} />, on: over('x'), onClick: () => onFlip('x', !over('x')) },
        { id: 'flip-y', label: t('plugin.cut.inspector.flipY'), icon: <FlipVertical2 size={ICON} />, on: over('y'), onClick: () => onFlip('y', !over('y')) },
      ] : []),
    ]} />
  );
}

/* ───────────── behind it ───────────── */

/** Colors to pick at once; any other is the field's. */
const SWATCHES = ['#ffffff', '#8e8e93', '#1c1c1e', '#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2'];
const LAST_COLOR = 'openfilm.inspector.backdrop';
const lastColor = () => { try { return localStorage.getItem(LAST_COLOR) || SWATCHES[0]!; } catch { return SWATCHES[0]!; } };
const keepColor = (v: string) => { try { localStorage.setItem(LAST_COLOR, v); } catch { /* this time only */ } };

/**
 * The stage behind the picture: left as it is, the picture itself blurred, how strongly, or a color. `whole`: the
 * picture's box is the stage's (or not known), so a picture that fills its box is shown whole for there to be a behind.
 * `hidden`: the picture covers all of it, which is said once there is something to see. `onAll`: the same behind every
 * other video and still of the film.
 */
export function BackdropSection({ look, t, whole, hidden = false, others = 0, onAll }: {
  look: Look;
  t: T;
  whole: boolean;
  hidden?: boolean;
  others?: number;
  onAll?: (fill: string | null) => Promise<string | null>;
}) {
  const [said, setSaid] = React.useState<{ text: string; bad: boolean } | null>(null);
  const raw = look.common((read) => read('--of-fill')?.trim() || null);
  const fill = look.common((read) => stageFill(read('--of-fill')));
  const kind = fill === MIXED ? MIXED : !fill ? 'none' : 'blur' in fill ? 'blur' : 'color';
  React.useEffect(() => { setSaid(null); }, [raw]);
  const put = (value: string | null): LookEdit => (read) => ({
    '--of-fill': value,
    ...(value && whole && /^(cover|fill)$/.test(read('object-fit') ?? '') ? { 'object-fit': 'contain' } : {}),
  });
  const pick = (next: string) => look.commit(put(next === 'none' ? null : next === 'blur' ? 'blur' : lastColor()));
  const blurAt = (apply: FieldApply): LookEdit => (read) => {
    const now = stageFill(read('--of-fill'));
    const n = Math.max(0, Math.min(100, Math.round(apply(now && 'blur' in now ? now.blur : 50))));
    return { '--of-fill': n === 50 ? 'blur' : `blur ${n}` };
  };
  const paint = (color: string) => { keepColor(color); look.commit(put(color)); };
  const color = fill !== MIXED && fill && 'color' in fill ? fill.color : null;
  const all = async () => {
    if (!onAll || raw === MIXED) return;
    const failed = await onAll(raw);
    setSaid({ text: failed ?? t('plugin.cut.inspector.colorApplied').replace('{n}', String(others)), bad: Boolean(failed) });
  };
  return (
    <Section id="backdrop" title={t('plugin.cut.inspector.backdrop')} aside={onAll && others && raw !== MIXED ? (
      <button type="button" onClick={() => { void all(); }} title={t('plugin.cut.inspector.backdropAllTip')} className={fieldStyles.link}>
        <CopyCheck size={13} aria-hidden />{t('plugin.cut.inspector.applyAll')}
      </button>
    ) : null}>
      <Segmented label={t('plugin.cut.inspector.backdrop')} value={kind} onChange={pick} options={[
        { value: 'none', label: t('plugin.cut.inspector.colorNone') },
        { value: 'blur', label: t('plugin.cut.inspector.backdropBlur') },
        { value: 'color', label: t('plugin.cut.inspector.color') },
      ]} />
      {fill !== MIXED && fill && 'blur' in fill ? (
        <SliderField label={t('plugin.cut.inspector.effectAmount')} value={Math.round(fill.blur)} min={0} max={100} neutral={0} reset={50}
          onPreview={(_, apply) => look.preview(blurAt(apply))} onCommit={(_, apply) => look.commit(blurAt(apply))} onRevert={() => look.revert()} />
      ) : null}
      {color != null ? (
        <>
          <div role="radiogroup" aria-label={t('plugin.cut.inspector.backdropColors')} className={fieldStyles.dots}>
            {SWATCHES.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color.toLowerCase() === c} aria-label={c.toUpperCase()} onClick={() => paint(c)}><span style={{ background: c }} /></button>
            ))}
          </div>
          <FieldRow label={t('plugin.cut.inspector.color')}>
            <ColorField label={t('plugin.cut.inspector.color')} value={color} opaque onPreview={(c) => look.preview(() => ({ '--of-fill': c }))} onCommit={paint} />
          </FieldRow>
        </>
      ) : null}
      {said ? <Note role="status" bad={said.bad}>{said.text}</Note>
        : hidden && kind !== 'none' && kind !== MIXED ? <Note>{t('plugin.cut.inspector.backdropHidden')}</Note> : null}
    </Section>
  );
}

/* ───────────── its finish ───────────── */

/**
 * The sliders of a picture's finish, `keys` of them in order; `layer`: that of one of its color's layers. `moves`: the
 * clips' keyframes, which a number of it may move by, and the mark of its row (named as the first layer's).
 */
export function FinishFields({ look, t, keys, layer = 1, disabled = false, moves }: {
  look: Look; t: T; keys: readonly FinishKey[]; layer?: number; disabled?: boolean;
  moves?: { one?: ClipKeys | null; each?: ClipsKeys | null; mark?: (prop: ColorProp) => React.ReactNode };
}) {
  return (
    <>
      {keys.map((key) => {
        const prop = `--of-${inLayer(key, layer)}`, moved = `of-${inLayer(key, layer)}` as ColorProp;
        const one = moves?.one?.motion[moved]?.length ? moves.one : null;
        const each = moves?.each?.motions.some((m) => m[moved]?.length) ? moves.each : null;
        const value = one ? Math.round(numbersAt(one.motion, moved, one.at ?? 0)![0]! * 100) : look.common((read) => finishOf(prop, read(prop)));
        const min = FINISH[key].min * 100;
        const within = (n: number) => Math.max(min, Math.min(100, Math.round(n)));
        const at = (apply: FieldApply): LookEdit => (read) => ({ [prop]: finishCss(within(apply(one ? value as number : finishOf(prop, read(prop)) ?? 0))) });
        /* one that moves is shown still, as it is changed, at the moment it is changed at */
        const show = (apply: FieldApply) => look.preview(one || each ? (read, i) => ({ ...at(apply)(read, i), animation: stillColor(read('animation'), moved) }) : at(apply));
        const change = (apply: FieldApply) => (v: number) => within(apply(v * 100)) / 100;
        const save = (apply: FieldApply) => {
          if (one) {
            const next = editNumber(one.motion, moved, one.at, one.frame, change(apply));
            if (next) one.commit(next, {}); else look.revert();
          } else if (each) {
            each.commit(look.take(at(apply)).map((set, i) => (each.motions[i]![moved]?.length
              ? { motion: editNumber(each.motions[i]!, moved, 'all', 0, change(apply))!, set: {} } : { motion: each.motions[i]!, set })));
          } else look.commit(at(apply));
        };
        const nav = moves?.mark?.(`of-${key}`);
        return (
          <SliderField key={key} label={t(`plugin.cut.inspector.colorKeys.${key}`)} row={moved} value={value === null ? undefined : value} min={min} max={100} neutral={0}
            {...(value === null ? { placeholder: t('plugin.cut.inspector.custom') } : {})} {...(nav ? { nav } : {})} disabled={disabled || Boolean(one && one.at == null)}
            onPreview={(_, apply) => show(apply)} onCommit={(_, apply) => save(apply)} onRevert={() => look.revert()} />
        );
      })}
    </>
  );
}
