# Third-party notices and source access

OpenFilm's [MIT license](LICENSE) covers its own code. The third-party components, artwork, fonts, media and
tools have their own terms. Thank you to the maintainers, designers, authors and contributors of these projects.

## Where to look in a build

| Distribution | Files and instructions |
| --- | --- |
| npm, `openfilm` | Read `THIRD_PARTY_NOTICES.md` at the package root, then `studio/ui/dist/THIRD_PARTY_LICENSES.txt` for the source guide, versioned package index and full texts. |
| Studio in a browser | Keep Studio's local host and port, replace the path with `/THIRD_PARTY_LICENSES.txt` and omit the query string. No sign-in key is needed. |
| macOS | In Finder, show package contents. Open `Contents/Resources/licenses` and `Contents/Resources/runtime`. |
| Windows and Linux | In the installed application folder open `resources/licenses` and `resources/runtime`. For an AppImage use its extracted or mounted directory. |
| Desktop menu | Help → Open Source Licenses and Notices opens the notices folder. Start with `THIRD_PARTY_NOTICES.md`. |

These paths describe builds made with the current packaging rules. The desktop folder separates the shell,
standalone Studio, installed npm dependencies and the target platform's Electron and Chromium documents.
Runtime subfolders carry the Node.js license and the browser and FFmpeg source records for the target build.

