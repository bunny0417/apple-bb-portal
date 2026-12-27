#!/usr/bin/env python3
"""Build and verify the runtime-only Apple BB Portal ZIP with Python 3."""

import argparse
import hashlib
import io
import json
import re
import stat
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "manifest.json", "popup.html", "popup.css",
    "icons/icon16.png", "icons/icon32.png", "icons/icon48.png", "icons/icon128.png",
    "src/popup.js", "src/reader.js", "src/ledger.js", "src/summary.js", "src/csv.js",
)


def source(name):
    relative = PurePosixPath(name)
    if relative.is_absolute() or ".." in relative.parts or "\\" in name:
        raise ValueError(f"Invalid archive path: {name}")
    path = ROOT / relative
    if not path.is_file() or path.resolve() != path:
        raise ValueError(f"Expected a regular file without symlinks: {name}")
    return path.read_bytes()


def build():
    data = io.BytesIO()
    # Fixed ordering, Unix modes and timestamps. Stored entries avoid zlib variations.
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_STORED) as archive:
        for name in FILES:
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(entry, source(name))
    return data.getvalue()


def verify(payload):
    with zipfile.ZipFile(io.BytesIO(payload)) as archive, tempfile.TemporaryDirectory() as tmp:
        if tuple(archive.namelist()) != FILES or archive.testzip() is not None:
            raise ValueError("Unexpected ZIP entries or checksum failure")
        if any(not stat.S_ISREG(item.external_attr >> 16) for item in archive.infolist()):
            raise ValueError("Only regular files are allowed")
        archive.extractall(tmp)
        for name in FILES:
            if (Path(tmp) / name).read_bytes() != source(name):
                raise ValueError(f"Extracted bytes differ from source: {name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="ZIP path (default: dist/Apple-BB-Portal-VERSION.zip)")
    args = parser.parse_args()
    payload = build()
    verify(payload)
    version = json.loads(source("manifest.json"))["version"]
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,3}", version):
        parser.error("Invalid manifest version")
    target = args.output or ROOT / "dist" / f"Apple-BB-Portal-{version}.zip"
    if target.suffix != ".zip" or target.is_symlink():
        parser.error("Choose a .zip file that is not a symlink")
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        with target.open("xb") as output:
            output.write(payload)
    if target.read_bytes() != payload:
        parser.error("Output differs from this build. Choose a new --output path.")
    print(f"{hashlib.sha256(payload).hexdigest()}  {target}")


if __name__ == "__main__":
    main()
