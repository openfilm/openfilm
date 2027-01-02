/** Interactive drafts, exact stills and exports share analysis, with distinct quality and bounded caches. */
import { AnalysisCache, faceMaskKey, hasBeauty, hasBody } from './vision-config.mjs';
import { previewPlan, analysisVariant, analysisBytes, keyOnly } from './vision-preview.mjs';
import { VisionComposite } from './vision-composite.mjs';
import { outlined } from './vision-outline.mjs';
import { analyzeFrame, clearFrameAnalysis } from './vision-analyzer.mjs';
import { cachedAnalysis, storeAnalysis, clearAnalysisCache } from './vision-cache.mjs';
import { VISION_MODELS } from './vision-models.mjs';

let memory = new AnalysisCache(64 * 1024 * 1024), compositor;
const MODELS = Object.values(VISION_MODELS).map(model => model.sha256).join(':');
// Version 6 can contain face masks drawn before the lines beside the mouth, none of the eye's lids, and no faces far away. Unrelated mattes are still valid.
const FACE_VERSION = '7:' + MODELS, MATTE_VERSION = '5:' + MODELS;
let queue = Promise.resolve();
/** The finished picture: what the compositor drew, and the line around what a cutout keeps. */
function finished(frame, analysis, settings, side, texture, draft) {
  const bitmap = (compositor ??= new VisionComposite()).render(frame, analysis, settings, side, texture);
  return bitmap && settings.cutout && settings.outline > 0 ? outlined(bitmap, settings, { draft }) : bitmap;
}
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    const { id, frame, src, time, settings, exact = false, playing = false, policy = 'auto', still = false, sourceVersion, sourceSize, frameSize, sdr = false } = data;
    try {
      if (data.type === 'clear') {
        memory = new AnalysisCache(64 * 1024 * 1024); clearFrameAnalysis(); await clearAnalysisCache();
        self.postMessage({ id, phase: 'ready', cleared: true }); return;
      }
      const started = performance.now(), plan = previewPlan(settings, { playing, exact, mode: policy, side: data.analysisSide ?? 256, still });
      if (compositor?.gl.isContextLost()) compositor = null;
      // A color-keyed frame with no face filters is a pure GPU operation, and so is a body drawn slimmer by hand.
      // Avoid the 640px analysis bitmap, IndexedDB and empty frame caches.
      if (keyOnly(settings)) {
        const bitmap = finished(frame, {}, settings, plan.side, data.texture, plan.preview && !data.detail);
        if (!bitmap) { self.postMessage({ id, phase: 'ready', meta: { needFrame: true } }); return; }
        self.postMessage({ id, phase: 'ready', bitmap, meta: {
          profile: plan.profile, processingMs: performance.now() - started, analysisMs: 0, backend: 'WebGL', texture: data.texture,
        } }, [bitmap]);
        return;
      }
      // Without a file stamp (including a live grade), a repeated URL cannot identify a still after reload.
      const source = sourceVersion ?? (data.stillId ? `${src}\0still:${data.stillId}` : src);
      const identity = `${source}${sdr ? '\0sdr' : ''}`;
      const shape = sourceSize ?? `${frame.width}/${frame.height}`;
      const version = hasBeauty(settings) ? FACE_VERSION : MATTE_VERSION;
      const hqKey = `${version}\0${identity}\0${time.toFixed(6)}\0${shape}\0${analysisVariant(settings)}\0quality`;
      const key = plan.profile === 'quality' ? hqKey : `${hqKey}\0${plan.profile}\0${plan.settings.analysisSize ?? '-'}\0${plan.preview ? faceMaskKey(plan.settings) : 'all'}\0${exact ? frameSize ?? `${frame.width}x${frame.height}` : ''}`;
      let analysis, hit = null, profile = plan.profile;
      if (!exact && policy === 'auto' && playing) {
        analysis = memory.get(hqKey);
        if (analysis) hit = 'memory';
        else if (sourceVersion) { analysis = await cachedAnalysis(hqKey); if (analysis) { hit = 'disk'; memory.set(hqKey, analysis, analysisBytes(analysis)); } }
        if (analysis) profile = 'quality';
      }
      if (!analysis) { analysis = memory.get(key); if (analysis) hit = 'memory'; }
      if (!analysis && plan.profile === 'quality' && sourceVersion) { analysis = await cachedAnalysis(key); if (analysis) hit = 'disk'; }
      let analysisMs = 0;
      // Asked without the pixels, which it was thought to have still (see video-effects.mjs run).
      if (!frame && (!analysis || !compositor?.has(data.texture) || !(settings.cutout || analysis.faceCount || hasBody(settings)))) {
        self.postMessage({ id, phase: 'ready', meta: { needFrame: true } });
        return;
      }
      if (!analysis && plan.profile !== 'original') {
        const side = plan.preview && !hasBeauty(plan.settings) && !plan.settings.personPreview && plan.settings.mode === 1 ? Infinity : plan.analysisSide;
        const scale = Math.min(1, side / Math.max(frame.width, frame.height));
        const copy = scale === 1 ? frame : await createImageBitmap(frame, { resizeWidth: Math.max(1, Math.round(frame.width * scale)), resizeHeight: Math.max(1, Math.round(frame.height * scale)) });
        const analysisStart = performance.now();
        try {
          analysis = await analyzeFrame({ frame: copy, src: identity, time, settings: plan.settings, preview: plan.preview }, (status) => self.postMessage({ ...status, id }));
        } finally { if (copy !== frame) copy.close(); }
        analysisMs = performance.now() - analysisStart;
        memory.set(key, analysis, analysisBytes(analysis));
        // Persist only precise editor stills. Export uses originals and never depends on preview resolution/cache.
        if (!exact && !playing && plan.profile === 'quality' && sourceVersion) void storeAnalysis(key, analysis, analysisBytes(analysis));
      }
      // Asked who is in the picture, not for a picture: how much of each point is a person (layer-mask.mjs).
      if (data.type === 'people') {
        const { w, h, data: found } = analysis?.person ?? { w: 1, h: 1, data: new Uint8Array(1) }, copy = Uint8Array.from(found);
        self.postMessage({ id, phase: 'ready', meta: { people: { w, h, data: copy }, profile, cache: hit, analysisMs } }, [copy.buffer]);
        return;
      }
      // Transfer a true passthrough directly. Transferring the bitmap
      // detaches this worker's handle so the finally close remains safe.
      const look = profile === 'original' ? { ...settings, cutout: false } : settings;
      const passthrough = !hasBody(settings) && (profile === 'original' || (!exact && !settings.cutout && !analysis?.faceCount));
      const bitmap = passthrough ? frame : finished(frame, analysis ?? {}, look, plan.side, data.texture, profile === 'draft');
      const faceCount = analysis?.faceCount ?? 0;
      const faceBox = faceCount > 0 && analysis?.anchors?.length >= 4
        ? { cx: analysis.anchors[0], cy: analysis.anchors[1], w: analysis.anchors[2], h: analysis.anchors[3] }
        : null;
      self.postMessage({ id, phase: 'ready', bitmap, meta: {
        profile, cache: hit, processingMs: performance.now() - started, analysisMs,
        backend: hit ? 'Cache / WebGL' : analysis?.backend ?? 'WebGL', analysisSide: plan.settings.analysisSize ?? null,
        faceCount, faceBox, texture: passthrough ? undefined : data.texture,
      } }, [bitmap]);
    } catch (error) { self.postMessage({ id, phase: 'error', error: error?.message ?? String(error) }); }
    finally { frame?.close(); }
  });
};
