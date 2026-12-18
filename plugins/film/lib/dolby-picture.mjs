// A Profile 5 base layer is IPTPQc2. A browser can decode it as ordinary YCbCr and still draw a green/purple picture.
// A file merely present in the project, loaded for sound or covered by another clip must not prevent delivery.
import { fileOf } from 'openfilm/kernel/media-links';
import { dolbyProfile5 } from 'openfilm/kernel/seekable';
import { srcHref } from './film-doc.mjs';

// A normal command has neither Studio's frozen edit nor its export framing.
// Ask open() to freeze only the disk-backed MP4s that can use the same checks.
export function defaultAppleMP4(opts, samples, platform = process.platform, arch = process.arch) {
  return platform === 'darwin' && arch === 'arm64' && samples === 1
    && (opts.out == null || /\.mp4$/i.test(opts.out)) && opts.verifyDolbyPicture === undefined
    && opts.timeline === undefined && opts.root === undefined && !opts.clipView && !opts.dependencies
    && !opts.format && !opts.alpha && !opts.browsers && !opts.ranges && !opts.keepsChange
    && !opts.fine && !opts.partSeconds && !opts.holdStill && !opts.draftLayer
    && opts.hardware !== false && opts.metal !== false && opts.straight !== false && opts.compose !== false;
}

// A request for Metal is never proof of colour safety. The caller must run
// checkDolbyPicture on this exact view before allowing the native planner.
export function deliveryView(explicit, { defaultMP4, frozen, canCompose, qualityEncoder, graded }) {
  if (explicit !== undefined) return explicit;
  return defaultMP4 && frozen && canCompose && qualityEncoder && !graded ? { burn: false } : undefined;
}

/** A known Profile 5 clip actually changes a selected film frame. The cheap stream facts are shared with the normal
 * seek/colour preparation. Only a matching file needs the two picture comparisons, and only at its selected times.
 * @param {import('./host.mjs').FilmPage} film @param {string} root @param {string} entry
 * @param {{first:number,last:number}[]} ranges @param {number} fps @param {number} samples @param {number} shutter
 * @param {number} end @param {{burn?:boolean,crop?:{x:number,y:number,width:number,height:number}}} view @param {AbortSignal} [signal] */
export async function checkDolbyPicture(film, root, entry, ranges, fps, samples, shutter, end, view, signal) {
  // Burned subtitles wrap the same timeline in an iframe. Seek and capture its parent, including the actual framing and captions.
  const stage = view.burn ? await (await film.page.locator('iframe#film').elementHandle())?.contentFrame() : film.page.mainFrame();
  if (!stage) return;
  const capture = () => view.crop ? film.page.screenshot({ clip: view.crop, timeout: 20_000 }) : film.capture();
  const clips = await stage.evaluate(() => (window.__filmEditor?.stage?.clips?.() ?? [])
    .filter(c => c.kind === 'video' && !c.missing && !c.hidden && !c.disabled && c.end > c.at)
    .map(c => ({ id: c.id, src: c.src, at: c.at, end: c.end })));
  const reach = samples > 1 ? Math.abs(shutter) / (2 * fps) : 0;
  const selected = [];
  const files = new Set();
  for (const clip of clips) {
    if (!ranges.some(r => clip.at <= (r.last - 1) / fps + reach && clip.end > r.first / fps - reach)) continue;
    signal?.throwIfAborted();
    let file;
    try { file = fileOf(root, entry, srcHref(clip.src)); } catch { continue; }
    files.add(file);
    selected.push({ clip, file });
  }
  // Probe each source once, with the same concurrency as audio metadata. Only the picture checks need the stage in order.
  const pending = files.values();
  const profile5 = new Set();
  const probe = async () => {
    for (const file of pending) {
      signal?.throwIfAborted();
      if (await dolbyProfile5(file, signal)) profile5.add(file);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, files.size) }, probe));
  signal?.throwIfAborted();
  const candidates = selected.filter(({ file }) => profile5.has(file)).map(({ clip }) => clip);
  if (!candidates.length) return;
  for (const { first, last } of ranges) {
    for (let frame = first; frame < last; frame++) {
      signal?.throwIfAborted();
      for (let k = 0; k < samples; k++) {
        const offset = samples > 1 ? (k / samples - 0.5) * shutter : 0;
        const t = Math.max(0, Math.min((frame + offset) / fps, end - 1e-4));
        const active = candidates.filter(c => c.at <= t && t < c.end);
        if (!active.length) continue;
        await film.seek(t, { sample: k, samples });
        for (const clip of active) {
          const node = await stage.evaluateHandle(id => {
            const c = window.__filmEditor.stage.clips().find(c => c.id === id);
            const el = c?.node;
            if (!c?.shown || !(el instanceof HTMLElement) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
            const rect = el.getBoundingClientRect();
            return rect.width && rect.height && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight ? el : null;
          }, clip.id);
          try {
            const el = node.asElement();
            if (!el) continue;
            const before = await capture();
            const saved = await el.evaluate(element => {
              const style = element.style;
              const saved = [style.getPropertyValue('visibility'), style.getPropertyPriority('visibility')];
              style.setProperty('visibility', 'hidden', 'important');
              return saved;
            });
            let hidden;
            try { hidden = await capture(); }
            finally { await el.evaluate((element, [value, priority]) => element.style.setProperty('visibility', value, priority), saved); }
            // A moving unrelated web page must not be mistaken for an exposed video; repeat the original picture.
            if (!before.equals(hidden) && before.equals(await capture())) {
              throw new Error(`Cannot render "${srcHref(clip.src)}" in colour: Dolby Vision Profile 5 requires its Dolby Vision colour transform. Replace this clip with a colour-managed HDR10 or SDR rendition, or export an editing project referencing the original media.`);
            }
          } finally { await node.dispose(); }
        }
      }
    }
  }
}
