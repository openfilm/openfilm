/**
 * A person's own color presets, over the library's filters: a clip's whole color (sliders, curves, wheels, filter, LUT,
 * finish) saved under a name and worn by any clip of any project. Each is drawn on the picture of the clip in hand; the
 * pointer on one shows the clip wearing it, a press puts it on, and the two small buttons over it rename it and delete
 * it (which can be taken back while the panel says so).
 */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { useLanguage, type useT } from 'openfilm/studio/react';
import { colorPresetFile, useColorPresets, type ColorPreset, type ColorPresetInput } from 'openfilm/studio';
import type { Motion } from '@openfilm/film/page';
import { lookOf, lookPaths, lookTable, lookWrite, missingLutOriginal, throughTable, wearsLook, type ClipLook, type ColorClip, type ColorFilter, type ColorText, type ColorWrite } from '../lib/clip-color';
import { STANDARD, readColorTexts, type ColorHost } from '../lib/color-files';
import { colorPropsOf, withoutKeysOf } from '../lib/color-keys';
import { momentOf, withMotions } from '../lib/color-moment';
import { Note, OwnTile, Section, Tiles, fieldStyles } from './inspector-fields';

type T = ReturnType<typeof useT>;
/** How long the pointer rests on one before the picture wears it, as with a filter (ms). */
const TRY_AFTER = 90;

const lookFrom = async (p: ColorPreset): Promise<ClipLook> => ({
  layer: p.layer, ...(p.over ? { over: p.over } : {}), finish: p.finish,
  after: await Promise.all(p.after.map(async ({ path, file, originalFile }) => ({
    path, text: await colorPresetFile(file),
    ...(originalFile ? { originalText: await colorPresetFile(originalFile) } : {}),
  }))),
});

/** A name not taken: `base` and the first number free. */
export function freeName(base: string, taken: readonly { name: string }[]): string {
  const names = new Set(taken.map((p) => p.name));
  for (let n = 1; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** The color of `clip` as a preset is saved: null when it has none. One that moves is saved as it is `at` seconds of the clip. */
export async function presetOf(host: ColorHost, clip: ColorClip, name: string, moves: { motion: Motion; at: number; filter: (slug: string) => ColorFilter | null }): Promise<ColorPresetInput | null> {
  const text = await readColorTexts(host.projectId, lookPaths(clip));
  const now = momentOf(clip, moves.motion, moves.at, text, moves.filter, STANDARD);
  const look = lookOf(now.clip, (path) => now.files.find((f) => f.path === path)?.text ?? text(path));
  return look && { name, ...look, table: lookTable(look, STANDARD) };
}

/** A picture through a look's table, as its tile shows it. */
function Through({ picture, table }: { picture: string; table: string }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    let on = true;
    const img = new Image();
    img.decoding = 'async';
    img.src = picture;
    img.decode().then(() => {
      const c = ref.current, g = on && c?.getContext('2d', { willReadFrequently: true });
      if (!c || !g) return;
      const k = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
      g.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
      const px = g.getImageData(0, 0, c.width, c.height);
      throughTable(table, px.data);
      g.putImageData(px, 0, 0);
    }, () => { /* the tile stays empty: it has its name */ });
    return () => { on = false; };
  }, [picture, table]);
  return <canvas ref={ref} width={198} height={132} />;
}

export function ColorPresets({ clips, motions, text, ready, picture, fresh, show, write, revert, t }: {
  clips: readonly ColorClip[]; text: ColorText; ready: boolean; picture: string | null; t: T;
  /** Their keyframes, in their order. */
  motions: readonly Motion[];
  /** The one saved just now: its name is there to be typed over. */
  fresh: string | null;
  show: (w: ColorWrite) => void; write: (w: ColorWrite) => Promise<boolean>; revert: () => void;
}) {
  const store = useColorPresets();
  const lang = useLanguage();
  const latest = React.useRef({ clips, text, motions });
  latest.current = { clips, text, motions };
  const [gone, setGone] = React.useState<ColorPresetInput | null>(null);
  const [failed, setFailed] = React.useState(false);
  const trying = React.useRef<number | undefined>(undefined);
  const asked = React.useRef(0);
  React.useEffect(() => () => { window.clearTimeout(trying.current); asked.current++; }, []);
  const worn = async (p: ColorPreset, then: (w: ColorWrite) => unknown) => {
    const mine = ++asked.current;
    const look = await lookFrom(p);
    if (mine !== asked.current) return;
    /* it is all of the color: none of what was there goes on moving */
    const now = latest.current;
    await then(withMotions(lookWrite(now.clips, look, now.text, STANDARD), now.clips, (c) => now.motions[now.clips.indexOf(c)] ?? {}, (m) => withoutKeysOf(m, colorPropsOf(m))));
  };
  const tryOn = (p: ColorPreset | null) => {
    window.clearTimeout(trying.current);
    trying.current = window.setTimeout(() => {
      if (p) void worn(p, show).catch(() => { /* a press says why */ });
      else { asked.current++; revert(); }
    }, TRY_AFTER);
  };
  const doing = (what: Promise<unknown>) => { setFailed(false); what.catch(() => setFailed(true)); };
  const remove = async (p: ColorPreset) => {
    const look = await lookFrom(p);
    await store.remove(p.id);
    setGone({ name: p.name, ...look, table: p.table });
  };
  if (!store.presets.length && !gone) return null;
  const words = { rename: t('plugin.cut.videoEffects.renamePreset'), remove: t('plugin.cut.videoEffects.deletePreset') };
  return (
    <Section id="color-mine" title={t('plugin.cut.inspector.colorMine')}>
      <div onMouseLeave={() => tryOn(null)}>
        <Tiles cols={3} ratio={1.5} label={t('plugin.cut.inspector.colorMine')} data-color-presets="">
          {store.presets.map((p) => (
            <OwnTile key={p.id} name={p.name} words={words} renaming={p.id === fresh} data-color-preset={p.id}
              on={ready && clips.every((c, i) => !colorPropsOf(motions[i] ?? {}).length && wearsLook(c, { ...p, after: p.after.map(({ path }) => ({ path, text: '' })) }, text))}
              onPick={() => { window.clearTimeout(trying.current); doing(worn(p, write)); }} onHover={(over) => { if (over) tryOn(p); }}
              onRename={(name) => doing(store.rename(p.id, name))} onRemove={() => doing(remove(p))}>
              {picture && p.table ? <Through picture={picture} table={p.table} /> : null}
            </OwnTile>
          ))}
        </Tiles>
      </div>
      {gone ? (
        <Note role="status">
          {t('plugin.cut.inspector.colorPresetGone').replace('{name}', gone.name)}{' '}
          <button type="button" className={fieldStyles.link} onClick={() => { setGone(null); doing(store.save(gone)); }}>{t('plugin.cut.inspector.colorPresetBack')}</button>
        </Note>
      ) : null}
      {clips.some((c) => missingLutOriginal(c, text)) ? (
        <Note role="status">{lang.startsWith('zh')
          ? gradeZh.originalUnavailable
          : 'The original LUT is missing. The baked look still plays, but strength and skin protection cannot be adjusted.'}</Note>
      ) : null}
      {failed ? <Note bad>{t('plugin.cut.inspector.colorPresetFailed')}</Note> : null}
    </Section>
  );
}
