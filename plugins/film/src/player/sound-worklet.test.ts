import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipChain } from 'openfilm/kernel/sound-engine';

/** Exercise the actual worklet with a tiny substitute for the browser's processor registry. */
test('the preview blends a processor into continuous audio and returns to dry sound without a jump', async () => {
  const rate = 48000;
  const globals = globalThis as unknown as Record<string, unknown>;
  const names = ['AudioWorkletProcessor', 'sampleRate', 'currentFrame', 'registerProcessor'];
  const prior = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const processors = new Map();
  try {
    globals.sampleRate = rate;
    globals.currentFrame = 0;
    globals.AudioWorkletProcessor = class { port = {}; };
    globals.registerProcessor = (name: string, ctor: unknown) => processors.set(name, ctor);
    await import('./sound-worklet.ts');
    const Clip = processors.get('openfilm-clip');
    const chain = [{ name: 'voice-clean', amount: 0.8 }];
    const clip = new Clip({ processorOptions: { chain: null, steps: chain, start: null, end: null, fadeIn: true } });
    const expected = clipChain(chain, rate)!;
    const input = new Float32Array(128).fill(0.2);
    const out = new Float32Array(128), right = new Float32Array(128), wet = new Float32Array(128);
    const run = () => {
      expected.process(input, input, wet, new Float32Array(128));
      const active = clip.process([[input]], [[out, right]]);
      globals.currentFrame = Number(globals.currentFrame) + input.length;
      return active;
    };
    for (let block = 0; block < 9; block++) {
      assert.equal(run(), true);
      assert.deepEqual(out, right, 'mono audio stays centred');
      for (let i = 0; i < out.length; i++) {
        const fraction = Math.min(1, (block * 128 + i + 1) / 960);
        assert.ok(Math.abs(out[i]! - (input[i]! + fraction * (wet[i]! - input[i]!))) < 1e-6);
      }
    }
    clip.port.onmessage({ data: { voiceClean: 0 } });
    assert.ok(run());
    assert.ok(Math.abs(out[0]! - wet[0]!) < 0.001, 'the dry transition starts near the previous signal');
    for (let i = 0; i < 8; i++) assert.ok(run());
    assert.deepEqual(out, input);
    clip.port.onmessage({ data: 'end' });
    assert.equal(run(), false);
  } finally {
    names.forEach((name, i) => {
      const was = prior[i];
      if (was) Object.defineProperty(globalThis, name, was);
      else delete globals[name];
    });
  }
});
