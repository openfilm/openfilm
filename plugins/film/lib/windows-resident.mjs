// @ts-check
// Keep a 10-bit decoder surface through the last spatial operation. This
// particular graph delivers 8-bit SDR. A P010 input directly to h264_nvenc
// may silently create High 10 on newer cards and incompatible 8-bit parts
// elsewhere, so request NV12 explicitly at the end of the fit.
import { FRAMES_709 } from 'openfilm/kernel/encoders';

/** @param {{ video:string[], pix:string }} format @param {{ w:number, h:number }} size */
export function residentDelivery(format, { w, h }) {
  const codec = format.video.indexOf('-c:v');
  if (codec < 0 || !/^(h264|hevc)_nvenc$/.test(format.video[codec + 1]) ||
      format.video.some(v => /^-(?:pix_fmt|vf|filter|filter_complex|s|highbitdepth)(?:$|:)/.test(v))) return false;
  const pixels = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,' + FRAMES_709;
  return format.pix === pixels || format.pix === 'scale=' + w + ':' + h + ':flags=lanczos,setsar=1,' + pixels;
}

// Only a learned, near-identity display transform may be bypassed.
// Check every node of the browser's 33³ tetrahedral table. An interpolated
// point is a convex combination of its nodes. Allow 3 levels at a node
// (and the six-decimal table rounding), plus a stricter mean across RGB.
// This is necessary but not sufficient: the actual shot must also agree.
/** @param {string} table */
export function neutralDisplay(table) {
  const rows = table.trim().split(/\r?\n/);
  if (rows.length !== 33 ** 3 + 1 || rows[0] !== 'LUT_3D_SIZE 33') return false;
  let error = 0;
  for (let i = 0; i < 33 ** 3; i++) {
    const rgb = rows[i + 1].split(' ');
    if (rgb.length !== 3) return false;
    for (let j = 0, n = i; j < 3; j++, n = Math.floor(n / 33)) {
      const delta = Math.abs(Number(rgb[j]) - (n % 33) / 32) * 255;
      if (!rgb[j] || !(delta <= 3.00013)) return false;
      error += delta;
    }
  }
  return error <= 1.25 * 3 * 33 ** 3;
}

/** @param {import('./windows-filters.mjs').Turn} turn
 * @param {{w:number,h:number}} size @param {boolean} native */
export function nv12Fit(turn, { w, h }, native) {
  const quarter = turn === 'clock' || turn === 'cclock';
  const axes = quarter ? h + ':' + w : w + ':' + h;
  const orient = turn === 'upright' ? '' : ',transpose_cuda=' + turn;
  if (native) {
    // The browser samples chroma at display resolution before conversion
    // back to delivery 4:2:0. Reproduce that on the device at full precision.
    // The fixed-size kernel is essential at 1:1 on some CUDA drivers.
    const same = 'scale_cuda=' + axes + ':interp_algo=bilinear:use_filters=0:format=';
    return same + 'yuv444p16le,' + same + 'nv12' + orient;
  }
  // With a single pass down to NV12, the chroma planes also shrink.
  // A cubic kernel keeps their edges closer to the drawn reference than
  // the bilinear fit used for luma alone in the 4:4:4 path.
  return 'scale_cuda=' + axes + ':interp_algo=bicubic:param=0.5:use_filters=1:format=nv12' + orient;
}
