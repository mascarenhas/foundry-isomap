#!/usr/bin/env python3
"""Genre-agnostic compiler, shared-tilesheet packer, strict validator, and offline multi-band
preview renderer for foundry-isomap Map Format v2 (`"version": 2`, Foundry VTT V14 v0.3.0+).

Features:
  - Single-pass Lanczos calibration from 1024x1024 (or 512x512) raw RGBA art to native 2x
    HiDPI (256x128) or 1x (128x64) projection density.
  - Data-driven tile calibration modes in tile-manifest.json:
      flat_diamond, catwalk, arch_box, bevel_box, locked_scale, seamless_curtain, upright_prop
  - Zero-pixel runtime aliases via shared-sheet rects, POST-flipX anchors ([rect_w - ax, ay]),
    scaled anchorShift, native hi-res multi-cell derived props, and zero-new-art clipHalf(L|R|B)
    diagonal floor masks.
  - Strict 11-rule v2 validator (finite numbers, safe ASCII IDs, ZIP_STORED PNGs / ZIP_DEFLATED
    map.json, 5-level deep mip atlas preflight, exhaustive feature-combination stacked elevation
    check, symmetric door-edge exclusivity & wall clearance, light clearance & quality-scaled
    soft-shadow budget, cellOverrides, cardinal/same-cell links[], and optional data-driven
    multi-band wall-aware BFS `qaRoutes`).
  - Offline multi-band + premultiplied-additive + feature-toggle compositor (--preview).

Usage:
  python3 compile_isomap_v2.py \\
    --plan design/grid-plan.json \\
    --manifest design/tile-manifest.json \\
    --raw-dir raw_tiles \\
    --out-dir build \\
    --name my-dungeon \\
    --scale 2 \\
    --preview

  python3 compile_isomap_v2.py --validate-only build/my-dungeon.zip
"""
from __future__ import annotations

import argparse
import collections
import io
import itertools
import json
import math
import os
import re
import struct
import sys
import zipfile
from typing import Any

from PIL import Image, ImageDraw, ImageFont

# Canonical 2x authoring canvas geometry (ground center = (256, 352), 1x = 128x64)
CANVAS_W, CANVAS_H = 512, 512
GROUND_X, GROUND_Y = 256, 352
TILE_W, TILE_H = 128, 64
HALF_W, HALF_H = 64, 32

ELEV_EPS = 1e-4
MAX_BANDS = 4
MAX_PNG_SIDE = 8192
MAX_PNG_PIXELS = 16_777_216
MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024

SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
RESERVED_IDS = frozenset({
    "__proto__", "prototype", "constructor", "toString", "valueOf",
    "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString",
    "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
    "_del", "_replace", "ForcedDeletion", "ForcedReplacement",
})

V2_UPRIGHT_KINDS = frozenset({
    "wall-s", "wall-e", "wall-n", "wall-w",
    "corner-s", "corner-n",
    "column-top", "column-left", "column-right",
    "pillar", "prop",
    "wall-nw", "wall-ne", "wall-se", "wall-sw", "wall-custom",
})
V2_BASE_TERRAINS = frozenset({".", "#", "x", "~", "_"})
V2_DECK_TERRAINS = frozenset({"#", "x", "~", "_"})
V2_DOOR_STATES = frozenset({"open", "closed", "locked", "secret"})
V2_BLENDS = frozenset({"normal", "additive"})

# Default canonical 2x bounding boxes for v2 bevel/diagonal suffixes (overridable via canonicalBox2x)
DEFAULT_BEVEL_BOX_PATTERNS: list[tuple[str, tuple[int, int, int, int]]] = [
    ("_bevel_nw", (192, 144, 320, 344)),
    ("_bevel_se", (192, 184, 320, 384)),
    ("_bevel_ne", (292, 144, 320, 384)),
    ("_railing_nw", (192, 252, 320, 330)),
    ("_railing_se", (192, 306, 320, 384)),
    ("_railing_ne", (308, 252, 320, 384)),
    ("_diag_lr_back", (128, 176, 384, 376)),
    ("_diag_lr_front", (128, 152, 384, 352)),
    ("_diag_tb_right", (228, 112, 256, 416)),
    ("_railing_lr", (128, 284, 384, 362)),
    ("_railing_tb", (244, 220, 256, 416)),
]


# ---------------------------------------------------------------------------
# Strict Type, Identifier, PNG & Geometry Primitives
# ---------------------------------------------------------------------------

def is_strict_bool(v: Any) -> bool:
    return isinstance(v, bool)


def is_strict_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def is_strict_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)) and abs(float(v)) <= 1e6


def is_safe_id(s: Any) -> bool:
    return isinstance(s, str) and bool(SAFE_ID_RE.match(s)) and s not in RESERVED_IDS


def check_all_numbers_finite(obj: Any, path: str, errors: list[str]) -> None:
    if isinstance(obj, bool) or obj is None or isinstance(obj, str):
        return
    if isinstance(obj, (int, float)):
        if not math.isfinite(float(obj)) or abs(float(obj)) > 1e6:
            errors.append(f"{path}: non-finite or out-of-range number {obj!r}")
        return
    if isinstance(obj, list):
        for idx, item in enumerate(obj):
            check_all_numbers_finite(item, f"{path}[{idx}]", errors)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            check_all_numbers_finite(v, f"{path}.{k}", errors)


def segment_len_sq(a: Any, b: Any) -> float:
    if not (isinstance(a, list) and isinstance(b, list) and len(a) == 2 and len(b) == 2):
        return -1.0
    if not all(is_strict_num(c) for c in (a[0], a[1], b[0], b[1])):
        return -1.0
    dx, dy = float(b[0]) - float(a[0]), float(b[1]) - float(a[1])
    return dx * dx + dy * dy


