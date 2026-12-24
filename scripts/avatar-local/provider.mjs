/** Local OpenFilm service. Keep the Python environments and weights outside the app. */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { messagesFor } from './locales/messages.mjs';

const exec = promisify(execFile);
const root = resolve(process.env.OPENFILM_AVATAR_RUNTIME || fileURLToPath(new URL('.', import.meta.url)));
const python = join(root, 'env/Scripts/python.exe');
const tts = join(root, 'tts/env/Scripts/python.exe');
const ffprobe = join(root, 'bin/ffprobe.exe');
const required = [python, tts, ffprobe, join(root, 'bin/ffmpeg.exe'), join(root, 'render.py'),
  join(root, 'tts/speak.py'), join(root, 'tts/locales/zh-CN/lexicon.txt'), join(root, 'tts/kokoro-multi-lang-v1_1/model.onnx'),
  join(root, 'weights/ditto_cfg/hubert-onnx.pkl'), join(root, 'weights/ditto_onnx/warp_network.onnx')];
const id = 'ditto-local';
const voices = new Set(['shuyan', 'aheng', 'xiaolu']);
let rendering = false;

export default {
  id, name: 'Kokoro + Ditto', env: 'OPENFILM_AVATAR_RUNTIME',
  verbs: ['tts', 'video'], ready: () => required.every(p => existsSync(p)),
  models: {
    tts: [{ id: 'kokoro-zh', name: messagesFor().modelName }],
    video: [{ id: 'ditto-v04', name: 'Ditto v0.4', spec: { needs: 'audio', refs: 1, seconds: [1, 60] } }],
  },
  async run(verb, args, ctx) {
    const words = messagesFor(ctx.locale ?? ctx.language);
    const speech = verb === 'tts';
    const model = speech ? 'kokoro-zh' : 'ditto-v04';
    if ((!speech && verb !== 'video') || (ctx.model && ctx.model !== model)) throw new Error(words.unknown);
    if (!/^[^/\\:\x00-\x1f]+$/u.test(args.out ?? '') || /^\.+$/.test(args.out)) throw new Error(words.output);
    if (speech && (!voices.has(args.voice) || !args.text?.trim() || args.text.length > 1000)) {
      throw new Error(words.script);
    }
    if (!speech && (!args.audio || !args['first-frame'])) throw new Error(words.inputs);
    if (!speech && rendering) throw new Error(words.busy);
    ctx.signal.throwIfAborted();
    if (!speech) rendering = true;
    let dir;
    try {
      dir = await mkdtemp(join(root, 'take-'));
      const file = join(dir, speech ? 'speech.wav' : 'take.mp4');
      const opts = { cwd: root, signal: ctx.signal, windowsHide: true, timeout: 1200000,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONNOUSERSITE: '1' } };
      if (speech) {
        const script = join(dir, 'script.txt');
        await writeFile(script, args.text, { mode: 0o600 });
        await exec(tts, ['tts/speak.py', '--voice', args.voice, '--text-file', script, '--out', file], opts);
      } else {
        const photo = join(dir, 'portrait.jpg'), audio = join(dir, 'speech.bin');
        await writeFile(photo, await ctx.read(args['first-frame']));
        await writeFile(audio, await ctx.read(args.audio));
        const style = /\/openfilm-xiaolu(?:-\d+)?\.jpg$/.test(args['first-frame']) ? 'bright' : 'neutral';
        await exec(python, ['render.py', photo, audio, file, '--style', style], opts);
      }
      const { stdout } = await exec(ffprobe, ['-v', 'error', '-show_entries',
        'format=duration:stream=codec_type,width,height', '-of', 'json', file], opts);
      const probe = JSON.parse(stdout);
      const video = probe.streams.find(s => s.codec_type === 'video');
      const dur = Number(probe.format.duration);
      if (!Number.isFinite(dur) || dur <= 0 || !probe.streams.some(s => s.codec_type === 'audio') || (!speech && !video)) {
        throw new Error(words.invalid);
      }
      const path = speech ? 'assets/audio/vo/' + args.out + '.wav' : 'assets/video/' + args.out + '.mp4';
      const source = { provider: id, model };
      const media = speech ? { text: args.text, voice: args.voice } : { hasAudio: true, width: video.width, height: video.height };
      const from = { ...source, mode: 'generate', ...(speech ? { prompt: args.text, voice: args.voice }
        : { firstFrame: args['first-frame'], audio: args.audio, sec: dur }) };
      return {
        files: [{ path, bytes: await readFile(file) }],
        index: [{ src: path, kind: speech ? 'audio' : 'video', dur, ...media, from }],
        receipt: { ...source, src: path, dur, ...media },
      };
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (error?.cmd) {
        const reason = error.stderr?.trim().split(/\r?\n/).at(-1);
        throw new Error(words.failed(model) + (reason ? ' · ' + reason.slice(0, 240) : ''));
      }
      throw error;
    } finally {
      if (!speech) rendering = false;
      if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  },
};
