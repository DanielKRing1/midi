#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 -m venv .toolchains/audio-import
.toolchains/audio-import/bin/python -m pip install --cache-dir .cache/pip -r server/audio-import-requirements.txt
