# Third-party notices

OpenFilm's own code is MIT licensed. The following materials retain their individual terms.
The summary below is a guide. **Read the full texts and the editable source instructions in the distribution.**

- **npm** — `openfilm/studio/ui/dist/THIRD_PARTY_LICENSES.txt`, beside the editor assets. It contains
  the dependency index, upstream notices, source locations, and full license texts. Entries distinguish UI
  assets bundled in the tarball from packages installed by npm. See `licenses/SOURCES.md` for the source guide
  and `licenses/EDITOR_SOURCES.json` for the archive URLs, sizes and SHA-256 digests of the BlockNote and ELK
  sources. The standalone npm archive does not include
  the desktop's FFmpeg, FFprobe, Electron or Chrome Headless Shell binaries.
- **Desktop** — Help → Open Source Licenses and Notices opens the `licenses` folder in the app's resources.
  `THIRD_PARTY_LICENSES.txt` covers the desktop window, `STUDIO_LICENSES.txt` the standalone editor, and
  `DESKTOP_DEPENDENCIES.txt` the npm runtime tree. The folder also contains the OpenFilm, Electron and
  Chromium notices. See `runtime/node/LICENSE`, `runtime/ms-playwright/SOURCE` and, on builds with FFmpeg,
  `runtime/ffmpeg/LICENSE` and `runtime/ffmpeg/SOURCE` for the separately distributed programs.
