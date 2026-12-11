#!/usr/bin/env python3
"""Builds the sample token spritesheet `module/tokens/kenney-adventurer.png` from the character
frames of Kenney's CC0 "Isometric Dungeon" pack (Characters/Male).

A token spritesheet is one PNG: a grid of equally sized frames, one row per facing, with its
layout in a `tEXt` chunk named `isomap` (JSON; see doc/map-format.md):

    {"frame": [w, h], "anchor": [x, y], "facings": ["nw", "w", ...],
     "animations": {"idle": {"start": 0, "count": 1}, "run": {"start": 1, "count": 10, "fps": 14}}}

`anchor` is the frame pixel that stands on the token's ground point (the soles).

Usage: tools/make_sample_token.py [--kenney DIR] [--out module/tokens/kenney-adventurer.png]
"""
import argparse
import json
import os

from PIL import Image
from PIL.PngImagePlugin import PngInfo

SCALE = 0.5
FEET_X, FEET_Y = 128, 452  # the soles in Kenney's 256 x 512 canvas
# Male_<n>_*: the direction each of the eight renders faces on screen (clockwise from up-right).
FACINGS = ["ne", "e", "se", "s", "sw", "w", "nw", "n"]
FRAMES = ["Idle0"] + [f"Run{i}" for i in range(10)]


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--kenney", default=os.path.expanduser("~/Downloads"))
    ap.add_argument("--out", default=os.path.join(here, "..", "module", "tokens", "kenney-adventurer.png"))
    args = ap.parse_args()
    src = os.path.join(args.kenney, "kenney_isometricDungeon", "Characters", "Male")

    frames = [[Image.open(os.path.join(src, f"Male_{d}_{f}.png")).convert("RGBA") for f in FRAMES]
              for d in range(len(FACINGS))]
    x0 = y0 = 1 << 30
    x1 = y1 = 0
    for row in frames:
        for im in row:
            b = im.getbbox()
            x0, y0, x1, y1 = min(x0, b[0]), min(y0, b[1]), max(x1, b[2]), max(y1, b[3])
    x0, y0 = x0 & ~1, y0 & ~1
    x1, y1 = x1 + (x1 & 1), y1 + (y1 & 1)
    fw, fh = int((x1 - x0) * SCALE), int((y1 - y0) * SCALE)
    sheet = Image.new("RGBA", (fw * len(FRAMES), fh * len(FACINGS)), (0, 0, 0, 0))
    for d, row in enumerate(frames):
        for f, im in enumerate(row):
            half = im.crop((x0, y0, x1, y1)).resize((fw, fh), Image.LANCZOS)
            px = half.load()
            for y in range(fh):
                for x in range(fw):
                    if px[x, y][3] == 0:
                        px[x, y] = (0, 0, 0, 0)
            sheet.paste(half, (f * fw, d * fh))
    meta = {"frame": [fw, fh], "anchor": [(FEET_X - x0) * SCALE, (FEET_Y - y0) * SCALE], "facings": FACINGS,
            "animations": {"idle": {"start": 0, "count": 1}, "run": {"start": 1, "count": 10, "fps": 14}},
            "credits": "Kenney (www.kenney.nl), Isometric Dungeon pack, CC0 1.0"}
    info = PngInfo()
    info.add_text("isomap", json.dumps(meta, separators=(",", ":")))
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    sheet.save(out, "PNG", optimize=True, pnginfo=info)
    print(f"{out}: {os.path.getsize(out)} bytes, {sheet.width}x{sheet.height}, frame {fw}x{fh}, anchor {meta['anchor']}")


if __name__ == "__main__":
    main()
