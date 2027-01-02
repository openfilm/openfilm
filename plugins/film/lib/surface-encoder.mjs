// The ordinary film clock still owns media presentation, scripts, fonts and
// captions. Only encoded AVC access units cross the Playwright boundary, apart
// from a few lossless reference pictures used to check the actual output.
import { acquireNvencSlot, mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { ffmpeg, kill } from 'openfilm/kernel/media-tools';
import { readAvcSps } from './avc-samples.mjs';
import { encoderWait } from './encoder-wait.mjs';
import { PageFrameError } from './host.mjs';
import { ffmpegRate } from './rate.mjs';
import { backgroundWindows, MIN_BACKGROUND_FRAMES } from './surface-video.mjs';
import { createPacketReader } from './windows-pictures.mjs';
import { checkSurface } from './surface-check.mjs';

export class SurfaceError extends Error {}

// An independent hardware encoder cannot be substituted into a mixed set of
// FFmpeg parts. Select it for the whole delivery or for none of it.
export function surfaceConfig({ platform = process.platform, arch = process.arch, enabled, encoder, format, size, rate }) {
  if (!enabled || !(platform === 'win32' || (platform === 'darwin' && arch === 'arm64'))) return null;
  if (!(platform === 'win32' ? /^h264_(nvenc|amf|qsv)$/.test(encoder) : encoder === 'h264_videotoolbox')
      || format.copy || !format.ceiling || !Array.isArray(format.ceiling.video)) return null;
  const { w, h } = size, fps = rate.num / rate.den;
  if (![w, h, rate.num, rate.den].every(Number.isSafeInteger) || ![1, 1001].includes(rate.den) || fps < 1 || fps > 60
    || w % 2 || h % 2 || Math.min(w,h) < 64 || Math.max(w,h) > 4096) return null;
  const blocks = Math.ceil(w / 16) * Math.ceil(h / 16);
  if (blocks > 36864 || blocks * fps > 2073600) return null;
  // Do not reinterpret an explicit codec option, custom rate, master or 10-bit output.
  const same = (a, b) => a?.length === b?.length && a.every((v, i) => v === b[i]);
  const bits = format.ceiling.bits / 2.5;
  if (!(bits >= 2e6 && bits <= 120e6) || !['standard', 'high'].some(quality => {
    const pair = mp4ChipDelivery(encoder, bits, { quality, gop: Math.round(2 * fps) });
    return same(pair.video, format.video) && same(pair.ceiling?.video, format.ceiling.video);
  })) return null;
  // Use the preset's original target, not the higher fallback VBV rate.
  const bitrate = Math.round(bits);
  const level = blocks <= 8704 && blocks * fps <= 522240 && bitrate <= 50e6 ? '2a' : '34';
  return { codec: 'avc1.6400' + level, width: w, height: h, bitrate, framerate: fps,
    avc: { format: 'annexb' }, hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality' };
}

// Inspect the visible, unmodified DOM, before making any video transparent.
// CSS on the track and stylesheet rules need not appear on the clip record.
function ordinaryBackground(id) {
  const c = window.__filmEditor.stage.clips().find(c => c.id === id);
  if (!c?.seen || !(c.el instanceof HTMLVideoElement)) return false;
  const v = c.el, box = v.getBoundingClientRect(), s = getComputedStyle(v);
  if (box.x !== 0 || box.y !== 0 || box.width !== innerWidth || box.height !== innerHeight ||
      v.videoWidth * innerHeight !== v.videoHeight * innerWidth || !v.videoWidth ||
      !['contain', 'cover', 'fill'].includes(s.objectFit) || s.visibility !== 'visible' ||
      s.boxShadow !== 'none' || s.borderRadius !== '0px' || s.padding !== '0px' || s.borderWidth !== '0px' ||
      s.outlineStyle !== 'none' || s.imageRendering !== 'auto') return false;
  for (const node of [v, v.parentElement]) {
    const style = getComputedStyle(node);
    if (style.opacity !== '1' || style.mixBlendMode !== 'normal' || style.filter !== 'none'
      || style.maskImage !== 'none' || style.clipPath !== 'none' || style.backdropFilter !== 'none'
      || style.rotate !== 'none' || style.translate !== 'none' || style.scale !== 'none'
      || (style.transform !== 'none' && !new DOMMatrixReadOnly(style.transform).isIdentity)
      || node.getAnimations().length) return false;
  }
  return getComputedStyle(v.parentElement).display === 'contents';
}

// Runs in Chromium. Preserve loaded iframe documents and clocks with moveBefore.
// The host keeps a private JSHandle to this closure. No binding to Node, port,
// pathname or filesystem capability is exposed to authored pages.
export async function mount({ config, count, keys, num, den, windows, reader, d3d12 }) {
  const { width, height } = config;
  const body = document.body;
  const settings = d3d12 ? { ...config, bitrateMode: 'quantizer' } : config;
  const support = await VideoEncoder.isConfigSupported(settings);
  if (window !== top || !window.__filmEditor || devicePixelRatio !== 1 || !body.moveBefore
      || !HTMLCanvasElement.prototype.requestPaint || !CanvasRenderingContext2D.prototype.drawElementImage
      || !Uint8Array.prototype.toBase64 || !support.supported || (d3d12 && support.config?.bitrateMode !== 'quantizer'))
    throw Error('surface API unavailable');
  const stage = getComputedStyle(body);
  if (body.clientWidth !== width || body.clientHeight !== height || stage.perspective !== 'none'
      || stage.transform !== 'none' || stage.backgroundImage !== 'none' || stage.opacity !== '1'
      || stage.filter !== 'none' || [...body.children].some(e => e.localName !== 'section'))
    throw Error('unsupported stage');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('content', 'drawable');
  canvas.setAttribute('layoutsubtree', '');
  canvas.style.cssText = 'position:absolute;inset:0;display:block;margin:0;padding:0;border:none';
  const root = document.createElement('div');
  root.dataset.filmSurface = '';
  root.style.cssText = 'position:relative;overflow:hidden;width:' + width + 'px;height:' + height + 'px';
  const ground = stage.backgroundColor;
  if (!windows.length) root.style.backgroundColor = ground;
  canvas.append(root);
  const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' });
  if (!ctx) throw Error('surface unavailable');
  const tick = i => Math.round(i * den * 1e6 / num);
  const key = new Set(keys);
  let failure, sent = 0, received = 0, bytes = 0;
  const packets = [];
  const encoder = new VideoEncoder({
    output(packet, metadata) {
      if (failure) return;
      // Some Windows hardware encoders omit the SPS colour fields. Only supply our
      // normal SDR canvas delivery tags for a confirmed limited-range Rec.709 matrix.
      if (!received || metadata?.decoderConfig) {
        const color = metadata?.decoderConfig?.colorSpace;
        if (color?.fullRange !== false || color.matrix !== 'bt709' || color.primaries !== 'bt709'
            || !['bt709', 'iec61966-2-1'].includes(color.transfer)) {
          failure = 'unexpected surface colour';
          return;
        }
      }
      if (received >= sent || packet.timestamp !== tick(received) || (key.has(received) && packet.type !== 'key')
          || !packet.byteLength || bytes + packet.byteLength > 16 * 1024 * 1024) {
        failure = 'unexpected encoded frame or queue size';
        return;
      }
      const data = new Uint8Array(packet.byteLength);
      packet.copyTo(data);
      packets.push(data);
      bytes += data.length;
      received++;
    },
    error() { failure = 'hardware encoder refused the surface'; },
  });
  const hidden = new Map();
  let active;
  const close = () => {
    active?.close();
    for (const [c, { value, priority }] of hidden) {
      delete c.surfaceBackground;
      c.el.style.setProperty('opacity', value, priority);
    }
    hidden.clear();
    if (encoder.state !== 'closed') encoder.close();
    if (canvas.parentNode === body) {
      while (root.firstChild) body.moveBefore(root.firstChild, canvas);
      canvas.remove();
    }
  };
  try {
    for (const window of windows) {
      const c = globalThis.__filmEditor.stage.clips().find(c => c.id === window.id);
      if (!c || c.kind !== 'video' || hidden.has(c) || c.surfaceBackground) throw Error('background changed');
      const style = c.el.style;
      hidden.set(c, { value: style.getPropertyValue('opacity'), priority: style.getPropertyPriority('opacity') });
      c.surfaceBackground = true;
      style.setProperty('opacity', '0', 'important');
    }
    encoder.configure(settings);
    const sections = [...body.children];
    body.append(canvas);
    for (const el of sections) root.moveBefore(el, null);
    const ready = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('paint timeout')), 3000);
      canvas.addEventListener('paint', () => { clearTimeout(timer); resolve(); }, { once: true });
      canvas.requestPaint();
    });
    await ready();
    const take = async index => {
      if (failure) throw Error(failure);
      if (index === count) {
        await encoder.flush();
        if (failure || sent !== count || received !== count) throw Error(failure || 'missing access units');
      } else {
        if (index !== sent || !canvas.isConnected || root.parentElement !== canvas || body.children.length !== 1
            || getComputedStyle(body).perspective !== 'none') throw Error('surface stage changed');
        // film.seek() already waited for paint. Never read the
        // canvas pixels into JS. VideoFrame retains this draw until encode takes it.
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, width, height);
        if (windows.length) {
          ctx.fillStyle = ground;
          ctx.fillRect(0, 0, width, height);
          const shot = windows.find(w => index >= w.first && index < w.last);
          for (const c of hidden.keys()) {
            if (!!c.seen !== (shot?.id === c.id)) throw Error('unexpected background cut');
          }
          if (shot) {
            if (index === shot.first) {
              const c = [...hidden.keys()].find(c => c.id === shot.id);
              const rect = c.el.getBoundingClientRect(), style = getComputedStyle(c.el);
              if (active || rect.x || rect.y || rect.width !== width || rect.height !== height
                || style.filter !== 'none' || style.clipPath !== 'none' || style.maskImage !== 'none'
                || style.mixBlendMode !== 'normal' || style.opacity !== '0') throw Error('unexpected background layout');
              active = await reader(shot.input, shot.source);
            }
            ctx.drawImage(await active.current(), 0, 0, width, height);
            if (active.advance()) active = undefined;
          }
        }
        if ((await window.__filmGL?.visibleLost?.(window, true))?.length) throw Error('Invalid surface WebGL state');
        ctx.drawElementImage(root, 0, 0);
        const i = sent++;
        const frame = new VideoFrame(canvas, { timestamp: tick(i), duration: tick(i + 1) - tick(i) });
        const keyFrame = key.has(i);
        // D3D12 rate control starves the initial IDR even at high bitrates.
        // Protect the first picture and subsequent random-access points.
        // The muxed delivery still has to fit the preset's bitrate ceiling.
        const options = d3d12 ? { keyFrame, avc: { quantizer: i === 0 ? 6 : keyFrame ? 15 : 18 } } : { keyFrame };
        try { encoder.encode(frame, options); } finally { frame.close(); }
        if (encoder.encodeQueueSize >= 5) await encoder.flush();
        if (sent - received > 32 || failure) throw Error(failure || 'encoder fell behind');
        if (bytes < 256 * 1024 && packets.length < 8) return '';
      }
      const out = new Uint8Array(bytes);
      let offset = 0;
      for (const packet of packets) { out.set(packet, offset); offset += packet.byteLength; }
      packets.length = bytes = 0;
      return out.toBase64();
    };
    const canPaint = () => window.__filmEditor.stage.clips().every(c => {
      if (!c.seen || hidden.has(c) || c.kind === 'sound' || c.kind === 'still') return true;
      if (c.kind !== 'page' || !c.win?.filmHost || c.win.filmHost.frameRequested) return false;
      const doc = c.win.document;
      return doc.readyState === 'complete' && doc.fonts.status === 'loaded'
        && !doc.querySelector('video, iframe, canvas, object, embed');
    });
    const backgrounds = new Set([...hidden.keys()].map(c => c.el));
    return { take, close, canPaint, paint: ready, supplies: v => backgrounds.has(v) };
  } catch (error) {
    close();
    throw error;
  }
}

