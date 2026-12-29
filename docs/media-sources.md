# Desktop media tools and browser sources

OpenFilm launches FFmpeg and FFprobe as separate commands. The browser used for drawing
frames and the Electron window have their own media libraries. Each has its own notices
and source history. The npm package does not ship these desktop binaries.

In an installed app, start in `Contents/Resources` on macOS or `resources` on Windows
and Linux. Match the files to the version you received. [Report a missing notice or
source file](https://github.com/openfilm/openfilm/issues/new) with your OpenFilm
version, OS, CPU and the component name. Please leave out personal paths and project data.

The installed `licenses/SOURCE-MANIFEST.json` identifies the archives for your target,
including sizes, SHA-256 digests and outstanding source review items. The `editor`,
`browser` and `ffmpegSources` lists point to entries in `files`. Start with the
URL in each entry. For a ZIP member, verify the parent archive first. For a Git
archive, use the pinned revision and paths. The inventory includes alternative
build inputs and does not certify the exact linked set or distribution rights.
See also `licenses/SOURCES.md`, `licenses/EDITOR_SOURCES.json` and
`licenses/ELECTRON-SOURCE.txt`.

## FFmpeg and FFprobe

See `runtime/ffmpeg/LICENSE` for GNU GPL version 3, `runtime/ffmpeg/SOURCE` for the
source and original download records, and `runtime/ffmpeg/README` on Windows for
the builder's configuration. The [download manifest](https://github.com/openfilm/openfilm/blob/main/apps/desktop/src/ffmpeg-runtime.mjs)
pins the SHA-256 of each original download. Signing can change the installed file's hash.

| Target | Binary release and FFmpeg source | Builder materials |
| --- | --- | --- |
| macOS arm64 and x64 | [Shaka n8.1.2-1](https://github.com/shaka-project/static-ffmpeg-binaries/releases/tag/n8.1.2-1) · [FFmpeg 8.1.2 source](https://github.com/FFmpeg/FFmpeg/archive/38b88335f99e76ed89ff3c93f877fdefce736c13.tar.gz) | [Build archive](https://github.com/shaka-project/static-ffmpeg-binaries/archive/88caac417541f3bb678fa6670cb73f2d74c7aaf9.tar.gz) · [pinned library versions](https://github.com/shaka-project/static-ffmpeg-binaries/blob/88caac417541f3bb678fa6670cb73f2d74c7aaf9/versions.txt) · [library sources and commands](https://github.com/shaka-project/static-ffmpeg-binaries/tree/88caac417541f3bb678fa6670cb73f2d74c7aaf9/build-scripts) |
| Linux x64 | [FFmpeg-Builds autobuild of 2026-11-30](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-30-12-45) · [actual FFmpeg commit](https://github.com/FFmpeg/FFmpeg/archive/945159fc5ba05803b630b64bfe62ace6d50b85ad.tar.gz) | [Build archive with patches](https://github.com/FFmpeg-Builds/FFmpeg-Builds/archive/c749f2e6531ef8ff4b83c5babe7af739d5243aa6.tar.gz) · [library sources and revisions](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/c749f2e6531ef8ff4b83c5babe7af739d5243aa6/scripts.d) |
| Windows x64 | [Gyan essentials 9.0.2](https://github.com/GyanD/codexffmpeg/releases/tag/9.0.2) · [FFmpeg 9.0.2 source](https://github.com/FFmpeg/FFmpeg/archive/946fcce07b6dcd0331c8cc609192aeff5e1924f8.tar.gz) | The release ZIP contains `README.txt`. The [builder's release tag](https://github.com/GyanD/codexffmpeg/tree/46465995c991fe65c5de853fa79bddec09cd6c37) does not supply a complete build recipe. |
| Windows arm64 | No standalone FFmpeg or FFprobe in this target | Check your own installation if you supply them. |

For Linux, the `linux64 gpl 8.1` recipe fetches a moving `release/8.1` branch.
Use commit `945159fc5ba05803b630b64bfe62ace6d50b85ad` to reproduce the
selected source. The 8.1.3 release tarball has different contents. On macOS the
builder lists libvpx v1.16.0, SVT-AV1 v4.1.0, x264 0480cb0, x265 4.2,
LAME 3.100, Opus v1.6.1 and mbedTLS v3.4.1. The scripts linked above give each
origin. The Ubuntu NVENC patch in that repository applies to Ubuntu builds.

**Source availability.** The links above identify known upstream sources. We have
not verified a complete corresponding-source archive for every static build.
In particular, the Windows dependency sources and build scripts still need to be
obtained or the build replaced. For an earlier OpenFilm release, check that
release's installer and build records separately.

## Browser and embedded media libraries

- **Chrome Headless Shell.** `runtime/ms-playwright/SOURCE` identifies the archive and
  points to its original `ABOUT` and `LICENSE.headless_shell`. [Playwright 1.64.1](https://github.com/microsoft/playwright/blob/v1.64.1/packages/playwright-core/browsers.json)
  selects revision 1248, browser 156.0.8078.4. Windows arm64 uses the win64 browser.
  See the [browser terms](https://www.google.com/chrome/terms/) and
  [Chromium dependencies](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.4/DEPS).
  The open source notices alone do not establish permission to redistribute the complete browser.
- **Electron 45.4.1.** [Electron's DEPS](https://github.com/electron/electron/blob/v45.4.1/DEPS)
  selects [Chromium 156.0.8078.100](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.100/DEPS).
  Consult the [Electron FFmpeg patches](https://github.com/electron/electron/tree/v45.4.1/patches/ffmpeg)
  and [build arguments](https://github.com/electron/electron/blob/v45.4.1/build/args/ffmpeg.gn)
  alongside the [Electron sources](https://github.com/electron/electron/tree/v45.4.1).
  These are distinct from the standalone commands above.
- Both Chromium dependency files select [Chromium's FFmpeg fork at 9db86ce5](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/9db86ce5b5b454dfc96c435f9f0723012980c37f/).
  Review its [license and layout notes](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/9db86ce5b5b454dfc96c435f9f0723012980c37f/README.chromium)
  and the platform's actual build flags before drawing conclusions about a particular library.
- **Earlier installers.** Some v0.6.0 packages also shipped Playwright's recorder
  under `runtime/ms-playwright/ffmpeg-1013`. The macOS build identifies itself as
  `n7.0.1-playwright-build-1013`. See the [FFmpeg 7.0.1 base](https://ffmpeg.org/releases/ffmpeg-7.0.1.tar.xz)
  and [LGPL 2.1](https://github.com/FFmpeg/FFmpeg/blob/n7.0.1/COPYING.LGPLv2.1).
  The exact recorder build inputs remain unverified. New packaging removes
  Playwright's optional recorder and Windows installation diagnostic from the
  staging directory. OpenFilm uses its own export pipeline.

## Using the source inventory

For a record with `svnRoot`, use that read-only tree or run `svn export -r REV URL`
with the recorded revision and repository URL. For `gitArchive`, check out the commit,
then use `git archive --format=tar.gz` with its path list. An empty list selects the
entire repository. The Chromium FFmpeg entry uses the uncompressed Git archive,
tree and prefix specified in its `git` record. Archive digests identify retained
copies. A new export may have different metadata even at the same source revision.

## Release review

1. Compare original download hashes with the [manifest](https://github.com/openfilm/openfilm/blob/main/apps/desktop/src/ffmpeg-runtime.mjs).
   Capture `ffmpeg -version`, `ffmpeg -buildconf` and `ffprobe -version` for each target.
   Save matching library sources, patches, build and installation scripts, configurations
   and a file checksum list. Verify that they correspond to the actual binaries.
2. Before distributing, confirm the redistribution basis for the whole browser
   and the source and relinking requirements for embedded libraries. Verify
   [FFmpeg's guidance](https://ffmpeg.org/legal.html) and the
   [GPL version 3 distribution conditions](https://opensource.org/license/gpl-3-0).
   If required materials or permissions cannot be established, replace the affected
   binary or withhold that artifact.
3. At the installer download location, give users a direct, no-charge way to retrieve
   the applicable source and build materials. Check that the links remain usable for
   the lifetime of the binary distribution. A release tag can be deleted upstream.
4. Run `node --test apps/desktop/src/ffmpeg-runtime.test.mjs apps/desktop/scripts/media-notices.test.mjs`.
   Run `node apps/desktop/scripts/check-media-sources.mjs` online to check upstream links and release digests.
   Packaging checks the notices in the app resources before signing. These checks detect
   mismatched or missing files. They cannot certify source completeness or rights.

## Public source review for a desktop release

Link the version's public `REVIEW.json` beside the installer. It lists the decisions
for the source files in the adjacent `SOURCE-MANIFEST.json`. Published paths are
relative to that directory. Each item's supporting files are under `evidence/`.
Check their byte sizes and SHA-256 values against the review. The uploader records
the public URL and SHA-256 of the review itself in `release.json` under `sourceReview`.

1. [Prepare a retained archive](https://github.com/openfilm/openfilm/blob/main/THIRD_PARTY_NOTICES.md#retaining-and-verifying-the-reviewed-source-files)
   from the release checkout. Keep `OPENFILM_SOURCE_CACHE` private. Generate a draft
   outside that checkout with `node scripts/release-sources.mjs --review-template > REVIEW.json`.
   For a reduced Mac and Windows archive add `--later linux-x64` to the command
   before redirection. When adding Linux, use the full archive and review its full
   inventory again. Preserve each review and its files for earlier recipients.
2. Keep `version`, `manifestSha256`, each issue and each source path unchanged.
   For each item, resolve the issue with the actual supplier or build records.
   Supply public evidence such as a redistribution basis, corresponding sources,
   patches and build instructions. Record each file in that item's `evidence` array
   with a unique basename `file`, byte count `size` and lowercase hexadecimal `sha256`.
   Set `status` to `resolved` only after independent review. If anything remains
   unresolved, hold the release or change the affected binary and regenerate the records.
3. Under `sources`, set each `decision` to `publish` or `exclude`. All editor inputs
   are required. Include a public `reason` for each excluded input, for example
   which unused build alternative it belongs to or which evidence archive replaces it.
   Keep secrets, personal details and restricted upstream materials out of public files.
4. Set `OPENFILM_PUBLIC_SOURCES` to a public HTTPS directory without the version,
   credentials, query or fragment. Serve the following under
   `<OPENFILM_PUBLIC_SOURCES>/<version>/` without authentication or redirects.
   - `REVIEW.json` (up to 256 KiB), `SOURCE-MANIFEST.json`, `SOURCES.md` and `EDITOR_SOURCES.json`.
   - Each selected input at its listed path, and each supporting file at `evidence/<file>`.

   Only use that same versioned directory as the retained archive when **all** its
   files are cleared for publication. Otherwise keep the directories separate.
5. Run `node scripts/release-sources.mjs --release` (add `--later linux-x64` if
   applicable) before uploading. The uploader repeats the checks before any writes.
   It verifies complete downloads from the runner and the retained files. Check
   the links from a separate public network as well. A passing check cannot tell
   whether a reviewer's conclusions are correct or a source offer is sufficient.
