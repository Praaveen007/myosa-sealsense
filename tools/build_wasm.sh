#!/bin/sh
# Compiles the seal's C files to WebAssembly for the website.
# Needs: pip install ziglang   (used only as a C compiler)
set -e
cd "$(dirname "$0")/.."
python3 -m ziglang cc -target wasm32-wasi -mexec-model=reactor -O2 -std=c99 -Wall -Wextra \
    -Wl,--strip-all -Wl,--export-memory -Wl,-z,stack-size=32768 \
    -o site/wasm/seal.wasm tools/sealwasm.c \
    firmware/sealsense/sealcrypto.c firmware/sealsense/seallog.c firmware/sealsense/sealdetect.c \
    firmware/sealsense/sealotp.c firmware/sealsense/sealrng.c
ls -l site/wasm/seal.wasm
