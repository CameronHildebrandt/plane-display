Import("env")

import os
import re
import fcntl
from pathlib import Path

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
    major = os.environ.get("PLANE_DISPLAY_MAJOR_VERSION", "0")
    if not re.fullmatch(r"[0-9]{1,9}", major):
        print("Invalid PLANE_DISPLAY_MAJOR_VERSION; expected an unsigned integer")
        Exit(1)
    sequence_path = Path(env.subst("$PROJECT_DIR")) / ".pio" / "local-build-sequence"
    sequence_path.parent.mkdir(parents=True, exist_ok=True)
    with sequence_path.open("a+", encoding="utf-8") as sequence:
        fcntl.flock(sequence, fcntl.LOCK_EX)
        sequence.seek(0)
        value = sequence.read().strip()
        if value and not value.isdecimal():
            print("Invalid local build sequence; inspect .pio/local-build-sequence")
            Exit(1)
        number = int(value or "0") + 1
        sequence.seek(0)
        sequence.truncate()
        sequence.write(str(number))
        sequence.flush()
        fcntl.flock(sequence, fcntl.LOCK_UN)
    label = f"{major}.{version}-t{number}"
if not re.fullmatch(r"[0-9]{1,9}\.[0-9]{1,10}(?:-t[0-9]{1,10})?", label):
    print("Invalid PLANE_DISPLAY_BUILD_LABEL; expected major.minor or major.minor-tN")
    Exit(1)
env.Append(CPPDEFINES=[("LED_PLANE_BUILD_LABEL", env.StringifyMacro(label))])
