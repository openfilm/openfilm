// @ts-check
/**
 * A Local model run in a process of its own (studio/server/providers/local.mjs), so its memory (a gigabyte or two) is
 * given back when it is done, and the Studio that asked goes on meanwhile. Prints what it made as one line of JSON, or
 * `{ error }`.
 *
 *   node src/local-run.mjs asr <model> <samples>          samples: 16 kHz mono 32-bit float, little-endian (ffmpeg f32le)
 *   node src/local-run.mjs cutout <model> <picture> <out.png>
 *
 * `listen <model>` stays (studio/server/local-voice.mjs): the model loaded once, `{ ready: true }`, then for each line
 * it is given (16 kHz mono 16-bit samples in base64) a line `{ text }` or `{ error }`, until it is given no more.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const [verb, id, ...rest] = process.argv.slice(2);
try {
  if (verb === 'asr') {
    const { transcribe } = await import('./local-asr.mjs');
    const bytes = readFileSync(rest[0]);
    const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.length & ~3)));
    console.log(JSON.stringify(await transcribe(id, samples)));
  } else if (verb === 'listen') {
    const { listener } = await import(id === 'sensevoice-small' ? './local-sensevoice.mjs' : './local-asr.mjs');
    const hear = await listener(id);
    console.log(JSON.stringify({ ready: true }));
    for await (const line of createInterface({ input: process.stdin })) {
      const bytes = Buffer.from(line, 'base64');
      const samples = Float32Array.from({ length: bytes.length >> 1 }, (_, i) => bytes.readInt16LE(i * 2) / 0x8000);
      console.log(JSON.stringify(await hear(samples).then((text) => ({ text }), (e) => ({ error: String(e?.message ?? e) }))));
    }
    /* the runtime's threads would keep it */
    process.exit(0);
  } else if (verb === 'cutout') {
    const { cutout } = await import('./local-cutout.mjs');
    console.log(JSON.stringify(await cutout(id, rest[0], rest[1])));
  } else throw new Error(`no such run: ${verb}`);
} catch (e) {
  console.log(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
  process.exitCode = 1;
}
