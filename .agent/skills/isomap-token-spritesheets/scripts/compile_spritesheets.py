#!/usr/bin/env python3
"""Roster-driven compiler, slicer, anti-jitter normalizer, uncompressed tEXt 'isomap' embedder,
strict binary + resample-cap + gait-alternation verifier, and QC/scale-lineup renderer for
foundry-isomap character token spritesheets.

Supports any genre and any character roster declared in roster.json:
  - 8-facing Full Heroes/PCs (5 base facings s/sw/w/nw/n -> 8 rows via flipX; 22x8 with 8f idle + 8f run + jump/prone/unconscious)
  - 4-facing Bipedal NPCs (2 base facings sw/nw -> 4 rows via flipX; 16x4 with 8f idle + 8f run)
  - 4-facing Multi-Cell Quadrupeds/Large Beasts (authored at 1-cell tile_size so engine auto-scales by max(w,h); 14x4 with 8f idle + 6f gallop)

Usage:
  python3 compile_spritesheets.py --roster design/roster.json --raw-dir raw --out-dir build
  python3 compile_spritesheets.py --roster design/roster.json --raw-dir raw --out-dir build --deploy-dir <foundrydata>/Data/tokens/isomap
  python3 compile_spritesheets.py --roster design/roster.json --raw-dir raw --out-dir build --placeholder --idle-frames 8 --run-frames 8 --pc-8dir
"""
from __future__ import annotations

import argparse
import collections
import copy
import json
import math
import os
import shutil
import statistics
import struct
import sys
from typing import Any

from PIL import Image, ImageChops, ImageDraw, ImageFont
from PIL.PngImagePlugin import PngInfo

FACINGS_4 = ["sw", "se", "nw", "ne"]
FACINGS_8 = ["ne", "e", "se", "s", "sw", "w", "nw", "n"]
BASE_FACINGS_4 = ("sw", "nw")
BASE_FACINGS_8 = ("s", "sw", "w", "nw", "n")
MIRROR_MAP_4 = {"sw": "se", "nw": "ne"}
MIRROR_MAP_8 = {"sw": "se", "w": "e", "nw": "ne"}


def zero_transparent_rgb(im: Image.Image) -> Image.Image:
    """Zero RGB wherever alpha == 0 (image models leave grey noise under transparent pixels)."""
    if im.mode != "RGBA":
        im = im.convert("RGBA")
    alpha = im.getchannel("A")
    if alpha.getextrema()[0] > 0:
        return im
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    out.paste(im, (0, 0), alpha.point(lambda a: 255 if a else 0))
    return out


def count_dirty_transparent(im: Image.Image) -> int:
    """Count alpha == 0 pixels that still carry non-zero RGB."""
    r, g, b, a = im.convert("RGBA").split()
    has_rgb = ImageChops.lighter(ImageChops.lighter(r, g), b).point(lambda v: 255 if v else 0)
    return ImageChops.multiply(has_rgb, a.point(lambda v: 255 if v == 0 else 0)).histogram()[255]


def load_raw_rgba(path: str) -> Image.Image:
    """Open a raw generated strip as straight-alpha RGBA with RGB zeroed under alpha == 0, so no
    later crop, Lanczos resize, or mirror can drag hidden colour into a visible edge."""
    with Image.open(path) as src:
        return zero_transparent_rgb(src.convert("RGBA"))