def point_segment_dist(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    if l2 < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def segments_intersect_strict(ax: float, ay: float, bx: float, by: float, cx: float, cy: float, dx: float, dy: float) -> bool:
    def ccw(p1x: float, p1y: float, p2x: float, p2y: float, p3x: float, p3y: float) -> float:
        return (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x)
    d1 = ccw(cx, cy, dx, dy, ax, ay)
    d2 = ccw(cx, cy, dx, dy, bx, by)
    d3 = ccw(ax, ay, bx, by, cx, cy)
    d4 = ccw(ax, ay, bx, by, dx, dy)
    return (d1 * d2 < -1e-9) and (d3 * d4 < -1e-9)


def segment_crosses_wall(px: float, py: float, qx: float, qy: float, ax: float, ay: float, bx: float, by: float) -> bool:
    """Exact port of foundry-isomap step-vs-wall crossing test."""
    rx, ry = qx - px, qy - py
    sx, sy = bx - ax, by - ay
    denom = rx * sy - ry * sx
    if -1e-12 < denom < 1e-12:
        return False
    t = ((ax - px) * sy - (ay - py) * sx) / denom
    u = ((ax - px) * ry - (ay - py) * rx) / denom
    return (1e-9 < t < 1.0 - 1e-9) and (-1e-9 <= u <= 1.0 + 1e-9)


def phys_edge_of(x: int, y: int, edge: str) -> tuple[str, int, int] | None:
    if edge == "S":
        return ("H", x, y)
    if edge == "N":
        return ("H", x, y + 1)
    if edge == "E":
        return ("V", x, y)
    if edge == "W":
        return ("V", x + 1, y)
    return None


def parse_png_ihdr(png_bytes: bytes) -> tuple[int, int, int, int, int]:
    if png_bytes[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Not a PNG signature")
    if png_bytes[12:16] != b"IHDR":
        raise ValueError("Missing IHDR chunk")
    w, h, bd, ct, _comp, _filt, interlace = struct.unpack(">IIBBBBB", png_bytes[16:29])
    return w, h, bd, ct, interlace


def parse_anchor_shift(transform: str) -> tuple[bool, float, float]:
    do_flip = "flipX" in transform
    dx = dy = 0.0
    m = re.search(r"anchorShift\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)", transform)
    if m:
        dx = float(m.group(1))
        dy = float(m.group(2))
    return do_flip, dx, dy


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    cands = [
        "/usr/share/fonts/adwaita-mono-fonts/AdwaitaMono-Bold.ttf" if bold else "/usr/share/fonts/adwaita-mono-fonts/AdwaitaMono-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    ]
    for p in cands:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


# ---------------------------------------------------------------------------
# Alpha Hygiene & Background Cleanup
# ---------------------------------------------------------------------------

def zero_transparent_rgb(im: Image.Image) -> Image.Image:
    if im.mode != "RGBA":
        im = im.convert("RGBA")
    raw = bytearray(im.tobytes())
    for i in range(0, len(raw), 4):
        if raw[i + 3] == 0:
            raw[i] = raw[i + 1] = raw[i + 2] = 0
    return Image.frombytes("RGBA", im.size, bytes(raw))


def alpha_bbox(im: Image.Image, threshold: int = 24) -> tuple[int, int, int, int] | None:
    mask = im.getchannel("A").point(lambda a: 255 if a >= threshold else 0)
    return mask.getbbox()


def remove_accidental_background(im: Image.Image, preserve_soft_alpha: bool = False) -> tuple[Image.Image, str]:
    """Strip stray outer alpha dust or flood-remove accidental opaque/checkerboard backgrounds."""
    if im.mode != "RGBA":
        im = im.convert("RGBA")
    w, h = im.size
    px = im.load()

    border_coords = (
        [(x, 0) for x in range(w)]
        + [(x, h - 1) for x in range(w)]
        + [(0, y) for y in range(1, h - 1)]
        + [(w - 1, y) for y in range(1, h - 1)]
    )
    trans_cnt = sum(1 for x, y in border_coords if px[x, y][3] < 20)
    if trans_cnt / max(1, len(border_coords)) >= 0.50:
        if not preserve_soft_alpha:
            raw = bytearray(im.tobytes())
            for i in range(0, len(raw), 4):
                if raw[i + 3] <= 6:
                    raw[i] = raw[i + 1] = raw[i + 2] = raw[i + 3] = 0
            im = Image.frombytes("RGBA", im.size, bytes(raw))
        return zero_transparent_rgb(im), "native_alpha"

    samples: list[tuple[int, int, int]] = []
    for cx0, cy0 in ((0, 0), (w - 12, 0), (0, h - 12), (w - 12, h - 12)):
        for y in range(max(0, cy0), min(h, cy0 + 12)):
            for x in range(max(0, cx0), min(w, cx0 + 12)):
                r, g, b, a = px[x, y]
                if a >= 200:
                    samples.append((r, g, b))
    buckets: dict[tuple[int, int, int], list[tuple[int, int, int]]] = collections.defaultdict(list)
    for rgb in samples:
        buckets[(rgb[0] // 20, rgb[1] // 20, rgb[2] // 20)].append(rgb)
    ranked = sorted(buckets.values(), key=len, reverse=True)
    bg_palette: list[tuple[int, int, int]] = []
    for grp in ranked[:2]:
        if len(grp) >= max(8, len(samples) // 8):
            mr = sum(c[0] for c in grp) // len(grp)
            mg = sum(c[1] for c in grp) // len(grp)
            mb = sum(c[2] for c in grp) // len(grp)
            if not bg_palette or (max(mr, mg, mb) - min(mr, mg, mb) <= 18):
                bg_palette.append((mr, mg, mb))
    if not bg_palette:
        return zero_transparent_rgb(im), "opaque_no_bg_detected"

    tol_sq = 32 * 32

    def is_bg(r: int, g: int, b: int, a: int) -> bool:
        if a < 20:
            return True
        return any((r - br) ** 2 + (g - bg) ** 2 + (b - bb) ** 2 <= tol_sq for br, bg, bb in bg_palette)

    visited = bytearray(w * h)
    q: collections.deque[tuple[int, int]] = collections.deque()
    for x, y in border_coords:
        idx = y * w + x
        if not visited[idx] and is_bg(*px[x, y]):
            visited[idx] = 1
            q.append((x, y))
    while q:
        x, y = q.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if not visited[nidx] and is_bg(*px[nx, ny]):
                    visited[nidx] = 1
                    q.append((nx, ny))

    out = im.copy()
    opx = out.load()
    for y in range(h):
        off = y * w
        for x in range(w):
            if visited[off + x]:
                opx[x, y] = (0, 0, 0, 0)
    for y in range(1, h - 1):
        off = y * w
        for x in range(1, w - 1):
            if visited[off + x]:
                continue
            if not (visited[off + x - 1] or visited[off + x + 1] or visited[off - w + x] or visited[off + w + x]):
                continue
            r, g, b, a = opx[x, y]
            best_d2 = min((r - br) ** 2 + (g - bg) ** 2 + (b - bb) ** 2 for br, bg, bb in bg_palette)
            if best_d2 < 54 * 54:
                frac = max(0.0, min(1.0, (math.sqrt(best_d2) - 24.0) / 30.0))
                new_a = int(round(a * frac))
                if new_a <= 8:
                    opx[x, y] = (0, 0, 0, 0)
                else:
                    nr = ng = nb = nc = 0
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                        if not visited[ny * w + nx]:
                            pr, pg, pb, pa = opx[nx, ny]
                            if pa > 180:
                                nr += pr
                                ng += pg
                                nb += pb
                                nc += 1
                    opx[x, y] = (nr // nc, ng // nc, nb // nc, new_a) if nc > 0 else (r, g, b, new_a)
    return zero_transparent_rgb(out), f"flood_removed_{len(bg_palette)}col"


def normalize_to_512(im: Image.Image) -> Image.Image:
    if im.mode != "RGBA":
        im = im.convert("RGBA")
    if im.size == (CANVAS_W, CANVAS_H):
        return im
    w, h = im.size
    if w == h:
        return im.resize((CANVAS_W, CANVAS_H), Image.LANCZOS)
    s = min(CANVAS_W / w, CANVAS_H / h)
    nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
    resized = im.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    canvas.paste(resized, ((CANVAS_W - nw) // 2, (CANVAS_H - nh) // 2))
    return canvas


def dilate_rgb_bleed(im: Image.Image, passes: int = 16) -> Image.Image:
    w, h = im.size
    data = bytearray(im.tobytes())
    for _ in range(passes):
        nxt = bytearray(data)
        changed = False
        for y in range(h):
            row = y * w
            for x in range(w):
                idx = (row + x) * 4
                if data[idx + 3] >= 180:
                    continue
                sr = sg = sb = cnt = 0
                for dy in (-1, 0, 1):
                    ny = y + dy
                    if 0 <= ny < h:
                        nrow = ny * w
                        for dx in (-1, 0, 1):
                            if dx == 0 and dy == 0:
                                continue
                            nx = x + dx
                            if 0 <= nx < w:
                                nidx = (nrow + nx) * 4
                                if data[nidx + 3] >= 180:
                                    sr += data[nidx]
                                    sg += data[nidx + 1]
                                    sb += data[nidx + 2]
                                    cnt += 1
                if cnt > 0:
                    nxt[idx] = sr // cnt
                    nxt[idx + 1] = sg // cnt
                    nxt[idx + 2] = sb // cnt
                    nxt[idx + 3] = 255
                    changed = True
        data = nxt
        if not changed:
            break
    return Image.frombytes("RGBA", (w, h), bytes(data))


def tight_crop_2x(canvas_512: Image.Image) -> tuple[Image.Image, float, float]:
    bb = canvas_512.getbbox()
    if bb is None:
        return Image.new("RGBA", (2, 2), (0, 0, 0, 0)), 1.0, 1.0
    x0, y0, x1, y1 = bb
    crop = zero_transparent_rgb(canvas_512.crop((x0, y0, x1, y1)))
    return crop, float(GROUND_X - x0), float(GROUND_Y - y0)


def tight_crop_1x(canvas_512: Image.Image) -> tuple[Image.Image, float, float]:
    bb = canvas_512.getbbox()
    if bb is None:
        return Image.new("RGBA", (2, 2), (0, 0, 0, 0)), 1.0, 1.0
    x0, y0, x1, y1 = bb
    x0 = x0 & ~1
    y0 = y0 & ~1
    x1 = min(CANVAS_W, x1 + (x1 & 1))
    y1 = min(CANVAS_H, y1 + (y1 & 1))
    crop = canvas_512.crop((x0, y0, max(x0 + 2, x1), max(y0 + 2, y1)))
    half = zero_transparent_rgb(crop.resize((max(1, crop.width // 2), max(1, crop.height // 2)), Image.LANCZOS))
    return half, (GROUND_X - x0) * 0.5, (GROUND_Y - y0) * 0.5


def _finalize_canvas(canvas_512: Image.Image, scale_factor: int) -> tuple[Image.Image, float, float]:
    return tight_crop_2x(canvas_512) if scale_factor == 2 else tight_crop_1x(canvas_512)


# ---------------------------------------------------------------------------
# 5-Level Deep Mip Atlas Preflight Simulator
# ---------------------------------------------------------------------------

def simulate_v2_atlas_pack(
    unique_slot_sizes: list[tuple[int, int]],
    max_side: int = 8192,
    proj_scale: float = 1.0,
) -> tuple[int, int, int, int]:
    """Simulate v2 mipmapped atlas packing (+4 placeholder pawns + 1 selection ring)."""
    pw = int(round(104 * proj_scale))
    ph = int(round(108 * proj_scale))
    rw = int(round(128 * proj_scale))
    rh = int(round(64 * proj_scale))
    items = list(unique_slot_sizes) + [(pw, ph)] * 4 + [(rw, rh)]
    for q, mips in ((16, 5), (8, 4), (4, 3)):
        padded = sorted(
            ((((w + q - 1) // q) * q + q, ((h + q - 1) // q) * q + q) for w, h in items),
            key=lambda s: (-s[1], -s[0]),
        )
        for side in (512, 1024, 1536, 2048, 3072, 4096, 6144, 8192):
            if side > max_side:
                continue
            x = y = row_h = 0
            ok = True
            for w, h in padded:
                if w > side:
                    ok = False
                    break
                if x + w > side:
                    y += row_h
                    x = 0
                    row_h = 0
                if y + h > side:
                    ok = False
                    break
                x += w
                row_h = max(row_h, h)
            if ok:
                final_h = min(side, ((y + row_h + 63) // 64) * 64)
                return side, final_h, q, mips
    return 99999, 99999, 0, 0


# ---------------------------------------------------------------------------
# Data-Driven Tile Calibrators (Single-Pass 1024 -> 2x / 1x)
# ---------------------------------------------------------------------------

def _calibrate_flat_diamond(
    raw_im: Image.Image,
    base_id: str,
    ov: dict[str, Any],
    scale_factor: int,
) -> tuple[Image.Image, float, float, dict[str, Any]]:
    bb = alpha_bbox(raw_im, threshold=36) or raw_im.getbbox()
    if bb is None:
        raise ValueError(f"Tile '{base_id}' is completely empty")
    bx0, by0, bx1, by1 = bb
    bw, bh = bx1 - bx0, by1 - by0
    crop_y1 = by1
    if bh > bw * 0.54 and not ov.get("keepFullHeight"):
        crop_y1 = min(by1, int(round(by0 + bw * 0.50)))
    src = raw_im.crop((bx0, by0, bx1, max(by0 + 2, crop_y1)))

    fitted = dilate_rgb_bleed(src.resize((260, 130), Image.LANCZOS), passes=16)
    core = fitted.crop((2, 1, 258, 129))
    tw, th = TILE_W * scale_factor, TILE_H * scale_factor
    hw, hh = tw * 0.5, th * 0.5
    if scale_factor == 1:
        core = core.resize((tw, th), Image.LANCZOS)
        u_solid, u_fade = 1.008, 1.024
    else:
        u_solid, u_fade = 1.004, 1.012

    raw = bytearray(core.tobytes())
    span = u_fade - u_solid
    for y in range(th):
        dy = abs((y + 0.5 - hh) / hh)
        for x in range(tw):
            dx = abs((x + 0.5 - hw) / hw)
            u = dx + dy
            idx = (y * tw + x) * 4
            if u <= u_solid:
                raw[idx + 3] = 255
            elif u <= u_fade:
                raw[idx + 3] = int(round(255 * ((u_fade - u) / span)))
            else:
                raw[idx] = raw[idx + 1] = raw[idx + 2] = raw[idx + 3] = 0
    im_out = Image.frombytes("RGBA", (tw, th), bytes(raw))
    return im_out, hw, hh, {
        "mode": f"flat_diamond_{scale_factor}x",
        "raw_bbox": list(bb),
        "slab_trimmed": crop_y1 != by1,
        "out_size": [tw, th],
        "out_anchor": [hw, hh],
    }


def _calibrate_catwalk(
    raw_im: Image.Image,
    base_id: str,
    spec: dict[str, Any],
    ov: dict[str, Any],
    scale_factor: int,
) -> tuple[Image.Image, float, float, dict[str, Any]]:
    bb = alpha_bbox(raw_im, threshold=28) or raw_im.getbbox()
    if bb is None:
        raise ValueError(f"Tile '{base_id}' is completely empty")
    bx0, by0, bx1, by1 = bb
    bw, bh = bx1 - bx0, by1 - by0
    is_broken = bool(spec.get("broken", False)) or "broken" in base_id.lower()

    if is_broken and not ov.get("forceScale"):
        canvas = normalize_to_512(raw_im)
        dx, dy = int(ov.get("dx", 0)), int(ov.get("dy", 0))
        if dx or dy:
            moved = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
            moved.paste(canvas, (dx, dy))
            canvas = moved
        scale_applied = 1.0
    else:
        s_direct = (256.0 / max(1, bw)) * float(ov.get("scale", 1.0))
        nw, nh = max(2, int(round(bw * s_direct))), max(2, int(round(bh * s_direct)))
        cropped = raw_im.crop(bb).resize((nw, nh), Image.LANCZOS)
        tx = int(round(GROUND_X - nw * 0.5)) + int(ov.get("dx", 0))
        ty = 288 + int(ov.get("dy", 0))
        canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
        canvas.paste(cropped, (tx, ty))
        cpx = canvas.load()
        for y in range(max(0, ty), min(CANVAS_H, 355)):
            for x in range(max(0, tx), min(CANVAS_W, tx + nw)):
                min_y = 288.0 + 0.5 * abs(x + 0.5 - 256.0) - 2.0
                if y + 0.5 < min_y:
                    cpx[x, y] = (0, 0, 0, 0)
        scale_applied = round(s_direct * (raw_im.width / 512.0), 4)

    im_out, ax, ay = _finalize_canvas(canvas, scale_factor)
    return im_out, ax, ay, {
        "mode": f"catwalk_skirt_{scale_factor}x",
        "raw_bbox": list(bb),
        "scale_applied": scale_applied,
        "out_size": [im_out.width, im_out.height],
        "out_anchor": [ax, ay],
    }


def _synthesize_seamless_curtain(spec: dict[str, Any], scale_factor: int) -> tuple[Image.Image, float, float, dict[str, Any]]:
    """Synthesize a seamless edge-to-edge 3-tier vertical additive energy/laser curtain (NE<->SW).

    Uses exact partition-of-unity 2px linear horizontal feathering centered at x_rel = +-64*(scale/2)
    so adjacent premultiplied-additive (ONE+ONE) cells sum to EXACT 1.000 brightness at every zoom/mip.
    flipX produces the exact symmetric NW<->SE curtain; crossing cells flare naturally at intersections.
    """
    cfg = spec.get("curtain", {})
    sf = float(scale_factor) / 2.0
    w = int(round(132 * sf))
    h = int(round(164 * sf))
    w += w & 1
    h += h & 1
    ax = w * 0.5
    ay = float(int(round(118 * sf)))

    half_span = 64.0 * sf
    feather = max(1.0, 2.0 * sf)
    f_lo, f_hi = half_span - feather * 0.5, half_span + feather * 0.5

    beams_dz = [float(z) * sf for z in cfg.get("beamsDz2x", [18.0, 45.0, 72.0])]
    core_rgb = cfg.get("coreRgb", [0.90, 1.00, 0.92])
    inner_rgb = cfg.get("innerRgb", [0.08, 0.86, 0.34])
    outer_rgb = cfg.get("outerRgb", [0.015, 0.24, 0.09])
    veil_rgb = cfg.get("veilRgb", [0.005, 0.068, 0.028])
    floor_rgb = cfg.get("floorRgb", [0.02, 0.26, 0.11])

    sigma_core = max(0.75, 1.35 * sf)
    sigma_inner = max(1.8, 4.2 * sf)
    sigma_outer = max(4.5, 11.5 * sf)
    sigma_floor = max(1.8, 4.0 * sf)
    cos_slope = 0.89442719

    raw = bytearray(w * h * 4)
    for y in range(h):
        y_rel = (y + 0.5) - ay
        row_off = y * w * 4
        for x in range(w):
            x_rel = (x + 0.5) - ax
            ax_rel = abs(x_rel)
            if ax_rel >= f_hi:
                continue
            ramp = 1.0 if ax_rel <= f_lo else (f_hi - ax_rel) / feather
            y_g = -0.5 * x_rel
            er = eg = eb = 0.0
            for dz in beams_dz:
                dp = abs(y_rel - (y_g - dz)) * cos_slope
                if dp < sigma_outer * 3.2:
                    c = math.exp(-(dp / sigma_core) ** 2)
                    inn = math.exp(-(dp / sigma_inner) ** 2)
                    out = math.exp(-(dp / sigma_outer) ** 2)
                    er += core_rgb[0] * c + inner_rgb[0] * inn + outer_rgb[0] * out
                    eg += core_rgb[1] * c + inner_rgb[1] * inn + outer_rgb[1] * out
                    eb += core_rgb[2] * c + inner_rgb[2] * inn + outer_rgb[2] * out
            h_above = y_g - y_rel
            if beams_dz and beams_dz[0] <= h_above <= beams_dz[-1]:
                er += veil_rgb[0]
                eg += veil_rgb[1]
                eb += veil_rgb[2]
            d_fl = abs(y_rel - y_g) * cos_slope
            if d_fl < sigma_floor * 3.0:
                fl = math.exp(-(d_fl / sigma_floor) ** 2)
                er += floor_rgb[0] * fl
                eg += floor_rgb[1] * fl
                eb += floor_rgb[2] * fl

            er = min(1.0, er) * ramp
            eg = min(1.0, eg) * ramp
            eb = min(1.0, eb) * ramp
            a = max(er, eg, eb)
            if a > 1.0 / 255.0:
                o = row_off + x * 4
                raw[o] = min(255, int(round((er / a) * 255.0)))
                raw[o + 1] = min(255, int(round((eg / a) * 255.0)))
                raw[o + 2] = min(255, int(round((eb / a) * 255.0)))
                raw[o + 3] = min(255, int(round(a * 255.0)))

    im_out = Image.frombytes("RGBA", (w, h), bytes(raw))
    return im_out, ax, ay, {
        "mode": f"seamless_curtain_{scale_factor}x",
        "out_size": [w, h],
        "out_anchor": [ax, ay],
        "beams_dz": [round(z, 1) for z in beams_dz],
    }


def calibrate_base_tile(
    raw_im: Image.Image,
    base_id: str,
    spec: dict[str, Any],
    ov: dict[str, Any],
    scale_factor: int = 2,
) -> tuple[Image.Image, float, float, dict[str, Any]]:
    cal_mode = spec.get("calibration")
    if cal_mode == "seamless_curtain":
        return _synthesize_seamless_curtain(spec, scale_factor)
    if cal_mode == "flat_diamond":
        return _calibrate_flat_diamond(raw_im, base_id, ov, scale_factor)
    if cal_mode == "catwalk":
        return _calibrate_catwalk(raw_im, base_id, spec, ov, scale_factor)

    s_raw = raw_im.width / float(CANVAS_W) if raw_im.width == raw_im.height else 1.0
    if raw_im.width != raw_im.height:
        raw_im = normalize_to_512(raw_im)
        s_raw = 1.0

    # State-swap locked scale mode (e.g. closed vs open pod/chest for 0px toggle pop)
    if cal_mode == "locked_scale":
        bb_raw = alpha_bbox(raw_im, threshold=24) or raw_im.getbbox()
        if bb_raw is None:
            raise ValueError(f"Tile '{base_id}' is completely empty")
        sw = max(1.0, (bb_raw[2] - bb_raw[0]) / s_raw)
        sh = max(1.0, (bb_raw[3] - bb_raw[1]) / s_raw)
        scale = float(spec.get("lockedScale", 1.0)) * float(ov.get("scale", 1.0))
        bottom_2x = float(spec.get("lockedBottom2x", 412.0))
        nw, nh = max(2, int(round(sw * scale))), max(2, int(round(sh * scale)))
        cropped = raw_im.crop(bb_raw).resize((nw, nh), Image.LANCZOS)
        canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
        px = int(round(GROUND_X - nw * 0.5 + float(ov.get("dx", 0.0))))
        py = int(round(bottom_2x - nh + float(ov.get("dy", 0.0))))
        canvas.alpha_composite(cropped, (px, py))
        im_out, ax, ay = _finalize_canvas(canvas, scale_factor)
        return im_out, ax, ay, {
            "mode": f"locked_scale_{scale_factor}x",
            "scale": round(scale, 4),
            "out_size": [im_out.width, im_out.height],
            "out_anchor": [ax, ay],
        }

    # Canonical architectural or bevel bounding box mode (with near_guide 1.0x native lock!)
    box_2x: tuple[int, int, int, int] | None = None
    is_bevel = (cal_mode == "bevel_box")
    if "canonicalBox2x" in spec:
        b = spec["canonicalBox2x"]
        box_2x = (int(b[0]), int(b[1]), int(b[2]), int(b[3]))
    else:
        low = base_id.lower()
        for suf, b in DEFAULT_BEVEL_BOX_PATTERNS:
            if low.endswith(suf):
                box_2x = b
                is_bevel = True
                break

    thresh = 10 if spec.get("softAlpha") else 24
    bb_raw = alpha_bbox(raw_im, threshold=thresh) or raw_im.getbbox()
    if bb_raw is None:
        im_out, ax, ay = _finalize_canvas(normalize_to_512(raw_im), scale_factor)
        return im_out, ax, ay, {"mode": "empty_tile"}
    bx0, by0, bx1, by1 = (c / s_raw for c in bb_raw)
    bw, bh = max(1.0, bx1 - bx0), max(1.0, by1 - by0)

    if box_2x is not None:
        tx0, ty0, tx1, ty1 = box_2x
        tol = 16 if is_bevel else 10
        top_tol = 16 if (is_bevel or not spec.get("railingRelaxTop")) else 999
        near_guide = (
            abs(bx0 - tx0) <= tol
            and abs(bx1 - tx1) <= tol
            and abs(by1 - ty1) <= tol
            and abs(by0 - ty0) <= top_tol
            and not ov
        )
        if near_guide:
            canvas = normalize_to_512(raw_im)
            im_out, ax, ay = _finalize_canvas(canvas, scale_factor)
            return im_out, ax, ay, {
                "mode": f"{'bevel' if is_bevel else 'arch'}_native_guide_{scale_factor}x",
                "raw_bbox_512": [round(bx0, 1), round(by0, 1), round(bx1, 1), round(by1, 1)],
                "target_2x": list(box_2x),
                "scale": 1.0,
                "out_size": [im_out.width, im_out.height],
                "out_anchor": [ax, ay],
            }
        tw, th = max(1.0, tx1 - tx0), max(1.0, ty1 - ty0)
        if is_bevel:
            s_clamped = min(tw / bw, th / bh) * float(ov.get("scale", 1.0))
        else:
            s_clamped = max(0.55, min(1.85, (tw / bw) * float(ov.get("scale", 1.0))))
        nw, nh = max(2, int(round(bw * s_clamped))), max(2, int(round(bh * s_clamped)))
        if ty1 - nh < 2:
            s_clamped *= (ty1 - 2) / nh
            nw, nh = max(2, int(round(bw * s_clamped))), max(2, int(round(bh * s_clamped)))
        piece = raw_im.crop(bb_raw).resize((nw, nh), Image.LANCZOS)
        canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
        px = int(round((tx0 + tx1) * 0.5 - nw * 0.5 + float(ov.get("dx", 0.0))))
        py = int(round(ty1 - nh + float(ov.get("dy", 0.0))))
        canvas.alpha_composite(piece, (px, py))
        im_out, ax, ay = _finalize_canvas(canvas, scale_factor)
        return im_out, ax, ay, {
            "mode": f"{'bevel' if is_bevel else 'arch'}_canonical_{scale_factor}x",
            "raw_bbox_512": [round(bx0, 1), round(by0, 1), round(bx1, 1), round(by1, 1)],
            "target_2x": list(box_2x),
            "scale": round(s_clamped, 4),
            "out_size": [im_out.width, im_out.height],
            "out_anchor": [ax, ay],
        }

    # General upright prop / flat overlay fit using expected1xSize & expected1xAnchor
    exp_w1, exp_h1 = spec.get("expected1xSize", [128, 128])
    exp_ax1, exp_ay1 = spec.get("expected1xAnchor", [64.0, 96.0])
    exp_w2, exp_h2 = exp_w1 * 2.0, exp_h1 * 2.0
    is_flat_overlay = spec.get("layer") == "floor_overlays"

    s_fit = min(exp_w2 / bw, exp_h2 / bh)
    if ov.get("exactDiamondFit"):
        s_clamped = 258.0 / bw
    elif 0.90 <= s_fit <= 1.12 and "scale" not in ov:
        s_clamped = 1.0
    else:
        s_clamped = max(0.35, min(1.75, s_fit * float(ov.get("scale", 1.0))))
    if "scale" in ov:
        s_clamped = s_fit * float(ov["scale"])

    nw, nh = max(2, int(round(bw * s_clamped))), max(2, int(round(bh * s_clamped)))
    piece = raw_im.crop(bb_raw).resize((nw, nh), Image.LANCZOS)
    px = int(round(GROUND_X - nw * 0.5 + float(ov.get("dx", 0.0))))
    if is_flat_overlay:
        py = int(round(GROUND_Y - nh * 0.5 + float(ov.get("dy", 0.0))))
    else:
        target_bottom = GROUND_Y + (exp_h1 - exp_ay1) * 2.0
        py = int(round(target_bottom - nh + float(ov.get("dy", 0.0))))
    px = max(0, min(CANVAS_W - nw, px))
    py = max(0, min(CANVAS_H - nh, py))
    canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    canvas.paste(piece, (px, py))

    im_out, ax, ay = _finalize_canvas(canvas, scale_factor)
    if ov.get("exactDiamondFit"):
        tw, th = TILE_W * scale_factor, TILE_H * scale_factor
        hw, hh = tw * 0.5, th * 0.5
        clipped = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        clipped.paste(im_out, (int(round(hw - ax)), int(round(hh - ay))))
        raw = bytearray(clipped.tobytes())
        for y in range(th):
            dy = abs((y + 0.5 - hh) / hh)
            for x in range(tw):
                dx = abs((x + 0.5 - hw) / hw)
                if dx + dy > 1.006:
                    idx = (y * tw + x) * 4
                    raw[idx] = raw[idx + 1] = raw[idx + 2] = raw[idx + 3] = 0
        im_out = Image.frombytes("RGBA", (tw, th), bytes(raw))
        ax, ay = hw, hh

    return im_out, ax, ay, {
        "mode": f"{'overlay' if is_flat_overlay else 'prop'}_fit_{scale_factor}x",
        "raw_bbox_512": [round(bx0, 1), round(by0, 1), round(bx1, 1), round(by1, 1)],
        "scale_applied": round(s_clamped, 4),
        "out_size": [im_out.width, im_out.height],
        "out_anchor": [ax, ay],
    }


def make_placeholder_tile(base_id: str, spec: dict[str, Any]) -> Image.Image:
    im = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im, "RGBA")
    cal = spec.get("calibration", "")
    if cal == "flat_diamond" or cal == "catwalk":
        d.polygon([(256, 288), (384, 352), (256, 416), (128, 352)], fill=(96, 114, 130, 245), outline=(28, 34, 42, 255))
        if cal == "catwalk":
            d.polygon([(128, 352), (256, 416), (256, 456), (128, 392)], fill=(68, 76, 86, 245))
            d.polygon([(256, 416), (384, 352), (384, 392), (256, 456)], fill=(54, 62, 72, 245))
        return im
    if "canonicalBox2x" in spec:
        x0, y0, x1, y1 = spec["canonicalBox2x"]
        d.rectangle((x0, y0, x1, y1), fill=(115, 130, 145, 235), outline=(24, 30, 38, 255), width=4)
        return im
    ew, eh = spec.get("expected1xSize", [128, 128])
    eax, eay = spec.get("expected1xAnchor", [64.0, 96.0])
    x0 = max(4, int(GROUND_X - eax * 2))
    y0 = max(4, int(GROUND_Y - eay * 2))
    x1 = min(CANVAS_W - 4, x0 + int(ew * 2))
    y1 = min(CANVAS_H - 4, y0 + int(eh * 2))
    d.rounded_rectangle((x0, y0, x1, y1), radius=12, fill=(132, 112, 92, 240), outline=(28, 24, 20, 255), width=4)
    return im


# ---------------------------------------------------------------------------
# Shared Tilesheet Packer, Derived Floor Trims & Zero-Duplicate Aliases
# ---------------------------------------------------------------------------

def pack_shared_tilesheets(
    base_sprites: dict[str, tuple[Image.Image, float, float, dict[str, Any]]],
    max_sheet_w: int = 4096,
    max_sheet_h: int = 2048,
    pad: int = 4,
) -> tuple[dict[str, Image.Image], dict[str, tuple[str, list[int], float, float]]]:
    buckets: dict[str, list[str]] = collections.defaultdict(list)
    for bid, (_im, _ax, _ay, spec) in base_sprites.items():
        bucket = spec.get("sheet") or ("terrain" if spec.get("group") == "terrain-arch" else "props")
        buckets[bucket].append(bid)

    sheets_png: dict[str, Image.Image] = {}
    placements: dict[str, tuple[str, list[int], float, float]] = {}

    for bucket, bids in sorted(buckets.items()):
        ordered = sorted(bids, key=lambda b: (-base_sprites[b][0].height, -base_sprites[b][0].width, b))
        page_idx = 0
        pending = list(ordered)
        while pending:
            page_idx += 1
            sheet_name = f"sheets/{bucket}.png" if page_idx == 1 else f"sheets/{bucket}_{page_idx}.png"
            x = y = row_h = pad
            placed_here: list[tuple[str, int, int, int, int]] = []
            next_pending: list[str] = []
            used_w = pad
            for bid in pending:
                im = base_sprites[bid][0]
                tw, th = im.width, im.height
                if tw + 2 * pad > max_sheet_w or th + 2 * pad > max_sheet_h:
                    raise ValueError(f"Sprite '{bid}' ({tw}x{th}) exceeds max sheet size {max_sheet_w}x{max_sheet_h}")
                if x + tw + pad > max_sheet_w:
                    y += row_h + pad
                    x = pad
                    row_h = 0
                if y + th + pad > max_sheet_h:
                    next_pending.append(bid)
                    continue
                placed_here.append((bid, x, y, tw, th))
                used_w = max(used_w, x + tw + pad)
                x += tw + pad
                row_h = max(row_h, th)
            sheet_w = min(max_sheet_w, max(64, ((used_w + 15) // 16) * 16))
            sheet_h = min(max_sheet_h, max(64, ((y + row_h + pad + 15) // 16) * 16))
            canvas = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
            for bid, rx, ry, rw, rh in placed_here:
                im, ax, ay, _spec = base_sprites[bid]
                canvas.paste(im, (rx, ry))
                placements[bid] = (sheet_name, [rx, ry, rw, rh], ax, ay)
            sheets_png[sheet_name] = zero_transparent_rgb(canvas)
            pending = next_pending

    return sheets_png, placements


def synthesize_diagonal_floor_trims(
    gp: dict[str, Any],
    base_sprites: dict[str, tuple[Image.Image, float, float, dict[str, Any]]],
    runtime_index: dict[str, dict[str, Any]],
) -> dict[tuple[str, int, int], str]:
    """Synthesize zero-new-art clipHalf(L|R|B) floor masks for diagonal T->B and back glass L->R cells."""
    cell_trim: dict[tuple[str, int, int], str] = {}
    for layer in gp.get("layers", []):
        if layer.get("kind") != "upright":
            continue
        lsurf = layer.get("surface", "base")
        for t in layer.get("tiles", []):
            tn = t.get("tile", "")
            tsurf = t.get("surface", lsurf)
            key = (tsurf, int(t["x"]), int(t["y"]))
            if t.get("clipFloor"):
                cell_trim[key] = str(t["clipFloor"])
            elif tn.endswith("_diag_TB_right"):
                cell_trim[key] = "halfL"
            elif tn.endswith("_diag_TB_left"):
                cell_trim[key] = "halfR"
            elif "window" in tn and tn.endswith("_diag_LR_back"):
                cell_trim[key] = "halfB"

    needed_pairs: set[tuple[str, str]] = set()
    for layer in gp.get("layers", []):
        if layer.get("kind") != "ground" or layer.get("floor", True) is False:
            continue
        lsurf = layer.get("surface", "deck" if layer.get("passUnder") else "base")
        for t in layer.get("tiles", []):
            key = (lsurf, int(t["x"]), int(t["y"]))
            if key in cell_trim:
                tn = t.get("tile", "")
                if tn in base_sprites and tn.startswith("floor_"):
                    needed_pairs.add((tn, cell_trim[key]))

    for fl_id, mode in sorted(needed_pairs):
        im, ax, ay, spec = base_sprites[fl_id]
        cx, cy = int(round(ax)), int(round(ay))
        if mode in ("halfL", "halfR"):
            half_l_id = f"{fl_id}_halfL"
            if half_l_id not in base_sprites:
                im_l = zero_transparent_rgb(im.crop((0, 0, cx, im.height)))
                base_sprites[half_l_id] = (im_l, float(cx), ay, {"group": "terrain-arch", "sheet": spec.get("sheet", "terrain")})
                runtime_index[half_l_id] = {"source": half_l_id, "transform": "identity", "group": "terrain-arch", "layer": "floor"}
            if mode == "halfR":
                half_r_id = f"{fl_id}_halfR"
                if half_r_id not in runtime_index:
                    runtime_index[half_r_id] = {"source": half_l_id, "transform": "flipX", "group": "terrain-arch", "layer": "floor"}
        elif mode == "halfB":
            half_b_id = f"{fl_id}_halfB"
            if half_b_id not in base_sprites:
                im_b = zero_transparent_rgb(im.crop((0, cy, im.width, im.height)))
                base_sprites[half_b_id] = (im_b, ax, 0.0, {"group": "terrain-arch", "sheet": spec.get("sheet", "terrain")})
                runtime_index[half_b_id] = {"source": half_b_id, "transform": "identity", "group": "terrain-arch", "layer": "floor"}
    return cell_trim


def build_v2_tile_definitions(
    runtime_index: dict[str, dict[str, Any]],
    base_placements: dict[str, tuple[str, list[int], float, float]],
    scale_factor: int = 2,
) -> dict[str, dict[str, Any]]:
    """Build v2 tiles.<name> defs with POST-flipX anchors ([rect_w - ax, ay]) and scaled anchorShift."""
    tiles_out: dict[str, dict[str, Any]] = {}
    for tid, rinfo in runtime_index.items():
        src_id = rinfo["source"]
        tf = rinfo.get("transform", "identity")
        sheet_path, rect, base_ax, base_ay = base_placements[src_id]
        rect_w = rect[2]
        do_flip, shift_x, shift_y = parse_anchor_shift(tf)
        shift_x *= scale_factor
        shift_y *= scale_factor
        ax = round(((rect_w - base_ax) if do_flip else base_ax) + shift_x, 2)
        ay = round(base_ay + shift_y, 2)
        tdef: dict[str, Any] = {"image": sheet_path, "rect": list(rect), "anchor": [ax, ay]}
        if do_flip:
            tdef["flipX"] = True
        tiles_out[tid] = tdef
    return tiles_out


# ---------------------------------------------------------------------------
# Strict 11-Rule foundry-isomap v2 Validator + Multi-Band BFS
# ---------------------------------------------------------------------------

def _validate_material_fields(obj: dict[str, Any], path: str, errors: list[str]) -> None:
    has_unlit, has_emissive = "unlit" in obj, "emissive" in obj
    if has_unlit and has_emissive:
        errors.append(f"{path}: cannot specify both 'unlit' and 'emissive' on the same object")
    if has_unlit and not is_strict_bool(obj["unlit"]):
        errors.append(f"{path}.unlit must be a boolean")
    if has_emissive and (not is_strict_num(obj["emissive"]) or not (0.0 <= float(obj["emissive"]) <= 1.0)):
        errors.append(f"{path}.emissive must be in [0, 1], got {obj['emissive']!r}")
    if "blend" in obj and obj["blend"] not in V2_BLENDS:
        errors.append(f"{path}.blend must be 'normal' or 'additive', got {obj['blend']!r}")
    if "alpha" in obj and (not is_strict_num(obj["alpha"]) or not (0.0 <= float(obj["alpha"]) <= 1.0)):
        errors.append(f"{path}.alpha must be in [0, 1], got {obj['alpha']!r}")
    if "tint" in obj:
        ti = obj["tint"]
        if not (isinstance(ti, list) and len(ti) == 3 and all(is_strict_num(c) and 0.0 <= float(c) <= 1.0 for c in ti)):
            errors.append(f"{path}.tint must be [r,g,b] in [0,1], got {ti!r}")


def _validate_feature_gate(obj: dict[str, Any], path: str, declared_features: set[str], errors: list[str]) -> None:
    has_feat, has_inv = "feature" in obj, "invertFeature" in obj
    if has_inv and not has_feat:
        errors.append(f"{path}: 'invertFeature' requires 'feature' on the same object")
    if has_inv and not is_strict_bool(obj["invertFeature"]):
        errors.append(f"{path}.invertFeature must be a boolean")
    if has_feat:
        fid = obj["feature"]
        if not isinstance(fid, str) or fid not in declared_features:
            errors.append(f"{path}.feature references undeclared feature {fid!r}")


def _validate_placement_transforms(obj: dict[str, Any], path: str, errors: list[str]) -> None:
    if "flipX" in obj and not is_strict_bool(obj["flipX"]):
        errors.append(f"{path}.flipX must be a boolean")
    if "offset" in obj:
        off = obj["offset"]
        if not (isinstance(off, list) and len(off) == 2 and all(is_strict_num(c) for c in off)):
            errors.append(f"{path}.offset must be [dx, dy] finite numbers, got {off!r}")


def _gate_active(layer_feat: str | None, layer_inv: bool, item_feat: str | None, item_inv: bool, state: dict[str, bool]) -> bool:
    if layer_feat is not None and state.get(layer_feat, True) == layer_inv:
        return False
    if item_feat is not None and state.get(item_feat, True) == item_inv:
        return False
    return True


def validate_v2_bundle(
    doc: dict[str, Any],
    zip_path: str | None = None,
    qa_routes: dict[str, Any] | None = None,
) -> dict[str, Any]:
    errors: list[str] = []
    warnings: list[str] = []

    check_all_numbers_finite(doc, "map", errors)
    if doc.get("format") != "foundry-isomap":
        errors.append(f"format must be 'foundry-isomap', got {doc.get('format')!r}")
    if not is_strict_int(doc.get("version")) or doc.get("version") != 2:
        errors.append(f"version must be integer 2, got {doc.get('version')!r}")

    grid = doc.get("grid", {})
    cols, rows = grid.get("cols"), grid.get("rows")
    if not (is_strict_int(cols) and is_strict_int(rows) and 1 <= cols <= 200 and 1 <= rows <= 200):
        errors.append(f"grid cols/rows must be integers in 1..200, got {grid!r}")
        cols = cols if is_strict_int(cols) else 0
        rows = rows if is_strict_int(rows) else 0

    proj = doc.get("projection", {})
    tw, th = proj.get("tileWidth"), proj.get("tileHeight")
    if not (is_strict_num(tw) and is_strict_num(th) and float(tw) >= 8 and float(th) >= 4):
        errors.append(f"projection requires tileWidth>=8 and tileHeight>=4, got {proj!r}")

    max_step = doc.get("maxStep", 0.5)
    if not is_strict_num(max_step) or float(max_step) < 0.0:
        errors.append(f"maxStep must be a finite number >= 0, got {max_step!r}")
        max_step = 0.5
    max_step = float(max_step)

    features_raw = doc.get("features", {})
    if not isinstance(features_raw, dict):
        errors.append("features must be an object")
        features_raw = {}
    declared_features: set[str] = set()
    default_feature_state: dict[str, bool] = {}
    for fid, fdef in features_raw.items():
        if not is_safe_id(fid):
            errors.append(f"features.{fid}: invalid or reserved identifier")
        declared_features.add(fid)
        if not isinstance(fdef, dict):
            errors.append(f"features.{fid} must be an object")
            continue
        if "default" in fdef:
            errors.append(f"features.{fid}: uses forbidden key 'default' — v2 requires 'active'")
        act = fdef.get("active", True)
        if not is_strict_bool(act):
            errors.append(f"features.{fid}.active must be a boolean")
            act = True
        default_feature_state[fid] = act
        if "gmOnly" in fdef and not is_strict_bool(fdef["gmOnly"]):
            errors.append(f"features.{fid}.gmOnly must be a boolean")
        if "label" in fdef and not isinstance(fdef["label"], str):
            errors.append(f"features.{fid}.label must be a string")

    cells = doc.get("cells", [])
    if not isinstance(cells, list) or len(cells) != rows:
        errors.append(f"cells has {len(cells) if isinstance(cells, list) else type(cells)} rows, expected {rows}")
    else:
        for r, row in enumerate(cells):
            if not isinstance(row, str) or len(row) != cols:
                errors.append(f"cells[{r}] length mismatch, expected {cols}")
                break
            bad = set(row) - V2_BASE_TERRAINS
            if bad:
                errors.append(f"cells[{r}] contains invalid v2 terrain chars {sorted(bad)}")
                break

    tiles_def = doc.get("tiles", {})
    if not isinstance(tiles_def, dict) or not tiles_def:
        errors.append("tiles must be a non-empty object")
        tiles_def = {}

    img_dims: dict[str, tuple[int, int]] = {}
    if zip_path is not None:
        with zipfile.ZipFile(zip_path, "r") as z:
            infos = {zi.filename: zi for zi in z.infolist()}
            if "map.json" not in infos:
                errors.append("ZIP missing map.json")
            elif infos["map.json"].compress_type != zipfile.ZIP_DEFLATED:
                errors.append("map.json must use ZIP_DEFLATED")
            seen_imgs: set[str] = set()
            for tname, tdef in tiles_def.items():
                if not isinstance(tdef, dict):
                    continue
                img_path = tdef.get("image")
                if not isinstance(img_path, str) or not img_path or img_path in seen_imgs:
                    continue
                seen_imgs.add(img_path)
                if img_path not in infos:
                    errors.append(f"ZIP missing image '{img_path}' (referenced by tiles.{tname})")
                    continue
                zi = infos[img_path]
                if zi.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    errors.append(f"{img_path} unsupported ZIP compression {zi.compress_type}")
                if zi.compress_type != zipfile.ZIP_STORED:
                    warnings.append(f"{img_path} should use ZIP_STORED for fast load")
                if zi.file_size > MAX_ZIP_ENTRY_BYTES:
                    errors.append(f"{img_path} exceeds 64 MiB uncompressed limit")
                data = z.read(img_path)
                try:
                    w, h, bd, ct, interlace = parse_png_ihdr(data)
                except Exception as exc:
                    errors.append(f"{img_path} invalid PNG header: {exc}")
                    continue
                if bd != 8 or ct not in (0, 2, 3, 4, 6) or interlace != 0:
                    errors.append(f"{img_path} invalid PNG format (bd={bd}, ct={ct}, interlace={interlace})")
                if w > MAX_PNG_SIDE or h > MAX_PNG_SIDE or w * h > MAX_PNG_PIXELS:
                    errors.append(f"{img_path} exceeds PNG cap ({w}x{h})")
                img_dims[img_path] = (w, h)

    unique_slots: dict[tuple[str, tuple[int, int, int, int]], tuple[int, int]] = {}
    for tname, tdef in tiles_def.items():
        if not isinstance(tdef, dict):
            errors.append(f"tiles.{tname} must be an object")
            continue
        img_path = tdef.get("image", "")
        if not isinstance(img_path, str) or not img_path:
            errors.append(f"tiles.{tname}.image must be a non-empty string")
            continue
        anc = tdef.get("anchor")
        if not (isinstance(anc, list) and len(anc) == 2 and all(is_strict_num(c) for c in anc)):
            errors.append(f"tiles.{tname}.anchor must be [ax, ay] finite numbers")
        if "flipX" in tdef and not is_strict_bool(tdef["flipX"]):
            errors.append(f"tiles.{tname}.flipX must be a boolean")
        dims = img_dims.get(img_path)
        if "rect" in tdef:
            rect = tdef["rect"]
            if not (isinstance(rect, list) and len(rect) == 4 and all(is_strict_int(c) for c in rect)):
                errors.append(f"tiles.{tname}.rect must be 4 integers [x,y,w,h]")
                continue
            rx, ry, rw, rh = rect
            if rx < 0 or ry < 0 or rw < 1 or rh < 1:
                errors.append(f"tiles.{tname}.rect invalid dimensions {rect}")
            elif dims is not None and (rx + rw > dims[0] or ry + rh > dims[1]):
                errors.append(f"tiles.{tname}.rect {rect} exceeds image bounds {dims[0]}x{dims[1]}")
            unique_slots[(img_path, (rx, ry, rw, rh))] = (rw, rh)
        elif dims is not None:
            unique_slots[(img_path, (0, 0, dims[0], dims[1]))] = dims

    proj_scale = float(tw) / 128.0 if is_strict_num(tw) else 1.0
    atlas_w, atlas_h, atlas_q, atlas_mips = (
        simulate_v2_atlas_pack(list(unique_slots.values()), proj_scale=proj_scale) if unique_slots else (0, 0, 16, 5)
    )
    if unique_slots and (atlas_w > MAX_PNG_SIDE or atlas_h > MAX_PNG_SIDE or atlas_q == 0):
        errors.append(f"Estimated v2 mip atlas exceeds 8192x8192 ({atlas_w}x{atlas_h})")

    layers = doc.get("layers", [])
    if not isinstance(layers, list):
        errors.append("layers must be a list")
        layers = []

    band_order: list[str] = ["base"]
    band_index: dict[str, int] = {"base": 1}
    for li, layer in enumerate(layers):
        lpath = f"layers[{li}]"
        if not isinstance(layer, dict):
            errors.append(f"{lpath} must be an object")
            continue
        kind = layer.get("kind")
        if kind not in ("ground", "upright"):
            errors.append(f"{lpath}.kind must be 'ground' or 'upright'")
            continue
        if "passUnder" in layer and not is_strict_bool(layer["passUnder"]):
            errors.append(f"{lpath}.passUnder must be a boolean")
        pass_under = bool(layer.get("passUnder", False))
        if kind != "ground" and pass_under:
            errors.append(f"{lpath}: passUnder is only valid on ground layers")
        if pass_under:
            surf = layer.get("surface", "deck")
            if surf == "base":
                errors.append(f"{lpath}: 'base' is reserved and cannot be a passUnder deck surface")
            elif not is_safe_id(surf):
                errors.append(f"{lpath}.surface {surf!r}: invalid or reserved identifier")
            else:
                l_floor = layer.get("floor", True)
                if any(bool(t.get("floor", l_floor)) for t in layer.get("tiles", []) if isinstance(t, dict)) and surf not in band_index:
                    band_order.append(surf)
                    band_index[surf] = len(band_order)

    if len(band_order) > MAX_BANDS:
        errors.append(f"Too many surface bands ({len(band_order)} > {MAX_BANDS}): {band_order}")
    declared_surfaces = set(band_index.keys())

    cell_supports: dict[tuple[int, int], list[tuple[int, float, str | None, bool, str | None, bool, str, str]]] = collections.defaultdict(list)
    referenced_tiles: set[str] = set()
    edge_sprites: dict[tuple[str, tuple[str, int, int]], list[tuple[str, str, int, int, str | None, bool]]] = collections.defaultdict(list)
    cell_sprite_kinds: dict[tuple[str, int, int], list[tuple[str, str, str | None, bool]]] = collections.defaultdict(list)

    for li, layer in enumerate(layers):
        lpath = f"layers[{li}]"
        if not isinstance(layer, dict):
            continue
        kind = layer.get("kind")
        pass_under = bool(layer.get("passUnder", False))
        surf = layer.get("surface", "deck" if pass_under else "base")
        if surf not in declared_surfaces:
            errors.append(f"{lpath}.surface references undeclared surface {surf!r}")
        l_elev = float(layer.get("elevation", 0.0)) if is_strict_num(layer.get("elevation", 0.0)) else 0.0
        if "elevation" in layer and not is_strict_num(layer["elevation"]):
            errors.append(f"{lpath}.elevation must be finite number")
        l_feat = layer.get("feature")
        l_inv = bool(layer.get("invertFeature", False))
        _validate_feature_gate(layer, lpath, declared_features, errors)
        _validate_material_fields(layer, lpath, errors)
        tiles_list = layer.get("tiles", [])
        if not isinstance(tiles_list, list):
            errors.append(f"{lpath}.tiles must be a list")
            continue

        if kind == "ground":
            l_floor = layer.get("floor", True)
            if not is_strict_bool(l_floor):
                errors.append(f"{lpath}.floor must be boolean")
                l_floor = True
            l_terrain = layer.get("terrain")
            if l_terrain is not None:
                if surf == "base" or not pass_under or not l_floor:
                    errors.append(f"{lpath}.terrain is only allowed on passUnder deck support layers (floor: true)")
                elif l_terrain not in V2_DECK_TERRAINS:
                    errors.append(f"{lpath}.terrain invalid value {l_terrain!r}")
            if surf != "base" and l_floor and not pass_under:
                errors.append(f"{lpath}: floor: true on deck '{surf}' requires passUnder: true")

            for ti, t in enumerate(tiles_list):
                tpath = f"{lpath}.tiles[{ti}]"
                if not isinstance(t, dict):
                    errors.append(f"{tpath} must be an object")
                    continue
                tn = t.get("tile")
                if tn not in tiles_def:
                    errors.append(f"{tpath}: undefined tile {tn!r}")
                else:
                    referenced_tiles.add(tn)
                tx, ty = t.get("x"), t.get("y")
                if not (is_strict_int(tx) and is_strict_int(ty) and 0 <= tx < cols and 0 <= ty < rows):
                    errors.append(f"{tpath}: x/y out of bounds ({tx!r},{ty!r})")
                    continue
                t_elev = float(t.get("elevation", l_elev)) if is_strict_num(t.get("elevation", l_elev)) else l_elev
                t_floor = t.get("floor", l_floor)
                if not is_strict_bool(t_floor):
                    errors.append(f"{tpath}.floor must be boolean")
                    t_floor = l_floor
                if surf != "base" and t_floor and not pass_under:
                    errors.append(f"{tpath}: floor: true on deck '{surf}' requires layer passUnder: true")
                t_terrain = t.get("terrain", l_terrain if (surf != "base" and t_floor) else None)
                if "terrain" in t:
                    if surf == "base" or not pass_under or not t_floor:
                        errors.append(f"{tpath}.terrain only valid on passUnder deck supports")
                    elif t["terrain"] not in V2_DECK_TERRAINS:
                        errors.append(f"{tpath}.terrain invalid value {t['terrain']!r}")
                _validate_feature_gate(t, tpath, declared_features, errors)
                _validate_material_fields(t, tpath, errors)
                _validate_placement_transforms(t, tpath, errors)
                if t_floor and surf in band_index:
                    bidx = band_index[surf]
                    eff_terr = t_terrain if (bidx >= 2 and t_terrain in V2_DECK_TERRAINS) else "#"
                    cell_supports[(tx, ty)].append((
                        bidx, t_elev, l_feat, l_inv, t.get("feature"), bool(t.get("invertFeature", False)), eff_terr, tpath
                    ))

        elif kind == "upright":
            for ti, t in enumerate(tiles_list):
                tpath = f"{lpath}.tiles[{ti}]"
                if not isinstance(t, dict):
                    errors.append(f"{tpath} must be an object")
                    continue
                tn = t.get("tile")
                if tn not in tiles_def:
                    errors.append(f"{tpath}: undefined tile {tn!r}")
                else:
                    referenced_tiles.add(tn)
                tx, ty = t.get("x"), t.get("y")
                if not (is_strict_int(tx) and is_strict_int(ty) and 0 <= tx < cols and 0 <= ty < rows):
                    errors.append(f"{tpath}: x/y out of bounds ({tx!r},{ty!r})")
                    continue
                ukind = t.get("kind")
                if ukind not in V2_UPRIGHT_KINDS:
                    errors.append(f"{tpath}.kind invalid value {ukind!r}")
                t_surf = t.get("surface", surf)
                if t_surf not in declared_surfaces:
                    errors.append(f"{tpath}.surface references undeclared surface {t_surf!r}")
                for nk in ("elevation", "depth"):
                    if nk in t and not is_strict_num(t[nk]):
                        errors.append(f"{tpath}.{nk} must be finite number")
                for bk in ("cutaway", "twoSided"):
                    if bk in t and not is_strict_bool(t[bk]):
                        errors.append(f"{tpath}.{bk} must be boolean")
                if ukind == "wall-custom":
                    sp = t.get("span")
                    if not (isinstance(sp, list) and len(sp) == 2 and segment_len_sq(sp[0], sp[1]) > 1e-12):
                        errors.append(f"{tpath}: wall-custom requires non-degenerate span [[ax,ay],[bx,by]]")
                elif "span" in t:
                    sp = t["span"]
                    if not (isinstance(sp, list) and len(sp) == 2 and segment_len_sq(sp[0], sp[1]) > 1e-12):
                        errors.append(f"{tpath}.span must be non-degenerate")
                if "sortLine" in t:
                    sl = t["sortLine"]
                    if not (isinstance(sl, list) and len(sl) == 2 and segment_len_sq(sl[0], sl[1]) > 1e-12):
                        errors.append(f"{tpath}.sortLine must be non-degenerate")
                if "lightOffset" in t:
                    lo = t["lightOffset"]
                    if not (isinstance(lo, list) and len(lo) == 2 and all(is_strict_num(c) for c in lo)):
                        errors.append(f"{tpath}.lightOffset must be [ox, oy] finite numbers")
                if "footprint" in t:
                    fp = t["footprint"]
                    if ukind not in ("prop", "pillar"):
                        errors.append(f"{tpath}.footprint is only valid on 'prop' or 'pillar'")
                    elif not (isinstance(fp, list) and len(fp) == 2 and is_strict_int(fp[0]) and is_strict_int(fp[1]) and fp[0] >= 1 and fp[1] >= 1):
                        errors.append(f"{tpath}.footprint must be [w, h] positive integers")
                    elif tx + fp[0] > cols or ty + fp[1] > rows:
                        errors.append(f"{tpath}.footprint {fp} at ({tx},{ty}) exceeds grid bounds")
                _validate_feature_gate(t, tpath, declared_features, errors)
                _validate_material_fields(t, tpath, errors)
                _validate_placement_transforms(t, tpath, errors)

                t_feat = t.get("feature", l_feat)
                t_inv = bool(t.get("invertFeature", l_inv if "feature" not in t else False))
                cell_sprite_kinds[(t_surf, tx, ty)].append((tn or "", ukind or "", t_feat, t_inv))
                covered = (
                    [("H", tx, ty)] if ukind == "wall-s" else
                    [("H", tx, ty + 1)] if ukind == "wall-n" else
                    [("V", tx, ty)] if ukind == "wall-e" else
                    [("V", tx + 1, ty)] if ukind == "wall-w" else
                    [("H", tx, ty), ("V", tx, ty)] if ukind == "corner-s" else
                    [("H", tx, ty + 1), ("V", tx + 1, ty)] if ukind == "corner-n" else []
                )
                for pe in covered:
                    edge_sprites[(t_surf, pe)].append((tn or "", ukind or "", tx, ty, t_feat, t_inv))

    # Exhaustive stacked-surface monotonicity & single-deck-support invariant
    stacking_cells_checked = 0
    for (cx, cy), entries in cell_supports.items():
        stacking_cells_checked += 1
        base_char = cells[cy][cx] if (0 <= cy < len(cells) and 0 <= cx < len(cells[cy])) else "."
        feats_sorted = sorted({f for _b, _e, lf, _li, tf, _ti, _tr, _sp in entries for f in (lf, tf) if f is not None})
        combos = list(itertools.product((False, True), repeat=len(feats_sorted))) if len(feats_sorted) <= 8 else [
            tuple(default_feature_state.get(f, True) for f in feats_sorted)
        ]
        cell_bad = False
        for bits in combos:
            if cell_bad:
                break
            fstate = dict(zip(feats_sorted, bits))
            by_band: dict[int, list[tuple[float, str]]] = collections.defaultdict(list)
            for bidx, elev, lf, li_, tf, ti_, _tr, sp in entries:
                if _gate_active(lf, li_, tf, ti_, fstate):
                    by_band[bidx].append((elev, sp))
            for bidx, blist in by_band.items():
                if bidx >= 2 and len(blist) > 1:
                    errors.append(f"Cell ({cx},{cy}) band '{band_order[bidx - 1]}' has {len(blist)} conflicting supports under {fstate}")
                    cell_bad = True
                    break
            if cell_bad:
                break
            band_elevs: list[tuple[int, float]] = []
            if 1 in by_band:
                if base_char != ".":
                    band_elevs.append((1, max(e for e, _ in by_band[1])))
            elif base_char != ".":
                band_elevs.append((1, 0.0))
            for bidx in sorted(b for b in by_band if b >= 2):
                band_elevs.append((bidx, by_band[bidx][0][0]))
            for i in range(len(band_elevs) - 1):
                b_lo, e_lo = band_elevs[i]
                b_hi, e_hi = band_elevs[i + 1]
                if not (e_lo + ELEV_EPS < e_hi):
                    errors.append(f"Cell ({cx},{cy}) non-increasing stacked elevations: {band_order[b_lo-1]}({e_lo}) >= {band_order[b_hi-1]}({e_hi})")
                    cell_bad = True
                    break

    walls = doc.get("walls", [])
    if not isinstance(walls, list):
        errors.append("walls must be a list")
        walls = []
    sight_walls: list[tuple[float, float, float, float]] = []
    for wi, w in enumerate(walls):
        wpath = f"walls[{wi}]"
        if not isinstance(w, dict):
            errors.append(f"{wpath} must be an object")
            continue
        if segment_len_sq(w.get("a"), w.get("b")) <= 1e-12:
            errors.append(f"{wpath}: degenerate or invalid segment")
        mv = w.get("move", True)
        if mv not in (True, False, "walk") or (isinstance(mv, int) and not isinstance(mv, bool)):
            errors.append(f"{wpath}.move must be true, false, or 'walk'")
        sg = w.get("sight", True)
        if not is_strict_bool(sg):
            errors.append(f"{wpath}.sight must be boolean")
        if "surface" in w and w["surface"] not in declared_surfaces:
            errors.append(f"{wpath}.surface references undeclared surface {w['surface']!r}")
        _validate_feature_gate(w, wpath, declared_features, errors)
        if sg and segment_len_sq(w.get("a"), w.get("b")) > 1e-12:
            sight_walls.append((float(w["a"][0]), float(w["a"][1]), float(w["b"][0]), float(w["b"][1])))

    doors = doc.get("doors", [])
    if not isinstance(doors, list):
        errors.append("doors must be a list")
        doors = []
    seen_door_ids: set[str] = set()
    doors_clean = 0
    for di, d in enumerate(doors):
        dpath = f"doors[{di}]"
        if not isinstance(d, dict):
            errors.append(f"{dpath} must be an object")
            continue
        did = d.get("id")
        if not is_safe_id(did):
            errors.append(f"{dpath}.id {did!r}: invalid or reserved identifier")
        if did in seen_door_ids:
            errors.append(f"{dpath}: duplicate door id {did!r}")
        seen_door_ids.add(did)
        if d.get("state") not in V2_DOOR_STATES:
            errors.append(f"{dpath} ({did}): invalid state {d.get('state')!r}")
        dx, dy = d.get("x"), d.get("y")
        if not (is_strict_int(dx) and is_strict_int(dy) and 0 <= dx < cols and 0 <= dy < rows):
            errors.append(f"{dpath} ({did}): x/y out of bounds")
            continue
        dkind = d.get("kind")
        if dkind not in V2_UPRIGHT_KINDS:
            errors.append(f"{dpath} ({did}): invalid kind {dkind!r}")
        dsurf = d.get("surface", "base")
        if dsurf not in declared_surfaces:
            errors.append(f"{dpath} ({did}): undeclared surface {dsurf!r}")
        if "elevation" in d and not is_strict_num(d["elevation"]):
            errors.append(f"{dpath} ({did}): invalid elevation")
        for bkey in ("blockMove", "blockSight", "cutaway", "twoSided"):
            if bkey in d and not is_strict_bool(d[bkey]):
                errors.append(f"{dpath} ({did}).{bkey} must be boolean")
        if segment_len_sq(d.get("a"), d.get("b")) <= 1e-12:
            errors.append(f"{dpath} ({did}): degenerate segment a->b")
            continue
        dtiles = d.get("tiles", {})
        if not isinstance(dtiles, dict):
            errors.append(f"{dpath} ({did}).tiles must be an object")
        else:
            for sk in ("open", "closed"):
                tn = dtiles.get(sk)
                if tn not in tiles_def:
                    errors.append(f"{dpath} ({did}).tiles.{sk} undefined tile {tn!r}")
                else:
                    referenced_tiles.add(tn)
        _validate_feature_gate(d, dpath, declared_features, errors)
        _validate_material_fields(d, dpath, errors)
        _validate_placement_transforms(d, dpath, errors)

        door_ok = True
        edge = d.get("edge") or (
            "S" if dkind == "wall-s" else "E" if dkind == "wall-e" else "N" if dkind == "wall-n" else "W" if dkind == "wall-w" else None
        )
        dax, day, dbx, dby = float(d["a"][0]), float(d["a"][1]), float(d["b"][0]), float(d["b"][1])
        if edge in ("S", "E", "N", "W"):
            pe = phys_edge_of(dx, dy, edge)
            for st_tile, st_kind, stx, sty, st_feat, _st_inv in edge_sprites.get((dsurf, pe), []):
                if st_feat is None and d.get("feature") is None:
                    errors.append(f"Door '{did}' ({dx},{dy}) {edge} overlapped by '{st_tile}' ({st_kind}) at ({stx},{sty})")
                    door_ok = False
            for st_tile, st_kind, st_feat, _st_inv in cell_sprite_kinds.get((dsurf, dx, dy), []):
                if st_feat is not None or "railing" in st_tile.lower():
                    continue
                if edge == "E" and st_kind in ("wall-n", "corner-n"):
                    errors.append(f"Door '{did}' ({dx},{dy}) E occluded by front wall '{st_tile}' ({st_kind})")
                    door_ok = False
                elif edge == "S" and st_kind in ("wall-w", "corner-n"):
                    errors.append(f"Door '{did}' ({dx},{dy}) S occluded by front wall '{st_tile}' ({st_kind})")
                    door_ok = False
            side_a, side_b = (
                ((dx, dy - 1), (dx, dy)) if edge == "S" else
                ((dx - 1, dy), (dx, dy)) if edge == "E" else
                ((dx, dy), (dx, dy + 1)) if edge == "N" else
                ((dx, dy), (dx + 1, dy))
            )
            is_h, is_v = abs(day - dby) < 1e-4, abs(dax - dbx) < 1e-4
            for w in walls:
                if w.get("feature") is not None:
                    continue
                wsurf = w.get("surface")
                w_mv, w_sg = w.get("move", True), bool(w.get("sight", True))
                if w_mv is False and not w_sg:
                    continue
                if wsurf is not None and wsurf != dsurf and not w_sg:
                    continue
                wax, way, wbx, wby = float(w["a"][0]), float(w["a"][1]), float(w["b"][0]), float(w["b"][1])
                if is_h and abs(way - wby) < 1e-4 and abs(way - day) < 1e-4:
                    if min(max(dax, dbx), max(wax, wbx)) - max(min(dax, dbx), min(wax, wbx)) > 1e-4:
                        errors.append(f"Door '{did}' open span overlapped by wall ({wax},{way})->({wbx},{wby})")
                        door_ok = False
                elif is_v and abs(wax - wbx) < 1e-4 and abs(wax - dax) < 1e-4:
                    if min(max(day, dby), max(way, wby)) - max(min(day, dby), min(way, wby)) > 1e-4:
                        errors.append(f"Door '{did}' open span overlapped by wall ({wax},{way})->({wbx},{wby})")
                        door_ok = False
                elif segments_intersect_strict(dax, day, dbx, dby, wax, way, wbx, wby):
                    errors.append(f"Door '{did}' open span crossed by wall ({wax},{way})->({wbx},{wby})")
                    door_ok = False
                if (wsurf is None or wsurf == dsurf) and w_mv is not False:
                    if segment_crosses_wall(float(side_a[0]), float(side_a[1]), float(side_b[0]), float(side_b[1]), wax, way, wbx, wby):
                        errors.append(f"Door '{did}' threshold {side_a}->{side_b} blocked by move wall")
                        door_ok = False
            if not segment_crosses_wall(float(side_a[0]), float(side_a[1]), float(side_b[0]), float(side_b[1]), dax, day, dbx, dby):
                errors.append(f"Door '{did}' closed segment fails to block threshold {side_a}->{side_b}")
                door_ok = False
        if door_ok:
            doors_clean += 1

    lights = doc.get("lights", [])
    if not isinstance(lights, list):
        errors.append("lights must be a list")
        lights = []
    min_light_clearance = 999.0
    for li, l in enumerate(lights):
        lpath = f"lights[{li}]"
        if not isinstance(l, dict):
            errors.append(f"{lpath} must be an object")
            continue
        lx, ly = l.get("x"), l.get("y")
        if not (is_strict_num(lx) and is_strict_num(ly)):
            errors.append(f"{lpath}: invalid x/y")
            continue
        col = l.get("color")
        if not (isinstance(col, list) and len(col) == 3 and all(is_strict_num(c) and float(c) >= 0.0 for c in col)):
            errors.append(f"{lpath}.color must be 3 non-negative finite linear RGB floats")
        rad = l.get("radius")
        if not is_strict_num(rad) or float(rad) <= 0.0:
            errors.append(f"{lpath}.radius must be > 0")
        if "haloRadius" in l and (not is_strict_num(l["haloRadius"]) or float(l["haloRadius"]) <= 0.0):
            errors.append(f"{lpath}.haloRadius must be > 0")
        for bk in ("flicker", "halo"):
            if bk in l and not is_strict_bool(l[bk]):
                errors.append(f"{lpath}.{bk} must be boolean")
        if "shape" in l and l["shape"] != "point":
            errors.append(f"{lpath}.shape must be 'point' (or omitted); {l['shape']!r} rejected by v2 parser")
        if "surface" in l and l["surface"] not in declared_surfaces:
            errors.append(f"{lpath}.surface references undeclared surface")
        if "elevation" in l and not is_strict_num(l["elevation"]):
            errors.append(f"{lpath}.elevation must be finite number")
        _validate_feature_gate(l, lpath, declared_features, errors)
        if sight_walls:
            md = min(point_segment_dist(float(lx), float(ly), ax, ay, bx, by) for ax, ay, bx, by in sight_walls)
            min_light_clearance = min(min_light_clearance, md)
            if md < 0.30:
                errors.append(f"{lpath} at ({lx},{ly}) is only {md:.3f} cells from sight wall (< 0.30)")

    cell_overrides = doc.get("cellOverrides", [])
    if not isinstance(cell_overrides, list):
        errors.append("cellOverrides must be a list")
        cell_overrides = []
    for oi, ov in enumerate(cell_overrides):
        opath = f"cellOverrides[{oi}]"
        if not isinstance(ov, dict):
            errors.append(f"{opath} must be an object")
            continue
        ox, oy = ov.get("x"), ov.get("y")
        if not (is_strict_int(ox) and is_strict_int(oy) and 0 <= ox < cols and 0 <= oy < rows):
            errors.append(f"{opath}: x/y out of bounds")
        osurf = ov.get("surface", "base")
        if osurf not in declared_surfaces:
            errors.append(f"{opath}.surface undeclared")
        if ov.get("terrain") not in (V2_BASE_TERRAINS if osurf == "base" else V2_DECK_TERRAINS):
            errors.append(f"{opath}.terrain invalid for surface '{osurf}'")
        _validate_feature_gate(ov, opath, declared_features, errors)

    links = doc.get("links", [])
    if not isinstance(links, list):
        errors.append("links must be a list")
        links = []
    for ki, lk in enumerate(links):
        kpath = f"links[{ki}]"
        if not isinstance(lk, dict):
            errors.append(f"{kpath} must be an object")
            continue
        _validate_feature_gate(lk, kpath, declared_features, errors)
        pts = []
        for end_k in ("from", "to"):
            ep = lk.get(end_k)
            if not (isinstance(ep, list) and len(ep) in (2, 3) and is_strict_int(ep[0]) and is_strict_int(ep[1])):
                errors.append(f"{kpath}.{end_k} must be [x, y] or [x, y, surface]")
                break
            ex, ey = ep[0], ep[1]
            es = ep[2] if len(ep) == 3 else "base"
            if not (0 <= ex < cols and 0 <= ey < rows):
                errors.append(f"{kpath}.{end_k} out of bounds")
            if es not in declared_surfaces:
                errors.append(f"{kpath}.{end_k} surface {es!r} undeclared")
            pts.append((ex, ey, es))
        if len(pts) == 2:
            (fx, fy, fs), (tx, ty, ts) = pts
            if (fx, fy, fs) == (tx, ty, ts):
                errors.append(f"{kpath}: identical endpoints")
            if abs(fx - tx) + abs(fy - ty) > 1:
                errors.append(f"{kpath}: |dx|+|dy| must be <= 1")

    # Optional data-driven multi-band BFS route & swim-under verification (from plan.qaRoutes)
    route_stats: dict[str, Any] = {}
    if qa_routes and isinstance(qa_routes, dict):
        def build_surface_state(fstate: dict[str, bool]) -> dict[tuple[str, int, int], tuple[str, float]]:
            sup: dict[tuple[str, int, int], tuple[str, float]] = {}
            for y in range(min(rows, len(cells))):
                for x in range(min(cols, len(cells[y]))):
                    ch = cells[y][x]
                    if ch != ".":
                        sup[("base", x, y)] = (ch, 0.0)
            for (cx, cy), entries in cell_supports.items():
                base_e: float | None = None
                for bidx, elev, lf, li_, tf, ti_, terr, _sp in entries:
                    if not _gate_active(lf, li_, tf, ti_, fstate):
                        continue
                    sname = band_order[bidx - 1]
                    if bidx == 1:
                        if ("base", cx, cy) in sup and (base_e is None or elev >= base_e):
                            base_e = elev
                            sup[("base", cx, cy)] = (sup[("base", cx, cy)][0], elev)
                    else:
                        sup[(sname, cx, cy)] = (terr, elev)
            for ov in cell_overrides:
                if not isinstance(ov, dict) or not _gate_active(None, False, ov.get("feature"), bool(ov.get("invertFeature", False)), fstate):
                    continue
                ox, oy, osurf, oterr = ov.get("x"), ov.get("y"), ov.get("surface", "base"), ov.get("terrain")
                if not (is_strict_int(ox) and is_strict_int(oy)):
                    continue
                if osurf == "base":
                    if oterr == ".":
                        sup.pop(("base", ox, oy), None)
                    else:
                        sup[("base", ox, oy)] = (oterr, sup[("base", ox, oy)][1] if ("base", ox, oy) in sup else 0.0)
                elif (osurf, ox, oy) in sup:
                    sup[(osurf, ox, oy)] = (oterr, sup[(osurf, ox, oy)][1])
            return sup

        def bfs_multiband(
            start: tuple[str, int, int],
            fstate: dict[str, bool],
            allow_water: bool = True,
            closed_doors: set[str] | None = None,
            max_y: int | None = None,
        ) -> dict[tuple[str, int, int], int]:
            sup = build_surface_state(fstate)
            if start not in sup:
                return {}
            st_terr = sup[start][0]
            if st_terr not in ("#", "~") or (not allow_water and st_terr != "#"):
                return {}
            active_walls: list[tuple[str | None, float, float, float, float]] = []
            for w in walls:
                if isinstance(w, dict) and w.get("move", True) is not False and _gate_active(None, False, w.get("feature"), bool(w.get("invertFeature", False)), fstate) and segment_len_sq(w.get("a"), w.get("b")) > 1e-12:
                    active_walls.append((w.get("surface"), float(w["a"][0]), float(w["a"][1]), float(w["b"][0]), float(w["b"][1])))
            if closed_doors:
                for d in doors:
                    if d.get("id") in closed_doors and _gate_active(None, False, d.get("feature"), bool(d.get("invertFeature", False)), fstate):
                        active_walls.append((d.get("surface", "base"), float(d["a"][0]), float(d["a"][1]), float(d["b"][0]), float(d["b"][1])))

            def wall_blocks(band: str, x1: int, y1: int, x2: int, y2: int) -> bool:
                if x1 == x2 and y1 == y2:
                    return False
                return any((ws is None or ws == band) and segment_crosses_wall(float(x1), float(y1), float(x2), float(y2), ax, ay, bx, by) for ws, ax, ay, bx, by in active_walls)

            link_adj: dict[tuple[str, int, int], list[tuple[str, int, int]]] = collections.defaultdict(list)
            for lk in links:
                if isinstance(lk, dict) and _gate_active(None, False, lk.get("feature"), bool(lk.get("invertFeature", False)), fstate):
                    ep1, ep2 = lk.get("from"), lk.get("to")
                    if isinstance(ep1, list) and isinstance(ep2, list) and len(ep1) >= 2 and len(ep2) >= 2:
                        n1 = (ep1[2] if len(ep1) == 3 else "base", ep1[0], ep1[1])
                        n2 = (ep2[2] if len(ep2) == 3 else "base", ep2[0], ep2[1])
                        link_adj[n1].append(n2)
                        link_adj[n2].append(n1)

            def landable(node: tuple[str, int, int]) -> bool:
                if node not in sup or (max_y is not None and node[2] >= max_y):
                    return False
                t = sup[node][0]
                return t == "#" or (allow_water and t == "~")

            dist: dict[tuple[str, int, int], int] = {start: 0}
            q = collections.deque([start])
            while q:
                cur = q.popleft()
                csurf, cx, cy = cur
                celev = sup[cur][1]
                for ddx, ddy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = cx + ddx, cy + ddy
                    if not (0 <= nx < cols and 0 <= ny < rows):
                        continue
                    same_dst = (csurf, nx, ny)
                    if landable(same_dst) and same_dst not in dist and abs(sup[same_dst][1] - celev) <= max_step + 1e-6 and not wall_blocks(csurf, cx, cy, nx, ny):
                        dist[same_dst] = dist[cur] + 1
                        q.append(same_dst)
                    for bname in band_order:
                        if bname == csurf:
                            continue
                        dst = (bname, nx, ny)
                        if dst in dist or not landable(dst):
                            continue
                        if landable((csurf, nx, ny)) and landable((bname, cx, cy)):
                            continue
                        if abs(sup[dst][1] - celev) <= max_step + 1e-6 and not wall_blocks(csurf, cx, cy, nx, ny) and not wall_blocks(bname, cx, cy, nx, ny):
                            dist[dst] = dist[cur] + 1
                            q.append(dst)
                for dst in link_adj.get(cur, ()):
                    if dst not in dist and landable(dst):
                        dsurf, nx, ny = dst
                        if not wall_blocks(csurf, cx, cy, nx, ny) and not wall_blocks(dsurf, cx, cy, nx, ny):
                            dist[dst] = dist[cur] + 1
                            q.append(dst)
            return dist

        sup0 = build_surface_state(default_feature_state)

        def pick_node(pt: list[Any]) -> tuple[str, int, int]:
            if len(pt) == 3:
                return (str(pt[2]), int(pt[0]), int(pt[1]))
            x, y = int(pt[0]), int(pt[1])
            for bname in reversed(band_order):
                if (bname, x, y) in sup0 and sup0[(bname, x, y)][0] == "#":
                    return (bname, x, y)
            return ("base", x, y)

        anchors = {k: pick_node(v) for k, v in qa_routes.get("anchors", {}).items()}
        dry_routes = qa_routes.get("dryRoutes", [])
        passed_dry = 0
        for rdef in dry_routes:
            sk, dk = rdef["from"], rdef["to"]
            cdoors = set(rdef.get("closedDoors", [])) or None
            my = rdef.get("maxY")
            dm = bfs_multiband(anchors[sk], default_feature_state, allow_water=False, closed_doors=cdoors, max_y=my)
            if anchors[dk] not in dm:
                errors.append(f"Dry BFS FAILED for '{rdef.get('label', f'{sk}->{dk}')}'")
            else:
                passed_dry += 1
        if dry_routes:
            route_stats["keyedDryRoutesPassed"] = passed_dry
            route_stats["keyedDryRoutesTotal"] = len(dry_routes)

        for fr in qa_routes.get("featureRoutes", []):
            fid = fr["feature"]
            if fid in declared_features:
                f_on = dict(default_feature_state)
                f_on[fid] = True
                dm_on = bfs_multiband(anchors[fr["from"]], f_on, allow_water=False)
                if anchors[fr["to"]] not in dm_on:
                    errors.append(f"Feature '{fid}' ON failed to connect {fr['from']} -> {fr['to']}")
                else:
                    route_stats[f"feature_{fid}_dist"] = dm_on[anchors[fr["to"]]]

        swim = qa_routes.get("swimUnder")
        if swim:
            lake_start = ("base", int(swim["start"][0]), int(swim["start"][1]))
            base_water_dist: dict[tuple[str, int, int], int] = {}
            if lake_start in sup0 and sup0[lake_start][0] == "~":
                base_walls = [
                    (float(w["a"][0]), float(w["a"][1]), float(w["b"][0]), float(w["b"][1]))
                    for w in walls
                    if isinstance(w, dict) and w.get("move", True) is not False and w.get("surface") in (None, "base")
                    and _gate_active(None, False, w.get("feature"), bool(w.get("invertFeature", False)), default_feature_state)
                    and segment_len_sq(w.get("a"), w.get("b")) > 1e-12
                ]
                base_water_dist[lake_start] = 0
                lq = collections.deque([lake_start])
                while lq:
                    _, cx, cy = lq.popleft()
                    for ddx, ddy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = cx + ddx, cy + ddy
                        nnode = ("base", nx, ny)
                        if nnode in base_water_dist or nnode not in sup0 or sup0[nnode][0] != "~":
                            continue
                        if any(segment_crosses_wall(float(cx), float(cy), float(nx), float(ny), *bw) for bw in base_walls):
                            continue
                        base_water_dist[nnode] = base_water_dist[("base", cx, cy)] + 1
                        lq.append(nnode)
            targets = swim.get("targets", {})
            lp = 0
            for lname, lpt in targets.items():
                lnode = ("base", int(lpt[0]), int(lpt[1]))
                if lnode not in base_water_dist:
                    errors.append(f"Swim-under BFS FAILED to reach '{lname}' at {lnode}")
                else:
                    lp += 1
            route_stats["swimUnderTargetsPassed"] = lp
            route_stats["swimUnderTargetsTotal"] = len(targets)
            route_stats["swimUnderConnectedWaterCells"] = len(base_water_dist)

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "stats": {
            "zipBytes": os.path.getsize(zip_path) if zip_path and os.path.exists(zip_path) else 0,
            "version": doc.get("version"),
            "projection": [tw, th],
            "bands": band_order,
            "definedTiles": len(tiles_def),
            "referencedTiles": len(referenced_tiles),
            "uniqueAtlasSlots": len(unique_slots),
            "sheetImages": sorted(img_dims.keys()),
            "estimatedV2Atlas": {"w": atlas_w, "h": atlas_h, "q": atlas_q, "mipLevels": atlas_mips},
            "stackingCellsVerified": stacking_cells_checked,
            "wallsTotal": len(walls),
            "sightWalls": len(sight_walls),
            "doors": len(doors),
            "doorsVerifiedClean": doors_clean,
            "features": len(declared_features),
            "cellOverrides": len(cell_overrides),
            "links": len(links),
            "lights": len(lights),
            "v2SamplesPerLightMedium": max(4, min(16, 480 // max(1, len(lights)))),
            "v2SamplesPerLightHigh": max(4, min(16, 640 // max(1, len(lights)))),
            "minLightClearanceCells": round(min_light_clearance, 3) if min_light_clearance < 999 else None,
            **route_stats,
        },
    }


# ---------------------------------------------------------------------------
# Offline Multi-Band, Elevation & Premultiplied-Additive Compositor
# ---------------------------------------------------------------------------

def _composite_additive(dst: Image.Image, src: Image.Image, dest_xy: tuple[int, int]) -> None:
    dx, dy = dest_xy
    dw, dh = dst.size
    sw, sh = src.size
    x0, y0 = max(0, dx), max(0, dy)
    x1, y1 = min(dw, dx + sw), min(dh, dy + sh)
    if x1 <= x0 or y1 <= y0:
        return
    dpx, spx = dst.load(), src.load()
    for y in range(y0, y1):
        sy = y - dy
        for x in range(x0, x1):
            sr, sg, sb, sa = spx[x - dx, sy]
            if sa == 0:
                continue
            af = sa / 255.0
            dr, dg, db, da = dpx[x, y]
            dpx[x, y] = (min(255, int(dr + sr * af)), min(255, int(dg + sg * af)), min(255, int(db + sb * af)), da)


def _apply_material(im: Image.Image, alpha: float, tint: list[float] | None) -> Image.Image:
    if alpha >= 0.999 and (tint is None or all(abs(c - 1.0) < 1e-3 for c in tint)):
        return im
    tr, tg, tb = (tint[0], tint[1], tint[2]) if tint else (1.0, 1.0, 1.0)
    raw = bytearray(im.tobytes())
    for i in range(0, len(raw), 4):
        a = raw[i + 3]
        if a == 0:
            continue
        raw[i] = min(255, int(round(raw[i] * tr)))
        raw[i + 1] = min(255, int(round(raw[i + 1] * tg)))
        raw[i + 2] = min(255, int(round(raw[i + 2] * tb)))
        raw[i + 3] = min(255, int(round(a * alpha)))
    return Image.frombytes("RGBA", im.size, bytes(raw))


def render_iso_region_v2(
    doc: dict[str, Any],
    sheet_images: dict[str, Image.Image],
    x_range: tuple[int, int],
    y_range: tuple[int, int],
    out_scale: float = 1.0,
    feature_overrides: dict[str, bool] | None = None,
    door_overrides: dict[str, str] | None = None,
    max_band: str | None = None,
    draw_light_halos: bool = True,
) -> Image.Image:
    x0, x1 = x_range
    y0, y1 = y_range
    fstate = {k: bool(v.get("active", True)) for k, v in doc.get("features", {}).items()}
    if feature_overrides:
        fstate.update(feature_overrides)

    band_order: list[str] = ["base"]
    for layer in doc.get("layers", []):
        if layer.get("kind") == "ground" and layer.get("passUnder"):
            s = layer.get("surface", "deck")
            if s not in band_order:
                band_order.append(s)
    if max_band is not None and max_band in band_order:
        band_order = band_order[: band_order.index(max_band) + 1]

    tile_cache: dict[tuple[str, bool], tuple[Image.Image, float, float]] = {}

    def get_tile_sprite(tname: str, place_flip: bool) -> tuple[Image.Image, float, float]:
        key = (tname, place_flip)
        if key in tile_cache:
            return tile_cache[key]
        tdef = doc["tiles"][tname]
        sh_im = sheet_images[tdef["image"]]
        rect = tdef.get("rect")
        sub = sh_im.crop((rect[0], rect[1], rect[0] + rect[2], rect[1] + rect[3])) if rect else sh_im
        if bool(tdef.get("flipX", False)) ^ place_flip:
            sub = sub.transpose(Image.FLIP_LEFT_RIGHT)
        ax, ay = float(tdef["anchor"][0]), float(tdef["anchor"][1])
        if place_flip:
            ax = sub.width - ax
        tile_cache[key] = (sub, ax, ay)
        return sub, ax, ay

    tile_w = float(doc.get("projection", {}).get("tileWidth", TILE_W))
    tile_h = float(doc.get("projection", {}).get("tileHeight", TILE_H))
    half_w, half_h = tile_w * 0.5, tile_h * 0.5
    proj_scale = half_w / 64.0

    corners = [(x0, y0), (x1, y0), (x0, y1), (x1, y1)]
    sxs = [(cx - cy) * half_w for cx, cy in corners]
    sys_ = [(cx + cy) * half_h for cx, cy in corners]
    min_sx, max_sx = min(sxs) - 180 * proj_scale, max(sxs) + 180 * proj_scale
    min_sy, max_sy = min(sys_) - 220 * proj_scale, max(sys_) + 260 * proj_scale
    cw, ch = int(round(max_sx - min_sx)), int(round(max_sy - min_sy))
    canvas = Image.new("RGBA", (cw, ch), (8, 10, 12, 255))

    def draw_sprite(tname: str, gx: float, gy: float, elev: float, place_flip: bool, blend: str, alpha: float, tint: list[float] | None) -> None:
        if alpha <= 1e-4:
            return
        im, ax, ay = get_tile_sprite(tname, place_flip)
        im = _apply_material(im, alpha, tint)
        sx = (gx - gy) * half_w - min_sx
        sy = (gx + gy) * half_h - elev * tile_h - min_sy
        left, top = int(round(sx - ax)), int(round(sy - ay))
        if left + im.width <= 0 or top + im.height <= 0 or left >= cw or top >= ch:
            return
        if blend == "additive":
            _composite_additive(canvas, im, (left, top))
        else:
            sx0, sy0 = max(0, -left), max(0, -top)
            sx1, sy1 = min(im.width, cw - left), min(im.height, ch - top)
            if sx1 <= sx0 or sy1 <= sy0:
                return
            sub = im if (sx0 == 0 and sy0 == 0 and sx1 == im.width and sy1 == im.height) else im.crop((sx0, sy0, sx1, sy1))
            canvas.alpha_composite(sub, (left + sx0, top + sy0))

    for bname in band_order:
        for layer in doc.get("layers", []):
            if layer.get("kind") != "ground":
                continue
            lsurf = layer.get("surface", "deck" if layer.get("passUnder") else "base")
            if lsurf != bname:
                continue
            lf, li_ = layer.get("feature"), bool(layer.get("invertFeature", False))
            lelev, lblend, lalpha, ltint = float(layer.get("elevation", 0.0)), layer.get("blend", "normal"), float(layer.get("alpha", 1.0)), layer.get("tint")
            for t in layer.get("tiles", []):
                if not _gate_active(lf, li_, t.get("feature"), bool(t.get("invertFeature", False)), fstate):
                    continue
                tx, ty = int(t["x"]), int(t["y"])
                if not (x0 - 2 <= tx <= x1 + 2 and y0 - 2 <= ty <= y1 + 2):
                    continue
                off = t.get("offset", [0.0, 0.0])
                draw_sprite(t["tile"], tx + float(off[0]), ty + float(off[1]), float(t.get("elevation", lelev)), bool(t.get("flipX", False)), t.get("blend", lblend), float(t.get("alpha", lalpha)), t.get("tint", ltint))

        uprights: list[tuple[float, int, str, float, float, float, bool, str, float, list[float] | None]] = []
        seq = 0
        for layer in doc.get("layers", []):
            if layer.get("kind") != "upright":
                continue
            lsurf = layer.get("surface", "base")
            lf, li_ = layer.get("feature"), bool(layer.get("invertFeature", False))
            lelev, lblend, lalpha, ltint = float(layer.get("elevation", 0.0)), layer.get("blend", "normal"), float(layer.get("alpha", 1.0)), layer.get("tint")
            for t in layer.get("tiles", []):
                if t.get("surface", lsurf) != bname or not _gate_active(lf, li_, t.get("feature"), bool(t.get("invertFeature", False)), fstate):
                    continue
                tx, ty = int(t["x"]), int(t["y"])
                if not (x0 - 2 <= tx <= x1 + 2 and y0 - 2 <= ty <= y1 + 2):
                    continue
                off = t.get("offset", [0.0, 0.0])
                ox, oy = float(off[0]), float(off[1])
                if "depth" in t:
                    dep = float(t["depth"])
                elif "footprint" in t:
                    fw, fh = t["footprint"]
                    dep = (tx + (fw - 1) * 0.5) + (ty + (fh - 1) * 0.5) + ox + oy
                else:
                    dep = tx + ty + ox + oy
                uprights.append((dep, seq, t["tile"], tx + ox, ty + oy, float(t.get("elevation", lelev)), bool(t.get("flipX", False)), t.get("blend", lblend), float(t.get("alpha", lalpha)), t.get("tint", ltint)))
                seq += 1

        for d in doc.get("doors", []):
            if d.get("surface", "base") != bname or not _gate_active(None, False, d.get("feature"), bool(d.get("invertFeature", False)), fstate):
                continue
            tx, ty = int(d["x"]), int(d["y"])
            if not (x0 - 2 <= tx <= x1 + 2 and y0 - 2 <= ty <= y1 + 2):
                continue
            st = (door_overrides or {}).get(d["id"], d["state"])
            tn = d["tiles"]["open"] if st == "open" else d["tiles"]["closed"]
            off = d.get("offset", [0.0, 0.0])
            ox, oy = float(off[0]), float(off[1])
            uprights.append((float(d.get("depth", tx + ty + ox + oy)), seq, tn, tx + ox, ty + oy, float(d.get("elevation", 0.0)), bool(d.get("flipX", False)), d.get("blend", "normal"), float(d.get("alpha", 1.0)), d.get("tint")))
            seq += 1

        uprights.sort(key=lambda item: (item[0], item[1]))
        for _dep, _seq, tn, gx, gy, elev, pflip, blend, alpha, tint in uprights:
            draw_sprite(tn, gx, gy, elev, pflip, blend, alpha, tint)

        if draw_light_halos:
            halo_layer = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
            hd = ImageDraw.Draw(halo_layer, "RGBA")
            for l in doc.get("lights", []):
                if l.get("surface", "base") != bname or l.get("halo", True) is False or not _gate_active(None, False, l.get("feature"), bool(l.get("invertFeature", False)), fstate):
                    continue
                lx, ly = float(l["x"]), float(l["y"])
                if not (x0 - 2 <= lx <= x1 + 2 and y0 - 2 <= ly <= y1 + 2):
                    continue
                lelev = float(l.get("elevation", 0.0))
                hscale = float(l.get("haloRadius", 1.0)) * proj_scale
                sx = (lx - ly) * half_w - min_sx
                sy = (lx + ly) * half_h - lelev * tile_h - float(l.get("height", 36 * proj_scale)) - min_sy
                sr = int(round(min(1.0, float(l["color"][0])) ** (1.0 / 2.2) * 255))
                sg = int(round(min(1.0, float(l["color"][1])) ** (1.0 / 2.2) * 255))
                sb = int(round(min(1.0, float(l["color"][2])) ** (1.0 / 2.2) * 255))
                for rad, a in ((52, 20), (30, 36), (14, 68), (5, 190)):
                    r2 = max(2, int(round(rad * hscale)))
                    hd.ellipse((sx - r2, sy - r2, sx + r2, sy + r2), fill=(sr, sg, sb, a))
            canvas.alpha_composite(halo_layer)

    if out_scale != 1.0:
        canvas = canvas.resize((max(1, int(round(cw * out_scale))), max(1, int(round(ch * out_scale)))), Image.LANCZOS)
    return canvas


def compose_labeled_qc(tiles_def: dict[str, dict[str, Any]], sheet_images: dict[str, Image.Image], out_path: str, title: str, scale_factor: int = 2) -> None:
    tids = list(tiles_def.keys())
    cols = 8
    rows = math.ceil(len(tids) / cols)
    cell_w, cell_h, hdr = 224, 212, 44
    qc = Image.new("RGBA", (cols * cell_w + 16, rows * cell_h + hdr + 16), (18, 22, 26, 255))
    draw = ImageDraw.Draw(qc, "RGBA")
    fh, fl, fs = load_font(16, bold=True), load_font(11, bold=True), load_font(10)
    proj_lbl = f"{TILE_W * scale_factor}x{TILE_H * scale_factor} ({scale_factor}x)"
    draw.text((16, 12), f"{title} [{proj_lbl}] - {len(tids)} runtime tiles, {len(sheet_images)} PNG sheets", fill=(235, 240, 245, 255), font=fh)
    disp_scale = 1.0 / scale_factor
    for idx, tid in enumerate(tids):
        tdef = tiles_def[tid]
        sh = sheet_images[tdef["image"]]
        rect = tdef.get("rect")
        im_native = sh.crop((rect[0], rect[1], rect[0] + rect[2], rect[1] + rect[3])) if rect else sh
        is_flip = bool(tdef.get("flipX", False))
        if is_flip:
            im_native = im_native.transpose(Image.FLIP_LEFT_RIGHT)
        ax_nat, ay_nat = float(tdef["anchor"][0]), float(tdef["anchor"][1])
        if disp_scale != 1.0:
            im = im_native.resize((max(1, int(round(im_native.width * disp_scale))), max(1, int(round(im_native.height * disp_scale)))), Image.LANCZOS)
            ax, ay = ax_nat * disp_scale, ay_nat * disp_scale
        else:
            im, ax, ay = im_native, ax_nat, ay_nat
        c, r = idx % cols, idx // cols
        bx0, by0 = 8 + c * cell_w + 6, hdr + r * cell_h + 6
        bx1, by1 = 8 + (c + 1) * cell_w - 6, hdr + (r + 1) * cell_h - 40
        draw.rectangle((bx0, by0, bx1, by1), fill=(32, 37, 44, 255))
        gx, gy = (bx0 + bx1) // 2, by1 - 46
        draw.line([(gx, gy - 32), (gx + 64, gy), (gx, gy + 32), (gx - 64, gy), (gx, gy - 32)], fill=(0, 200, 240, 95), width=1)
        tmp = Image.new("RGBA", qc.size, (0, 0, 0, 0))
        tmp.paste(im, (int(round(gx - ax)), int(round(gy - ay))))
        qc.alpha_composite(tmp.crop((bx0, by0, bx1, by1)), (bx0, by0))
        draw.line([(gx - 6, gy), (gx + 6, gy)], fill=(255, 70, 210, 230), width=1)
        draw.line([(gx, gy - 6), (gx, gy + 6)], fill=(255, 70, 210, 230), width=1)
        draw.rectangle((bx0, by0, bx1, by1), outline=(95, 210, 145, 210) if is_flip else (75, 165, 220, 200), width=1)
        draw.text((bx0 + 2, by1 + 4), tid if len(tid) <= 29 else tid[:28] + "...", fill=(235, 242, 248, 255), font=fl)
        draw.text((bx0 + 2, by1 + 19), f"{im_native.width}x{im_native.height} anc=({ax_nat:.0f},{ay_nat:.0f}){' [flipX]' if is_flip else ''}", fill=(165, 180, 195, 255), font=fs)
    qc.save(out_path, "PNG", optimize=True)


def _compose_side_by_side(title: str, panels: list[tuple[str, Image.Image]], out_path: str) -> None:
    hdr, sub_hdr, pad = 34, 22, 8
    fh, fs = load_font(15, bold=True), load_font(12, bold=True)
    total_w = sum(im.width for _, im in panels) + pad * (len(panels) + 1)
    max_h = max(im.height for _, im in panels)
    out = Image.new("RGBA", (total_w, hdr + sub_hdr + max_h + pad), (18, 22, 26, 255))
    draw = ImageDraw.Draw(out, "RGBA")
    draw.text((12, 8), title, fill=(235, 240, 245, 255), font=fh)
    x = pad
    for label, im in panels:
        draw.text((x + 4, hdr + 2), label, fill=(145, 215, 245, 255), font=fs)
        out.paste(im, (x, hdr + sub_hdr))
        draw.rectangle((x - 1, hdr + sub_hdr - 1, x + im.width, hdr + sub_hdr + im.height), outline=(70, 95, 120, 220))
        x += im.width + pad
    out.save(out_path, "PNG", optimize=True)


def package_v2_zip(map_doc: dict[str, Any], sheets_png: dict[str, Image.Image], zip_path: str) -> None:
    stamp = (2026, 1, 1, 0, 0, 0)
    with zipfile.ZipFile(zip_path, "w", allowZip64=False) as z:
        zi = zipfile.ZipInfo("map.json", stamp)
        zi.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(zi, json.dumps(map_doc, separators=(",", ":"), sort_keys=True), compresslevel=9)
        for spath in sorted(sheets_png.keys()):
            buf = io.BytesIO()
            sheets_png[spath].save(buf, "PNG", optimize=True)
            zi = zipfile.ZipInfo(spath, stamp)
            zi.compress_type = zipfile.ZIP_STORED
            z.writestr(zi, buf.getvalue())


def compile_map_doc(
    gp: dict[str, Any],
    tiles_json_dict: dict[str, dict[str, Any]],
    floor_trims: dict[tuple[str, int, int], str] | None,
    scale_factor: int,
) -> dict[str, Any]:
    layers_out = json.loads(json.dumps(gp.get("layers", [])))
    if floor_trims:
        for layer in layers_out:
            if layer.get("kind") != "ground" or layer.get("floor", True) is False:
                continue
            lsurf = layer.get("surface", "deck" if layer.get("passUnder") else "base")
            for t in layer.get("tiles", []):
                mode = floor_trims.get((lsurf, int(t["x"]), int(t["y"])))
                if mode:
                    cand = f"{t['tile']}_{mode}"
                    if cand in tiles_json_dict:
                        t["tile"] = cand

    lights_out = json.loads(json.dumps(gp.get("lights", [])))
    if scale_factor != 1:
        for l in lights_out:
            if "height" in l:
                l["height"] = round(float(l["height"]) * scale_factor, 2)

    base_tw = int(gp.get("projection", {}).get("tileWidth", TILE_W))
    base_th = int(gp.get("projection", {}).get("tileHeight", TILE_H))
    return {
        "format": "foundry-isomap",
        "version": 2,
        "name": gp.get("name", "Isometric Map (v2)"),
        "description": gp.get("description", ""),
        "credits": gp.get("credits", ""),
        "maxStep": float(gp.get("maxStep", 0.5)),
        "projection": {"tileWidth": base_tw * scale_factor, "tileHeight": base_th * scale_factor},
        "grid": {"cols": int(gp["grid"]["cols"]), "rows": int(gp["grid"]["rows"])},
        "cells": gp["cells"],
        "features": gp.get("features", {}),
        "cellOverrides": gp.get("cellOverrides", []),
        "links": gp.get("links", []),
        "layers": layers_out,
        "walls": gp.get("walls", []),
        "doors": gp.get("doors", []),
        "lights": lights_out,
        "tiles": tiles_json_dict,
    }


def find_raw_tile(raw_dirs: list[str], subdir: str, base_id: str) -> str | None:
    for rd in raw_dirs:
        for cand in (os.path.join(rd, subdir, f"{base_id}.png"), os.path.join(rd, f"{base_id}.png")):
            if os.path.exists(cand):
                return cand
    return None


def main() -> None:
    ap = argparse.ArgumentParser(description="Compile, pack, strictly validate, and preview a foundry-isomap v2 bundle.")
    ap.add_argument("--plan", default=None, help="Path to grid-plan.json blueprint.")
    ap.add_argument("--manifest", default=None, help="Path to tile-manifest.json.")
    ap.add_argument("--raw-dir", action="append", default=[], help="Directory containing raw_tiles/{terrain,props}/<id>.png (repeatable for fallback search order).")
    ap.add_argument("--out-dir", default=None, help="Output build directory.")
    ap.add_argument("--name", default=None, help="Output bundle slug (writes <out-dir>/<name>.zip; default derived from plan).")
    ap.add_argument("--scale", type=int, choices=(1, 2), default=2, help="Projection scale: 2 = native 2x HiDPI 256x128 (default), 1 = 128x64.")
    ap.add_argument("--overrides", default=None, help="Optional JSON file mapping base tile_id -> {dx, dy, scale, exactDiamondFit}.")
    ap.add_argument("--placeholder", action="store_true", help="Synthesize procedural placeholders for all base tiles.")
    ap.add_argument("--partial-fallback", action="store_true", help="Use real raw tiles where present and placeholders for missing ones.")
    ap.add_argument("--preview", action="store_true", help="Render offline multi-band preview PNGs & labeled tilesheet QC.")
    ap.add_argument("--validate-only", default=None, help="Validate an existing v2 map.json or .zip bundle and exit.")
    args = ap.parse_args()

    if args.validate_only:
        target = os.path.abspath(args.validate_only)
        qa_routes = None
        if args.plan and os.path.exists(args.plan):
            with open(args.plan, "r", encoding="utf-8") as f:
                qa_routes = json.load(f).get("qaRoutes")
        if target.endswith(".zip"):
            with zipfile.ZipFile(target, "r") as z:
                doc = json.loads(z.read("map.json").decode("utf-8"))
            report = validate_v2_bundle(doc, zip_path=target, qa_routes=qa_routes)
        else:
            with open(target, "r", encoding="utf-8") as f:
                doc = json.load(f)
            report = validate_v2_bundle(doc, zip_path=None, qa_routes=qa_routes)
        print(json.dumps(report, indent=2))
        sys.exit(0 if report["ok"] else 1)

    if not (args.plan and args.manifest and args.out_dir):
        ap.error("--plan, --manifest, and --out-dir are required unless --validate-only is used.")

    with open(args.plan, "r", encoding="utf-8") as f:
        gp = json.load(f)
    with open(args.manifest, "r", encoding="utf-8") as f:
        tm = json.load(f)

    out_dir = os.path.abspath(args.out_dir)
    sheets_dir = os.path.join(out_dir, "sheets")
    os.makedirs(sheets_dir, exist_ok=True)
    slug = args.name or re.sub(r"[^a-z0-9-]+", "-", gp.get("slug", gp.get("name", "isomap")).lower()).strip("-") or "isomap"
    scale_factor = args.scale
    raw_dirs = [os.path.abspath(d) for d in args.raw_dir] if args.raw_dir else []

    overrides: dict[str, Any] = dict(tm.get("defaultOverrides", {}))
    if args.overrides and os.path.exists(args.overrides):
        with open(args.overrides, "r", encoding="utf-8") as f:
            overrides.update(json.load(f))

    base_specs: dict[str, dict[str, Any]] = {t["id"]: t for t in tm["baseTiles"]}
    runtime_index: dict[str, dict[str, Any]] = json.loads(json.dumps(tm["runtimeTileIndex"]))

    base_sprites: dict[str, tuple[Image.Image, float, float, dict[str, Any]]] = {}
    calibration_report: dict[str, Any] = {
        "mode": "placeholder" if args.placeholder else "production",
        "scale": scale_factor,
        "projection": [TILE_W * scale_factor, TILE_H * scale_factor],
        "tiles": {},
    }
    missing_raw: list[str] = []

    for base_id, spec in base_specs.items():
        subdir = "terrain" if spec.get("group") == "terrain-arch" else "props"
        ov = dict(spec.get("overrides", {}))
        ov.update(overrides.get(base_id, {}))

        if spec.get("calibration") == "seamless_curtain":
            src_im = Image.new("RGBA", (2, 2), (0, 0, 0, 0))
            bg_mode = "procedural_curtain"
            raw_path = None
        elif args.placeholder:
            src_im = make_placeholder_tile(base_id, spec)
            bg_mode = "placeholder"
            raw_path = None
        else:
            raw_path = find_raw_tile(raw_dirs, subdir, base_id)
            if raw_path:
                src_im, bg_mode = remove_accidental_background(
                    Image.open(raw_path).convert("RGBA"),
                    preserve_soft_alpha=bool(spec.get("softAlpha", False)),
                )
            elif args.partial_fallback:
                src_im = make_placeholder_tile(base_id, spec)
                bg_mode = "placeholder_fallback"
            else:
                missing_raw.append(f"{subdir}/{base_id}.png")
                continue

        im_out, ax, ay, meta = calibrate_base_tile(src_im, base_id, spec, ov, scale_factor=scale_factor)
        im_out = zero_transparent_rgb(im_out)
        meta["bg_cleanup"] = bg_mode
        meta["source_file"] = os.path.basename(raw_path) if raw_path else bg_mode
        calibration_report["tiles"][base_id] = meta
        base_sprites[base_id] = (im_out, ax, ay, spec)

    if missing_raw:
        sys.exit(f"Missing {len(missing_raw)} raw base tiles (first 5): {missing_raw[:5]}")

    # Optional data-driven native hi-res derived multi-cell props (e.g. 2x2 boulder from 1024px raw art)
    for dspec in tm.get("derivedScaledProps", []):
        rt_id = dspec["id"]
        src_id = dspec["source"]
        if rt_id not in runtime_index:
            continue
        subdir = "terrain" if base_specs.get(src_id, {}).get("group") == "terrain-arch" else "props"
        raw_p = None if args.placeholder else find_raw_tile(raw_dirs, subdir, src_id)
        if raw_p:
            b_src, _ = remove_accidental_background(Image.open(raw_p).convert("RGBA"))
        else:
            b_src = make_placeholder_tile(src_id, base_specs.get(src_id, {}))
        b_bb = alpha_bbox(b_src, threshold=24) or b_src.getbbox()
        b_crop = b_src.crop(b_bb)
        tw_px = int(round(float(dspec["targetWidth1x"]) * scale_factor))
        th_px = max(2, int(round(b_crop.height * (tw_px / max(1, b_crop.width)))))
        b_im = zero_transparent_rgb(b_crop.resize((tw_px, th_px), Image.LANCZOS))
        b_ax = round(tw_px * 0.5, 2)
        b_ay = round((th_px - float(dspec.get("bottomInset1x", 56.0)) * scale_factor) - float(dspec.get("footprintOffsetY1x", 32.0)) * scale_factor, 2)
        hi_key = f"{rt_id}_hi"
        base_sprites[hi_key] = (b_im, b_ax, b_ay, {"group": "props-overlays", "sheet": dspec.get("sheet", "props")})
        runtime_index[rt_id] = {"source": hi_key, "transform": "identity", "group": "props-overlays", "layer": "structure"}

    floor_trims = synthesize_diagonal_floor_trims(gp, base_sprites, runtime_index)

    max_sw = 4096 if scale_factor >= 2 else 2048
    sheets_png, base_placements = pack_shared_tilesheets(base_sprites, max_sheet_w=max_sw, max_sheet_h=2048)
    for fn in os.listdir(sheets_dir):
        if fn.endswith(".png") and f"sheets/{fn}" not in sheets_png:
            os.remove(os.path.join(sheets_dir, fn))
    for spath, sim in sheets_png.items():
        sim.save(os.path.join(out_dir, spath), "PNG", optimize=True)

    tiles_json_dict = build_v2_tile_definitions(runtime_index, base_placements, scale_factor=scale_factor)
    with open(os.path.join(out_dir, "calibration_report.json"), "w", encoding="utf-8") as f:
        json.dump(calibration_report, f, indent=2)
    with open(os.path.join(out_dir, "tilesheet.json"), "w", encoding="utf-8") as f:
        json.dump({
            "scale": scale_factor,
            "projection": [TILE_W * scale_factor, TILE_H * scale_factor],
            "sheets": {k: [im.width, im.height] for k, im in sheets_png.items()},
            "baseSprites": len(base_sprites),
            "runtimeTiles": len(tiles_json_dict),
            "tiles": tiles_json_dict,
        }, f, indent=2)

    map_doc = compile_map_doc(gp, tiles_json_dict, floor_trims=floor_trims, scale_factor=scale_factor)
    with open(os.path.join(out_dir, "map.json"), "w", encoding="utf-8") as f:
        json.dump(map_doc, f, indent=2)

    zip_path = os.path.join(out_dir, f"{slug}.zip")
    package_v2_zip(map_doc, sheets_png, zip_path)

    report = validate_v2_bundle(map_doc, zip_path=zip_path, qa_routes=gp.get("qaRoutes"))
    with open(os.path.join(out_dir, "validation_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print("=== V2 VALIDATION REPORT ===")
    print(json.dumps(report, indent=2))
    if not report["ok"]:
        sys.exit(f"v2 Validation FAILED with {len(report['errors'])} errors!")

    if args.preview:
        compose_labeled_qc(tiles_json_dict, sheets_png, os.path.join(out_dir, "tilesheet_labeled.png"), map_doc.get("name", slug), scale_factor=scale_factor)
        inv_s = 1.0 / scale_factor
        cols_m, rows_m = map_doc["grid"]["cols"], map_doc["grid"]["rows"]
        render_iso_region_v2(map_doc, sheets_png, (0, cols_m - 1), (0, rows_m - 1), out_scale=0.35 * inv_s).save(os.path.join(out_dir, "preview_full_top.png"), "PNG", optimize=True)
        if len(report["stats"].get("bands", [])) > 1:
            render_iso_region_v2(map_doc, sheets_png, (0, cols_m - 1), (0, rows_m - 1), out_scale=0.35 * inv_s, max_band="base").save(os.path.join(out_dir, "preview_full_base.png"), "PNG", optimize=True)
        for region in gp.get("qaPreviewRegions", []):
            panels = []
            for pdef in region.get("panels", []):
                panels.append((
                    pdef["label"],
                    render_iso_region_v2(
                        map_doc, sheets_png,
                        tuple(region["xRange"]), tuple(region["yRange"]),
                        out_scale=float(region.get("scale", 0.70)) * inv_s,
                        feature_overrides=pdef.get("features"),
                        door_overrides=pdef.get("doors"),
                        max_band=pdef.get("maxBand"),
                    ),
                ))
            if panels:
                _compose_side_by_side(f"{region['title']} [{scale_factor}x]", panels, os.path.join(out_dir, region["filename"]))
        print(f"Rendered {scale_factor}x previews & tilesheet_labeled.png in {out_dir}")


if __name__ == "__main__":
    main()
