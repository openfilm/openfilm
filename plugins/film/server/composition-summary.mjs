// @ts-check
// The encoder and the compositor are independent. Report only routes which
// actually supplied frames, never a hardware candidate or a declined plan.
const labels = new Map([
  ['metal', 'Metal'], ['metal-motion', 'Metal + HTML'], ['compose', 'Native compositor'],
  ['cuda', 'CUDA'], ['cuda-main10', 'CUDA Main 10'], ['webgpu', 'WebGPU'],
  ['validated-layer-plan', 'FFmpeg layers'], ['validated-footage-plan', 'Direct footage'],
  ['completed-chunk', 'Checkpoint'], ['webcodecs', 'Browser (WebCodecs)'],
]);
const reasons = new Map([
  ['stage-effects', 'stage effects'], ['metal-fallback', 'Metal unavailable'],
  ['webgpu-fallback', 'WebGPU unavailable'], ['compose-fallback', 'native compositor unavailable'],
  ['composition-failed', 'layer plan failed'], ['direct-read-failed', 'direct read failed'],
  ['motion-sampling', 'motion sampling'], ['selected-ranges', 'selected ranges'],
  ['no-compatible-footage-plan', 'no compatible layer plan'],
]);

/** @param {{route:string, reason:string, state:string}} event */
export function compositionName({ route, reason, state }) {
  if (!['completed', 'cached', 'reused'].includes(state)) return;
  if (labels.has(reason)) return labels.get(reason);
  if (route === 'browser') return reasons.has(reason) ? 'Browser (' + reasons.get(reason) + ')' : 'Browser';
  if (route === 'compose' && reason.endsWith('-grade')) return reason.slice(0, -6) + ' grade';
  return route === 'composition' ? 'Layer compositor' : undefined;
}
