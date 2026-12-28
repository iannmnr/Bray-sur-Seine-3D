#!/bin/bash
# Prépare l'environnement (relançable) : Blender en module Python + bibliothèques.
set -e
cd "$(dirname "$0")/.."
mkdir -p work
[ -x work/venv/bin/python ] || python3 -m venv work/venv
work/venv/bin/pip -q install ${BPY_WHEEL:-bpy==5.3.1} numpy pillow scipy shapely pyproj mapbox_earcut
work/venv/bin/python -c "import bpy,shapely,scipy;print('outils prêts, Blender',bpy.app.version_string)"
