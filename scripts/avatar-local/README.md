# Local speech and portrait video for OpenFilm Desktop

This optional Windows service runs [Kokoro v1.1-zh](https://k2-fsa.github.io/sherpa/onnx/tts/all/Chinese-English/kokoro-multi-lang-v1_1.html) on the CPU and [Ditto](https://github.com/antgroup/ditto-talkinghead) v0.4 with ONNX Runtime on an NVIDIA GPU. The desktop editor starts one child process for each request. It uses the project recording for both facial motion and the final audio track. The provider has no API key and opens no network port.

## Prepare a runtime

Tested on Windows with Python 3.12, an RTX 5060 Ti with 8 GB of VRAM and a CUDA 12 capable driver. Use an empty directory on a drive with room for both Python environments, checkpoints and temporary video. Run the following from the repository root in PowerShell. Put FFmpeg and FFprobe on PATH first.

```powershell
$runtime = 'D:\OpenFilmAvatar'
New-Item -ItemType Directory -Path $runtime -ErrorAction Stop
Copy-Item -Path 'scripts/avatar-local/*' -Destination $runtime -Recurse
Set-Location -LiteralPath $runtime
New-Item -ItemType Directory -Path bin
Copy-Item -LiteralPath (Get-Command ffmpeg.exe).Source -Destination bin
Copy-Item -LiteralPath (Get-Command ffprobe.exe).Source -Destination bin
py -3.12 -m venv env
./env/Scripts/python.exe -m pip install -r requirements.txt
git clone https://github.com/antgroup/ditto-talkinghead.git ditto
git -C ditto checkout --detach c3e47eee2e626500017a0556b470d6d4182f85e8
git -C ditto apply ../ditto-windows.patch
./env/Scripts/python.exe weights.py
```

The patch adapts the pinned Apache-2.0 Ditto source for offline ONNX inference. It uses NumPy for the diffusion schedule, OpenCV for blending, and CPU sessions for the small detector and landmark networks. The setup script checks [the original weights](https://huggingface.co/digital-avatar/ditto-talkinghead) against the manifest, converts the configuration and updates GridSample for ONNX opset 20.

Install the [speech runtime](tts/README.md) inside `$runtime/tts`. Keep downloaded models and third-party executables outside the repository. Review the distribution terms of individual checkpoints, including third-party face detection weights, before packaging them.

## Use in Desktop

Run `node register.mjs $runtime` from the prepared runtime. This adds a small module in the shared OpenFilm home under `providers/ditto-local` and preserves existing credentials and choices. It refuses to replace an unrelated service. To disconnect, use Settings → Services.

In a portrait project open **Avatar**, pick a presenter and enter Mandarin text. Under **Generation settings**, select **Kokoro v1.1** and **Ditto v0.4** if you already use another model. **Generate avatar video** makes a WAV in `assets/audio/vo` and an MP4 in `assets/video`. The recording must last 1–60 seconds. The local video model uses the portrait and audio only. It ignores text instructions for scene or camera motion.

Play the preview and select **Send to Cut**. Check that the saved project references the same MP4 as a single unmuted timeline clip. No separate audio layer is required. The native frame rate is 25 fps and the longest side is capped at 1280 pixels.
