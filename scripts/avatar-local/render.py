"""Drive Ditto's offline ONNX pipeline with a portrait and the actual project soundtrack."""
import argparse
import hashlib
import math
import os
from pathlib import Path
import random
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
FFMPEG = ROOT / "bin/ffmpeg.exe"
os.environ.update(IMAGEIO_FFMPEG_EXE=str(FFMPEG), TQDM_DISABLE="1", OMP_NUM_THREADS="3", OPENBLAS_NUM_THREADS="2")
sys.path.insert(0, str(ROOT / "ditto"))

import cv2
import filetype
import numpy as np
import onnxruntime as ort

# Keep Windows DLL handles alive for the full inference process.
LIBS = list((ROOT / "env/Lib/site-packages/nvidia").glob("*/bin"))
HANDLES = [os.add_dll_directory(str(path)) for path in LIBS]
os.environ["PATH"] = os.pathsep.join([*map(str, LIBS), os.environ["PATH"]])
ort.preload_dlls(directory="")
cv2.setNumThreads(3)

from stream_pipeline_offline import StreamSDK


def render(image, audio, output, style):
    if not filetype.is_image(str(image)):
        raise ValueError("Expected a portrait image")
    # Read only ordinary local media containers. Refuse playlists and external references.
    read_audio = [
        "-protocol_whitelist", "file", "-format_whitelist",
        "wav,mp3,flac,ogg,aac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,aiff,avi,asf",
        "-i", str(audio),
    ]
    ffmpeg = [str(FFMPEG), "-nostdin", "-loglevel", "error", "-y"]
    raw = subprocess.check_output([*ffmpeg, *read_audio, "-t", "61", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"])
    samples = np.frombuffer(raw, dtype=np.float32).copy()
    if not 16000 <= len(samples) <= 60 * 16000:
        raise ValueError("Ditto requires 1–60 seconds of speech")

    seed = int.from_bytes(hashlib.sha256(raw).digest()[:4], "little")
    random.seed(seed)
    np.random.seed(seed)
    sdk = StreamSDK(str(ROOT / "weights/ditto_cfg/hubert-onnx.pkl"), str(ROOT / "weights/ditto_onnx"))
    # Ditto emotion controls 3 and 4 are happy and neutral. Blend them for a lighter delivery.
    sdk.setup(str(image), str(output), max_size=1280, sampling_timesteps=50, emo=[3, 4] if style == "bright" else 4)
    try:
        sdk.setup_Nd(N_d=math.ceil(len(samples) / 640))
        sdk.audio2motion_queue.put(sdk.wav2feat.wav2feat(samples))
    finally:
        sdk.close()
    # Preserve the original recording in the final mix. The 16 kHz signal only drives motion.
    subprocess.run([
        *ffmpeg, "-i", sdk.tmp_output_path, *read_audio, "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-movflags", "+faststart", str(output),
    ], check=True)
    Path(sdk.tmp_output_path).unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("image", "audio", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--style", choices=("neutral", "bright"), default="neutral")
    render(**vars(parser.parse_args()))
