// @ts-check
/**
 * The thread a grade's color transforms are baked into a `.cube` in (seekable.mjs bakedGrade): a second or two of work,
 * during which the server beside it goes on answering. Told what to read by its `workerData`, it writes the file and
 * says so.
 */
import { writeFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { parseColorTransform } from './color/ctf.mjs';
import { bake, cubeText } from './color/ops.mjs';

const { transforms, size, output } = /** @type {{ transforms: { file: string, text: string }[], size: number, output: string }} */ (workerData);
const ops = transforms.flatMap(({ file, text }) => parseColorTransform(text, file));
writeFileSync(output, cubeText(bake(ops, { size })));
parentPort?.postMessage('made');
