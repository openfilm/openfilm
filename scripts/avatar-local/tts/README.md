# Local Mandarin speech

This helper runs [Kokoro v1.1-zh](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh) on the CPU with [sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/tts/all/Chinese-English/kokoro-multi-lang-v1_1.html). It uses three bundled voices.

| OpenFilm voice | Kokoro speaker | Default speed |
| --- | --- | --- |
| shuyan | zf_099 | 1.07 |
| aheng | zm_009 | 1.00 |
| xiaolu | zf_003 | 1.10 |

Copy this directory to `tts` under your external avatar runtime, including the Mandarin pronunciation overrides in `locales/zh-CN/lexicon.txt`. When updating an existing runtime, copy the lexicon and `speak.py` together. In PowerShell, open that copy and install the tested Python 3.12 environment and model.

```powershell
py -3.12 -m venv env
./env/Scripts/python.exe -m pip install -r requirements.txt
curl.exe -fL -o model.tar.bz2 https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_1.tar.bz2
if ((Get-FileHash -Algorithm SHA256 model.tar.bz2).Hash -ne 'B78E1AC42B852E839CCEAAFBE88F66806BF5860992D1D7B9A3F2AD1198427AED') { throw 'Unexpected model checksum' }
tar -xf model.tar.bz2
```

Pass a UTF-8 script file to keep private text out of command history and process arguments.

```powershell
./env/Scripts/python.exe speak.py --voice shuyan --text-file script.txt --out speech.wav
```

The CLI also accepts `--text` for inline input and `--speed` from 0.6 to 1.6. It writes a mono 24 kHz PCM16 WAV and prints one JSON record with the speaker, speed, duration in seconds and output path.