Some desktop dependencies have separate commercial terms. For example, if the app includes
`@anthropic-ai/claude-agent-sdk`, look up its version and original LICENSE.md in
`licenses/DESKTOP_DEPENDENCIES.txt` and consult the [Anthropic agreements](https://code.claude.com/docs/en/legal-and-compliance).
Check the applicable redistribution terms for each SDK and browser before sharing a build.

- [Component credits and models](packages/openfilm/THIRD_PARTY_NOTICES.md)
- [Editable source for BlockNote and ELK, license choices, icons, fonts and native credits](packages/openfilm/licenses/SOURCES.md)
- [Desktop media sources, build inputs and remaining verification work](docs/media-sources.md)
- [Electron, Chromium and embedded FFmpeg sources](apps/desktop/scripts/ELECTRON-SOURCE.txt)
- [Design references and media credits](docs/provenance.md)

## Supplemental material for earlier downloads

[OpenFilm 0.6.0 supplemental license texts](docs/notices/0.6.0.txt) include Tiptap, ProseMirror and other
components listed there. Match the component and version to the copy you have.

| Download | How to use the supplement |
| --- | --- |
| [npm 0.6.0](https://registry.npmjs.org/openfilm/-/openfilm-0.6.0.tgz) | Read the original package's `THIRD_PARTY_NOTICES.md` with the [supplement](docs/notices/0.6.0.txt). |
| macOS arm64 0.6.1 | The Studio asset identified in the supplement matches the same asset in npm 0.6.0. Find the original notices in `Contents/Resources/app.asar.unpacked/node_modules/openfilm/`. |
| Other desktop builds, including Windows 0.6.1 and Linux 0.6.0 | Check the notices under `resources/app.asar.unpacked/node_modules/openfilm/` and the separate runtime files. Apply the supplement only to matching components. The installer version alone does not establish a match. |

Use the [tag history](https://github.com/openfilm/openfilm/tags) and the original package to identify a version.
A matching feature alone cannot establish which version was shipped.

| Earlier material | Available records |
| --- | --- |
| Lucide, Feather and Inter in the editor | lucide-react 0.469.0, Feather MIT, Inter 5.3.0 OFL. The same Lucide and Inter versions are in the v0.1.3 and v0.6.0 lockfiles. |
| Article editor and document import | BlockNote 0.57.0 (MPL-2.0, including the core emoji and CLDR notices), Mammoth 1.13.0 (BSD-2-Clause) and Hls.js 1.7.4 are in the v0.5.0 and v0.6.0 lockfiles. |
| Formulae, diagrams and layout | See the versioned KaTeX, Mermaid, DOMPurify and elkjs texts and [source downloads](packages/openfilm/licenses/SOURCES.md). For KaTeX check the font terms independently of the code. |
| Agent and provider marks | [LobeHub license](packages/openfilm/licenses/LobeHub-MIT.txt), [AtomCode license](packages/openfilm/licenses/AtomCode-MIT.txt), [Remix Icon license](packages/openfilm/licenses/Remix-Apache.txt), [Simple Icons dedication](packages/openfilm/licenses/Simple-Icons-CC0.txt). These do not grant trademark rights. |
| Electron 45.4.1 | For the original Chromium credit document, download the [official target archive](https://github.com/electron/electron/releases/tag/v45.4.1) and open `LICENSES.chromium.html`. For the Apple Silicon build select `electron-v45.4.1-darwin-arm64.zip`. The Electron license is in the supplement too. |

The [v0.5.4](https://github.com/openfilm/openfilm/blob/v0.5.4/pnpm-lock.yaml) and
[v0.5.5](https://github.com/openfilm/openfilm/blob/v0.5.5/pnpm-lock.yaml) lockfiles also list
[KaTeX 0.16.47](https://registry.npmjs.org/katex/-/katex-0.16.47.tgz). Its code LICENSE is identical
to the text under `katex@0.18.10 / LICENSE` in the supplement.

The npm packages for 0.4.0, 0.4.1, 0.5.0, 0.5.2, 0.5.3, 0.5.4, 0.5.5, 0.5.7, 0.5.8 and 0.6.0
include two podcast previews under `library/pairs/`. OpenFilm does not offer these recordings under
MIT or CC0. See the [library terms](packages/openfilm/library/LICENSE.md).

The supplement does not change existing downloads or certify every historical binary or asset.
For unknown versions, an inaccessible source or a missing credit, [open an issue](https://github.com/openfilm/openfilm/issues)
or email support@openfilm.dev with the version, platform, component and file location. Please omit private projects and credentials.

## Verifying a release

1. Install with the frozen pnpm lockfile. Run `pnpm build`, `pnpm check:notices` and `pnpm check:pack`.
   The last command opens an actual npm tarball. The first two build and check both Vite outputs.
2. Vite collects package roots from included modules, emitted chunks and assets. Check changes against
   [the reviewed UI inventory](scripts/ui-notices.tsv). Each row identifies the target, package version,
   license and ordered SHA-256 digests of the upstream documents. For new or changed rows, verify the files
   against the upstream package before recording the values reported by the build. For a missing row,
   confirm the component actually left the bundle. Compare both targets before changing a shared row. The generated file includes dependencies required
   by the CLI, even if the user's package manager installs those separately. Identical license texts share a
   SHA-256 reference. Digests cover the displayed text normalized to LF without outer whitespace.
3. Review newly added dependencies, embedded data, copied snippets and static artwork. Where a package omits its
   license, provide the version and original text or a documented supplement in
   [the source guide](packages/openfilm/licenses/SOURCES.md). Update the inventory and tests in
   [the collector](scripts/third-party.mjs). If covered code changes, provide its modified source and build steps.
4. Run `node scripts/check-editor-sources.mjs` and `node apps/desktop/scripts/check-media-sources.mjs` with network access. Confirm the source archives,
   patches, third-party permissions and build recipes in the [release checklist](docs/media-sources.md).
   Add a direct link to the source materials beside each binary download. A URL check only verifies availability.
5. Build every target. The desktop release script inventories packaged modules from app.asar, checks the
   runtime and Electron documents and reopens the final DMG, ZIP, NSIS payload, DEB and AppImage as applicable.
   Check the menu on each installed platform. Keep the exact notices and source materials with the release records.

### Retaining and verifying the reviewed source files

The CLI points to versioned editable sources in `licenses/SOURCES.md` and
`licenses/EDITOR_SOURCES.json`. The npm release and prepublish checks download
the seven archives, verify their sizes and SHA-256 values, and inspect a real tarball.
The desktop's `licenses/SOURCE-MANIFEST.json` selects the source records for that
target, including unresolved items for review. Large source archives stay separate
from the application. The manifest also identifies the FFmpeg and browser builds.

Use a directory outside the checkout containing `editor/`, `browser-inputs/` and
`ff-inputs/`. Keep the original filenames from the manifest. To list the inventory
from a clean checkout without downloading files, run

```sh
node --input-type=module -e "import { sourceManifest } from './scripts/source-manifest.mjs'; console.log(JSON.stringify(sourceManifest(), null, 2))"
```

Check each project and its license before retaining new versions. See
[the archive instructions](docs/media-sources.md#using-the-source-inventory)
for files built from Git, SVN or a member of a distribution. Keep the original
bytes when a server regenerates an archive. Do not accept changed hashes
automatically. Prepare a new directory from the release checkout, then verify
it again. An existing destination will never be replaced.

```sh
pnpm sources:prepare --editor --from /path/to/inputs --out /path/to/npm-sources
pnpm sources:check --editor --from /path/to/npm-sources
pnpm sources:prepare --from /path/to/inputs --out /path/to/desktop-sources
pnpm sources:check --from /path/to/desktop-sources
```

When shipping macOS and Windows first, use `--later linux-x64` with
`sources:prepare` to retain just those platforms. The same option on
`sources:check` and the desktop upload command accepts either that archive or
the complete archive. A complete archive is checked in full. A Linux package
requires its feed, and adding Linux requires the complete archive even if the
option is still present. Prepare it in a fresh directory before the second upload.

The desktop upload command reads `OPENFILM_SOURCE_CACHE` before writing to
the download bucket. Use an absolute path to the prepared desktop directory for
manual releases. In GitHub Actions use the same name as an environment secret
in `desktop-release`, containing a read-only HTTPS prefix for those files.
The prefix can include a directory-scoped query token. Keep it private.
Do not point this at a repository homepage or a ZIP file. The check reads
each file and compares it to the release checkout. A missing or stale file
stops the upload. Local builds and upload dry runs do not use the cache.

Set `OPENFILM_PUBLIC_SOURCES` to a public HTTPS base directory without the version, credentials or
query string. In GitHub Actions use the `desktop-release` environment variable of that name.
The [media source guide](docs/media-sources.md) describes the public review file, evidence and downloads.
Run `pnpm sources:check --release` before distribution. The official workflow checks before signing
and the upload command checks again before writing to the bucket. A missing review blocks the release.

The internal archive may contain alternative dependencies and other upstream
files that are outside the corresponding source offer. Review the actual linked
libraries, build scripts, patches, outstanding inputs and rights for each target.
A successful checksum check does not resolve these questions. Publish only the
verified distributable materials, and link them beside each applicable download.
