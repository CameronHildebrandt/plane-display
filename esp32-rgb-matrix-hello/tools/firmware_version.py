"""Resolve local firmware labels independently of the OTA release number."""

import fcntl
import re
import subprocess
from pathlib import Path

_RELEASE_TAG = re.compile(r"firmware-([0-9]{1,9}\.[0-9]{1,10})\Z")


def local_release_base(project_dir):
    """Find the nearest released ancestor, never an unrelated newer tag."""
    try:
        result = subprocess.run(
            ["git", "describe", "--tags", "--first-parent", "--abbrev=0",
             "--match", "firmware-[0-9]*.[0-9]*", "HEAD"],
            cwd=project_dir, capture_output=True, text=True, check=True,
        )
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ValueError(
            "No firmware release tag found on this branch. Fetch the release tags "
            "with 'git fetch --tags', or set PLANE_DISPLAY_BUILD_LABEL explicitly."
        ) from exc
    match = _RELEASE_TAG.fullmatch(result.stdout.strip())
    if not match:
        raise ValueError("Invalid firmware release tag: " + result.stdout.strip())
    return match.group(1)


def next_local_label(project_dir, base):
    """Allocate an independent, locked test sequence for each release base."""
    if not re.fullmatch(r"[0-9]{1,9}\.[0-9]{1,10}", base):
        raise ValueError("Invalid local firmware release base")
    sequence_path = Path(project_dir) / ".pio" / ("local-build-sequence-" + base)
    sequence_path.parent.mkdir(parents=True, exist_ok=True)
    with sequence_path.open("a+", encoding="utf-8") as sequence:
        fcntl.flock(sequence, fcntl.LOCK_EX)
        sequence.seek(0)
        value = sequence.read().strip()
        if value and not value.isdecimal():
            raise ValueError("Invalid local build sequence: " + str(sequence_path))
        number = int(value) + 1 if value else 0
        sequence.seek(0)
        sequence.truncate()
        sequence.write(str(number))
        sequence.flush()
    return f"{base}-t{number}"