- **Source checkout and earlier downloads** — [release notes and supplements](https://github.com/openfilm/openfilm/blob/main/THIRD_PARTY_NOTICES.md),
  [source and credit guide](https://github.com/openfilm/openfilm/blob/main/packages/openfilm/licenses/SOURCES.md)
  and [media runtime sources](https://github.com/openfilm/openfilm/blob/main/docs/media-sources.md).

The editor uses **BlockNote** (MPL-2.0, including Emojibase and CLDR notices), **Mammoth** (BSD-2-Clause),
**Mermaid** (MIT) with **elkjs** (EPL-2.0), **KaTeX** (MIT, fonts OFL-1.1), **DOMPurify** (Apache-2.0 option),
**Mantine** and **Shiki** (MIT) and **Hls.js** (Apache-2.0). See the beginning of the license text file for
the exact editable BlockNote and ELK sources and instructions. Desktop also uses **Lexical** (MIT).

The editor and chat display provider and model marks adapted from **Lobe Icons** (MIT, © 2023 LobeHub). Some marks
come directly from brand assets, including Devin, Keenable, Inworld, Cartesia and [Wan](https://wan.video/). AtomCode's is the
[icon of its VS Code extension](https://github.com/atomgit-atomcode/atomcode/blob/853ad7f1943ebcc1129064d84807fe92e6e15406/extensions/vscode/resources/icon.svg)
(MIT, © 2026 Yubang Xu), in one color with its strokes converted to outlines. All names and
trademarks remain the property of their respective owners. See the [provider marks](https://github.com/openfilm/openfilm/blob/main/packages/openfilm/studio/ui/src/lib/provider-marks.ts)
and [model marks](https://github.com/openfilm/openfilm/blob/main/packages/openfilm/studio/ui/src/components/models/ModelMark.tsx).

Studio's editor (`studio/ui/dist`) bundles:

- **Inter** by Rasmus Andersson, via `@fontsource-variable/inter`: SIL Open Font License 1.1
  (https://openfontlicense.org).
- **React** and **React DOM**: MIT License, © Meta Platforms, Inc. and affiliates.
- **Lucide** icons (`lucide-react`): ISC License, © Lucide Contributors, with portions from **Feather** (MIT, Cole Bemis).
- **Simple Icons** social brand marks: CC0 1.0 Universal (https://github.com/simple-icons/simple-icons).
- The **landscapes** behind Chat's home (`studio/ui/src/components/chat-home/walls`, with the page of each), from Wikimedia
  Commons: CC0 1.0 Universal, by samsommer, liu qiaojun, Romain Guy, Samuel Zeller and Quentin Leclercq; the one of Lake
  McDonald in the public domain, by Glacier National Park (U.S. National Park Service).
- The **photographs of makers at work** in the New Year festival (`studio/ui/src/components/festival/art/stills/makers-*.webp`,
  with the page of each in `festival/Makers-photography.md`), from Unsplash: Unsplash License
  (https://unsplash.com/license), not MIT.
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
- **LibTV** icon from the [official LibTV plugin](https://github.com/liblib-ai/marketplace/blob/main/plugins/libtv/assets/libtv-icon.svg).
- **After Effects** and **Premiere Pro** icons from [Adobe](https://www.adobe.com/creativecloud/video.html),
  **Houdini** badge from [SideFX](https://www.sidefx.com/company/press/) and **CapCut** icon from the Cut editor.
  Product names and marks belong to their respective owners.

The CLI depends on **playwright-core** (Apache License 2.0). On a computer without a compatible browser
installation, CLI commands that draw pages can download Chrome Headless Shell. This browser has its own
[terms](https://www.google.com/chrome/terms/) and third-party notices. Desktop builds include the browser.

The Windows grading helper builds against FFmpeg's
[nv-codec-headers n12.1.14.0](https://github.com/FFmpeg/nv-codec-headers/tree/1889e62e2d35ff7aa9baca2bceb14f053785e6f1).
See `src/native-grade/NOTICE.txt` for the API headers' copyrights and MIT license.

Sound uses [RNNoise](https://github.com/xiph/rnnoise) (BSD-3-Clause, see `plugins/sound/RNNOISE-LICENSE.txt`) via
[`@shiguredo/rnnoise-wasm`](https://github.com/shiguredo/rnnoise-wasm) (Apache-2.0, © 2021–2025 Takeru Ohta and Shiguredo Inc.).
The WebAssembly build includes the speech denoising model and runs locally.

On Windows, exports can be drawn by `src/native-compose/openfilm-compose.exe` (its source is `rust/compose` in OpenFilm's
repository). It holds **wgpu** and **naga** (MIT OR Apache-2.0, © The gfx-rs developers), **image** (MIT OR Apache-2.0),
**moxcms** and the libraries they need, under the MIT, Apache 2.0, BSD, ISC, Zlib and Unicode licenses:
`src/native-compose/NOTICE.txt` names each of them and has their texts.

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
is downloaded only when requested or needed to fill a background. These weights are not bundled.

Optional general subject extraction downloads **BiRefNet Lite** by Peng Zheng and contributors (MIT License),
as the fixed-512 fp16 ONNX conversion from **studioludens/birefnet-lite-512**, revision
`962e67969ec6acec9c19fab76acee4f5e22e990c`. Upstream: https://github.com/ZhengPeng7/BiRefNet; conversion:
https://huggingface.co/studioludens/birefnet-lite-512. This model is not bundled. The upstream MIT license ships
in `models/vision/licenses`, and exact download hashes/sizes are recorded in `src/vision-models.mjs`.

Local video matting uses **ONNX Runtime Web** (`onnxruntime-web`, MIT License, © Microsoft Corporation),
installed as a package dependency, with its runtime files served locally. These vision model weights are downloaded on demand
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

OpenFilm serves unmodified copies of these model files from openfilm.dev, and falls back to the publishers named here.
They are downloaded only when needed, verified against `src/vision-models.mjs` and `library/local-models.json`, cached locally, and receive no remote
video frames.

Optional on-device transcription uses **SenseVoiceSmall** by FunAudioLLM / FunASR, Alibaba Group
([original model](https://huggingface.co/FunAudioLLM/SenseVoiceSmall), [license and clarification](https://github.com/QwenAudio/SenseVoice/blob/995f3f014d60436dd3f0272b1cad4daa6a46d35c/MODEL_LICENSE.md))
or **Whisper** by OpenAI. For the separately downloaded models, tokenizers and runtime, see
"Optional speech downloads" in `THIRD_PARTY_LICENSES.txt` and the file hashes in `library/local-models.json`.

When semantic library search is enabled, `src/library-semantic.mjs` sends the query text, category and
result limit to the configured search service (by default `https://openfilm.dev/v1/library/search`).
Disable it in Settings → Services to use local keyword matching. Keyword matching also works offline.
The search service uses **multilingual-e5-small** by Liang Wang et al., Microsoft (MIT License), via
Xenova's int8 ONNX export. The indexing tools use **ONNX Runtime Web** (MIT License, © Microsoft Corporation).

OpenFilm's line of words (`library/text/text`) draws with two typefaces under the **SIL Open Font License 1.1**:
**Smiley Sans** (得意黑, © atelierAnchor) and **ZCOOL KuaiLe** (站酷快乐体, © The ZCOOL KuaiLe Project Authors); each font's license is beside it in
`library/text/text/files/fonts/`.
