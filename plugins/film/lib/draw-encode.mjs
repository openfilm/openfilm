// @ts-check
// A part of a film drawn by the compositor for any graphics chip (openfilm/kernel/compose) and written by the encoder the
// export chose. The program starts both the decoders and the encoder itself: no picture passes through here.
import { spawn } from 'node:child_process';
import { composeExecutable, composeJob } from 'openfilm/kernel/compose';
import { acquireNvencSlot, FRAMES_709, hardwareDecoding } from 'openfilm/kernel/encoders';
import { framesIn } from './direct.mjs';
import { DRAW_LIST } from './draw-list.mjs';
import { encoderWait } from './encoder-wait.mjs';
import { deliveryOutputs } from './metal.mjs';
import { ffmpegRate } from './rate.mjs';
import { kill } from './shared.mjs';

/** BT.709 in 4:2:0, as most deliveries ask for it. */
const PLAIN = `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${FRAMES_709}`;

/** @param {import('./metal.mjs').MetalPlan} plan @param {string} file @param {Parameters<typeof import('./metal.mjs').encodeMetal>[2]} options */
export async function encodeDrawn(plan, file, { rate, format, signal, onFrame, timeoutMs, rateFile }) {
  const exe = composeExecutable(), { width, height } = plan;
  if (!exe || plan.live) throw new Error('no compositor for this');
  // The chip makes an encoder's pictures itself where it is asked for no more than that.
  const ready = !plan.draftLayer && [PLAIN, `scale=${width}:${height}:flags=lanczos,setsar=1,${PLAIN}`].includes(format.pix);
  const outputs = deliveryOutputs(ready ? { ...format, pix: 'setsar=1,' + FRAMES_709 } : format, file, rateFile);
  const pixels = ready ? 'nv12' : 'bgra';
  const job = await composeJob({ ...plan, version: DRAW_LIST }, {
    input: await encoderWait(hardwareDecoding(), { signal, timeoutMs: 60_000 }), signal,
    encode: { pixels, args: ['-v', 'error', '-nostdin', '-y', '-xerror', '-f', 'rawvideo', '-pix_fmt', pixels,
      '-video_size', `${width}x${height}`, '-framerate', ffmpegRate(rate), '-i', 'pipe:0', ...outputs] },
  });
  const alive = { at: Date.now() }, release = await acquireNvencSlot(outputs, signal);
  let written = 0, words = '', pending = '';
  /** @type {import('node:child_process').ChildProcess | undefined} */
  let child;
  /** @type {Promise<void> | undefined} */
  let exit;
  try {
    signal?.throwIfAborted();
    const drawing = child = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    exit = new Promise((resolve, reject) => {
      drawing.on('error', reject);
      drawing.on('close', (code) => code === 0 ? resolve() : reject(new Error((words + pending).trim() || 'compositor failed')));
    });
    exit.catch(() => {});
    drawing.stderr?.setEncoding('utf8').on('data', (data) => {
      const lines = (pending + data).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (line === '.' || (plan.draftLayer && line[0] === '+')) {
          written++;
          alive.at = Date.now();
          onFrame();
        } else if (words.length < 4096) words += line + '\n';
      }
    });
    drawing.stdin?.on('error', () => {}); // a list it refuses is not read to its end
    drawing.stdin?.end(JSON.stringify(job) + '\n');
    await encoderWait(exit, { signal, timeoutMs, alive });
    const counts = await encoderWait(Promise.all((rateFile ? [file, rateFile] : [file]).map((path) => framesIn(path, signal))), { signal, timeoutMs });
    if (written !== plan.frames.length || counts.some((n) => n !== written)) throw new Error('incomplete picture');
  } finally {
    if (child) kill(child);
    await exit?.catch(() => {});
    release();
  }
}
