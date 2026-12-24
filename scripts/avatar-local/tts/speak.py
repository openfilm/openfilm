"""Synthesize Mandarin speech locally with Kokoro's bundled voices."""

import argparse
import json
import os
import re
from pathlib import Path

import numpy as np
import sherpa_onnx as so
import soundfile as sf

HERE = Path(__file__).resolve().parent
MODEL = HERE / "kokoro-multi-lang-v1_1"
# Speaker ID, original model name, and default speed.
VOICES = {
    "shuyan": (57, "zf_099", 1.07),
    "aheng": (58, "zm_009", 1.00),
    "xiaolu": (5, "zf_003", 1.10),
}


class ScriptParser(argparse.ArgumentParser):
    def error(self, message):
        # A malformed inline argument can contain private script text.
        self.exit(2, "Invalid speech arguments. See speak.py --help.\n")


def create():
    dictionaries = [MODEL / "lexicon-us-en.txt", MODEL / "lexicon-zh.txt", HERE / "locales" / "zh-CN" / "lexicon.txt"]
    rules = [MODEL / name for name in ("date-zh.fst", "phone-zh.fst", "number-zh.fst")]
    config = so.OfflineTtsConfig(
        model=so.OfflineTtsModelConfig(
            kokoro=so.OfflineTtsKokoroModelConfig(
                model=str(MODEL / "model.onnx"),
                tokens=str(MODEL / "tokens.txt"),
                lexicon=",".join(map(str, dictionaries)),
                voices=str(MODEL / "voices.bin"),
            ),
            num_threads=3,
        ),
        rule_fsts=",".join(map(str, rules)),
        max_num_sentences=1,
    )
    if not config.validate():
        raise ValueError("Incomplete Kokoro v1.1-zh model")
    return so.OfflineTts(config)


def segments(text):
    # Bound each inference request, preferring Mandarin clause boundaries.
    for sentence in re.findall(r"[^。！？!?\n]+[。！？!?]*", text.strip()):
        sentence = sentence.strip()
        while len(sentence) > 70:
            end = max(sentence.rfind(c, 0, 70) + 1 for c in "，,；;、 ") or 66
            yield sentence[:end].strip()
            sentence = sentence[end:].strip()
        if sentence:
            yield sentence


def speak(tts, text, voice, out, speed=None):
    sid, speaker, default_speed = VOICES[voice]
    if speed is None:
        speed = default_speed
    if not 0.6 <= speed <= 1.6:
        raise ValueError("Speed must be between 0.6 and 1.6")
    chunks = []
    for segment in segments(text):
        audio = tts.generate(text=segment, sid=sid, speed=speed)
        samples = np.asarray(audio.samples, dtype=np.float32)
        if not samples.size or not np.isfinite(samples).all() or np.max(np.abs(samples)) < 0.001:
            raise ValueError("Invalid speech signal")
        chunks.append(samples)
    if not chunks:
        raise ValueError("No speakable text")

    signal = np.concatenate(chunks)
    signal *= min(3.0, 0.88 / float(np.max(np.abs(signal))))
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    sf.write(out, signal, audio.sample_rate, format="WAV", subtype="PCM_16")
    return {
        "model": "Kokoro-82M-v1.1-zh",
        "voice": voice,
        "sid": sid,
        "speaker": speaker,
        "speed": speed,
        "dur": round(len(signal) / audio.sample_rate, 5),
        "sampleRate": audio.sample_rate,
        "path": str(out.resolve()),
    }


def main():
    parser = ScriptParser(description=__doc__, allow_abbrev=False)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--text")
    source.add_argument("--text-file", type=Path, help="UTF-8 script file")
    parser.add_argument("--voice", required=True, choices=list(VOICES))
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--speed", type=float)
    args = parser.parse_args()

    # Native phonemizer diagnostics may include fragments of a private script.
    # Redirect the native descriptor, since redirect_stderr only covers Python.
    saved = os.dup(2)
    try:
        with open(os.devnull, "wb") as sink:
            os.dup2(sink.fileno(), 2)
            text = args.text_file.read_text(encoding="utf-8-sig") if args.text_file else args.text
            result = speak(create(), text, args.voice, args.out, args.speed)
    except Exception:
        raise SystemExit("Kokoro synthesis failed. Check the model, script and output path.") from None
    finally:
        os.dup2(saved, 2)
        os.close(saved)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