export function surfaceKeys(count, fps) {
  const length = Math.max(1, Math.round(2 * fps));
  const keys = new Set([0, count - 1, Math.floor(count / 2)]);
  for (let i = length; i < count; i += length) keys.add(i);
  return [...keys].sort((a,b) => a - b);
}

// backgroundWindows returns the approved packet ranges in presentation
// order. Even when their lengths sum to count, a gap can hide an overlap.
export function completeBackground(windows, count) {
  const ids = new Set();
  let cursor = 0;
  for (const { id, first, last, input } of windows) {
    if (first !== cursor || !Number.isSafeInteger(last) || last - first < MIN_BACKGROUND_FRAMES || last - first !== input?.stamps?.length
        || ids.has(id)) return false;
    ids.add(id);
    cursor = last;
  }
  return count > 0 && cursor === count;
}

export async function encodeSurface(opts) {
  const { signal, film, background, progress } = opts;
  const windows = background ? await encoderWait(backgroundWindows(opts, background),
    { signal, timeoutMs: opts.timeoutMs ?? 15000 }).catch(() => {
    signal.throwIfAborted();
    return [];
  }) : [];
  // An unpaced browser may draw the clocked overlay, but must never switch
  // to presenting the video through the DOM between reference pictures.
  if (opts.requireBackground && !completeBackground(windows, opts.b - opts.a))
    throw new SurfaceError('incomplete video background');
  const reference = new Map();
  const offered = windows.length;
  let videoFallbacks = 0, advanced = 0;
  for (;;) {
    let done = 0;
    try {
      const result = await encodePart({ ...opts, windows, reference, progress() {
        if (++done > advanced) { advanced = done; progress(); }
      } });
      return { ...result, videoFallbacks: videoFallbacks || Number(offered !== windows.length), videoFrames: windows.reduce((n, w) => n + w.last - w.first, 0),
        gradedFrames: windows.reduce((n, w) => n + (w.graded ? w.last - w.first : 0), 0) };
    } catch (error) {
      signal.throwIfAborted();
      // A refused packet window need not discard other completed parts. Keep
      // the same AVC configuration and the original, independent references.
      if (opts.requireBackground || !windows.length || !(error instanceof SurfaceError) || film.page.isClosed()
        || error.cause?.code === 'ENCODER_STALLED' || !reference.size) throw error;
      windows.length = 0;
      videoFallbacks++;
    }
  }
}

