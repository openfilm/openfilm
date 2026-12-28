Local portrait effects model inventory

The application ships the inference runtimes, a model manifest and the license notices. Each model downloads
only when an effect needs it. The host checks the byte count and SHA-256 before moving a download into
`<OpenFilm home>/cache/vision/1/<name>`. Models work offline once cached. For offline setup you can also copy
the exact files from the sources in `../../src/vision-models.mjs` into that folder under their manifest names.
Frames stay on this computer. Chroma key needs no model.

Tracked subject uses the SAM 2.1 Tiny 512 px fp16 ONNX export by Diffusion Studio. The five graphs and their
constants total 83,165,390 bytes. Previewing one selection needs only the constants, encoder and decoder.
Full tracking also loads memory attention, memory encoder and temporal pointers. Playback uses the generated
project file. Small subjects, thin details, occlusions and cuts can require extra points or a new selection.

Local object removal uses those tracks to collect visible background from a short, steady shot. For areas
still hidden in the sampled frames, it can run LaMa once on a 512 px crop of that background (`lama.onnx`,
208,044,816 bytes, Carve FP32 export). This runs in a local CPU worker and needs no API key. The result
is a separate H.264 MP4 with AAC audio where present. Review before applying, especially for moving
cameras, changing light or overlapping subjects. Applying replaces only the selected clip and can be undone.

Models come from OpenFilm's own host, `https://openfilm.dev/library/models/vision/<sha256>/<manifest name>`, and
from their publisher (the manifest's URL) where that does not have the file or does not answer. Both hold the same
bytes, and the manifest's byte count and SHA-256 are enforced either way. A download that breaks off goes on from
where it stopped, after a restart too (`../../src/model-download.mjs`). `OPENFILM_VISION_MODEL_BASE_URL` puts another
base in place of OpenFilm's host. Only the host reads this setting. Project files cannot override it.

`node scripts/vision-models-publish.mjs <folder>` gathers every model from its publisher, checked, laid out as the
host serves them. Run it when the manifest changes and upload the folder before a version that names a new file.

Portrait detail uses MODNet (`portrait.onnx`, 12,984,781 bytes). Fast portrait uses MediaPipe Selfie Segmenter
landscape (`person.tflite`, 250,177 bytes). Face retouching uses MediaPipe Face Landmarker (`face.task`,
3,758,596 bytes). Detailed subject extraction uses BiRefNet Lite (`subject.onnx`, 98,484,532 bytes).

Optional person edge refinement uses ViTMatte Small Composition-1k (103,885,865 bytes, about 104 MB).
It builds a trimap from MODNet, retains components seeded by detected faces (large components when no face is
detected), and predicts fractional alpha in an expanded uncertain band. This reduces isolated subtitle/graphic
noise without asking a general object model to identify the person inside an embedded interview frame.
Its analysis resolution is at most 512 px during playback and 1024 px when paused/exporting. It is considerably
slower than portrait detail and is not advertised as real-time processing. Definite trimap regions
remain exact; an incorrect coarse mask can still limit the result. Tiny disconnected body parts may be lost.

Optional finer face regions use Google's Selfie Multiclass segmenter (`face-regions.tflite`, 16,371,837 bytes, 256x256,
float32) on an expanded square crop of each detected face. It tells face skin from hair, clothes, accessories and
other skin such as a hand. Every landmark region (skin, lips, eyes, mouth, pigments) keeps to what of the face is bare.
Glasses protection attenuates eye/nose geometry, and a frame's pixels take no retouching. Face warps
use an aspect-correct basis aligned to the eyes, with reduced frontal shaping on turned faces.
Landmark regions remain the default, with semantic processing explicitly selected in the inspector.
Texture retention restores fine residual detail after bilateral smoothing; blemish reduction targets darker local
deviations; highlight reduction lowers skin highlights without hallucinating lost overexposed texture.
These features do not implement a trained commercial beauty-camera pipeline or promise equivalent results.

Portrait mode uses MODNet's fractional alpha directly. Detailed subject mode uses BiRefNet and can better handle
objects and complex scenes, at substantially higher processing cost. Neither mode is presented as guaranteed
30fps processing on every computer. GPU inference explicitly uses NCHW layout: the runtime's default NHWC graph
transformation produced visibly incorrect MODNet alpha on Apple Metal, despite accepting the model. Verification
compares real portrait CPU/GPU output and inspects foreground coverage, not merely successful model execution.

The browser-safe BiRefNet export is pinned to the conversion publisher's revision, not automatically updated.
The application uses the upstream 512x512 normalization and sigmoid output. MODNet uses RGB normalized to
[-1,1] and multiples of 32. Playback uses smaller portrait analysis and feature masks; pauses and export use
full analysis. Every quality-mode frame is analyzed at its own source time; there is no recurrent state to leak
across cuts or backward seeks. The separate tracked subject mode uses temporal memory during the tracking pass.

Researched alternatives included RVM (GPL-3.0) and MatAnyone/MatAnyone2 (NTU S-Lab terms), plus GPUPixel and
OpenMakeupSDK. The integrated inference/model dependencies are Apache-2.0 or MIT. No commercial SDK, paid
API, Python daemon or separately installed local service is needed. Rendering, landmarks, masks, geometric
warps and pigment blending are integrated directly into OpenFilm's preview/export worker.

Upstream sources:
https://github.com/ZHKKKe/MODNet
https://huggingface.co/Xenova/modnet/tree/fa2fa546052fba4c08921230a26cc69a333fca12
https://github.com/ZhengPeng7/BiRefNet
https://huggingface.co/studioludens/birefnet-lite-512/tree/962e67969ec6acec9c19fab76acee4f5e22e990c
https://github.com/google-ai-edge/mediapipe
https://github.com/microsoft/onnxruntime
https://github.com/hustvl/ViTMatte
https://huggingface.co/hustvl/vitmatte-small-composition-1k
https://huggingface.co/Xenova/vitmatte-small-composition-1k/tree/6bc1297f6140f055a227b6d2cfe8c093281f35d2
https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf
