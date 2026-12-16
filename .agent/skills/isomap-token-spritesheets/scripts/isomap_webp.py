#!/usr/bin/env python3
"""Stdlib-only isomap RIFF reader, bundle validator and verbatim sheet extractor."""
from __future__ import annotations

import argparse
import contextlib
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import zlib

MAX_FILE = 64 * 1024 * 1024
MAX_JSON = 4 * 1024 * 1024
PNG = b"\x89PNG\r\n\x1a\n"


def converter() -> str:
    candidates = [os.environ.get("ISOMAP_CONVERT"), shutil.which("isomap-convert")]
    for parent in Path(__file__).resolve().parents:
        if (parent / "Makefile").is_file():
            candidates.append(str(parent / "build/studio/native/isomap-convert"))
            break
    for candidate in candidates:
        if candidate and os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return os.path.abspath(candidate)
    raise RuntimeError("isomap-convert not found; run make studio-native / make studio-install, or set ISOMAP_CONVERT")


def convert(source: str, dest: str, lossless: bool = False) -> None:
    cmd = [converter(), "--verify", "--json", "--overwrite"]
    if lossless:
        cmd.append("--lossless")
    cmd.extend([source, "-o", dest])
    subprocess.run(cmd, check=True)


@contextlib.contextmanager
def intermediate(keep: bool = False):
    directory = tempfile.mkdtemp(prefix="isomap-")
    try:
        yield directory
    finally:
        if keep:
            print(f"Kept intermediates: {directory}")
        else:
            shutil.rmtree(directory)


def dimensions(width: int, height: int) -> tuple[int, int]:
    if not (1 <= width <= 8192 and 1 <= height <= 8192 and width * height <= 16_777_216):
        raise ValueError(f"Image exceeds size limits: {width}x{height}")
    return width, height


def chunks(data: bytes) -> list[tuple[bytes, bytes]]:
    if len(data) > MAX_FILE or len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise ValueError("Invalid RIFF/WEBP header or file size")
    size = struct.unpack_from("<I", data, 4)[0]
    if size & 1 or size + 8 != len(data):
        raise ValueError("RIFF size mismatch")
    result = []
    pos = 12
    while pos < len(data):
        if pos + 8 > len(data):
            raise ValueError("Truncated chunk header")
        tag, length = struct.unpack_from("<4sI", data, pos)
        pos += 8
        end = pos + length
        if end + (length & 1) > len(data):
            raise ValueError("Truncated chunk body")
        if length & 1 and data[end] != 0:
            raise ValueError("Nonzero RIFF padding")
        result.append((tag, data[pos:end]))
        pos = end + (length & 1)
    tags = [tag for tag, _ in result]
    if any(tag in tags for tag in (b"ANIM", b"ANMF")):
        raise ValueError("Animated WebP is unsupported")
    image_indices = [i for i, tag in enumerate(tags) if tag in (b"VP8 ", b"VP8L")]
    if len(image_indices) != 1:
        raise ValueError("Expected exactly one WebP bitstream")
    i = image_indices[0]
    tag, image = result[i]
    if tag == b"VP8 ":
        if len(image) < 10 or image[3:6] != b"\x9d\x01\x2a" or image[0] & 1:
            raise ValueError("Invalid VP8 key frame")
        width, height = struct.unpack_from("<HH", image, 6)
        dims = dimensions(width & 0x3fff, height & 0x3fff)
    else:
        if len(image) < 5 or image[0] != 0x2f:
            raise ValueError("Invalid VP8L header")
        bits = int.from_bytes(image[1:5], "little")
        if bits >> 29:
            raise ValueError("Invalid VP8L version")
        dims = dimensions((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
    if tags == [tag]:
        return result
    if not tags or tags[0] != b"VP8X" or tags.count(b"VP8X") != 1 or len(result[0][1]) != 10:
        raise ValueError("Extended WebP requires one leading VP8X")
    header = result[0][1]
    if header[0] & 2:
        raise ValueError("Animation flag is unsupported")
    canvas = dimensions(int.from_bytes(header[4:7], "little") + 1, int.from_bytes(header[7:10], "little") + 1)
    if canvas != dims:
        raise ValueError("Canvas does not match bitstream")
    before = tags[1:i]
    if before not in ([], [b"ICCP"], [b"ALPH"], [b"ICCP", b"ALPH"]):
        raise ValueError("Invalid chunk before bitstream")
    if b"ALPH" in before and tag != b"VP8 ":
        raise ValueError("ALPH requires VP8")
    if any(t in (b"VP8X", b"ICCP", b"ALPH") for t in tags[i + 1:]):
        raise ValueError("Misplaced image chunk")
    return result


def safe_path(name: str) -> None:
    if not name or len(name.encode("utf-8")) > 1024 or any(c in name for c in "\\:\x00") or any(p in ("", ".", "..") for p in name.split("/")):
        raise ValueError(f"Unsafe entry path: {name!r}")


def envelope(tag: bytes, payload: bytes, remaining: int = MAX_FILE) -> tuple[str, bytes, int]:
    if len(payload) < 8:
        raise ValueError("Truncated isomap envelope")
    version, codec, nlen, size = struct.unpack_from("<BBHI", payload)
    limit = 16 * 1024 * 1024 if tag == b"ISOM" else min(MAX_FILE, remaining) if tag == b"ISOF" else MAX_JSON
    if version != 1 or codec not in (0, 1) or size > limit or 8 + nlen > len(payload):
        raise ValueError("Invalid isomap envelope or decoded size")
    name = payload[8:8 + nlen].decode("utf-8")
    if tag == b"ISOF":
        safe_path(name)
        if name == "map.json":
            raise ValueError("map.json is reserved")
    elif nlen:
        raise ValueError("JSON chunks cannot have names")
    body = payload[8 + nlen:]
    if codec == 1:
        inflater = zlib.decompressobj()
        body = inflater.decompress(body, size + 1)
        if not inflater.eof or inflater.unused_data or inflater.unconsumed_tail:
            raise ValueError("Incomplete or trailing zlib stream")
    if len(body) != size:
        raise ValueError("Decoded envelope size mismatch")
    return name, body, codec


def invalid_constant(value: str):
    raise ValueError(f"Nonfinite JSON: {value}")


def finite_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"Nonfinite JSON: {value}")
    return number


def json_object(body: bytes) -> dict:
    value = json.loads(body.decode("utf-8"), parse_constant=invalid_constant, parse_float=finite_float)
    if not isinstance(value, dict):
        raise ValueError("Isomap metadata must be a JSON object")
    return value


def read(data: bytes, nested: bool = False) -> dict:
    parsed = chunks(data)
    metadata = {}
    entries = {}
    total = 0
    for tag, payload in parsed:
        if tag not in (b"ISOM", b"ISOS", b"ISOT", b"ISOF"):
            continue
        if nested and tag in (b"ISOM", b"ISOF"):
            raise ValueError("Nested bundles are forbidden")
        if tag == b"ISOF" and len(entries) >= 4096:
            raise ValueError("Bundle entries exceed limits")
        name, body, codec = envelope(tag, payload, remaining=256 * 1024 * 1024 - total)
        if tag != b"ISOF":
            key = tag.decode("ascii")
            if key in metadata:
                raise ValueError(f"Duplicate {key}")
            metadata[key] = json_object(body)
        else:
            if name in entries:
                raise ValueError(f"Duplicate entry: {name}")
            total += len(body)
            if is_image(body):
                if codec:
                    raise ValueError("Image entries must be stored")
                if body.startswith(PNG):
                    png_dimensions(body)
                else:
                    read(body, nested=True)
            entries[name] = body
    if len(metadata) > 1 or (entries and "ISOM" not in metadata):
        raise ValueError("Conflicting isomap roles")
    if "ISOM" in metadata:
        manifest = metadata["ISOM"]
        if manifest.get("format") != "foundry-isomap" or type(manifest.get("version")) is not int or manifest["version"] not in (1, 2):
            raise ValueError("Invalid ISOM map format/version")
        tiles = manifest.get("tiles", {})
        if not isinstance(tiles, dict):
            raise ValueError("Map tiles must be an object")
        for tile in tiles.values():
            name = tile.get("image") if isinstance(tile, dict) else None
            if not isinstance(name, str) or name not in entries or not is_image(entries[name]):
                raise ValueError(f"Missing referenced image: {name!r}")
    return {"metadata": metadata, "entries": entries}


def is_image(body: bytes) -> bool:
    return body.startswith(PNG) or (body[:4] == b"RIFF" and body[8:12] == b"WEBP")


def png_dimensions(body: bytes) -> tuple[int, int]:
    if len(body) < 33 or body[12:16] != b"IHDR" or struct.unpack_from(">I", body, 8)[0] != 13:
        raise ValueError("Invalid nested PNG header")
    return dimensions(*struct.unpack_from(">II", body, 16))


def load(path: str) -> dict:
    with open(path, "rb") as stream:
        data = stream.read(MAX_FILE + 1)
    return read(data)


def meta(path: str) -> dict:
    metadata = load(path)["metadata"]
    for key in ("ISOS", "ISOT"):
        if key in metadata:
            return metadata[key]
    raise ValueError("Missing ISOS/ISOT metadata")


def extract(path: str, directory: str) -> dict[str, bytes]:
    bundle = load(path)
    if "ISOM" not in bundle["metadata"]:
        raise ValueError("Expected ISOM map bundle")
    images = {Path(name).name: body for name, body in bundle["entries"].items() if is_image(body)}
    if len(images) != sum(is_image(body) for body in bundle["entries"].values()):
        raise ValueError("Image basenames collide")
    os.makedirs(directory, exist_ok=True)
    for name, body in images.items():
        Path(directory, name).write_bytes(body)
    return images


def validate(path: str, directory: str | None = None) -> dict:
    bundle = load(path)
    if "ISOM" not in bundle["metadata"]:
        raise ValueError("Expected ISOM map bundle")
    if directory is not None:
        for name, body in bundle["entries"].items():
            if is_image(body) and Path(directory, Path(name).name).read_bytes() != body:
                raise ValueError(f"Standalone sheet differs from nested entry: {name}")
    return bundle


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("extract", "validate", "meta"):
        sub = commands.add_parser(command)
        sub.add_argument("path")
        if command == "extract":
            sub.add_argument("directory")
        elif command == "validate":
            sub.add_argument("--sheets-dir")
    args = parser.parse_args()
    try:
        if args.command == "extract":
            extract(args.path, args.directory)
        elif args.command == "meta":
            print(json.dumps(meta(args.path), ensure_ascii=False))
        else:
            validate(args.path, args.sheets_dir)
            print(json.dumps({"ok": True}))
    except (OSError, ValueError, zlib.error) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