// take() batches complete Annex B access units. Scan the original SPSs in every batch:
// the remux below fills missing fields but would also conceal an explicit disagreement.
// A three-byte start code also finds the suffix of a four-byte one.
const startCode = Buffer.from([0, 0, 1]);
function checkSurfaceColours(data, { width, height }) {
  let start = data.indexOf(startCode);
  if (start < 0) throw Error('Invalid surface AVC packet');
  while (start >= 0) {
    const header = start + startCode.length;
    start = data.indexOf(startCode, header);
    if ((data[header] & 31) !== 7) continue;
    const vui = readAvcSps(data.subarray(header, start < 0 ? data.length : start), width, height);
    // 1 = BT.709, 2 = unspecified, 13 = the canvas's sRGB transfer.
    if (vui?.full || vui?.colors?.some((v, i) => v !== 1 && v !== 2 && !(i === 1 && v === 13))) {
      throw Error('Unexpected surface AVC colour');
    }
  }
}

// With no HRD, FFmpeg can infer low_delay_hrd_flag=1 and reject
// forcing fixed_frame_rate_flag=1. Keep the encoder's flag and set
// the exact tick rate. checkSurface checks each MP4 PTS, DTS and duration.
export function surfaceMetadata(rate) {
  return 'h264_metadata=tick_rate=' + ffmpegRate(rate, 2)
    + ':colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0';
}

