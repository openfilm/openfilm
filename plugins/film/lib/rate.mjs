// @ts-check

/**
 * A frame rate as it really is. The NTSC rates 23.976, 29.97 and 59.94 (and 47.952, 119.88) are a whole rate slowed
 * by 1000/1001: exactly 24000/1001, 30000/1001 and 60000/1001, so a render's frames, its encoder's rate and the
 * file's rate tag match footage shot at them. Another rate is kept as it is, as num/1.
 * @param {number} fps @returns {{ fps: number, num: number, den: number }}
 */
export function exactRate(fps) {
  const whole = Math.round(fps);
  const ntsc = whole > 0 && Math.abs(fps - whole) > 0.001 && Math.abs(fps - (whole * 1000) / 1001) < 0.01;
  return ntsc ? { fps: (whole * 1000) / 1001, num: whole * 1000, den: 1001 } : { fps, num: fps, den: 1 };
}

/** The rate as ffmpeg takes it (`-r`, `-framerate`, a filter's expression), `times` over. @param {{ num: number, den: number }} rate @param {number} [times] */
export const ffmpegRate = ({ num, den }, times = 1) => (den === 1 ? String(num * times) : `${num * times}/${den}`);

// Move an exact seek just inside its frame. On the Mac a full millisecond can cross a fractional-rate cut.
export const SEEK_NUDGE_SECONDS = process.platform === 'darwin' ? 1e-6 : 0.001;

/** The interval before the first video picture on the container's presentation clock.
 * @param {unknown} videoStart @param {unknown} containerStart */
export function pictureLead(videoStart, containerStart) {
  const delay = Number(videoStart) - Number(containerStart);
  return Number.isFinite(delay) && delay > 0 ? delay : 0;
}

/** @typedef {{ num: number, den: number, tick: number } | { windowsNtsc: true }} PacketClock */

/** A zero-based AVC track whose MP4 timebase represents every NTSC boundary exactly.
 * Keep the ordinary Windows seek for millisecond containers, variable rates and unknown clocks.
 * The rate selects the precision only. Actual decoded timestamps still select the picture.
 * @param {Record<string, any> | null} stream @param {string} [platform]
 * @returns {PacketClock | null} */
export function footageClock(stream, platform = process.platform) {
  if (platform !== 'win32') return roundedWebmClock(stream);
  if (stream?.codec_name !== 'h264' || !stream.container?.split(',').includes('mp4')
    || Number(stream.start_time) !== 0 || Number(stream.containerStart) !== 0
    || stream.avg_frame_rate !== stream.r_frame_rate) return null;
  const [num, den] = String(stream.avg_frame_rate).split('/').map(Number);
  const [a, b] = String(stream.time_base).split('/').map(Number);
  if (den !== 1001 || ![24000, 30000, 48000, 60000, 120000].includes(num)
    || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a <= 0 || b <= 0
    || !Number.isInteger(den * b / (num * a))) return null;
  return { windowsNtsc: true };
}

/** A VP9 source whose container places nominally regular frames on a coarser clock. The filter still checks the
 * timestamps of each actual pair of packets before taking either frame at its nominal boundary.
 * @param {Record<string, any> | null} stream */
export function roundedWebmClock(stream) {
  if (process.platform !== 'darwin' || stream?.codec_name !== 'vp9' || !stream.container?.split(',').includes('matroska')
    || Number(stream.start_time) !== 0 || Number(stream.containerStart) !== 0 || stream.avg_frame_rate !== stream.r_frame_rate) return null;
  const [n, d] = String(stream.avg_frame_rate).split('/').map(Number);
  const [a, b] = String(stream.time_base).split('/').map(Number);
  const fps = n / d, tick = a * 1e6 / b;
  return Number.isSafeInteger(n) && Number.isSafeInteger(d) && n > 0 && d > 0 && fps <= 120
    && Number.isSafeInteger(tick) && tick > 1 && tick < 250000 / fps && Number.isSafeInteger(n * tick)
    ? { num: n, den: d, tick } : null;
}
