# Sources for third-party materials

The editor bundles dependencies with Vite. The distribution includes the licenses and accompanying notices in
`THIRD_PARTY_LICENSES.txt`. The component index associates each document with its package and version.
The original npm tarballs are available from the registry at the addresses in that index.
These terms apply to their respective components. OpenFilm's MIT grant covers the project's own code.

The entry for each version indicates where OpenFilm uses it.

- **UI bundle** covers modules and assets included by the browser build.
- **npm dependency** covers the production dependency tree resolved for this build. The npm client installs
  these packages separately. Transitive versions can vary with the consumer's dependency resolution.
  Packages used in both places carry both labels. The desktop's separate `DESKTOP_DEPENDENCIES.txt`
  identifies the packages actually installed in that target's application archive.

The SHA-256 values below identify the included license documents after line ending normalization
and trimming surrounding whitespace. They are distinct from npm package integrity hashes.

## Editable source for bundled components

- **BlockNote** (MPL-2.0). Obtain the editable [core source](https://github.com/TypeCellOS/BlockNote/tree/37614ab348dcc7faa830a9a88437b37197a2162d/packages/core/src)
  using Code → Download ZIP at that commit. The core npm archive includes fonts in src/ but omits the TypeScript.
  The other three packages ship their source in `package/src/` in
  [react](https://registry.npmjs.org/@blocknote/react/-/react-0.57.0.tgz),
  [mantine](https://registry.npmjs.org/@blocknote/mantine/-/mantine-0.57.0.tgz) and
  [code-block](https://registry.npmjs.org/@blocknote/code-block/-/code-block-0.57.0.tgz).
  Download and unpack the archives with `tar -xzf <archive>`. The distribution uses upstream version 0.57.0
  without source patches. OpenFilm's Vite build bundles and minifies the modules. The original files remain
  available under MPL-2.0. The core NOTICE covers Emojibase, Emoji data and Unicode CLDR.
- **elkjs 0.12.2** (EPL-2.0 option). Obtain the source and Gradle build files from
  [elkjs](https://github.com/kieler/elkjs/tree/4ef2a1def157aab8a5ba6ae0807f888c982f8f7d)
  and [Eclipse Layout Kernel 0.12.2](https://github.com/eclipse-elk/elk/tree/cd287dc28adc79628ebaaee93d4e47b9e54f4622)
  using Code → Download ZIP or git. Extract them side by side as `elkjs` and `elk`.
  The [upstream release](https://github.com/kieler/elkjs/releases/tag/0.12.2) identifies the ELK version.
  The copy used through Mermaid is bundled from the published npm distribution with no OpenFilm source patches.
  These components and their source remain subject to the EPL-2.0, including its warranty and liability exclusions.
- **DOMPurify** uses its Apache-2.0 option. **JSZip** uses its MIT option. Other license choices are shown in the index.
  To report an unavailable source archive or request help obtaining a copy, contact support@openfilm.dev with the
  OpenFilm version and platform or open an issue at https://github.com/openfilm/openfilm/issues.

## Manually included credits

### Optional speech downloads

These models are downloaded separately. See `library/local-models.json` for the file sizes and SHA-256
values. The list below distinguishes the model cards, the ONNX conversions and the runtime code.

- **SenseVoiceSmall** by FunAudioLLM / FunASR, Alibaba Group. [Original model](https://huggingface.co/FunAudioLLM/SenseVoiceSmall),
  [FunASR Model License v1.1 and clarification in English and Chinese](https://github.com/QwenAudio/SenseVoice/blob/995f3f014d60436dd3f0272b1cad4daa6a46d35c/MODEL_LICENSE.md).
  The model and token files match the [sherpa-onnx INT8 conversion](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tree/2365baeacb507f821a0c8120fcee3d484dba7a07).
  The English agreement is included under FunASR-v1.1.
- **Whisper Small** by OpenAI. The [Small model card](https://huggingface.co/openai/whisper-small/tree/973afd24965f72e36ca33b3055d56a652f456b4d)
  lists Apache-2.0. The seven files match this [ONNX Community conversion](https://huggingface.co/onnx-community/whisper-small_timestamped/tree/65caa70f294b46e1c33ff820aae6b16d048ab818).
- **Whisper Large v3 Turbo** by OpenAI. The [Turbo model card](https://huggingface.co/openai/whisper-large-v3-turbo) lists MIT.
  The files match this [ONNX Community conversion](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped/tree/b3f77bf9a8c4d5ea3415827033d1ffea7955fd9a)
  except [tokenizer.json from OpenAI](https://huggingface.co/openai/whisper-large-v3-turbo/blob/41f01f3fe87f28c78e2fbf8b568835947dd65ed9/tokenizer.json).
  The [OpenAI Whisper project](https://github.com/openai/whisper/blob/main/LICENSE) publishes an MIT license.
  The base model and project notices are provided separately from the links to the conversions.
- The optional [Transformers.js 4.3.2 browser build](https://registry.npmjs.org/@huggingface/transformers/-/transformers-4.3.2.tgz)
  is Apache-2.0. It incorporates Hugging Face Jinja 0.5.10 (MIT) and Tokenizers 0.2.0 (Apache-2.0).
  See the [upstream lockfile](https://github.com/huggingface/transformers.js/blob/028721487d55aac3c7f6bad8d87d1b3511a1027c/pnpm-lock.yaml).
  ONNX Runtime Web and Common development builds in that bundle identify upstream commits
  `8d85527a010e294a26b274749f74294b2a32cec5` and `2a43ec07e67df9263c7c56c15da76cc7f74d7b32`.
  Their MIT license and third-party notices match the ONNX Runtime 1.31.1 texts included here.

### Other credits

- Provider and agent marks adapted from [Lobe Icons](https://github.com/lobehub/lobe-icons/tree/c71762f85b4eb965f369de91a1063cd5cebbd623)
  (MIT, © 2023 LobeHub). AtomCode's mark from its
  [VS Code extension](https://github.com/atomgit-atomcode/atomcode/blob/853ad7f1943ebcc1129064d84807fe92e6e15406/extensions/vscode/resources/icon.svg)
  (MIT, © 2026 Yubang Xu). Social marks from [Remix Icon 4.6.0](https://github.com/Remix-Design/RemixIcon/tree/v4.6.0)
  (Apache-2.0, © Remix Design) and [Simple Icons](https://github.com/simple-icons/simple-icons/tree/15.0.0) (CC0).
  OpenFilm extracts paths, scales marks and adjusts colors for its UI. Brands belong to their owners.
- [Feather](https://github.com/feathericons/feather/blob/v4.29.2/LICENSE) (MIT, Cole Bemis) for portions of
  Lucide. The installed lucide-react package supplies its own ISC notice as well.
- The KaTeX font notices come from name record 13 of the 0.18.10 TrueType files, grouped by reserved name.
  Their OFL-1.1 terms are separate from the KaTeX code's MIT terms. Inter's license comes from Fontsource.
  CSS generated using [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.3/LICENSE) includes preflight styles.
- [OpenCut Classic](https://github.com/OpenCut-app/opencut-classic/tree/cf5e79e919144200294fb9fed22a222592a0aeea)
  is a timeline interaction reference. Its MIT text is included for context.
- Windows native preview uses the Rust standard library and the Windows bindings for Rust. The manifest in
  `rust/preview/Cargo.lock` identifies exact crate versions and checksums. The companion notices include all
  locked third-party crates, including build-time macros, using the MIT option and Unicode terms where applicable.
  Each crate is available at https://crates.io/crates/ followed by the crate name and version. The list is a
  build inventory and does not imply all code was statically linked. Rust standard library credits are at
  https://github.com/rust-lang/rust/blob/master/COPYRIGHT and https://github.com/rust-lang/rust/blob/master/LICENSE-MIT.

## Supplemental copies for packages with incomplete license files

- [ONNX Runtime v1.31.1](https://github.com/microsoft/onnxruntime/tree/v1.31.1) supplies LICENSE and ThirdPartyNotices.txt.
  The upstream notices cover multiple builds and can include components absent from the Web build.
- [marked-alert](https://github.com/bent10/marked-extensions/blob/3024767e0af3e143efce4e22e290eefac37a38b6/license)
  and [marked-footnote](https://github.com/bent10/marked-extensions/blob/faab750f00af4788397948286fb8f7fe0c929a7e/license)
  carry the same upstream MIT text.
- Desktop runtime supplements include [Pi](https://github.com/earendil-works/pi/blob/v1.1.0/LICENSE),
  [standardwebhooks](https://github.com/standard-webhooks/standard-webhooks/blob/b4d2c14fc5b4ccff3ff271e3b087dff812254c59/libraries/LICENSE),
  [proxy-agent-negotiate](https://github.com/TooTallNate/proxy-agents/blob/a60afe46e78aaf612a248ea4ca34251c1739fec8/packages/negotiate/LICENSE)
  and [Codex](https://github.com/openai/codex/blob/rust-v0.156.1/NOTICE). For the proxy we include the later
  upstream MIT notice for the same package. The Codex upstream notice also credits Ratatui.
  The npm launchers and separately installed agent programs have different distribution scopes.
  The Claude Agent SDK retains Anthropic's own terms at https://code.claude.com/docs/en/legal-and-compliance.
- The guid-typescript and lazy-val npm manifests specify ISC and MIT, respectively, without a separate
  license document. Standard texts are provided with the author information those manifests supply.
