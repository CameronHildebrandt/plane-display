Import("env")

import os
import re
from pathlib import Path
import sys

project_dir = Path(env.subst("$PROJECT_DIR"))
sys.path.insert(0, str(project_dir / "tools"))
from firmware_version import local_release_base, next_local_label

# GitHub Actions supplies its monotonically increasing workflow run number.
# Local development builds intentionally use 0, which is older than every
# published release and therefore never masquerades as a deployable version.
version = os.environ.get("PLANE_DISPLAY_RELEASE_VERSION", "0")
if not re.fullmatch(r"[0-9]{1,10}", version):
    print("Invalid PLANE_DISPLAY_RELEASE_VERSION; expected an unsigned integer")
    Exit(1)

env.Append(CPPDEFINES=[("LED_PLANE_FIRMWARE_VERSION", version)])

# A label is distinct from the integer used by legacy OTA clients. Local USB
# builds can use, for example, PLANE_DISPLAY_BUILD_LABEL=0.12-t16.
label = os.environ.get("PLANE_DISPLAY_BUILD_LABEL")
if label is None:
    try:
        if "PLANE_DISPLAY_RELEASE_VERSION" in os.environ:
            major = os.environ.get("PLANE_DISPLAY_MAJOR_VERSION", "0")
            base = f"{major}.{version}"
        else:
            base = local_release_base(project_dir)
        label = next_local_label(project_dir, base)
    except ValueError as error:
        print(error)
        Exit(1)
if not re.fullmatch(r"[0-9]{1,9}\.[0-9]{1,10}(?:-t[0-9]{1,10})?", label):
    print("Invalid PLANE_DISPLAY_BUILD_LABEL; expected major.minor or major.minor-tN")
    Exit(1)
env.Append(CPPDEFINES=[("LED_PLANE_BUILD_LABEL", env.StringifyMacro(label))])