def clean_sheet_alpha(im: Image.Image) -> tuple[Image.Image, str]:
    """Strip stray alpha dust (<= 8) or flood-remove accidental solid/checkerboard backgrounds."""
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
        raw = bytearray(im.tobytes())
        for i in range(0, len(raw), 4):
            if raw[i + 3] <= 8:
                raw[i] = raw[i + 1] = raw[i + 2] = raw[i + 3] = 0
        return Image.frombytes("RGBA", (w, h), bytes(raw)), "native_alpha"

    samples: list[tuple[int, int, int]] = []
    for cx0, cy0 in ((0, 0), (w - 14, 0), (0, h - 14), (w - 14, h - 14)):
        for y in range(max(0, cy0), min(h, cy0 + 14)):
            for x in range(max(0, cx0), min(w, cx0 + 14)):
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
        return zero_transparent_rgb(im), "opaque_no_bg"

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
            best_bg = min(bg_palette, key=lambda c: (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2)
            d2 = (r - best_bg[0]) ** 2 + (g - best_bg[1]) ** 2 + (b - best_bg[2]) ** 2
            if d2 < 78 * 78:
                frac = max(0.0, min(1.0, (math.sqrt(d2) - 22.0) / 56.0))
                na = int(round(a * frac))
                if na <= 8:
                    opx[x, y] = (0, 0, 0, 0)
                else:
                    sr = sg = sb = cnt = 0
                    for dy in (-1, 0, 1):
                        ny = y + dy
                        noff = ny * w
                        for dx in (-1, 0, 1):
                            nx = x + dx
                            if not visited[noff + nx]:
                                pr, pg, pb, pa = opx[nx, ny]
                                if pa >= 210 and (pr - best_bg[0]) ** 2 + (pg - best_bg[1]) ** 2 + (pb - best_bg[2]) ** 2 >= 64 * 64:
                                    sr += pr
                                    sg += pg
                                    sb += pb
                                    cnt += 1
                    opx[x, y] = (sr // cnt, sg // cnt, sb // cnt, na) if cnt > 0 else (r, g, b, na)
    return zero_transparent_rgb(out), f"flood_removed_{len(bg_palette)}col"


def clean_cell_stray_islands(cell: Image.Image) -> Image.Image:
    """Strip leaked border divider lines and stray dust while preserving detached VFX (keep_thresh=0.003)."""
    cell, _ = clean_sheet_alpha(cell)
    w, h = cell.size
    px = cell.load()
    margin = 8
    for y in list(range(margin)) + list(range(h - margin, h)):
        if 0 <= y < h and sum(1 for x in range(w) if px[x, y][3] >= 20) >= int(w * 0.55):
            for x in range(w):
                px[x, y] = (0, 0, 0, 0)
    for x in list(range(margin)) + list(range(w - margin, w)):
        if 0 <= x < w and sum(1 for y in range(h) if px[x, y][3] >= 20) >= int(h * 0.55):
            for y in range(h):
                px[x, y] = (0, 0, 0, 0)
    for cy in range(min(4, h)):
        for cx in range(min(4, w)):
            px[cx, cy] = px[w - 1 - cx, cy] = px[cx, h - 1 - cy] = px[w - 1 - cx, h - 1 - cy] = (0, 0, 0, 0)

    ds = 128
    ab = cell.getchannel("A").resize((ds, ds), Image.BILINEAR).tobytes()
    visited = bytearray(ds * ds)
    comps: list[list[int]] = []
    for i in range(ds * ds):
        if ab[i] >= 24 and not visited[i]:
            comp: list[int] = []
            stack = [i]
            visited[i] = 1
            while stack:
                cur = stack.pop()
                comp.append(cur)
                cx, cy = cur % ds, cur // ds
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < ds and 0 <= ny < ds:
                        ni = ny * ds + nx
                        if ab[ni] >= 24 and not visited[ni]:
                            visited[ni] = 1
                            stack.append(ni)
            comps.append(comp)
    if len(comps) <= 1:
        return cell
    biggest = max(len(c) for c in comps)
    keep_thresh = max(3, int(biggest * 0.003))
    keep_mask = bytearray(ds * ds)
    removed_any = False
    for comp in comps:
        if len(comp) >= keep_thresh:
            for idx in comp:
                keep_mask[idx] = 255
        else:
            removed_any = True
    if not removed_any:
        return cell

    dil = bytearray(keep_mask)
    for y in range(ds):
        for x in range(ds):
            if keep_mask[y * ds + x]:
                for dy in (-2, -1, 0, 1, 2):
                    ny = y + dy
                    if 0 <= ny < ds:
                        for dx in (-2, -1, 0, 1, 2):
                            nx = x + dx
                            if 0 <= nx < ds:
                                dil[ny * ds + nx] = 255
    km_bytes = Image.frombytes("L", (ds, ds), bytes(dil)).resize((w, h), Image.NEAREST).tobytes()
    raw = bytearray(cell.tobytes())
    for i in range(w * h):
        if km_bytes[i] == 0:
            o = i * 4
            raw[o] = raw[o + 1] = raw[o + 2] = raw[o + 3] = 0
    return Image.frombytes("RGBA", (w, h), bytes(raw))


def slice_grid(sheet: Image.Image, cols: int, rows: int) -> list[Image.Image]:
    w, h = sheet.size
    cells: list[Image.Image] = []
    for r in range(rows):
        y0, y1 = int(round(r * h / rows)), int(round((r + 1) * h / rows))
        for c in range(cols):
            x0, x1 = int(round(c * w / cols)), int(round((c + 1) * w / cols))
            cells.append(zero_transparent_rgb(clean_cell_stray_islands(sheet.crop((x0, y0, x1, y1)))))
    return cells


def analyze_cell_metrics(cell: Image.Image, body_band: tuple[float, float] = (0.25, 0.85)) -> dict[str, Any]:
    alpha = cell.getchannel("A")
    bb = alpha.point(lambda a: 255 if a >= 28 else 0).getbbox() or cell.getbbox()
    if bb is None:
        return {"empty": True}
    x0, y0, x1, y1 = bb
    bw, bh = x1 - x0, y1 - y0
    by0 = int(y0 + bh * body_band[0])
    by1 = max(by0 + 1, int(y0 + bh * body_band[1]))
    sub_a = alpha.crop((x0, by0, x1, by1)).tobytes()
    sw, sh = x1 - x0, by1 - by0
    sum_wx = sum_w = 0.0
    for r in range(sh):
        off = r * sw
        for c in range(sw):
            a = sub_a[off + c]
            if a >= 28:
                sum_wx += (x0 + c + 0.5) * a
                sum_w += a
    cx = (sum_wx / sum_w) if sum_w > 0 else (x0 + x1) * 0.5
    s512 = 512.0 / max(1, cell.height)
    return {
        "empty": False,
        "cell_size": cell.size,
        "bbox": bb,
        "w": bw,
        "h": bh,
        "foot_y": y1,
        "head_y": y0,
        "cx": cx,
        "norm_h": bh * s512,
        "norm_w": bw * s512,
        "norm_foot_y": y1 * s512,
    }


def render_normalized_frame(
    cell: Image.Image,
    metrics: dict[str, Any],
    char_scale_per_512: float,
    fw: int,
    fh: int,
    ax: float,
    ay: float,
    pose_kind: str,
    vertical_lift_px: float = 0.0,
    dx_override: float = 0.0,
    dy_override: float = 0.0,
) -> tuple[Image.Image, dict[str, Any]]:
    out = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
    if metrics.get("empty"):
        return out, {"warning": "empty_cell"}

    x0, y0, x1, y1 = metrics["bbox"]
    _cw, ch = metrics["cell_size"]
    scale = char_scale_per_512 * (512.0 / max(1, ch))
    crop = cell.crop((x0, y0, x1, y1))
    nw, nh = max(2, int(round(crop.width * scale))), max(2, int(round(crop.height * scale)))

    clamped_ratio = 1.0
    if nw > fw - 2 or nh > fh - 2:
        clamped_ratio = min((fw - 2) / nw, (fh - 2) / nh)
        nw, nh = max(2, int(round(nw * clamped_ratio))), max(2, int(round(nh * clamped_ratio)))
        scale *= clamped_ratio

    resized = crop.resize((nw, nh), Image.LANCZOS)
    local_cx = (metrics["cx"] - x0) * scale
    paste_x = int(round(ax - local_cx + dx_override))

    if pose_kind in ("prone", "unconscious"):
        y_off = fh * (0.018 if pose_kind == "prone" else 0.036)
        paste_y = int(round((ay + y_off) - nh * 0.5 + dy_override))
        if paste_y + nh > fh - 1:
            paste_y = fh - 1 - nh
    else:
        paste_y = int(round((ay - vertical_lift_px) - nh + dy_override))

    paste_x = max(0, min(fw - nw, paste_x))
    paste_y = max(0, min(fh - nh, paste_y))
    out.paste(resized, (paste_x, paste_y))
    return zero_transparent_rgb(out), {
        "out_size": [nw, nh],
        "paste": [paste_x, paste_y],
        "lift_px": round(vertical_lift_px, 1),
        "clamped": round(clamped_ratio, 3) if clamped_ratio < 0.999 else 1.0,
    }


def make_placeholder_grid(spec: dict[str, Any], strip_kind: str, facing: str, idle_frames: int = 8, run_frames: int = 8) -> Image.Image:
    if strip_kind == "idle":
        cols, rows = (4, 2) if idle_frames == 8 else (2, 2)
        cw, ch = (384, 432) if idle_frames == 8 else (512, 512)
    elif strip_kind == "run":
        cols, rows = (4, 2) if run_frames == 8 else (3, 2)
        cw, ch = (384, 432) if run_frames == 8 else (512, 512)
    else:
        cols, rows, cw, ch = 3, 2, 512, 512
    im = Image.new("RGBA", (cols * cw, rows * ch), (0, 0, 0, 0))
    d = ImageDraw.Draw(im, "RGBA")
    col = tuple(spec.get("placeholder_color", [76, 86, 98, 255]))
    acc = tuple(spec.get("placeholder_accent", [210, 120, 48, 255]))
    quad = bool(spec.get("quadruped", False))
    back = facing in ("nw", "n")
    s_y = ch / 512.0

    for idx in range(cols * rows):
        c, r = idx % cols, idx // cols
        ox, oy = c * cw, r * ch
        cx = ox + cw // 2
        if quad:
            bob = int(round(math.sin(idx * math.pi * 0.5) * (6 if strip_kind == "idle" else 14) * s_y))
            foot_y = int(round(oy + 396 * s_y)) - (max(0, bob) if strip_kind == "run" else 0)
            body_top = foot_y - int(round(210 * s_y))
            d.ellipse((cx - int(170 * s_y), body_top, cx + int(170 * s_y), foot_y - int(45 * s_y)), fill=col, outline=(25, 20, 16, 255), width=4)
            hx = cx - int((150 if not back else 130) * s_y)
            d.ellipse((hx - int(55 * s_y), body_top + int(25 * s_y), hx + int(55 * s_y), body_top + int(130 * s_y)), fill=col, outline=(25, 20, 16, 255), width=3)
            d.line([(cx + int(154 * s_y), body_top + int(95 * s_y)), (cx + int(205 * s_y), body_top + int(115 * s_y) + bob)], fill=acc, width=14)
            stride = int(round(math.sin(idx * math.pi / 3.0) * 32 * s_y)) if strip_kind == "run" else 0
            for lx in (cx - int(106 * s_y) + stride, cx - int(46 * s_y) - stride, cx + int(64 * s_y) - stride, cx + int(119 * s_y) + stride):
                d.rounded_rectangle((lx - 12, foot_y - int(75 * s_y), lx + 12, foot_y), radius=8, fill=col)
        else:
            if strip_kind == "jump_status" and idx in (4, 5):
                gy = oy + int(round((412 if idx == 4 else 416) * s_y))
                d.rounded_rectangle((cx - int(164 * s_y), gy - int(58 * s_y), cx + int(164 * s_y), gy + int(26 * s_y)), radius=24, fill=col, outline=(20, 22, 26, 255), width=4)
                d.ellipse((cx - int(160 * s_y), gy - int(68 * s_y), cx - int(80 * s_y), gy + int(12 * s_y)), fill=acc if not back else col)
                continue
            lift = crouch = 0
            if strip_kind == "jump_status":
                crouch = int(40 * s_y) if idx in (0, 3) else 0
                lift = int(44 * s_y) if idx == 1 else int(84 * s_y) if idx == 2 else 0
            elif strip_kind == "run":
                if run_frames == 8:
                    ph = idx % 4
                    crouch = int(20 * s_y) if ph == 1 else 0
                    lift = int(28 * s_y) if ph == 3 else 0
                else:
                    lift = int(10 * s_y) if idx in (2, 5) else 0
            foot_y = int(round(oy + 424 * s_y)) - lift
            head_y = int(round(oy + 88 * s_y)) + crouch - lift
            if strip_kind == "run" and run_frames == 8:
                ph = idx % 4
                l_dx, r_dx, l_dy, r_dy = [(-44, 48, 0, -24), (-12, 54, 0, -48), (18, -36, 0, -58), (52, -48, -20, -28)][ph]
                if idx >= 4:
                    l_dx, r_dx, l_dy, r_dy = r_dx, l_dx, r_dy, l_dy
                d.rounded_rectangle((cx - int(32 * s_y) + int(l_dx * s_y), foot_y - int(135 * s_y) + int(l_dy * s_y), cx - int(2 * s_y) + int(l_dx * s_y), foot_y + int(l_dy * s_y)), radius=8, fill=col)
                d.rounded_rectangle((cx + int(2 * s_y) + int(r_dx * s_y), foot_y - int(135 * s_y) + int(r_dy * s_y), cx + int(32 * s_y) + int(r_dx * s_y), foot_y + int(r_dy * s_y)), radius=8, fill=acc)
            else:
                stride = int(round(math.sin(idx * math.pi / 3.0) * 38 * s_y)) if strip_kind == "run" else 0
                d.rounded_rectangle((cx - int(42 * s_y) + stride, foot_y - int(135 * s_y), cx - int(8 * s_y) + stride, foot_y), radius=10, fill=col)
                d.rounded_rectangle((cx + int(8 * s_y) - stride, foot_y - int(135 * s_y), cx + int(42 * s_y) - stride, foot_y), radius=10, fill=col)
            d.rounded_rectangle((cx - int(58 * s_y), head_y + int(72 * s_y), cx + int(58 * s_y), foot_y - int(115 * s_y)), radius=16, fill=col, outline=(22, 24, 28, 255), width=4)
            d.rectangle((cx - int(32 * s_y), head_y + int(100 * s_y), cx + int(32 * s_y), head_y + int(135 * s_y)), fill=acc)
            d.ellipse((cx - int(36 * s_y), head_y, cx + int(36 * s_y), head_y + int(74 * s_y)), fill=col, outline=(22, 24, 28, 255), width=4)
            if not back:
                d.rectangle((cx - int(26 * s_y), head_y + int(26 * s_y), cx + int(6 * s_y), head_y + int(40 * s_y)), fill=acc)
    return im


def measure_band_iou(im_a: Image.Image, im_b: Image.Image, y0: int, y1: int) -> tuple[float, float]:
    w = im_a.width
    ba = im_a.crop((0, y0, w, y1)).tobytes()
    bb = im_b.crop((0, y0, w, y1)).tobytes()
    inter = union = diff_px = 0
    for i in range(0, len(ba), 4):
        ma = ba[i + 3] >= 40
        mb = bb[i + 3] >= 40
        if ma or mb:
            union += 1
            if ma and mb:
                inter += 1
                if abs(ba[i] - bb[i]) + abs(ba[i + 1] - bb[i + 1]) + abs(ba[i + 2] - bb[i + 2]) >= 48:
                    diff_px += 1
            else:
                diff_px += 1
    return (inter / max(1, union), diff_px / max(1, union))


def check_gait_alternation(im: Image.Image, spec: dict[str, Any], facings: list[str]) -> tuple[dict[str, Any], list[str]]:
    run_def = spec["animations"].get("run")
    if not run_def:
        return {}, []
    run_start, run_count = int(run_def["start"]), int(run_def["count"])
    half = run_count // 2
    if half < 2:
        return {}, []

    fw, fh = spec["frame"]
    ay = int(round(spec["anchor"][1]))
    th = float(spec["target_idle_h"])
    leg_y0, leg_y1 = max(0, int(round(ay - th * 0.48))), min(fh, ay + 6)
    shin_y0, shin_y1 = max(0, int(round(ay - th * 0.34))), min(fh, ay + 6)

    base_facings = BASE_FACINGS_8 if len(facings) == 8 else BASE_FACINGS_4
    quad = bool(spec.get("quadruped"))
    gait_report: dict[str, Any] = {}
    gait_errors: list[str] = []

    for facing in base_facings:
        row = facings.index(facing)
        frames = [im.crop(((run_start + c) * fw, row * fh, (run_start + c + 1) * fw, (row + 1) * fh)) for c in range(run_count)]
        leg_ious, shin_ious, rgb_diffs = [], [], []
        for i in range(half):
            liou, rdiff = measure_band_iou(frames[i], frames[i + half], leg_y0, leg_y1)
            siou, _ = measure_band_iou(frames[i], frames[i + half], shin_y0, shin_y1)
            leg_ious.append(round(liou, 3))
            shin_ious.append(round(siou, 3))
            rgb_diffs.append(round(rdiff, 3))
        mean_leg = round(sum(leg_ious) / len(leg_ious), 3)
        max_leg = round(max(leg_ious), 3)
        mean_shin = round(sum(shin_ious) / len(shin_ious), 3)
        mean_rgb = round(sum(rgb_diffs) / len(rgb_diffs), 3)
        pair_labels = [f"F{i}vF{i+half}" for i in range(half)]
        gait_report[facing] = {
            "pairs": dict(zip(pair_labels, leg_ious)),
            "shin_pairs": dict(zip(pair_labels, shin_ious)),
            "rgb_diff_pairs": dict(zip(pair_labels, rgb_diffs)),
            "mean_leg_iou": mean_leg,
            "max_leg_iou": max_leg,
            "mean_shin_iou": mean_shin,
            "mean_rgb_diff": mean_rgb,
        }
        if (not quad) and run_count == 8:
            if facing == "w":
                if (mean_leg > 0.80 and mean_shin > 0.78) or (max_leg > 0.90 and mean_rgb < 0.42):
                    gait_errors.append(f"Gait alternation FAIL ({spec['id']} W): leg_IoU={leg_ious} (mean={mean_leg:.2f}), shin={mean_shin:.2f}, rgb={mean_rgb:.2f}")
            elif mean_leg > 0.74 or max_leg > 0.86 or mean_shin > 0.72:
                gait_errors.append(f"Gait alternation FAIL ({spec['id']} {facing.upper()}): leg_IoU={leg_ious} (mean={mean_leg:.2f}, max={max_leg:.2f}), shin={mean_shin:.2f}")
    return gait_report, gait_errors


def verify_spritesheet_png(path: str, spec: dict[str, Any], expected_facings: list[str], enforce_gait: bool = True, target_map_tile_w: int = 256) -> dict[str, Any]:
    errors: list[str] = []
    data = open(path, "rb").read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return {"ok": False, "errors": ["Invalid PNG signature"]}

    pos, ihdr, isomap_text, found_ztxt = 8, None, None, False
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        cdata = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            ihdr = struct.unpack(">IIBBBBB", cdata)
        elif ctype == b"tEXt":
            nul = cdata.find(b"\x00")
            if nul != -1 and cdata[:nul] == b"isomap":
                isomap_text = cdata[nul + 1 :].decode("utf-8")
        elif ctype in (b"zTXt", b"iTXt") and cdata.startswith(b"isomap\x00"):
            found_ztxt = True
        elif ctype == b"IEND":
            break

    if ihdr is None:
        return {"ok": False, "errors": ["Missing IHDR"]}
    w, h, bd, ct, _comp, _filt, interlace = ihdr
    if bd != 8 or ct != 6 or interlace != 0:
        errors.append(f"Invalid PNG format: bit_depth={bd}, color_type={ct}, interlace={interlace}")
    if w > 8192 or h > 8192 or w * h > 16_777_216:
        errors.append(f"Exceeds PNG size cap: {w}x{h}")
    if found_ztxt:
        errors.append("Found compressed zTXt/iTXt isomap chunk instead of uncompressed tEXt")
    if isomap_text is None:
        return {"ok": False, "errors": errors + ["Missing uncompressed tEXt 'isomap' chunk"]}

    meta = json.loads(isomap_text)
    fw, fh = spec["frame"]
    cols, rows = int(spec["cols"]), len(expected_facings)
    if meta.get("frame") != [fw, fh]:
        errors.append(f"frame mismatch: {meta.get('frame')} != {[fw, fh]}")
    if w != cols * fw or h != rows * fh:
        errors.append(f"dimensions {w}x{h} != {cols*fw}x{rows*fh}")
    if meta.get("facings") != expected_facings:
        errors.append(f"facings mismatch: {meta.get('facings')} != {expected_facings}")
    if meta.get("tile_size") != spec["tile_size"]:
        errors.append(f"tile_size mismatch: {meta.get('tile_size')} != {spec['tile_size']}")

    scale_map = float(target_map_tile_w) / float(spec["tile_size"])
    resamp_px = int(round(fw * scale_map)) * int(round(fh * scale_map)) * cols * rows
    if spec.get("tier") == "pc_full" and cols >= 22 and target_map_tile_w >= 256 and int(spec["tile_size"]) < 246:
        errors.append(f"PC 22x8 tile_size={spec['tile_size']} below safe floor (>= 246) for 256x128 maps")
    if resamp_px > 8_388_608:
        errors.append(f"Exceeds resample.MAX_OUTPUT_PIXELS at {target_map_tile_w}px: {resamp_px:,} > 8,388,608")
    for aname, adef in meta.get("animations", {}).items():
        if adef["start"] < 0 or adef["count"] < 1 or adef["start"] + adef["count"] > cols:
            errors.append(f"Animation '{aname}' out of bounds: {adef} for cols={cols}")
        if adef["fps"] <= 0:
            errors.append(f"Animation '{aname}' invalid fps: {adef['fps']}")

    im = Image.open(path)
    if im.mode != "RGBA":
        errors.append(f"Expected RGBA mode, got {im.mode}")
    dirty_trans = count_dirty_transparent(im)
    if dirty_trans > 0:
        errors.append(f"Found {dirty_trans} transparent pixels with non-zero RGB")

    empty_frames = []
    for r in range(rows):
        for c in range(cols):
            a_bytes = im.crop((c * fw, r * fh, (c + 1) * fw, (r + 1) * fh)).getchannel("A").tobytes()
            if sum(1 for a in a_bytes if a >= 28) < 40:
                empty_frames.append((r, c))
    if empty_frames:
        errors.append(f"Empty/blank frames: {empty_frames}")

    gait_report, gait_errors = check_gait_alternation(im, spec, expected_facings)
    if enforce_gait and gait_errors:
        errors.extend(gait_errors)

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "bytes": len(data),
        "size": [w, h],
        "frame": [fw, fh],
        "cols": cols,
        "rows": rows,
        "resamp_px": resamp_px,
        "gait": gait_report,
        "gait_warnings": gait_errors if not enforce_gait else [],
        "meta": meta,
    }


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    cands = [
        "/usr/share/fonts/adwaita-mono-fonts/AdwaitaMono-Bold.ttf" if bold else "/usr/share/fonts/adwaita-mono-fonts/AdwaitaMono-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    ]
    for p in cands:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def draw_checker(draw: ImageDraw.ImageDraw, x0: int, y0: int, x1: int, y1: int, sq: int = 10) -> None:
    draw.rectangle((x0, y0, x1, y1), fill=(30, 34, 40, 255))
    for y in range(y0, y1, sq):
        for x in range(x0, x1, sq):
            if ((x - x0) // sq + (y - y0) // sq) % 2 == 1:
                draw.rectangle((x, y, min(x + sq, x1), min(y + sq, y1)), fill=(42, 47, 54, 255))


def render_individual_qc(sheet: Image.Image, spec: dict[str, Any], facings: list[str], out_path: str) -> None:
    fw, fh = spec["frame"]
    ax, ay = spec["anchor"]
    cols, rows = spec["cols"], len(facings)
    pad_l, pad_t, pad_r, pad_b = 58, 52, 16, 16
    qc = Image.new("RGBA", (pad_l + cols * fw + pad_r, pad_t + rows * fh + pad_b), (16, 20, 24, 255))
    d = ImageDraw.Draw(qc, "RGBA")
    fhdr, flbl = load_font(15, bold=True), load_font(10, bold=True)
    d.text((12, 8), f"{spec['name']} ({spec['id']}) - {fw}x{fh} anc=({ax:.0f},{ay:.0f}) tile_size={spec['tile_size']} [{cols}x{rows}] ({rows}-dir)", fill=(235, 242, 248, 255), font=fhdr)
    draw_checker(d, pad_l, pad_t, pad_l + cols * fw, pad_t + rows * fh)
    qc.alpha_composite(sheet, (pad_l, pad_t))
    anim_colors = {"idle": (80, 215, 255, 235), "run": (120, 255, 140, 235), "jump": (255, 175, 65, 235), "prone": (245, 110, 190, 235), "unconscious": (255, 90, 90, 235)}
    for aname, adef in spec["animations"].items():
        x0, x1 = pad_l + adef["start"] * fw, pad_l + (adef["start"] + adef["count"]) * fw
        col = anim_colors.get(aname, (220, 220, 220, 235))
        d.line([(x0 + 2, pad_t - 4), (x1 - 2, pad_t - 4)], fill=col, width=3)
        d.text((x0 + 4, pad_t - 20), f"{aname}({adef['fps']}fps)" if adef["count"] > 1 else aname[:6], fill=col, font=flbl)
    for r, facing in enumerate(facings):
        y0 = pad_t + r * fh
        d.text((10, y0 + fh // 2 - 6), facing.upper(), fill=(210, 222, 235, 255), font=fhdr)
        for c in range(cols):
            x0 = pad_l + c * fw
            d.rectangle((x0, y0, x0 + fw - 1, y0 + fh - 1), outline=(70, 82, 96, 150), width=1)
            gx, gy = x0 + ax, y0 + ay
            d.line([(gx - 6, gy), (gx + 6, gy)], fill=(255, 55, 200, 220), width=1)
            d.line([(gx, gy - 6), (gx, gy + 6)], fill=(255, 55, 200, 220), width=1)
    qc.save(out_path, "PNG", optimize=True)


def render_combined_qc(roster: list[dict[str, Any]], built_sheets: dict[str, tuple[Image.Image, list[str], dict[str, Any]]], out_path: str) -> None:
    fhdr, flbl = load_font(16, bold=True), load_font(12, bold=True)
    specs = [built_sheets[s["id"]][2] for s in roster if s["id"] in built_sheets]
    if not specs:
        return
    max_w = max(s["cols"] * s["frame"][0] for s in specs)
    pad_x, row_gap, header_h, block_hdr_h = 16, 14, 44, 24
    show_for = lambda fs: ["s", "sw", "w", "nw", "n"] if len(fs) == 8 else ["sw", "nw"]
    total_h = header_h + sum(block_hdr_h + len(show_for(built_sheets[s["id"]][1])) * s["frame"][1] + row_gap for s in specs) + 12
    im = Image.new("RGBA", (pad_x * 2 + 52 + max_w, total_h), (14, 18, 22, 255))
    d = ImageDraw.Draw(im, "RGBA")
    d.text((16, 12), "foundry-isomap Isometric Token Spritesheets QC (Native Base Facings; Mirrored Rows via FlipX)", fill=(240, 246, 252, 255), font=fhdr)
    cy = header_h
    for spec in specs:
        cid = spec["id"]
        sheet, facings, _ = built_sheets[cid]
        fw, fh = spec["frame"]
        ax, ay = spec["anchor"]
        cols = spec["cols"]
        show_f = show_for(facings)
        anims_str = ", ".join(f"{k}:{v['count']}@{v['fps']}fps" for k, v in spec["animations"].items())
        d.text((pad_x, cy + 4), f"{spec['name']} ({cid}) - {len(facings)}-dir {fw}x{fh} anc=({ax:.0f},{ay:.0f}) ts={spec['tile_size']} | {anims_str}", fill=(125, 220, 255, 255) if spec["tier"] == "pc_full" else (255, 195, 105, 255), font=flbl)
        cy += block_hdr_h
        ox = pad_x + 48
        draw_checker(d, ox, cy, ox + cols * fw, cy + len(show_f) * fh)
        for r_idx, f_lbl in enumerate(show_f):
            src_row = facings.index(f_lbl)
            ry = cy + r_idx * fh
            im.alpha_composite(sheet.crop((0, src_row * fh, cols * fw, (src_row + 1) * fh)), (ox, ry))
            d.text((pad_x + 4, ry + fh // 2 - 6), f_lbl.upper(), fill=(195, 210, 225, 255), font=flbl)
            for c in range(cols):
                rx = ox + c * fw
                d.rectangle((rx, ry, rx + fw - 1, ry + fh - 1), outline=(65, 76, 88, 145), width=1)
                d.line([(rx + ax - 4, ry + ay), (rx + ax + 4, ry + ay)], fill=(255, 55, 200, 205), width=1)
                d.line([(rx + ax, ry + ay - 4), (rx + ax, ry + ay + 4)], fill=(255, 55, 200, 205), width=1)
        cy += len(show_f) * fh + row_gap
    im.save(out_path, "PNG", optimize=True)


def render_scale_lineup(roster: list[dict[str, Any]], built_sheets: dict[str, tuple[Image.Image, list[str], dict[str, Any]]], out_path: str) -> None:
    """Render a clean side-by-side proportional scale lineup across all compiled tokens at 128x64 reference density."""
    items = [s for s in roster if s["id"] in built_sheets]
    if not items:
        return
    pad, hdr_h, foot_y = 28, 48, 250
    rendered_tokens: list[tuple[str, Image.Image, float, float, int]] = []
    flbl = load_font(11, bold=True)
    for spec in items:
        cid = spec["id"]
        fw, fh = spec["frame"]
        ax, ay = spec["anchor"]
        scale = float(spec.get("grid_size", 1)) * (128.0 / float(spec["tile_size"]))
        sheet_im, facings, _ = built_sheets[cid]
        sw_row = facings.index("sw")
        fr = sheet_im.crop((0, sw_row * fh, fw, (sw_row + 1) * fh))
        nw, nh = max(2, int(round(fw * scale))), max(2, int(round(fh * scale)))
        fr = fr.resize((nw, nh), Image.LANCZOS)
        lbl = f"{spec['name']} (ts={spec['tile_size']})"
        lbl_w = int(len(lbl) * 6.8) + 8
        slot_w = max(nw, lbl_w)
        rendered_tokens.append((lbl, fr, ax * scale, ay * scale, slot_w))

    total_w = pad * 2 + sum(sw + 24 for _, _, _, _, sw in rendered_tokens)
    canvas = Image.new("RGBA", (max(820, total_w), foot_y + 72), (16, 20, 26, 255))
    d = ImageDraw.Draw(canvas, "RGBA")
    fhdr = load_font(15, bold=True)
    d.text((16, 12), "Proportional Scale Lineup (128x64 reference scale = grid_size * 128 / tile_size; dashed line = 90px wall height)", fill=(235, 242, 248, 255), font=fhdr)
    d.line([(16, foot_y), (canvas.width - 16, foot_y)], fill=(255, 55, 200, 180), width=2)
    for x in range(16, canvas.width - 16, 14):
        d.line([(x, foot_y - 90), (min(x + 8, canvas.width - 16), foot_y - 90)], fill=(120, 200, 240, 130), width=1)

    cx = pad
    for label, fr, sax, say, slot_w in rendered_tokens:
        center_x = cx + slot_w * 0.5
        px = int(round(center_x - sax))
        py = int(round(foot_y - say))
        canvas.alpha_composite(fr, (max(0, px), max(hdr_h, py)))
        lbl_w = int(len(label) * 6.6)
        d.text((int(round(center_x - lbl_w * 0.5)), foot_y + 12), label, fill=(230, 238, 245, 255), font=flbl)
        cx += slot_w + 24
    canvas.save(out_path, "PNG", optimize=True)


def build_effective_spec(spec: dict[str, Any], idle_frames: int, run_frames: int) -> dict[str, Any]:
    eff = copy.deepcopy(spec)
    idle_fps = 6 if idle_frames == 8 else 5
    base_run_fps = int(eff.get("animations", {}).get("run", {}).get("fps", 12))
    run_fps = 12 if run_frames == 8 else base_run_fps
    if eff["tier"] == "pc_full":
        eff["cols"] = idle_frames + run_frames + 6
        eff["animations"] = {
            "idle": {"start": 0, "count": idle_frames, "fps": idle_fps, "loop": True},
            "run": {"start": idle_frames, "count": run_frames, "fps": run_fps, "loop": True},
            "jump": {"start": idle_frames + run_frames, "count": 4, "fps": 10, "loop": False},
            "prone": {"start": idle_frames + run_frames + 4, "count": 1, "fps": 1, "loop": True},
            "unconscious": {"start": idle_frames + run_frames + 5, "count": 1, "fps": 1, "loop": True},
        }
    else:
        eff["cols"] = idle_frames + run_frames
        eff["animations"] = {
            "idle": {"start": 0, "count": idle_frames, "fps": idle_fps, "loop": True},
            "run": {"start": idle_frames, "count": run_frames, "fps": run_fps, "loop": True},
        }
    return eff


def compile_character(
    spec: dict[str, Any],
    raw_dir: str,
    out_dir: str,
    placeholder: bool,
    partial_fallback: bool,
    overrides: dict[str, Any],
    pc_8dir: bool | None = None,
    idle_frames_arg: int | None = None,
    run_frames_arg: int | None = None,
    enforce_gait: bool = True,
    target_map_tile_w: int = 256,
) -> tuple[Image.Image, list[str], dict[str, Any], dict[str, Any]]:
    cid = spec["id"]
    fw, fh = spec["frame"]
    ax, ay = spec["anchor"]
    is_pc = spec["tier"] == "pc_full"
    quad = bool(spec.get("quadruped", False))
    body_band = (0.15, 0.90) if quad else (0.25, 0.85)
    char_ov = overrides.get(cid, {})
    strips_needed = ["idle", "run", "jump_status"] if is_pc else ["idle", "run"]
    # A roster entry may pin its own layout (`pc_8dir`, `idle_frames`, `run_frames`); CLI flags win.
    if pc_8dir is None and isinstance(spec.get("pc_8dir"), bool):
        pc_8dir = spec["pc_8dir"]
    if idle_frames_arg is None and spec.get("idle_frames") in (4, 8):
        idle_frames_arg = spec["idle_frames"]
    if run_frames_arg is None and spec.get("run_frames") in (6, 8):
        run_frames_arg = spec["run_frames"]

    cardinals_present = all(os.path.exists(os.path.join(raw_dir, cid, f"{f}_{sk}.png")) for f in ("s", "w", "n") for sk in strips_needed)
    use_8dir = is_pc and (pc_8dir is True or (pc_8dir is None and cardinals_present))
    facings = FACINGS_8 if use_8dir else FACINGS_4
    base_facings = BASE_FACINGS_8 if use_8dir else BASE_FACINGS_4
    mirror_map = MIRROR_MAP_8 if use_8dir else MIRROR_MAP_4

    if idle_frames_arg in (4, 8):
        idle_frames = idle_frames_arg
    elif placeholder:
        idle_frames = 8
    else:
        wide_idles = existing_idles = 0
        for f in base_facings:
            ip = os.path.join(raw_dir, cid, f"{f}_idle.png")
            if os.path.exists(ip):
                existing_idles += 1
                with Image.open(ip) as probe:
                    if probe.width / max(1, probe.height) >= 1.35:
                        wide_idles += 1
        if existing_idles > 0 and wide_idles == existing_idles:
            idle_frames = 8
        elif wide_idles == 0:
            idle_frames = 4
        else:
            raise ValueError(f"Mixed 4f/8f idle strips for '{cid}' ({wide_idles}/{existing_idles} wide)")

    if run_frames_arg in (6, 8):
        run_frames = 6 if quad else run_frames_arg
    elif placeholder:
        run_frames = 6 if quad else 8
    else:
        wide_runs = existing_runs = 0
        for f in base_facings:
            rp = os.path.join(raw_dir, cid, f"{f}_run.png")
            if os.path.exists(rp):
                existing_runs += 1
                with Image.open(rp) as probe:
                    if probe.width / max(1, probe.height) >= 1.65:
                        wide_runs += 1
        if existing_runs > 0 and wide_runs == existing_runs:
            run_frames = 8
        elif wide_runs == 0:
            run_frames = 6
        else:
            raise ValueError(f"Mixed 6f/8f run strips for '{cid}' ({wide_runs}/{existing_runs} 16:9 wide)")

    eff_spec = build_effective_spec(spec, idle_frames, run_frames)
    cols = eff_spec["cols"]

    raw_cells: dict[tuple[str, str], list[Image.Image]] = {}
    raw_metrics: dict[tuple[str, str], list[dict[str, Any]]] = {}
    cleanup_modes: dict[str, str] = {}

    for facing in base_facings:
        for sk in strips_needed:
            gcols, grows = ((4, 2) if idle_frames == 8 else (2, 2)) if sk == "idle" else ((4, 2) if run_frames == 8 else (3, 2)) if sk == "run" else (3, 2)
            fpath = os.path.join(raw_dir, cid, f"{facing}_{sk}.png")
            if placeholder:
                grid_im, mode = make_placeholder_grid(eff_spec, sk, facing, idle_frames, run_frames), "placeholder"
            elif os.path.exists(fpath):
                grid_im, mode = clean_sheet_alpha(load_raw_rgba(fpath))
            elif partial_fallback:
                grid_im, mode = make_placeholder_grid(eff_spec, sk, facing, idle_frames, run_frames), "placeholder_fallback"
            else:
                raise FileNotFoundError(f"Missing raw sprite strip: {fpath}")
            cleanup_modes[f"{facing}_{sk}"] = mode
            cells = slice_grid(grid_im, gcols, grows)
            raw_cells[(facing, sk)] = cells
            raw_metrics[(facing, sk)] = [analyze_cell_metrics(c, body_band=body_band) for c in cells]

    all_idle_ms = [m for f in base_facings for m in raw_metrics[(f, "idle")] if not m.get("empty")]
    med_idle_h = statistics.median(m["norm_h"] for m in all_idle_ms)
    med_idle_w = statistics.median(m["norm_w"] for m in all_idle_ms)

    def scale_for_height(mh: float, mw: float, target_h: float, target_w: float) -> float:
        if quad:
            s = min(target_w / max(1.0, mw), target_h / max(1.0, mh))
        else:
            s = target_h / max(1.0, mh)
            if mw * s > target_w:
                s = target_w / max(1.0, mw)
        return s * float(char_ov.get("scale", 1.0))

    sheet = Image.new("RGBA", (cols * fw, len(facings) * fh), (0, 0, 0, 0))
    frame_logs: dict[str, list[dict[str, Any]]] = {}

    for facing in base_facings:
        row_idx = facings.index(facing)
        placed_frames: list[Image.Image] = []
        flogs: list[dict[str, Any]] = []

        f_idle_ms = [m for m in raw_metrics[(facing, "idle")] if not m.get("empty")]
        idle_scale = scale_for_height(statistics.median(m["norm_h"] for m in f_idle_ms), statistics.median(m["norm_w"] for m in f_idle_ms), eff_spec["target_idle_h"], eff_spec["target_idle_w"])

        run_ms = [m for m in raw_metrics[(facing, "run")] if not m.get("empty")]
        run_scale = scale_for_height(statistics.median(m["norm_h"] for m in run_ms), statistics.median(m["norm_w"] for m in run_ms), eff_spec["target_idle_h"] * (0.98 if quad else 0.96), eff_spec["target_idle_w"] * 1.06) * float(char_ov.get("run_scale", 1.0))

        for i in range(idle_frames):
            fr, log = render_normalized_frame(raw_cells[(facing, "idle")][i], raw_metrics[(facing, "idle")][i], idle_scale, fw, fh, ax, ay, pose_kind="idle", vertical_lift_px=0.0)
            placed_frames.append(fr)
            flogs.append({"col": i, "pose": "idle", **log})

        f_scale = fh / 112.0
        if run_frames == 8 and not quad:
            gfoots = [raw_metrics[(facing, "run")][k]["norm_foot_y"] for k in (0, 1, 2, 4, 5, 6) if not raw_metrics[(facing, "run")][k].get("empty")]
            ref_run_foot = statistics.median(gfoots) if gfoots else max(m["norm_foot_y"] for m in run_ms)
        else:
            ref_run_foot = max(m["norm_foot_y"] for m in run_ms)

        for i in range(run_frames):
            m = raw_metrics[(facing, "run")][i]
            raw_lift = max(0.0, (ref_run_foot - m["norm_foot_y"]) * run_scale) if not m.get("empty") else 0.0
            if run_frames == 8 and not quad:
                lift_px = min(8.0 * f_scale, max(3.5 * f_scale, raw_lift)) if i in (3, 7) else 0.0
            else:
                lift_px = min(5.0 * f_scale, raw_lift)
            fr, log = render_normalized_frame(raw_cells[(facing, "run")][i], m, run_scale, fw, fh, ax, ay, pose_kind="run", vertical_lift_px=lift_px)
            placed_frames.append(fr)
            flogs.append({"col": idle_frames + i, "pose": "run", **log})

        if is_pc:
            js_cells, js_ms = raw_cells[(facing, "jump_status")], raw_metrics[(facing, "jump_status")]
            grounded_hs = [js_ms[k]["norm_h"] for k in (0, 3) if not js_ms[k].get("empty")]
            jump_scale = idle_scale
            if grounded_hs:
                jump_scale = max(idle_scale * 0.75, min(idle_scale * 1.45, (eff_spec["target_idle_h"] * 0.86) / max(1.0, statistics.median(grounded_hs)) * float(char_ov.get("scale", 1.0))))
            jump_scale *= float(char_ov.get("jump_scale", 1.0))
            ground_ref_y = statistics.median([js_ms[k]["norm_foot_y"] for k in (0, 3) if not js_ms[k].get("empty")] or [424.0])
            jump_poses = [
                (0, "jump_crouch", (0.0, 0.0)), (1, "jump_takeoff", (6.0 * f_scale, 12.0 * f_scale)),
                (2, "jump_apex", (13.0 * f_scale, 20.0 * f_scale)), (3, "jump_land", (0.0, 0.0)),
                (4, "prone", (0.0, 0.0)), (5, "unconscious", (0.0, 0.0)),
            ]
            for idx, pkind, (min_l, max_l) in jump_poses:
                m = js_ms[idx]
                if max_l > 0.0 and not m.get("empty"):
                    raw_lift = (ground_ref_y - m["norm_foot_y"]) * jump_scale
                    lift_px = min(max(min_l, min(max_l, raw_lift if raw_lift > 2.0 else (min_l + max_l) * 0.5)), max(0.0, ay - m["norm_h"] * jump_scale - 2.0))
                else:
                    lift_px = 0.0
                if pkind in ("prone", "unconscious"):
                    m = analyze_cell_metrics(js_cells[idx], body_band=(0.10, 0.95))
                    p_scale = max(idle_scale * 0.80, min(idle_scale * 1.25, (eff_spec["target_idle_h"] * 1.02) / max(1.0, m["norm_w"]) * float(char_ov.get("prone_scale", 1.0))))
                else:
                    p_scale = jump_scale
                fr, log = render_normalized_frame(js_cells[idx], m, p_scale, fw, fh, ax, ay, pose_kind=pkind, vertical_lift_px=lift_px)
                placed_frames.append(fr)
                flogs.append({"col": idle_frames + run_frames + idx, "pose": pkind, **log})

        mirror_facing = mirror_map.get(facing)
        mirror_row = facings.index(mirror_facing) if mirror_facing is not None else None
        for c_idx, fr in enumerate(placed_frames):
            sheet.paste(fr, (c_idx * fw, row_idx * fh))
            if mirror_row is not None:
                sheet.paste(zero_transparent_rgb(fr.transpose(Image.FLIP_LEFT_RIGHT)), (c_idx * fw, mirror_row * fh))
        frame_logs[facing] = flogs

    meta = {
        "frame": [fw, fh],
        "anchor": [ax, ay],
        "tile_size": eff_spec["tile_size"],
        "facings": facings,
        "animations": eff_spec["animations"],
        "credits": eff_spec.get("credits", f"foundry-isomap isometric token ({eff_spec['name']})"),
    }
    pnginfo = PngInfo()
    pnginfo.add_text("isomap", json.dumps(meta, separators=(",", ":")))

    out_png = os.path.join(out_dir, f"{cid}.png")
    sheet = zero_transparent_rgb(sheet)
    sheet.save(out_png, "PNG", optimize=True, pnginfo=pnginfo)

    verify = verify_spritesheet_png(out_png, eff_spec, facings, enforce_gait=enforce_gait, target_map_tile_w=target_map_tile_w)
    render_individual_qc(sheet, eff_spec, facings, os.path.join(out_dir, f"{cid}_qc.png"))
    return sheet, facings, eff_spec, {
        "id": cid, "output": out_png, "idle_frames": idle_frames, "run_frames": run_frames,
        "cols": cols, "facings": facings, "cleanup_modes": cleanup_modes,
        "med_idle_norm": [round(med_idle_w, 1), round(med_idle_h, 1)], "verify": verify, "frames": frame_logs,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Compile, verify, and render QC sheets for foundry-isomap token spritesheets from roster.json.")
    ap.add_argument("--roster", required=True, help="Path to roster.json describing character specs.")
    ap.add_argument("--raw-dir", required=True, help="Directory containing <character_id>/<facing>_<strip>.png raw strips.")
    ap.add_argument("--out-dir", required=True, help="Output build directory for compiled PNGs & QC sheets.")
    ap.add_argument("--only", nargs="+", default=None, help="Optional subset of character IDs (space- or comma-separated).")
    ap.add_argument("--idle-frames", type=int, choices=(4, 8), default=None, help="Force 4f or 8f idle (default: auto-detect).")
    ap.add_argument("--run-frames", type=int, choices=(6, 8), default=None, help="Force 6f or 8f bipedal run (default: auto-detect).")
    ap.add_argument("--pc-8dir", action="store_true", default=None, help="Force 8-facing layout for PCs.")
    ap.add_argument("--map-tile-width", type=int, default=256, help="Target map tileWidth for resample.MAX_OUTPUT_PIXELS check (default: 256).")
    ap.add_argument("--placeholder", action="store_true", help="Synthesize procedural placeholder grids to smoke-test.")
    ap.add_argument("--partial-fallback", action="store_true", help="Use raw grids where present and placeholders where missing.")
    ap.add_argument("--overrides", default=None, help="Optional JSON file with per-character scale overrides.")
    ap.add_argument("--allow-gait-warnings", action="store_true", help="Report gait failures as warnings instead of hard errors.")
    ap.add_argument("--deploy-dir", default=None, help="Optional Foundry Data directory to deploy final <id>.png files.")
    args = ap.parse_args()

    with open(args.roster, "r", encoding="utf-8") as f:
        roster_doc = json.load(f)
    roster: list[dict[str, Any]] = roster_doc["characters"] if isinstance(roster_doc, dict) else roster_doc

    overrides: dict[str, Any] = {}
    if args.overrides and os.path.exists(args.overrides):
        with open(args.overrides, "r", encoding="utf-8") as f:
            overrides = json.load(f)

    os.makedirs(args.out_dir, exist_ok=True)
    only_set = {tok.strip() for a in args.only for tok in a.split(",") if tok.strip()} if args.only else None
    targets = [s for s in roster if only_set is None or s["id"] in only_set]
    if not targets:
        sys.exit("No matching characters in roster.")

    built_sheets: dict[str, tuple[Image.Image, list[str], dict[str, Any]]] = {}
    full_report: dict[str, Any] = {"ok": True, "characters": {}}
    for spec in targets:
        sheet, facings, eff_spec, rep = compile_character(
            spec, args.raw_dir, args.out_dir, args.placeholder, args.partial_fallback, overrides,
            pc_8dir=args.pc_8dir, idle_frames_arg=args.idle_frames, run_frames_arg=args.run_frames,
            enforce_gait=(not args.allow_gait_warnings), target_map_tile_w=args.map_tile_width,
        )
        built_sheets[spec["id"]] = (sheet, facings, eff_spec)
        full_report["characters"][spec["id"]] = rep
        v = rep["verify"]
        if not v["ok"]:
            full_report["ok"] = False
        gb = " ".join(f"{f}:{g['mean_leg_iou']:.2f}" for f, g in v.get("gait", {}).items())
        print(f"[{'PASS' if v['ok'] else 'FAIL'}] {spec['id']:20s} | {v['size'][0]:4d}x{v['size'][1]:4d} | {v['cols']:2d}x{v['rows']} | r{args.map_tile_width}={v['resamp_px']/1e6:.2f}M | {v['bytes']:7d} B | gait=[{gb}] | errors={v['errors']}")

    with open(os.path.join(args.out_dir, "spritesheet_validation_report.json"), "w", encoding="utf-8") as f:
        json.dump(full_report, f, indent=2)

    render_combined_qc(roster, built_sheets, os.path.join(args.out_dir, "all_spritesheets_qc.png"))
    render_scale_lineup(roster, built_sheets, os.path.join(args.out_dir, "scale_lineup.png"))
    print("Rendered all_spritesheets_qc.png and scale_lineup.png.")

    if not full_report["ok"]:
        sys.exit("Spritesheet validation FAILED! See spritesheet_validation_report.json.")

    if args.deploy_dir:
        ddir = os.path.expanduser(args.deploy_dir)
        os.makedirs(ddir, exist_ok=True)
        for spec in targets:
            src = os.path.join(args.out_dir, f"{spec['id']}.png")
            dst = os.path.join(ddir, f"{spec['id']}.png")
            shutil.copy2(src, dst)
            print(f"Deployed {dst} ({os.path.getsize(dst)} bytes)")


if __name__ == "__main__":
    main()
