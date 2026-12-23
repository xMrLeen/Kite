#!/usr/bin/env sh
cd "$(dirname "$0")"
[ -d node_modules/sherpa-onnx-node ] || npm install
exec node server.js
