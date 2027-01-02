/** Match selected shots to one fixed reference without replacing hand adjustments or post-output filters. */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { computeShotMatch, selectMatchCdl } from 'openfilm/color';
import { useLanguage } from 'openfilm/studio/react';
import type { ColorClip, ColorText, ColorWrite } from '../lib/clip-color';
import { STANDARD, type ColorHost } from '../lib/color-files';
import { pixelsOf, readPicture } from '../lib/auto-color';
import type { MatchReference } from '../lib/match-frame';
import { clearMatchWrite, fixedLayers, matchTargets, matchWrite, savedMatch, type MatchFit } from '../lib/match-layer';
import { SliderField, fieldStyles, type FieldApply } from './inspector-fields';
import { MIXED } from '../lib/mixed';

const MAX_SAMPLE_SIDE = 320;

function referenceOf(canvas: HTMLCanvasElement, name: string, clipId?: string): MatchReference {
  const { width, height } = canvas;
  const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  return { width, height, name, clipId, data: new Uint8Array(data), thumbUrl: canvas.toDataURL() };
}

/** Always fit from the clip's original moments, never a preview that already includes the last match. */
async function fitShot(host: ColorHost, id: string, reference: MatchReference, protectSkin: boolean, parts: { light: boolean; balance: boolean; saturation: boolean }) {
  const frames = await Promise.allSettled((host.moments?.(id) ?? []).map((url) => readPicture(url)));
  const pictures = frames.flatMap((r) => r.status === 'fulfilled' ? [r.value] : []);
  if (!pictures.length) return null;
  const rgb = Uint8Array.from(pixelsOf(pictures), (v) => Math.round(255 * v));
  const fitted = computeShotMatch(rgb, rgb.length / 3, 1, reference.data, reference.width, reference.height, {
    protectSkin, srcChannels: 3, refChannels: 4,
  }).cdl;
  return selectMatchCdl(fitted, parts);
}

/** Decodes an uploaded image file onto a <= 320px canvas, returning RGBA pixels and a lossless data URL. */
async function decodeRefFile(file: File): Promise<MatchReference> {
  let srcW = 0;
  let srcH = 0;
  let draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  let cleanup = () => {};

  if (typeof globalThis.createImageBitmap === 'function') {
    const bmp = await globalThis.createImageBitmap(file);
    srcW = bmp.width;
    srcH = bmp.height;
    draw = (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h);
    cleanup = () => bmp.close();
  } else {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode reference image'));
        el.src = url;
      });
      srcW = img.naturalWidth || img.width;
      srcH = img.naturalHeight || img.height;
      draw = (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  try {
    if (!srcW || !srcH) throw new Error('Invalid reference image dimensions');
    const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    draw(ctx, width, height);
    return referenceOf(canvas, file.name);
  } finally {
    cleanup();
  }
}

