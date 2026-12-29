"""Build the Windows GPU helper. Toolchain files are confined to --sdk.
No compiler, CUDA redistributables or FFmpeg DLLs are shipped in the app.
"""
import argparse
import ctypes as ct
import hashlib
import json
import os
import pathlib
import subprocess
import tempfile
import sys

Path = pathlib.Path
ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'src' / 'native-grade'
HEADERS = '1889e62e2d35ff7aa9baca2bceb14f053785e6f1'  # nv-codec-headers n12.1.14.0


# Wheel hashes for x86-64 Linux and Windows release builders. These tools
# never install into the user's Python environment or run during export.
REQUIREMENTS = """ziglang==0.14.1 --hash=sha256:6eb9d4d759b292c83810dbee2e9e8e3fbfbf01d864e6e9811bae711fd74e1c2f --hash=sha256:e4f7e089a44d5ce34181853a90cdb8456e63c6640f5d44b844a117055326c375
nvidia-cuda-nvrtc-cu12==12.1.105 --hash=sha256:339b385f50c309763ca65456ec75e17bbefcbbf2893f462cb8b90584cd27a1c2 --hash=sha256:0a98a522d9ff138b96c010a65e145dc1b4850e9ecb75a0172371793752fd46ed
"""


def bootstrap(sdk):
    sdk.mkdir(parents=True, exist_ok=True)
    if any(sdk.iterdir()):
        raise RuntimeError('Use an empty SDK folder with --bootstrap, or reuse a prepared SDK without it')
    requirements = sdk / 'tools.txt'
    requirements.write_text(REQUIREMENTS, encoding='ascii')
    subprocess.run([sys.executable, '-m', 'pip', 'install', '--no-deps', '--require-hashes',
                    '--only-binary=:all:', '--target', str(sdk), '-r', str(requirements)], check=True)
    subprocess.run(['git', 'clone', '--depth', '1', '--branch', 'n12.1.14.0',
                    'https://github.com/FFmpeg/nv-codec-headers.git', str(sdk / 'headers')], check=True)


def compile_ptx(sdk):
    if os.name == 'nt':
        directory = sdk / 'nvidia/cuda_nvrtc/bin'
        os.environ['PATH'] = str(directory) + os.pathsep + os.environ['PATH']
        builtins = ct.CDLL(str(next(directory.glob('nvrtc-builtins64_*.dll'))))
        library = directory / 'nvrtc64_120_0.dll'
    else:
        library = sdk / 'nvidia/cuda_nvrtc/lib/libnvrtc.so.12'
    api = ct.CDLL(str(library))
    program = ct.c_void_p()
    source = b'\n'.join((SRC / name).read_bytes() for name in ('grade.cu', 'composite.cu'))
    if api.nvrtcCreateProgram(ct.byref(program), source, b'grade.cu', 0, None, None):
        raise RuntimeError('nvrtcCreateProgram failed')
    try:
        options = (ct.c_char_p * 2)(b'--gpu-architecture=compute_60', b'--std=c++14')
        status = api.nvrtcCompileProgram(program, len(options), options)
        n = ct.c_size_t()
        if status:
            api.nvrtcGetProgramLogSize(program, ct.byref(n))
            log = ct.create_string_buffer(n.value)
            api.nvrtcGetProgramLog(program, log)
            raise RuntimeError(log.value.decode('utf-8', 'replace'))
        if api.nvrtcGetPTXSize(program, ct.byref(n)) or not n.value:
            raise RuntimeError('nvrtcGetPTXSize failed')
        ptx = ct.create_string_buffer(n.value)
        if api.nvrtcGetPTX(program, ptx):
            raise RuntimeError('nvrtcGetPTX failed')
        return ptx.value.decode('ascii')
    finally:
        api.nvrtcDestroyProgram(ct.byref(program))


def record():
    # What the program in the repository was built from (grade-source.test.mjs).
    files = sorted(path for path in SRC.iterdir() if path.suffix in ('.cpp', '.h', '.cu', '.exe'))
    said = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in files}
    (SRC / 'built.json').write_bytes((json.dumps(said, indent=2) + '\n').encode('ascii'))


def build():
    parser = argparse.ArgumentParser()
    parser.add_argument('--sdk', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=SRC / 'openfilm-grade.exe')
    parser.add_argument('--header-only', type=Path)
    parser.add_argument('--bootstrap', action='store_true')
    args = parser.parse_args()
    sdk = args.sdk.resolve()
    if args.bootstrap:
        bootstrap(sdk)
    text = compile_ptx(sdk)
    header = 'static const char grade_ptx[] =\n' + '\n'.join(
        json.dumps(line) for line in text.splitlines(keepends=True)) + ';\n'
    if args.header_only:
        args.header_only.write_text(header, encoding='ascii')
        return
    includes = sdk / 'headers'
    revision = subprocess.check_output(['git', '-C', str(includes), 'rev-parse', 'HEAD'], text=True).strip()
    if revision != HEADERS:
        raise RuntimeError('Unexpected nv-codec-headers revision')
    compiler = sdk / 'ziglang' / ('zig.exe' if os.name == 'nt' else 'zig')
    with tempfile.TemporaryDirectory(dir=sdk) as work:
        tmp = Path(work)
        (tmp / 'grade_ptx.h').write_text(header, encoding='ascii')
        exe = tmp / 'openfilm-grade.exe'
        subprocess.run([str(compiler), 'cc', '-target', 'x86_64-windows-gnu', '-std=c++17',
                        '-O2', '-s', '-fno-exceptions', '-fno-rtti', '-DNDEBUG', '-municode',
                        '-I', str(includes / 'include'), '-I', work, str(SRC / 'windows.cpp'),
                        '-lole32', '-lwindowscodecs', '-o', str(exe)], check=True)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(exe.read_bytes())
    if args.output.resolve() == SRC / 'openfilm-grade.exe':
        record()


if __name__ == '__main__':
    build()