async function encodePart({ film, file, a, b, rate, config, format, signal, timeoutMs, seek, referenceAt, progress, windows, reference, d3d12, requireBackground, sharedVideo }) {
  const count = b - a;
  const checks = new Set([0, Math.floor(count / 2), count - 1, ...reference.keys()]);
  // A short cut can fall entirely between the three normal checkpoints.
  for (const { first, last } of windows) {
    if (![...checks].some(i => i >= first && i < last)) checks.add(Math.floor((first + last) / 2));
  }
  const keys = [...new Set([...surfaceKeys(count, rate.num / rate.den), ...checks])];
  let handle, writer, release, reader, bytes = 0;
  const wait = pending => encoderWait(pending, { signal, timeoutMs: timeoutMs ?? 15000 });
  try {
    signal.throwIfAborted();
    // Sample ordinary CDP pictures before changing the DOM. The check is
    // against decoded, stored frames, including both sides of chunk seams.
    for (const i of [...checks].sort((a, b) => a - b)) {
      if (reference.has(i)) continue;
      await seek(a + i);
      reference.set(i, await referenceAt());
      const shot = windows.find(w => i >= w.first && i < w.last);
      if (shot && !await wait(film.page.evaluate(ordinaryBackground, shot.id))) {
        if (requireBackground) throw Error('video requires DOM presentation');
        // CSS discovered only after seeking can disqualify one cut. Keep
        // it on normal DOM presentation and retain its independent check.
        windows.splice(windows.indexOf(shot), 1);
      }
    }
    release = await acquireNvencSlot(format.video, signal);
    signal.throwIfAborted();
    if (windows.length) reader = await wait(film.page.evaluateHandle(createPacketReader));
    handle = await wait(film.page.evaluateHandle(mount, { config, count, keys, num: rate.num, den: rate.den, windows, reader, d3d12 }));
    const timescale = rate.num * (rate.den === 1 ? 1000 : 1);
    writer = ffmpeg(['-f', 'h264', '-r', ffmpegRate(rate), '-i', 'pipe:0', '-an', '-c:v', 'copy',
      '-bsf:v', surfaceMetadata(rate),
      // The MP4 colr box may otherwise retain the input transfer even after the SPS is updated.
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-video_track_timescale', String(timescale), file], { input: true, signal });
    writer.done.catch(() => {});
    const pipe = writer.proc.stdin;
    pipe.on('error', () => {}); // The write callback and FFmpeg exit report a closed pipe.
    for (let i = 0; i <= count; i++) {
      signal.throwIfAborted();
      if (i < count) await seek(a + i, handle);
      const packet = await wait(handle.evaluate((stage, n) => stage.take(n), i));
      if (packet) {
        if (typeof packet !== 'string' || packet.length > 24 * 1024 * 1024) throw Error('invalid encoded output');
        const data = Buffer.from(packet, 'base64');
        checkSurfaceColours(data, config);
        bytes += data.length;
        await wait(new Promise((resolve, reject) => pipe.write(data, err => err ? reject(err) : resolve())));
      }
      if (i + 1 < count) progress();
    }
    pipe.end();
    // A tab is reusable only after the original stage has been restored.
    await wait(handle.evaluate(stage => stage.close()));
    await handle.dispose();
    handle = null;
    await wait(writer.done);
    // Only closed, clocked SVG over packet video can repeat an exact seek.
    // The canvas has been removed and all DOM video elements restored.
    const recapture = sharedVideo && requireBackground && windows.length > 1 ? async i => {
      signal.throwIfAborted();
      await seek(i ? a : b - 1);
      await seek(a + i);
      const shot = windows.find(w => i >= w.first && i < w.last);
      if (!shot || !await wait(film.page.evaluate(ordinaryBackground, shot.id))) throw Error('video requires DOM presentation');
      return referenceAt();
    } : undefined;
    const hash = await checkSurface(file, { size: { w: config.width, h: config.height }, rate, count, reference, signal, recapture });
    return { hash, bytes, count, checks: reference.size };
  } catch (cause) {
    if (writer) { kill(writer.proc); await writer.done.catch(() => {}); }
    signal.throwIfAborted();
    if (cause instanceof PageFrameError) throw cause;
    const reason = /^([Ii]nvalid surface|Unexpected surface|Incomplete surface|Surface image)/.test(cause?.message)
      ? cause.message : 'surface delivery failed';
    throw new SurfaceError(reason, { cause });
  } finally {
    try {
      if (handle) {
        await encoderWait(handle.evaluate(stage => stage.close()), { timeoutMs: 5000 }).catch(() => {});
        await handle.dispose().catch(() => {});
      }
      await reader?.dispose().catch(() => {});
    } finally { release?.(); }
  }
}
