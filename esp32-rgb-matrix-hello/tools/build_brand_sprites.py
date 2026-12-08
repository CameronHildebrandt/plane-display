"""Regenerate editable brand assets before compiling the firmware."""
Import("env")

import shutil
import subprocess
import sys

python = None
for candidate in (sys.executable, shutil.which("python3")):
    if candidate and subprocess.run([candidate, "-c", "import PIL"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
        python = candidate
        break
if not python:
    print("Brand sprite generation needs Pillow: install it with python3 -m pip install Pillow")
    Exit(1)
subprocess.run([python, env.subst("$PROJECT_DIR/tools/generate_brand_sprites.py")], check=True)
