#!/bin/sh
# Download the background-remover model (BRIA RMBG-1.4, pinned revision, sha256-checked) into
# <out>/briaai/RMBG-1.4/ in the layout transformers.js expects. Usage: models.sh <out dir>
# License: bria-rmbg-1.4, free for non-commercial use only.
set -eu
OUT=$1/briaai/RMBG-1.4
REV=da1d078376e6691105a5530a374a010627fc60b5
BASE=https://huggingface.co/briaai/RMBG-1.4/resolve/$REV
mkdir -p "$OUT/onnx"
get() { curl -fsSL --retry 3 -o "$OUT/$1" "$BASE/$1"; }
get config.json
get preprocessor_config.json
get onnx/model_quantized.onnx   # q8, 44 MB: CPU (wasm)
get onnx/model_fp16.onnx        # fp16, 88 MB: GPU (WebGPU)
cd "$OUT"
sha256sum -c <<SUMS
a6648479275dfd0ede0f3a8abc20aa5c437b394681b05e5af6d268250aaf40f3  onnx/model_quantized.onnx
9fdfdb41866d872e0acf4a010c35c1a8547bf0eebe0d1544406bbf1c824cb59d  onnx/model_fp16.onnx
SUMS
