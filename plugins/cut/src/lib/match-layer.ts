import { MATCH_OP, cdlAtStrength, cdlXml, chainOf, elementsOf, newCtf, ownIn, setOp, withChain, withoutLayer } from 'openfilm/color';
import { withDeclarations } from '@openfilm/film/page';
import { matchLayerPathFor, matchLayersFor } from './match-path.mjs';
import { colorBase, fixedLayers, keptApart, layerWrite, type ColorClip, type ColorText, type ColorWrite } from './clip-color.ts';
export { fixedLayers };

export type MatchFit = { base: Parameters<typeof cdlAtStrength>[0]; strength: number };

export { matchLayerPathFor, matchLayersFor };

/** Detach references only. Another clip or an undo may still need either generation of the file. */
export function clearMatchWrite(clips: readonly ColorClip[], text?: ColorText): ColorWrite {
  const styles = clips.flatMap(({ id, style }) => {
    const chain = chainOf(style);
    const layers = fixedLayers({ id, style }, text);
    if (!layers.length) return [];
    const remaining = withChain(style, layers.reduce(withoutLayer, chain));
    return [{ id, style: withDeclarations(remaining ?? '', { '--of-match-file': null }) || null, expect: style || null }];
  });
  return { styles, files: [] };
}

export function matchTargets(clips: readonly ColorClip[], referenceId?: string) {
  return clips.filter((clip) => clip.id !== referenceId);
}

/** The rendered CDL alone cannot recover the original fit at zero, or its power from the older measured format. */
function matchXml({ base, strength }: MatchFit): string {
  const values = [strength, ...base.slope, ...base.offset, ...base.power, base.saturation];
  return cdlXml('match-cdl', {
    ...cdlAtStrength(base, strength / 100),
    description: `OpenFilm match v1 ${values.join(' ')}`,
  });
}

export function savedMatch(text: string | null | undefined): MatchFit | null {
  if (!text) return null;
  const op = elementsOf(text).find((e) => e.name === 'match-cdl');
  if (!op) return null;
  const xml = text.slice(op.from, op.to);
  const values = /<Description>OpenFilm match v1 ([^<]+)<\/Description>/.exec(xml)?.[1]?.split(' ').map(Number);
  if (!values || values.length !== 11 || !values.every(Number.isFinite)) return null;
  const strength = values[0]!;
  if (!Number.isInteger(strength) || strength < 0 || strength > 100) return null;
  const triple = (i: number): [number, number, number] => [values[i]!, values[i + 1]!, values[i + 2]!];
  const fit = { strength, base: { slope: triple(1), offset: triple(4), power: triple(7), saturation: values[10]! } };
  // Ignore stale metadata if the operator was edited outside the inspector.
  return matchXml(fit).trim() === xml ? fit : null;
}

export function matchWrite(clips: readonly ColorClip[], text: ColorText, fits: ReadonlyMap<string, MatchFit>, standard: Readonly<Record<string, string>>, film: readonly ColorClip[] = clips): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  for (const clip of clips) {
    const fit = fits.get(clip.id);
    if (!fit) continue;
    const { id } = clip;
    let style = clip.style;
    // The three-moment match lived in the manual grade. Keep just its other operations.
    const worn = ownIn(chainOf(style), id), old = worn && text(worn);
    if (old && elementsOf(old).some(op => op.name === MATCH_OP)) {
      const clean = layerWrite([clip], text, 'own', () => setOp(old, MATCH_OP, null), standard);
      style = clean.styles[0]!.style ?? undefined;
      out.files.push(...clean.files.filter(f => f.clipId !== undefined));
    }
    const chain = chainOf(style), layers = fixedLayers(clip, text), source = layers[0];
    const path = matchLayerPathFor(id);
    const next = chain.filter(p => p === source || !layers.includes(p)).map(p => p === source ? path : p);
    const base = source && text(source);
    const name = path.slice('looks/'.length, -4);
    const layer = base ? base.replace(/(<ProcessList\b[^>]*\bid=")[^"]*"/, `$1${name}"`) : newCtf(name);
    const match = layerWrite([{ id, style: withChain(style, next) ?? undefined }], p => p === path && source !== path ? null : text(p), path,
      () => setOp(layer, 'match-cdl', matchXml(fit)), standard);
    for (const f of match.files) {
      if (f.path === path) out.files.push({ ...f, clipId: id });
      else if (!out.files.some(other => other.path === f.path)) out.files.push(f);
    }
    out.styles.push({ id, style: match.styles[0]!.style, expect: clip.style || null });
  }
  out.base = colorBase(clips, text);
  return keptApart(out, [...film, ...clips.filter(c => !film.some(other => other.id === c.id))], text);
}
