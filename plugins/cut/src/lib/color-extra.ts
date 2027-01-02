import {
  BALANCE_OP, MATCH_OP, cdlAtStrength, cdlXml, elementsOf, exportableCdl, measuredOf, setOp, withMeasured,
  withChannelMixer, withContrastPivot, withExtraHueCurve, withMonochrome,
} from 'openfilm/color';
import { colorBase, layerWrite, ownPath, wornPath, type ColorClip, type ColorText, type ColorWrite } from './clip-color';
import { STANDARD } from './color-files';

export const extraId = (clip: ColorClip) => ownPath(clip).split('/').pop()!.replace(/\.ctf$/, '');

/** All extra controls use the same atomic, undoable project-file writer as the original panel. */
export function extraLayerWrite(
  clips: readonly ColorClip[],
  text: ColorText,
  edit: (old: string | null, clip: ColorClip, id: string) => string,
): ColorWrite {
  return layerWrite(clips, text, 'own', (old, clip) => edit(old, clip, extraId(clip)), STANDARD);
}

export const channelMixerWrite = (clips: readonly ColorClip[], text: ColorText, value: Parameters<typeof withChannelMixer>[1]) =>
  extraLayerWrite(clips, text, (old, _clip, id) => withChannelMixer(old, value, id));
export const contrastPivotWrite = (clips: readonly ColorClip[], text: ColorText, value: number) =>
  extraLayerWrite(clips, text, (old, _clip, id) => withContrastPivot(old, value, id));
export const extraHueWrite = (clips: readonly ColorClip[], text: ColorText, kind: 'satLum' | 'lumLum', points: [number, number][]) =>
  extraLayerWrite(clips, text, (old, _clip, id) => withExtraHueCurve(old, kind, points, id));
export const monochromeWrite = (clips: readonly ColorClip[], text: ColorText, value: Parameters<typeof withMonochrome>[1]) =>
  extraLayerWrite(clips, text, (old, _clip, id) => withMonochrome(old, value, id));

/** Import one CDL as the clip's measured balance, replacing the alternative match operation. */
export function importCdlWrite(clips: readonly ColorClip[], text: ColorText, cdl: Parameters<typeof cdlAtStrength>[0], like: string): ColorWrite {
  return extraLayerWrite(clips, text, (old, _clip, id) => {
    const withoutMatch = withMeasured(withMeasured(old, MATCH_OP, null, id), BALANCE_OP, null, id);
    const first = elementsOf(withoutMatch)[0]?.name;
    const description = `100 % of slope ${cdl.slope.join(' ')}, offset ${cdl.offset.join(' ')}, saturation ${cdl.saturation}, like ${like}`;
    return setOp(withoutMatch, BALANCE_OP, cdlXml(BALANCE_OP, { ...cdl, description }), first ? { before: first } : {});
  });
}

/** Export only an ASC CDL that is actually present, including its worn strength. */
export function cdlForClip(clip: ColorClip, text: ColorText) {
  const old = text(wornPath(clip)) ?? null;
  const measured = measuredOf(old, MATCH_OP) ?? measuredOf(old, BALANCE_OP);
  const plain = exportableCdl(old);
  return plain ? { cdl: plain, name: measured?.like ?? clip.id } : null;
}

export const extraColorBase = colorBase;
