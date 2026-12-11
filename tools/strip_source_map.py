#!/usr/bin/env python3
"""Copies a WebAssembly module without its `sourceMappingURL` custom section.

The module ships without its source map, so the URL would only point browsers' developer tools
at a file that is not there. Every other section (code, names, the rest) is kept byte for byte.

usage: strip_source_map.py IN.wasm OUT.wasm
"""
import sys


def leb(data, at):
    value, shift = 0, 0
    while True:
        b = data[at]
        at += 1
        value |= (b & 0x7F) << shift
        shift += 7
        if b < 0x80:
            return value, at


def main():
    src, dst = sys.argv[1], sys.argv[2]
    data = open(src, "rb").read()
    if data[:4] != b"\0asm":
        sys.exit(f"{src}: not a WebAssembly module")
    out = bytearray(data[:8])
    at = 8
    while at < len(data):
        start = at
        section = data[at]
        size, body = leb(data, at + 1)
        end = body + size
        keep = True
        if section == 0:
            length, name_at = leb(data, body)
            keep = data[name_at:name_at + length] != b"sourceMappingURL"
        if keep:
            out += data[start:end]
        at = end
    open(dst, "wb").write(out)


if __name__ == "__main__":
    main()
