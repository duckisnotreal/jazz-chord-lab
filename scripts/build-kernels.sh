#!/bin/sh
# Builds src/hear/kernels.wasm from scripts/kernels.c. Needs clang and wasm-ld (Ubuntu: clang, lld).
cd "$(dirname "$0")/.." || exit
clang --target=wasm32 -O3 -msimd128 -ffp-contract=off -nostdlib -ffreestanding -fno-builtin -Wall \
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=65536 -o src/hear/kernels.wasm scripts/kernels.c
