#!/usr/bin/env python3
"""Provision one blank Waveshare display with its own backend identity."""

import argparse
import base64
import glob
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid

PROJECT = Path(__file__).resolve().parents[1]
BACKEND = PROJECT.parent / "backend"
BUILD = PROJECT / ".pio/build/waveshare_esp32_s3_rgb_matrix"
PLATFORMIO = Path.home() / ".platformio"
ESPTOOL = PLATFORMIO / "packages/tool-esptool/esptool"
BOOT_APP = PLATFORMIO / "packages/framework-arduinoespressif32/tools/partitions/boot_app0.bin"
NVS_GENERATOR = "https://raw.githubusercontent.com/espressif/esp-idf/v5.2.3/components/nvs_flash/nvs_partition_generator/nvs_partition_gen.py"
NVS_GENERATOR_SHA256 = "d78a06b746776d4a86b862257bb0cf33e2e2d6cab870c0bfe2419efa4cb3bb8d"
RELEASE_PREFIX = "https://github.com/CameronHildebrandt/plane-display/releases/download/firmware-"
NVS_OFFSET, NVS_SIZE = 0x9000, 0x5000


def sql(value):
    return "'" + str(value).replace("'", "''") + "'"


def run(args, **kwargs):
    return subprocess.run([str(arg) for arg in args], check=True, **kwargs)


def wrangler_environment():
    env = os.environ.copy()
    nodes = sorted((Path.home() / ".nvm/versions/node").glob("v*/bin"), reverse=True)
    for directory in nodes:
        try:
            major = int(directory.parent.name[1:].split(".")[0])
        except ValueError:
            continue
        if major >= 20:
            env["PATH"] = str(directory) + os.pathsep + env.get("PATH", "")
            break
    return env


def database(statement):
    command = ["npx", "--yes", "wrangler@4", "d1", "execute", "plane-display", "--remote", "--json", "--command", statement]
    result = run(command, cwd=BACKEND, env=wrangler_environment(), capture_output=True, text=True)
    payload = json.loads(result.stdout)
    if not payload or not all(item.get("success") for item in payload):
        raise RuntimeError("Database request did not succeed")
    return payload[0].get("results", [])


