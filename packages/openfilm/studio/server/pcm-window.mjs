// @ts-check
import { open } from 'node:fs/promises';
import { RATE } from '../../src/sound-engine.mjs';

/**
 * Read only the requested frames of a plain PCM WAV already on the mix clock. A long ambient track can
 * otherwise take seconds to transcode, then hundreds of MB to decode. Leave resampling, extra chunks,
 * compressed or malformed headers and trims outside the file to the regular media reader.
 * @param {string} abs @param {number} from @param {number} frames
 * @returns {Promise<Buffer | null>}
 */
export async function pcmWindow(abs, from, frames) {
  const start = Math.round(from * RATE);
  if (!(Number.isSafeInteger(start) && start >= 0 && Number.isInteger(frames) && frames > 0 && frames <= 30 * RATE)) return null;
  const file = await open(abs, 'r');
  try {
    const h = Buffer.alloc(44);
    if ((await file.read(h, 0, 44, 0)).bytesRead !== 44 ||
        h.toString('latin1', 0, 4) !== 'RIFF' || h.toString('latin1', 8, 16) !== 'WAVEfmt ' ||
        h.readUInt32LE(16) !== 16 || h.readUInt16LE(20) !== 1 || h.readUInt32LE(24) !== RATE ||
        h.toString('latin1', 36, 40) !== 'data') return null;
    const channels = h.readUInt16LE(22), stride = h.readUInt16LE(32), bits = h.readUInt16LE(34);
    if (![1, 2].includes(channels) || ![16, 24, 32].includes(bits) || stride !== channels * bits / 8 ||
        h.readUInt32LE(28) !== stride * RATE || (start + frames) * stride > h.readUInt32LE(40)) return null;
    const size = frames * stride;
    const wav = Buffer.alloc(44 + size + (size % 2));
    h.copy(wav);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.writeUInt32LE(size, 40);
    if ((await file.read(wav, 44, size, 44 + start * stride)).bytesRead !== size) return null;
    return wav;
  } finally {
    await file.close();
  }
}
