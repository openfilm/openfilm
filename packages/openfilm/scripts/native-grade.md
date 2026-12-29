# Native grading in a development checkout

The desktop export worker and the CLI share the grade planner. With a compatible encoder, the planner automatically tries a hardware grade for full-frame shots and supported playback copies. A failed check returns the job to the existing compositor. Original media and color transforms stay in the project.

## Windows x64

The helper is in the repository, `packages/openfilm/src/native-grade/openfilm-grade.exe`, so that a package made by hand has it too. Build it again after changing `windows.cpp`, `composite.h`, `grade.cu` or `composite.cu`, and commit it with the `built.json` the build writes beside it. A test compares both with the source.

Use Python 3, pip and Git on an x86-64 Windows or Linux build machine. In PowerShell at the repository root, prepare a new SDK folder and build the helper.

```powershell
$sdk = Join-Path $env:LOCALAPPDATA 'OpenFilm-build/grade-12.1'
python packages/openfilm/scripts/build-grade.py --sdk $sdk --bootstrap
```

For the next build, omit `--bootstrap`. The build pins the header revision, checks the compiler wheel hashes and embeds the compiled PTX. The same source gives the same bytes. The export machine needs compatible NVIDIA drivers and hardware support for both codecs. The PTX is for Pascal chips and later (GeForce GTX 10 and up).

The release workflows build the helper again and stop when the one in the repository is not the same, byte for byte. `pnpm check:pack` and the desktop release stop when a package lacks it: without it the Windows renderer uses the other export paths and says nothing.

## Apple Silicon

The helper is built from `metal-grade.swift` and `metal-grade-shader.swift` using the standard macOS helper build. Use macOS 13 or newer with the Xcode command line tools in development. The desktop build includes the compiled helper.

## Hardware regression tests

The Windows helper also builds the multi-track compositor in `native-grade/composite.cu`.
Rebuild the executable after editing either kernel or the binary command format.
With an existing SDK, omit `--bootstrap`. Run the NVIDIA path explicitly in CI with
the helper present and FFmpeg, FFprobe and Chromium installed.

```powershell
$env:OPENFILM_REQUIRE_CUDA_COMPOSITE = '1'
node --test plugins/film/lib/cuda-compositor.test.mjs
```

To compare exports on the same project, run
`node plugins/film/scripts/bench-cuda-compositor.mjs <project-copy> 3`.
The command saves each MP4 and a per-frame comparison to a new temporary directory.
Set `OPENFILM_CUDA_COMPOSITE=0` to do without the helper altogether, in exports and
playback copies, for troubleshooting outside the benchmark. For the installed app, run
`setx OPENFILM_CUDA_COMPOSITE 0`, quit it fully and open it again.

With the project dependencies, the supported FFmpeg and FFprobe, and the Chromium runtime available, run the tests from the root. The environment variable requires the hardware tests to run. It does not enable hardware grading in the product.

```powershell
$env:OPENFILM_REQUIRE_NATIVE_GRADE = '1'
node --test --test-concurrency=1 packages/openfilm/src/native-grade-check.test.mjs packages/openfilm/src/metal-grade.test.mjs plugins/film/lib/grade-delivery.test.mjs
```

On Apple Silicon, prefix the same Node command with `OPENFILM_REQUIRE_NATIVE_GRADE=1`.

The tests cover AVC, Main 10 HLG and PQ, source trims, rotation, area reduction, transparent overlays, multiple cuts, audio, cancellation and malformed inputs. The delivery format is SDR H.264. Native processing preserves the source depth until grading and produces 8-bit 4:2:0 for the encoder. Hardware verification checks the complete packet clock and compares samples against a 16-bit RGB reference. It still uses CPU work for those comparisons. A successful direct export reports `drawing.gradeDevice`, `gradeFrames` and `gradeOverlayFrames`. Browser-rendered sections can still use a graded playback copy.

## Windows HEVC Main 10 composition

Rebuild the Windows helper after changing `native-grade/composite.h`, `composite.cu` or the v2 command layout. The v2 modes use NVDEC for the original HEVC packets. The `--hlg-v2` mode uses NVENC Main 10 with P010 surfaces. Explicit HLG delivery rejects unsupported compositions. The `--layers-v2` mode uses a calibrated display transform for BT.709 deliveries. Check the paths separately with the following PowerShell commands.

```powershell
$env:OPENFILM_REQUIRE_CUDA_COMPOSITE = '1'
node --test plugins/film/lib/hdr-compositor.test.mjs
openfilm film render --hdr hlg --out output-hlg.mp4
```

Check `drawing.cudaMain10Frames` and `drawing.deliveryTransfer`. The hardware test requires FFmpeg with libx265. The preview benchmark opens the original project in fresh browser contexts and does not need an export.

```powershell
node plugins/film/scripts/bench-hdr-original.mjs <project-directory> <new-results.json>
```