def download(url, destination, expected_hash):
    with urllib.request.urlopen(url, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != expected_hash:
        raise RuntimeError("Downloaded file failed its SHA-256 check")
    destination.write_bytes(data)
    os.chmod(destination, 0o600)


def assert_partition_layout(path):
    data = path.read_bytes()
    found = {}
    for offset in range(0, len(data) - 31, 32):
        magic, kind, subtype, start, size, label, flags = struct.unpack_from("<HBBII16sI", data, offset)
        if magic != 0x50AA:
            break
        found[label.split(b"\0", 1)[0].decode("ascii")] = (kind, subtype, start, size)
    if found.get("nvs") != (1, 2, NVS_OFFSET, NVS_SIZE) or found.get("app0") != (0, 0x10, 0x10000, 0x330000):
        raise RuntimeError("The build has an unexpected partition layout; refusing to flash")


def board_port(explicit):
    if explicit:
        return explicit
    ports = sorted(set(glob.glob("/dev/cu.usbmodem*") + glob.glob("/dev/cu.usbserial*")))
    if len(ports) != 1:
        raise RuntimeError("Connect one blank board, or specify its port with --port")
    return ports[0]


def chip_command(port, *args, capture=False):
    return run([ESPTOOL, "--chip", "esp32s3", "--port", port, *args], capture_output=capture, text=capture)


def ensure_build_tools():
    required = [ESPTOOL, BOOT_APP, BUILD / "bootloader.bin", BUILD / "partitions.bin"]
    if all(path.exists() for path in required):
        return
    pio = shutil.which("pio") or str(PLATFORMIO / "penv/bin/pio")
    if not Path(pio).exists():
        raise RuntimeError("Install PlatformIO before provisioning a display")
    print("Preparing the board's boot files; this may take a few minutes.", flush=True)
    run([pio, "run", "-e", "waveshare_esp32_s3_rgb_matrix"], cwd=PROJECT)
    if not all(path.exists() for path in required):
        raise RuntimeError("PlatformIO did not produce the required boot files")


def board_mac(port):
    result = chip_command(port, "read-mac", capture=True)
    match = re.search(r"\bMAC:\s*([0-9a-f:]{17})", result.stdout, re.I)
    if not match:
        raise RuntimeError("Could not identify the connected ESP32-S3")
    return match.group(1).lower()


def safe_name(name):
    name = name.strip()
    if not name or len(name) > 80 or any(ord(c) < 32 for c in name):
        raise ValueError("Name must be between 1 and 80 printable characters")
    return name


def create_state(version, name, latitude, longitude, radius, mac):
    if not re.fullmatch(r"\d{1,9}\.\d{1,10}", version):
        raise ValueError("Choose a published firmware version such as 0.18")
    if not -90 <= latitude <= 90 or not -180 <= longitude <= 180 or not 1 <= radius <= 100:
        raise ValueError("Invalid location or radius")
    key = base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("=")
    return {"id": str(uuid.uuid4()), "key": key, "keyHash": "sha256:" + hashlib.sha256(key.encode()).hexdigest(),
            "version": version, "name": safe_name(name), "latitude": latitude, "longitude": longitude,
            "radius": radius, "mac": mac}


def prepare_image(state, directory):
    rows = database("SELECT label, url, sha256 FROM firmware_builds WHERE label=" + sql(state["version"]))
    if len(rows) != 1:
        raise RuntimeError("That version is not available in the firmware catalog")
    build = rows[0]
    expected_url = RELEASE_PREFIX + state["version"] + "/firmware.bin"
    if build["url"] != expected_url or not re.fullmatch(r"[0-9a-f]{64}", build["sha256"]):
        raise RuntimeError("Firmware catalog entry is invalid")
    download(build["url"], directory / "firmware.bin", build["sha256"])
    if not 0 < (directory / "firmware.bin").stat().st_size <= 0x330000:
        raise RuntimeError("Firmware does not fit the board's application partition")
    download(NVS_GENERATOR, directory / "nvs_generator.py", NVS_GENERATOR_SHA256)
    csv_path = directory / "nvs.csv"
    csv_path.write_text("key,type,encoding,value\nled-plane,namespace,,\ndevice-key,data,string," + state["key"] + "\nusb-running,data,string," + state["version"] + "\n")
    os.chmod(csv_path, 0o600)
    run([sys.executable, directory / "nvs_generator.py", "generate", csv_path, "nvs.bin", hex(NVS_SIZE), "--outdir", directory], capture_output=True)
    if (directory / "nvs.bin").stat().st_size != NVS_SIZE:
        raise RuntimeError("Generated credential partition has the wrong size")
    os.chmod(directory / "nvs.bin", 0o600)


def register(state):
    existing = database("SELECT api_key_hash FROM devices WHERE id=" + sql(state["id"]))
    if existing:
        if len(existing) != 1 or existing[0]["api_key_hash"] != state["keyHash"]:
            raise RuntimeError("Existing device identity does not match the recovery record")
        return
    now = int(time.time())
    values = [sql(state["id"]), sql(state["name"]), sql(state["keyHash"]), str(state["latitude"]), str(state["longitude"]), str(state["radius"]), "0", "0", str(now), str(now)]
    database("INSERT INTO devices (id,name,api_key_hash,latitude,longitude,radius_km,include_grounded,rotation_requested,created_at,updated_at) VALUES (" + ",".join(values) + ")")


def main():
    parser = argparse.ArgumentParser(description="Provision one blank ESP32 display; existing NVS is never erased by a new run.")
    parser.add_argument("--version", help="Firmware version to install, chosen from the admin catalog")
    parser.add_argument("--name", default="Identifly Plane Display")
    parser.add_argument("--latitude", type=float, default=43.676111)
    parser.add_argument("--longitude", type=float, default=-79.630556)
    parser.add_argument("--radius-km", type=float, default=50)
    parser.add_argument("--port")
    parser.add_argument("--resume", type=Path, help="Resume an interrupted provisioning bundle for the same board")
    args = parser.parse_args()
    if not args.resume and not args.version:
        parser.error("--version is required so you explicitly choose the starting firmware")
    ensure_build_tools()
    assert_partition_layout(BUILD / "partitions.bin")
    port = board_port(args.port)
    mac = board_mac(port)
    directory = args.resume.resolve() if args.resume else Path(tempfile.mkdtemp(prefix="plane-display-provision-"))
    if args.resume and (directory.parent != Path(tempfile.gettempdir()).resolve() or not directory.name.startswith("plane-display-provision-")):
        raise RuntimeError("Recovery bundle must be a provisioner-created temporary directory")
    state_path = directory / "recovery.json"
    keep = bool(args.resume)
    try:
        if args.resume:
            state = json.loads(state_path.read_text())
            if state["mac"] != mac:
                raise RuntimeError("This recovery bundle belongs to a different board")
            if state["keyHash"] != "sha256:" + hashlib.sha256(state["key"].encode()).hexdigest():
                raise RuntimeError("Recovery record is invalid")
            uuid.UUID(state["id"])
            create_state(state["version"], state["name"], float(state["latitude"]), float(state["longitude"]), float(state["radius"]), mac)
            if not re.fullmatch(r"[A-Za-z0-9_-]{43}", state["key"]):
                raise RuntimeError("Recovery credential has an invalid format")
        else:
            # esptool compares the flash digest on the device. Do not read back
            # NVS: a previously used board may contain Wi-Fi credentials.
            blank = directory / "blank-nvs.bin"
            blank.write_bytes(b"\xff" * NVS_SIZE)
            try:
                chip_command(port, "verify-flash", hex(NVS_OFFSET), blank, capture=True)
            except subprocess.CalledProcessError as error:
                raise RuntimeError("NVS is not verified blank; refusing to overwrite this board") from error
            state = create_state(args.version, args.name, args.latitude, args.longitude, args.radius_km, mac)
            state_path.write_text(json.dumps(state))
            os.chmod(state_path, 0o600)
            keep = True
        prepare_image(state, directory)
        register(state)
        print("Registered a unique identity; installing and verifying firmware.", flush=True)
        chip_command(port, "--baud", "921600", "write-flash", "--flash-mode", "dio", "--flash-freq", "80m", "--flash-size", "8MB", "0x0000", BUILD / "bootloader.bin", "0x8000", BUILD / "partitions.bin", "0x9000", directory / "nvs.bin", "0xe000", BOOT_APP, "0x10000", directory / "firmware.bin")
        print("Provisioned %s (%s) with firmware %s. Connect Wi-Fi using the display's setup QR." % (state["name"], state["id"], state["version"]))
        keep = False
    finally:
        if keep:
            print("If interrupted, keep the private recovery bundle and resume with --resume %s" % shlex.quote(str(directory)), file=sys.stderr)
        else:
            shutil.rmtree(directory, ignore_errors=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        print("Provisioning stopped: %s" % error, file=sys.stderr)
        sys.exit(1)
