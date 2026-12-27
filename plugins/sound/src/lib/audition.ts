import { gains, rate, type Channel, type Sample } from './repair.ts';

/** A single clock drives the three sample-aligned buffers. Changing the monitor
 * moves the gains on that clock instead of stopping and restarting playback. */
export class Audition {
  private context: AudioContext | null = null;
  private buffers: AudioBuffer[] = [];
  private tracks: { source: AudioBufferSourceNode; level: GainNode }[] = [];
  private then = 0;
  private cursor = 0;
  private blend = [0, 0, 1];
  /** Told when it starts and stops. */
  changed: () => void = () => {};
  get playing() { return !!this.tracks.length; }
  get time() {
    if (!this.playing || !this.context) return this.cursor;
    return Math.min(this.buffers[0].duration, Math.max(0, this.context.currentTime - this.then));
  }
  prepare() {
    this.context ??= new AudioContext({ sampleRate: rate });
    if (this.context.state === 'suspended') void this.context.resume();
  }
  set(sample: Sample, play: boolean, offset = 0) {
    this.pause();
    this.prepare();
    const context = this.context!;
    const copy = (samples: Float32Array) => {
      const buffer = context.createBuffer(sample.channels, samples.length / sample.channels, rate);
      for (let ch = 0; ch < sample.channels; ch++) {
        const values = buffer.getChannelData(ch);
        for (let i = 0; i < values.length; i++) values[i] = samples[i * sample.channels + ch];
      }
      return buffer;
    };
    const raw = copy(sample.raw);
    this.buffers = [raw, sample.base === sample.raw ? raw : copy(sample.base), copy(sample.wet)];
    this.cursor = offset;
    if (play) this.play();
  }
  mix(mode: Channel, strength: number) {
    this.blend = gains(mode, strength);
    const t = this.context?.currentTime ?? 0;
    this.tracks.forEach(({ level }, i) => {
      level.gain.setTargetAtTime(this.blend[i], t, .006);
    });
  }
  play() {
    if (this.playing || !this.buffers.length) return;
    this.prepare();
    const context = this.context!;
    if (this.cursor >= this.buffers[0].duration - .002) this.cursor = 0;
    const when = context.currentTime + .008;
    this.then = when - this.cursor;
    this.tracks = this.buffers.map((buffer, i) => {
      const source = context.createBufferSource();
      const level = context.createGain();
      source.buffer = buffer;
      level.gain.value = this.blend[i];
      source.connect(level).connect(context.destination);
      source.start(when, this.cursor);
      return { source, level };
    });
    this.tracks[0].source.onended = () => this.pause();
    this.changed();
  }
  pause() {
    if (!this.playing) return;
    this.cursor = this.time;
    for (const { source, level } of this.tracks) {
      source.onended = null;
      source.stop();
      source.disconnect();
      level.disconnect();
    }
    this.tracks = [];
    this.changed();
  }
  dispose() {
    this.changed = () => {};
    this.pause();
    this.buffers = [];
    if (this.context) void this.context.close();
    this.context = null;
  }
}
