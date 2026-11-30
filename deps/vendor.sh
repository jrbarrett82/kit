#!/bin/sh
# Copy the browser builds Kit uses out of node_modules into web/vendor.
# Usage: vendor.sh <node_modules dir> <web/vendor dir>
set -eu
NM=$1; OUT=$2; mkdir -p "$OUT"
cp "$NM/pdf-lib/dist/pdf-lib.esm.min.js"            "$OUT/pdf-lib.esm.min.js"
cp "$NM/pdfjs-dist/build/pdf.min.mjs"               "$OUT/pdf.min.mjs"
cp "$NM/pdfjs-dist/build/pdf.worker.min.mjs"        "$OUT/pdf.worker.min.mjs"
cp "$NM/fflate/esm/browser.js"                      "$OUT/fflate.js"
cp "$NM/js-yaml/dist/js-yaml.min.js"                "$OUT/js-yaml.min.js"
cp "$NM/qrcode-generator/qrcode.js"                 "$OUT/qrcode.js"
cp "$NM/cronstrue/dist/cronstrue.min.js"            "$OUT/cronstrue.min.js"
cp "$NM/bcryptjs/dist/bcrypt.min.js"                "$OUT/bcrypt.min.js"
cp "$NM/marked/lib/marked.esm.js"                   "$OUT/marked.esm.js"
cp "$NM/diff/dist/diff.min.js"                      "$OUT/diff.min.js"
cp "$NM/exifr/dist/full.esm.mjs"                    "$OUT/exifr.mjs"
cp "$NM/@fontsource/dancing-script/files/dancing-script-latin-600-normal.woff2" "$OUT/dancing-script.woff2"
# Hashes WebCrypto lacks (SHA-224, SHA-3, Keccak, RIPEMD-160, MD5): noble-hashes ES modules,
# which import each other by relative path, so they keep their own folder.
mkdir -p "$OUT/noble"
for f in utils _md _u64 sha2 sha3 legacy hmac; do cp "$NM/@noble/hashes/$f.js" "$OUT/noble/$f.js"; done
cp "$NM/@noble/hashes/LICENSE" "$OUT/noble/LICENSE"
cp "$NM/ua-parser-js/dist/ua-parser.min.js"       "$OUT/ua-parser.min.js"   # MIT 1.x; 2.x is AGPL
cp "$NM/sql-formatter/dist/sql-formatter.min.js"  "$OUT/sql-formatter.min.js"
# Background remover: transformers.js (ONNX Runtime bundled in) plus ORT's wasm binaries, served
# locally so nothing is fetched from a CDN. The bundled ORT picks one of these at runtime.
cp "$NM/@huggingface/transformers/dist/transformers.min.js" "$OUT/transformers.min.js"
ORT=$NM/onnxruntime-web/dist
[ -d "$NM/@huggingface/transformers/node_modules/onnxruntime-web" ] && ORT=$NM/@huggingface/transformers/node_modules/onnxruntime-web/dist
mkdir -p "$OUT/ort"
cp "$ORT"/ort-wasm-simd-threaded.*mjs "$ORT"/ort-wasm-simd-threaded.*wasm "$OUT/ort/"
echo "vendored $(ls "$OUT" | wc -l) files into $OUT"
