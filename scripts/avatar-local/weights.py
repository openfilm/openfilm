"""Prepare the pinned Ditto v0.4 checkpoint for ONNX Runtime on Windows."""
import hashlib
import json
from pathlib import Path
import pickle
import re
import subprocess

import onnx


REPO = "https://huggingface.co/digital-avatar/ditto-talkinghead/resolve/e4a2f60328ee7c32af585ac4b3cce299e4c8e254/"
ROOT = Path(__file__).resolve().parent
WEIGHTS = ROOT / "weights"


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download():
    for name, sha in json.loads((ROOT / "weights.json").read_text(encoding="utf-8-sig")).items():
        target = WEIGHTS / name
        if target.exists() and digest(target) == sha:
            continue
        target.parent.mkdir(exist_ok=True, parents=True)
        tmp = target.with_suffix(target.suffix + ".part")
        subprocess.run(["curl.exe", "--fail", "-L", "--retry", "3", "-o", str(tmp),
                        REPO + name + "?download=true"], check=True)
        if digest(tmp) != sha:
            raise ValueError(f"Unexpected checkpoint contents for {name}")
        tmp.replace(target)


class Config(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) in {
            ("numpy._core.multiarray", "_reconstruct"), ("numpy.core.multiarray", "_reconstruct"),
            ("numpy", "ndarray"), ("numpy", "dtype"),
        }:
            return super().find_class(module, name)
        raise ValueError("Unknown object in Ditto configuration")


def convert(value):
    if isinstance(value, dict):
        return {k: convert(v) for k, v in value.items()}
    if isinstance(value, str):
        return re.sub(r"_fp(16|32)\.engine$", ".onnx", value)
    return value


def configure():
    cfg = WEIGHTS / "ditto_cfg"
    with (cfg / "v0.4_hubert_cfg_trt.pkl").open("rb") as stream:
        config = convert(Config(stream).load())
    with (cfg / "hubert-onnx.pkl").open("wb") as stream:
        pickle.dump(config, stream)

    # The 5D GridSample used by Ditto requires the opset 20 spelling for trilinear interpolation.
    folder = WEIGHTS / "ditto_onnx"
    warp = onnx.load(folder / "warp_network_ori.onnx")
    warp.opset_import[0].version = 20
    for node in warp.graph.node:
        if node.op_type == "GridSample":
            for attr in node.attribute:
                if attr.name == "mode" and attr.s == b"bilinear":
                    attr.s = b"linear"
    onnx.checker.check_model(warp)
    onnx.save(warp, folder / "warp_network.onnx")


if __name__ == "__main__":
    download()
    configure()