export function ColorMatchCard({
  host,
  clips,
  text,
  ready,
  write,
  show,
  revert,
  t,
  lang,
}: {
  host: ColorHost;
  clips: readonly ColorClip[];
  text: ColorText;
  ready: boolean;
  write: (w: ColorWrite) => Promise<boolean>;
  show: (w: ColorWrite) => void;
  revert: () => void;
  t: (key: string) => string;
  lang?: string;
}) {
  const language = useLanguage();
  const zh = (lang ?? language).startsWith('zh');
  const [local, setLocal] = React.useState<MatchReference | null>(null);
  const refImg = host.match ? host.match.reference : local;
  const [protectSkin, setProtectSkin] = React.useState(true);
  const [parts, setParts] = React.useState({ light: true, balance: true, saturation: true });
  const [busy, setBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [said, setSaid] = React.useState<number | null>(null);
  const [why, setWhy] = React.useState<string | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const asked = React.useRef(0);
  const selection = JSON.stringify([host.projectId, ...clips.map((c) => c.id)]);
  React.useEffect(() => {
    setBusy(false); setSaving(false); setWhy(null); setSaid(null);
    return () => { asked.current++; };
  }, [selection]);

  const targets = matchTargets(clips, refImg?.clipId);
  const applied: ColorClip[] = [];
  const active = new Map<string, MatchFit>();
  let reading = false;
  for (const clip of targets) {
    const { id } = clip;
    const path = fixedLayers(clip, text)[0];
    if (!path) continue;
    applied.push(clip);
    const current = text(path);
    if (current === undefined) reading = true;
    const fit = savedMatch(current);
    if (fit) active.set(id, fit);
  }
  const unknown = active.size !== applied.length;
  const canAdjust = ready && !unknown && active.size > 0 && !busy && !saving;
  const strength = active.values().next().value?.strength ?? 80;
  const mixed = [...active.values()].some((fit) => fit.strength !== strength);
  React.useEffect(() => {
    if (!reading) setSaid((n) => n === null || (n ? active.size === n : !applied.length) ? n : null);
  }, [applied.length, active.size, reading]);

  const writeFits = (fits: ReadonlyMap<string, MatchFit>) =>
    matchWrite(targets, text, fits, STANDARD, host.others?.([]).map(({ clip }) => clip) ?? host.clips?.() ?? clips);
  const changeStrength = (apply: FieldApply) => {
    const fits = new Map([...active].map(([id, fit]) => [id, {
      ...fit, strength: Math.max(0, Math.min(100, Math.round(apply(fit.strength)))),
    }]));
    return writeFits(fits);
  };
  const commit = async (w: ColorWrite) => {
    if (!w.files.length && !w.styles.length) { revert(); return true; }
    setSaving(true); setSaid(null);
    try { return await write(w); } finally { setSaving(false); }
  };
  const choose = async (read: () => Promise<MatchReference>) => {
    const mine = ++asked.current;
    setBusy(true); setWhy(null); setSaid(null);
    try {
      const reference = await read();
      if (mine === asked.current) (host.match?.setReference ?? setLocal)(reference);
    } catch (e) {
      if (mine === asked.current) setWhy(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  };
  const pin = () => choose(async () => {
    const start = host.playhead?.store.get();
    for (const { id } of clips) {
      const result = await host.captureFrame?.(id, 'reference');
      if (host.playhead?.store.get() !== start) break;
      if (result?.frame.clipId === id && result.frame.purpose === 'reference') {
        const { canvas, frame } = result;
        return { ...referenceOf(canvas, `${id} · ${frame.time.toFixed(3)}s`, id), frame };
      }
    }
    throw new Error(zh ? gradeZh.matchWait : 'Move the playhead onto the selected clip and wait for the frame to appear.');
  });

  const applyMatch = async () => {
    if (!refImg || !targets.length) return;
    const mine = ++asked.current;
    setBusy(true); setWhy(null); setSaid(null);
    try {
      const fits = new Map<string, MatchFit>();
      for (const clip of targets) {
        const base = await fitShot(host, clip.id, refImg, protectSkin, parts);
        if (mine !== asked.current) return;
        if (base) {
          const triple = (v: readonly number[]): [number, number, number] => [v[0] ?? 1, v[1] ?? 1, v[2] ?? 1];
          fits.set(clip.id, { base: { ...base, slope: triple(base.slope), offset: triple(base.offset), power: triple(base.power) }, strength: active.get(clip.id)?.strength ?? 80 });
        }
      }
      if (!fits.size) throw new Error(t('plugin.cut.scopesUi.noSample'));
      const ok = await commit(writeFits(fits));
      if (mine === asked.current && ok) setSaid(fits.size);
    } catch (e) {
      if (mine === asked.current) setWhy(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  };

  const clearMatch = async () => {
    setWhy(null); setSaid(null);
    const w = clearMatchWrite(applied, text);
    if (await commit(w)) setSaid(0);
  };

  return (
    <div data-color-match-card="1" className="mt-2 flex flex-col gap-2 border-t border-[var(--border)] pt-2">
      <div className="flex items-center justify-between gap-2">
        <div className={fieldStyles.part}><h4>{t('plugin.cut.matchUi.title')}</h4></div>
        {refImg && <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--text-muted)]" title={refImg.name}>{refImg.name}</span>}
        {host.match && <button type="button" data-match-action="pair" disabled={!refImg} aria-pressed={host.match.paired}
          className="shrink-0 rounded bg-[var(--bg-field)] px-2 py-1 text-[10.5px] aria-pressed:bg-[var(--accent)] aria-pressed:text-white disabled:opacity-45"
          onClick={() => host.match?.setPaired(!host.match.paired)}>{zh ? '并排' : 'Side by side'}</button>}
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        data-match-file-input="1"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void choose(() => decodeRefFile(file));
        }}
      />

      <div className="flex items-center gap-2">
        {refImg ? (
          <img
            src={refImg.thumbUrl}
            data-match-thumb="1"
            title={refImg.name}
            className="h-14 w-20 shrink-0 rounded border border-[var(--border)] bg-black object-contain"
            alt={refImg.name || 'ref'}
          />
        ) : (
          <div className="flex h-11 w-16 shrink-0 items-center justify-center rounded border border-[var(--border)] bg-[var(--bg-field)] px-1 text-center text-[9.5px] leading-[12px] text-[var(--text-faint)]">
            {t('plugin.cut.matchUi.noRef')}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <button
            type="button"
            data-match-action="pick"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            className="flex h-[24px] w-full items-center justify-center rounded-[5px] bg-[var(--bg-field)] px-2 text-[10.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            {refImg ? t('plugin.cut.matchUi.pick') : t('plugin.cut.matchUi.pickEmpty')}
          </button>
          {host.captureFrame && <button type="button" data-match-action="pin" disabled={busy || !clips.length}
            className="h-6 rounded-[5px] bg-[var(--bg-field)] text-[10.5px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            onClick={() => { void pin(); }}>{zh ? '取当前帧' : 'Pin current frame'}</button>}
          <label className="flex cursor-pointer items-center gap-1.5 text-[10px] leading-[13px] text-[var(--text-muted)]">
            <input
              type="checkbox"
              data-match-protect-skin="1"
              checked={protectSkin}
              onChange={(e) => setProtectSkin(e.currentTarget.checked)}
              className="h-3 w-3 shrink-0 accent-[var(--accent)]"
            />
            <span className="min-w-0 leading-[13px]">{t('plugin.cut.matchUi.protectSkin')}</span>
          </label>
          <div className="flex flex-wrap gap-x-2 gap-y-1" data-match-parts="1">
            {([['light', zh ? '亮度与反差' : 'Light'], ['balance', zh ? '白平衡' : 'Balance'], ['saturation', zh ? '饱和度' : 'Saturation']] as const).map(([key, label]) => (
              <label key={key} className="flex cursor-pointer items-center gap-1 text-[10px] text-[var(--text-muted)]">
                <input type="checkbox" data-match-part={key} checked={parts[key]} onChange={(e) => { const checked = e.currentTarget.checked; setParts((old) => ({ ...old, [key]: checked })); }} className="h-3 w-3 accent-[var(--accent)]" />
                {label}
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          data-match-action="apply"
          disabled={busy || saving || !refImg || !ready || reading || !targets.length}
          onClick={() => { void applyMatch(); }}
          className="flex h-[26px] min-w-0 flex-1 items-center justify-center rounded-[5px] bg-[var(--accent)] px-2 text-[10.5px] font-medium text-[var(--accent-fg,white)] transition hover:opacity-90 disabled:opacity-45"
        >
          {t('plugin.cut.matchUi.apply')}
        </button>
        <button
          type="button"
          data-match-action="clear"
          disabled={!ready || busy || saving || !applied.length}
          onClick={() => { void clearMatch(); }}
          className="flex h-[26px] shrink-0 items-center justify-center rounded-[5px] bg-[var(--bg-field)] px-2 text-[10.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-45"
        >
          {t('plugin.cut.matchUi.clear')}
        </button>
      </div>

      <SliderField
        label={t('plugin.cut.matchUi.strength')}
        value={unknown ? undefined : mixed ? MIXED : strength}
        placeholder="—"
        min={0}
        max={100}
        step={1}
        neutral={80}
        unit="%"
        disabled={!canAdjust}
        onPreview={(_, apply) => { if (canAdjust) show(changeStrength(apply)); }}
        onCommit={(_, apply) => { if (canAdjust) void commit(changeStrength(apply)); }}
        onRevert={revert}
      />

      <div className="flex flex-col gap-0.5 text-[9.5px] leading-[13.5px] text-[var(--text-faint)]">
        {saving && <p role="status" data-match-saving="1" className="text-[10.5px] leading-[15px] text-[var(--text-muted)]">{zh ? '正在保存调色，完成前请勿刷新或关闭。' : 'Saving the grade. Do not reload or close yet.'}</p>}
        {targets.length < clips.length && <div>{zh ? '已跳过参考镜头，请选择要匹配的其他镜头。' : 'Reference skipped. Select another clip to match.'}</div>}
        {unknown && !reading && !busy && <div>{t('plugin.cut.matchUi.strengthUnknown')}</div>}
        <div>{t('plugin.cut.matchUi.where')}</div>
        <div>{t('plugin.cut.matchUi.disclaimer')}</div>
      </div>

      {said !== null && (said > 0 ? active.size === said : !applied.length) ? (
        <p role="status" data-match-status="1" className="text-[10.5px] leading-[15px] text-[var(--text-muted)]">
          {said ? t('plugin.cut.matchUi.matchedOk').replace('{n}', String(said)) : t('plugin.cut.matchUi.removedOk')}
        </p>
      ) : null}
      {why ? <p className="text-[10.5px] leading-[15px] text-[var(--warn)]">{why}</p> : null}
    </div>
  );
}
