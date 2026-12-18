# Native grading in a development checkout

The desktop export worker and the CLI share the grade planner. With a compatible encoder, the planner automatically tries a hardware grade for full-frame shots and supported playback copies. A failed check returns the job to the existing compositor. Original media and color transforms stay in the project.

## Windows x64

Use Python 3, pip and Git on an x86-64 Windows or Linux build machine. In PowerShell at the repository root, prepare a new SDK folder and build the helper.

```powershell
$sdk = Join-Path $env:LOCALAPPDATA 'OpenFilm-build/grade-12.1'
python packages/openfilm/scripts/build-grade.py --sdk $sdk --bootstrap
```

For the next build, omit `--bootstrap`. Rebuild after changing `windows.cpp` or `grade.cu`. The build pins the header revision and checks the compiler wheel hashes. It embeds the compiled PTX in `packages/openfilm/src/native-grade/openfilm-grade.exe`. This generated file is ignored by Git. The export machine needs compatible NVIDIA drivers and hardware support for both codecs.

The release workflows build the helper before packaging the CLI and the Windows desktop app. For manual packaging on a different host, copy the verified executable to the same path before packing. With no executable, the Windows renderer continues to use the other export paths.

## Apple Silicon

The helper is built from `metal-grade.swift` and `metal-grade-shader.swift` using the standard macOS helper build. Use macOS 13 or newer with the Xcode command line tools in development. The desktop build includes the compiled helper.

## Hardware regression tests

With the project dependencies, the supported FFmpeg and FFprobe, and the Chromium runtime available, run the tests from the root. The environment variable requires the hardware tests to run. It does not enable hardware grading in the product.

```powershell
$env:OPENFILM_REQUIRE_NATIVE_GRADE = '1'
node --test --test-concurrency=1 packages/openfilm/src/native-grade-check.test.mjs packages/openfilm/src/metal-grade.test.mjs plugins/film/lib/grade-delivery.test.mjs
```

On Apple Silicon, prefix the same Node command with `OPENFILM_REQUIRE_NATIVE_GRADE=1`.

The tests cover AVC, Main 10 HLG and PQ, source trims, rotation, area reduction, transparent overlays, multiple cuts, audio, cancellation and malformed inputs. The delivery format is SDR H.264. Native processing preserves the source depth until grading and produces 8-bit 4:2:0 for the encoder. Hardware verification checks the complete packet clock and compares samples against a 16-bit RGB reference. It still uses CPU work for those comparisons. A successful direct export reports `drawing.gradeDevice`, `gradeFrames` and `gradeOverlayFrames`. Browser-rendered sections can still use a graded playback copy.
