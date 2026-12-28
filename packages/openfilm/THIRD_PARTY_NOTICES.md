# Third-party notices

Studio's editor (`studio/ui/dist`) bundles:

- **Inter** by Rasmus Andersson, via `@fontsource-variable/inter`: SIL Open Font License 1.1
  (https://openfontlicense.org).
- **React** and **React DOM**: MIT License, © Meta Platforms, Inc. and affiliates.
- **Lucide** icons (`lucide-react`): ISC License, © Lucide Contributors.
- **Simple Icons** social brand marks: CC0 1.0 Universal (https://github.com/simple-icons/simple-icons).
- The **landscapes** behind Chat's home (`studio/ui/src/components/chat-home/walls`, with the page of each), from Wikimedia
  Commons: CC0 1.0 Universal, by samsommer, liu qiaojun, Romain Guy, Samuel Zeller and Quentin Leclercq; the one of Lake
  McDonald in the public domain, by Glacier National Park (U.S. National Park Service).
- **Remix Icon** marks for LinkedIn and WeChat Channels: Apache License 2.0, © Remix Design (https://github.com/Remix-Design/RemixIcon).
- **React Flow** (`@xyflow/react`, `@xyflow/system`), the canvas: MIT License, © webkid GmbH; with **zustand** (MIT License,
  © Paul Henschel), **classcat** (MIT License, © Jorge Bucaran) and the **d3** modules it uses (d3-drag, d3-selection,
  d3-zoom, d3-transition, d3-interpolate, d3-dispatch, d3-color, d3-ease, d3-timer: ISC License, © Mike Bostock; the
  easing of d3-ease also BSD 3-Clause License, © Robert Penner).
- **Tiptap** (`@tiptap/*`), the editor of the canvas's text: MIT License, © Tiptap GmbH; with **ProseMirror**
  (`prosemirror-*`), **orderedmap**, **rope-sequence** and **w3c-keyname** (MIT License, © Marijn Haverbeke and others),
  **marked** (MIT License, © MarkedJS, © Christopher Jeffrey), **linkifyjs** (MIT License, © Nick Frasser),
  **fast-deep-equal** (MIT License, © Evgeny Poberezkin) and **use-sync-external-store** (MIT License, © Meta Platforms,
  Inc. and affiliates).

The connectors use product marks to identify the applications they work with.

- **Godot** icon by the Godot Engine contributors, from the [Godot press kit](https://godotengine.org/press/),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The SVG uses a scalable viewBox.
- **Unity** and **Unreal Engine** marks from [Simple Icons](https://simpleicons.org/) (CC0 1.0), on square backgrounds.
- **After Effects** and **Premiere Pro** icons from [Adobe](https://www.adobe.com/creativecloud/video.html),
  **Houdini** badge from [SideFX](https://www.sidefx.com/company/press/) and **CapCut** icon from the Cut editor.
  Product names and marks belong to their respective owners.

The CLI depends on **playwright-core** (Apache License 2.0), which downloads a headless Chromium on first use.

Sound uses **RNNoise** (BSD-3-Clause, see `plugins/sound/RNNOISE-LICENSE.txt`) via
`@shiguredo/rnnoise-wasm` (Apache-2.0, © 2021–2025 Takeru Ohta and Shiguredo Inc.).
The WebAssembly build includes the speech denoising model and runs locally.

Video background removal and face retouching use **MediaPipe Tasks Vision** (`@mediapipe/tasks-vision`, Apache
License 2.0, © Google LLC). The Selfie Segmenter (landscape, float16, version 1) and Face Landmarker (float16,
version 1) models download on first use. Their Apache-2.0 license ships in `models/vision/licenses`. Upstream distribution:
https://ai.google.dev/edge/mediapipe/solutions/vision. The code includes its own landmark masks, image-guided alpha
composition, retouching and geometric/pigment rendering; it does not include a proprietary beauty SDK.

Portrait alpha matting downloads **MODNet** by Zhanghan Ke and contributors (Apache License 2.0), as the fp16 ONNX
conversion from **Xenova/modnet**, revision `fa2fa546052fba4c08921230a26cc69a333fca12`. Code, models and
demos are licensed Apache-2.0 by the authors: https://github.com/ZHKKKe/MODNet.

Tracked subject downloads [SAM 2.1 Tiny](https://github.com/facebookresearch/sam2) by Meta and contributors
using the [Diffusion Studio ONNX conversion](https://huggingface.co/diffusionstudio/sam2.1-tiny-video-onnx-fp16/tree/66673b5db39371b7dd7847f4d3bc0d4f4179b79e)
(Apache License 2.0). The pinned graphs and constants are listed in `src/vision-models.mjs`.

Local video object removal can download [LaMa](https://github.com/advimman/lama) by Roman Suvorov and
contributors (Apache License 2.0). The [Carve ONNX conversion](https://huggingface.co/Carve/LaMa-ONNX/tree/c3c0c9e468934d62e79c329e35d82dd09ff8c444)
is downloaded only when requested or needed to fill a background. The application ships no model weights.

Optional general subject extraction downloads **BiRefNet Lite** by Peng Zheng and contributors (MIT License),
as the fixed-512 fp16 ONNX conversion from **studioludens/birefnet-lite-512**, revision
`962e67969ec6acec9c19fab76acee4f5e22e990c`. Upstream: https://github.com/ZhengPeng7/BiRefNet; conversion:
https://huggingface.co/studioludens/birefnet-lite-512. This model is not bundled. The upstream MIT license ships
in `models/vision/licenses`, and exact download hashes/sizes are recorded in `src/vision-models.mjs`.

Local video matting uses **ONNX Runtime Web** (`onnxruntime-web`, MIT License, © Microsoft Corporation),
bundled as a package dependency, with its runtime files served locally. All model weights are downloaded on demand
and verified against the manifest before use.

Optional person edge refinement downloads **ViTMatte Small Composition-1k** (103,885,865 bytes), using the
Xenova ONNX conversion at revision `6bc1297f6140f055a227b6d2cfe8c093281f35d2`. The model distribution declares
Apache-2.0: https://huggingface.co/hustvl/vitmatte-small-composition-1k. The original implementation by HUST
Vision Lab is MIT: https://github.com/hustvl/ViTMatte; its license is retained in `models/vision/licenses`.
The application constructs its own trimap from MODNet and refines only the uncertain region.

Optional finer face regions use Google's **Selfie Multiclass** segmenter (256x256, float32, version 1; 16,371,837
bytes), Apache License 2.0, © Google LLC, as its model card says:
https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf. The license ships in
`models/vision/licenses/MediaPipe-LICENSE.txt`.

Voice input on this computer can use **SenseVoiceSmall** by FunAudioLLM, Alibaba Group (FunASR Model Open Source License
Agreement 1.1: https://github.com/modelscope/FunASR/blob/main/MODEL_LICENSE), as the INT8 ONNX conversion of
https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17 (revision
`2365baeacb507f821a0c8120fcee3d484dba7a07`). Source: https://huggingface.co/FunAudioLLM/SenseVoiceSmall.

OpenFilm serves unmodified copies of these model files from openfilm.dev, and falls back to the publishers named here.
They are downloaded only when needed, verified against `src/vision-models.mjs` and `library/local-models.json`, cached locally, and receive no remote
video frames.

The library's semantic search (`src/library-semantic.mjs`) fetches on first use, and its vectors (`library/vectors.i8`)
are made with, **multilingual-e5-small** by Liang Wang et al., Microsoft (MIT License), as the int8 ONNX export of
Xenova/multilingual-e5-small; it runs it in **ONNX Runtime Web** (`onnxruntime-web`, MIT License, © Microsoft
Corporation), fetched likewise.

OpenFilm's line of words (`library/text/text`) draws with two typefaces under the **SIL Open Font License 1.1**:
**Smiley Sans** (得意黑, © atelierAnchor) and **ZCOOL KuaiLe** (站酷快乐体, © The ZCOOL KuaiLe Project Authors); each font's license is beside it in
`library/text/text/files/fonts/`.
