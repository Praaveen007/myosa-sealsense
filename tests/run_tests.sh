#!/bin/sh
# Runs every check that needs no board: firmware C code, Python and browser verifiers.
# Needs: gcc, node 20+, python3 with cryptography.
# Optional: flask for the dashboard, libmbedtls-dev for the ECDSA check.
set -e
cd "$(dirname "$0")/.."
F=firmware/sealsense
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
C="gcc -O2 -Wall -Wextra -std=c99"

echo "== signing and chain (C)"
$C -o "$T/crypto" tests/test_crypto.c $F/sealcrypto.c $F/seallog.c
"$T/crypto"
echo "== detection: shock, drop, tilt, temperature, light, lid (C)"
$C -o "$T/detect" tests/test_detect.c $F/sealdetect.c $F/seallog.c $F/sealcrypto.c -lm
"$T/detect"
echo "== opening codes and random numbers (C)"
$C -o "$T/codes" tests/test_codes.c $F/sealotp.c $F/sealrng.c $F/sealcrypto.c $F/seallog.c
"$T/codes" | tee "$T/codes.txt"

echo "== C code against the Python verifier"
"$T/crypto" chain > "$T/chain.txt"
if [ -f /usr/include/mbedtls/ecdsa.h ]; then
    gcc -O2 -o "$T/ec" tests/ecdsa_host.c -lmbedcrypto
    "$T/ec" > "$T/ec.txt"
    python3 tests/test_verifier.py "$T/chain.txt" "$T/codes.txt" "$T/ec.txt"
else
    python3 tests/test_verifier.py "$T/chain.txt" "$T/codes.txt"
fi

echo "== Bluetooth tool and dashboard, with a stand-in seal"
if python3 -c "import flask" 2>/dev/null; then python3 tests/test_tools.py; else echo "skipped: pip install flask"; fi

echo "== C code (WebAssembly) against the browser verifier"
SEAL_CHAIN="$T/chain.txt" SEAL_EMULATOR_LOG="$PWD/site/data" node --test tests/web/*.test.mjs

echo "== network code against a real MQTT broker"
if [ -n "$PUBSUB" ]; then sh tests/network/run.sh; else echo "skipped: see tests/network/run.sh"; fi
