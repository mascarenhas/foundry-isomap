#!/usr/bin/env python3
"""Generate canonical 512x512 RGBA 2:1 isometric wireframe geometry guides for foundry-isomap v2.

Authoring canvas convention (native 2x HiDPI projection 256x128; 1x = 128x64):
  - Canvas: 512 x 512 transparent RGBA (zero text inside guide PNGs so image generators never leak labels)
  - Ground center: (256, 352)
  - Diamond vertices (2x):
      Top    (x-0.5, y-0.5): (256, 288)
      Right  (x+0.5, y-0.5): (384, 352)
      Bottom (x+0.5, y+0.5): (256, 416)
      Left   (x-0.5, y+0.5): (128, 352)
  - Cardinal edge midpoints (2x, for v2 midpoint bevels wall-nw/ne/se/sw):
      Grid N ( 0.0, -0.5): (320, 320)
      Grid E (+0.5,  0.0): (320, 384)
      Grid S ( 0.0, +0.5): (192, 384)
      Grid W (-0.5,  0.0): (192, 320)
  - Upright wall height: 176 px (88 px at 1x); railing height: 68 px (34 px at 1x).

Usage:
  python3 make_tile_guides.py --out-dir ./guides
  python3 make_tile_guides.py --out-dir ./guides --set bevels --contact-sheet ./guides/_contact.png
"""
from __future__ import annotations

import argparse
import os
from typing import Callable

from PIL import Image, ImageDraw, ImageFont

W, H = 512, 512
GX, GY = 256, 352

# Diamond vertices at 2x scale
T = (256, 288)
R = (384, 352)
B = (256, 416)
L = (128, 352)

# Grid cardinal edge midpoints at 2x scale (v2 wall-nw/ne/se/sw)
MN = (320, 320)  # Grid N = (0, -0.5)
ME = (320, 384)  # Grid E = (+0.5, 0)
MS = (192, 384)  # Grid S = (0, +0.5)
MW = (192, 320)  # Grid W = (-0.5, 0)

WALL_H = 176
RAIL_H = 68
SKIRT_DROP = 52
POST = 0.22
BEVEL_THICK_Y = 24
BEVEL_THICK_X = 28

# High-contrast wireframe color palette (readable on light & dark viewers; zero text inside guides)
COL_REF_FILL = (0, 145, 200, 38)
COL_REF_LINE = (0, 120, 185, 195)
COL_CENTER = (20, 30, 50, 220)

COL_TOP_FACE = (245, 185, 55, 130)
COL_FRONT_FACE = (45, 175, 225, 110)
COL_SIDE_FACE = (225, 100, 55, 125)
COL_EDGE_BRIGHT = (18, 28, 48, 245)
COL_EDGE_ACCENT = (195, 105, 10, 240)
COL_EDGE_INNER = (10, 110, 160, 230)
COL_SKIRT_LINE = (180, 65, 20, 240)
COL_BASELINE = (220, 30, 160, 250)
COL_RAIL_FACE = (65, 205, 165, 95)
COL_RAIL_LINE = (15, 130, 95, 245)
COL_OPENING_FILL = (35, 210, 95, 90)
COL_OPENING_LINE = (10, 145, 55, 250)


def _add(p: tuple[float, float], v: tuple[float, float]) -> tuple[float, float]:
    return (p[0] + v[0], p[1] + v[1])


def _up(p: tuple[float, float], dh: float) -> tuple[float, float]:
    return (p[0], p[1] - dh)


def _lerp(a: tuple[float, float], b: tuple[float, float], t: float) -> tuple[float, float]:
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def draw_dashed_line(
    draw: ImageDraw.ImageDraw,
    a: tuple[float, float],
    b: tuple[float, float],
    fill: tuple[int, int, int, int],
    width: int = 2,
    dash: float = 8.0,
    gap: float = 6.0,
) -> None:
    dx, dy = b[0] - a[0], b[1] - a[1]
    dist = (dx * dx + dy * dy) ** 0.5
    if dist < 1e-6:
        return
    step = dash + gap
    pos = 0.0
    while pos < dist:
        t0 = pos / dist
        t1 = min(pos + dash, dist) / dist
        draw.line(
            [(a[0] + dx * t0, a[1] + dy * t0), (a[0] + dx * t1, a[1] + dy * t1)],
            fill=fill,
            width=width,
        )
        pos += step


def new_canvas() -> tuple[Image.Image, ImageDraw.ImageDraw]:
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    return im, ImageDraw.Draw(im, "RGBA")


def draw_ground_reference(draw: ImageDraw.ImageDraw, strong: bool = False, show_midpoints: bool = False) -> None:
    fill = (0, 210, 255, 58) if strong else COL_REF_FILL
    outline = COL_EDGE_BRIGHT if strong else COL_REF_LINE
    w = 3 if strong else 2
    draw.polygon([T, R, B, L], fill=fill)
    draw.line([T, R, B, L, T], fill=outline, width=w)
    sub_col = (0, 220, 255, 120) if strong else (0, 200, 240, 55)
    for frac in (0.25, 0.5, 0.75):
        draw.line([_lerp(T, L, frac), _lerp(R, B, frac)], fill=sub_col, width=1)
        draw.line([_lerp(T, R, frac), _lerp(L, B, frac)], fill=sub_col, width=1)
    if show_midpoints:
        for mx, my in (MN, ME, MS, MW):
            draw.ellipse((mx - 3, my - 3, mx + 3, my + 3), fill=(195, 105, 10, 210))
    draw.line([(GX - 10, GY), (GX + 10, GY)], fill=COL_CENTER, width=2)
    draw.line([(GX, GY - 10), (GX, GY + 10)], fill=COL_CENTER, width=2)


# ---------------------------------------------------------------------------
# Standard Orthogonal Floor, Wall, Door, Corner, Column & Prop Guides
# ---------------------------------------------------------------------------

def make_floor_diamond() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=True)
    for vx, vy in (T, R, B, L):
        draw.ellipse((vx - 4, vy - 4, vx + 4, vy + 4), fill=COL_EDGE_ACCENT)
    return im


def make_catwalk_skirt() -> Image.Image:
    im, draw = new_canvas()
    L_drop, B_drop, R_drop = (L[0], L[1] + SKIRT_DROP), (B[0], B[1] + SKIRT_DROP), (R[0], R[1] + SKIRT_DROP)
    L_rim, B_rim, R_rim = (L[0], L[1] + 18), (B[0], B[1] + 18), (R[0], R[1] + 18)
    draw.polygon([L, B, B_drop, L_drop], fill=(255, 115, 50, 48))
    draw.polygon([B, R, R_drop, B_drop], fill=(230, 90, 40, 62))
    draw.polygon([L, B, B_rim, L_rim], fill=(255, 155, 70, 95))
    draw.polygon([B, R, R_rim, B_rim], fill=(220, 120, 50, 115))
    for p in (L, _lerp(L, B, 0.5), B, _lerp(B, R, 0.5), R):
        draw.line([p, (p[0], p[1] + SKIRT_DROP)], fill=COL_SKIRT_LINE, width=2)
    draw.line([L_rim, B_rim, R_rim], fill=COL_EDGE_ACCENT, width=2)
    draw_dashed_line(draw, L_drop, B_drop, COL_SKIRT_LINE, width=2)
    draw_dashed_line(draw, B_drop, R_drop, COL_SKIRT_LINE, width=2)
    draw_ground_reference(draw, strong=True)
    return im


def _draw_wall_S_prism(draw: ImageDraw.ImageDraw, with_door: bool = False) -> None:
    T_in, R_in = _add(T, (-32, 16)), _add(R, (-32, 16))
    T_top, R_top = _up(T, WALL_H), _up(R, WALL_H)
    T_in_top, R_in_top = _up(T_in, WALL_H), _up(R_in, WALL_H)

    draw_dashed_line(draw, T, R, (200, 220, 240, 110), width=1)
    draw_dashed_line(draw, T, T_top, (200, 220, 240, 110), width=1)
    draw.polygon([T_in_top, R_in_top, R_in, T_in], fill=COL_FRONT_FACE)
    draw.polygon([R_in_top, R_top, R, R_in], fill=COL_SIDE_FACE)
    draw.polygon([T_top, R_top, R_in_top, T_in_top], fill=COL_TOP_FACE)
    for frac in (0.25, 0.5, 0.75):
        draw.line([_lerp(T_in, R_in, frac), _lerp(T_in_top, R_in_top, frac)], fill=(120, 235, 255, 90), width=1)
    draw.line([T_in, R_in, R, R_top, T_top, T_in_top, T_in], fill=COL_EDGE_BRIGHT, width=3)
    draw.line([T_in_top, R_in_top, R_top], fill=COL_EDGE_BRIGHT, width=2)
    draw.line([R_in_top, R_in], fill=COL_EDGE_BRIGHT, width=2)

    if with_door:
        open_h = WALL_H - 34
        d0_in, d1_in = _lerp(T_in, R_in, POST), _lerp(T_in, R_in, 1.0 - POST)
        d0_in_top, d1_in_top = _up(d0_in, open_h), _up(d1_in, open_h)
        d0_out, d1_out = _lerp(T, R, POST), _lerp(T, R, 1.0 - POST)
        d0_out_top, d1_out_top = _up(d0_out, open_h), _up(d1_out, open_h)
        draw.polygon([d0_in, d1_in, d1_in_top, d0_in_top], fill=COL_OPENING_FILL)
        draw.line([d0_in, d0_in_top, d1_in_top, d1_in, d0_in], fill=COL_OPENING_LINE, width=3)
        draw_dashed_line(draw, d0_out, d0_out_top, COL_OPENING_LINE, width=2)
        draw_dashed_line(draw, d0_out_top, d1_out_top, COL_OPENING_LINE, width=2)
        draw_dashed_line(draw, d1_out_top, d1_out, COL_OPENING_LINE, width=2)
        for a, b in ((d0_in, d0_out), (d1_in, d1_out), (d0_in_top, d0_out_top), (d1_in_top, d1_out_top)):
            draw.line([a, b], fill=COL_OPENING_LINE, width=2)


def make_wall_S() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=False)
    _draw_wall_S_prism(draw, with_door=False)
    return im


def make_door_S() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=False)
    _draw_wall_S_prism(draw, with_door=True)
    return im


def make_door_E() -> Image.Image:
    return make_door_S().transpose(Image.FLIP_LEFT_RIGHT)


def make_wall_N() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=False)
    L_in, B_in = _add(L, (32, -16)), _add(B, (32, -16))
    L_top, B_top = _up(L, WALL_H), _up(B, WALL_H)
    L_in_top, B_in_top = _up(L_in, WALL_H), _up(B_in, WALL_H)
    draw_dashed_line(draw, L_in, B_in, (200, 220, 240, 100), width=1)
    draw_dashed_line(draw, L_in, L_in_top, (200, 220, 240, 100), width=1)
    draw.polygon([L_top, B_top, B, L], fill=COL_FRONT_FACE)
    draw.polygon([B_top, B_in_top, B_in, B], fill=COL_SIDE_FACE)
    draw.polygon([L_top, L_in_top, B_in_top, B_top], fill=COL_TOP_FACE)
    for frac in (0.25, 0.5, 0.75):
        draw.line([_lerp(L, B, frac), _lerp(L_top, B_top, frac)], fill=(120, 235, 255, 90), width=1)
    draw.line([L, B, B_in, B_in_top, L_in_top, L_top, L], fill=COL_EDGE_BRIGHT, width=3)
    draw.line([L_top, B_top, B_in_top], fill=COL_EDGE_ACCENT, width=2)
    draw.line([B_top, B], fill=COL_EDGE_INNER, width=2)
    draw.line([L, B], fill=COL_EDGE_ACCENT, width=3)
    return im


def make_corner_S() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=False)
    L_in, R_in, C_in = _add(L, (32, 16)), _add(R, (-32, 16)), _add(T, (0, 32))
    L_top, T_top, R_top = _up(L, WALL_H), _up(T, WALL_H), _up(R, WALL_H)
    L_in_top, C_in_top, R_in_top = _up(L_in, WALL_H), _up(C_in, WALL_H), _up(R_in, WALL_H)
    draw.polygon([L_in_top, C_in_top, C_in, L_in], fill=(0, 200, 245, 82))
    draw.polygon([C_in_top, R_in_top, R_in, C_in], fill=(0, 235, 255, 68))
    draw.polygon([L_top, L_in_top, L_in, L], fill=COL_SIDE_FACE)
    draw.polygon([R_in_top, R_top, R, R_in], fill=COL_SIDE_FACE)
    draw.polygon([L_top, T_top, R_top, R_in_top, C_in_top, L_in_top], fill=COL_TOP_FACE)
    draw.line([L, L_in, C_in, R_in, R, R_top, T_top, L_top, L], fill=COL_EDGE_BRIGHT, width=3)
    draw.line([L_top, L_in_top, C_in_top, R_in_top, R_top], fill=COL_EDGE_ACCENT, width=2)
    for a, b in ((L_in_top, L_in), (C_in_top, C_in), (R_in_top, R_in)):
        draw.line([a, b], fill=COL_EDGE_INNER, width=2)
    return im


def make_corner_N() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=False)
    L_in, R_in, C_in = _add(L, (32, -16)), _add(R, (-32, -16)), _add(B, (0, -32))
    L_top, B_top, R_top = _up(L, WALL_H), _up(B, WALL_H), _up(R, WALL_H)
    L_in_top, C_in_top, R_in_top = _up(L_in, WALL_H), _up(C_in, WALL_H), _up(R_in, WALL_H)
    draw.polygon([L_top, B_top, B, L], fill=(0, 210, 250, 78))
    draw.polygon([B_top, R_top, R, B], fill=(0, 175, 225, 92))
    draw.polygon([L_top, L_in_top, C_in_top, R_in_top, R_top, B_top], fill=COL_TOP_FACE)
    draw.line([L, B, R, R_top, R_in_top, C_in_top, L_in_top, L_top, L], fill=COL_EDGE_BRIGHT, width=3)
    draw.line([L_top, B_top, R_top], fill=COL_EDGE_ACCENT, width=2)
    draw.line([B_top, B], fill=COL_EDGE_INNER, width=2)
    draw.line([L, B, R], fill=COL_EDGE_ACCENT, width=3)
    return im


def make_column() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=False)
    pT, pR, pB, pL = T, _add(T, (32, 16)), _add(T, (0, 32)), _add(T, (-32, 16))
    pT_t, pR_t, pB_t, pL_t = _up(pT, WALL_H), _up(pR, WALL_H), _up(pB, WALL_H), _up(pL, WALL_H)
    draw.polygon([pL_t, pB_t, pB, pL], fill=(0, 215, 255, 82))
    draw.polygon([pB_t, pR_t, pR, pB], fill=(255, 130, 65, 78))
    draw.polygon([pT_t, pR_t, pB_t, pL_t], fill=COL_TOP_FACE)
    draw.line([pL, pB, pR, pR_t, pT_t, pL_t, pL], fill=COL_EDGE_BRIGHT, width=3)
    draw.line([pL_t, pB_t, pR_t], fill=COL_EDGE_ACCENT, width=2)
    draw.line([pB_t, pB], fill=COL_EDGE_INNER, width=2)
    return im


def make_prop_center() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, strong=True)
    scale = 0.75
    pT, pR, pB, pL = (GX, GY - 64 * scale), (GX + 128 * scale, GY), (GX, GY + 64 * scale), (GX - 128 * scale, GY)
    prop_h, tall_h = 144, 192
    pT_t, pR_t, pB_t, pL_t = _up(pT, prop_h), _up(pR, prop_h), _up(pB, prop_h), _up(pL, prop_h)
    draw.polygon([pL_t, pB_t, pB, pL], fill=(255, 180, 60, 40))
    draw.polygon([pB_t, pR_t, pR, pB], fill=(235, 140, 50, 52))
    draw.polygon([pT_t, pR_t, pB_t, pL_t], fill=(255, 220, 100, 55))
    draw.line([pT, pR, pB, pL, pT], fill=COL_EDGE_ACCENT, width=2)
    draw.line([pL, pL_t, pT_t, pR_t, pR], fill=COL_EDGE_BRIGHT, width=2)
    draw.line([pL_t, pB_t, pR_t], fill=COL_EDGE_ACCENT, width=2)
    draw.line([pB, pB_t], fill=COL_EDGE_INNER, width=2)
    tT, tR, tB, tL = _up(pT, tall_h), _up(pR, tall_h), _up(pB, tall_h), _up(pL, tall_h)
    for a, b in ((tT, tR), (tR, tB), (tB, tL), (tL, tT)):
        draw_dashed_line(draw, a, b, (175, 25, 135, 210), width=2)
    draw_dashed_line(draw, (GX, GY), (GX, GY - tall_h), (25, 35, 55, 165), width=1)
    return im


def make_prop_2x2() -> Image.Image:
    """2x2 multi-cell upright prop footprint guide (e.g. boulder, statue, altar, console bank)."""
    im, draw = new_canvas()
    # 2x2 diamond centered at (256, 368), span 440x220 inside 512x512 canvas
    cx, cy = GX, 372
    hw, hh = 216, 108
    pT, pR, pB, pL = (cx, cy - hh), (cx + hw, cy), (cx, cy + hh), (cx - hw, cy)
    draw.polygon([pT, pR, pB, pL], fill=(0, 210, 255, 52))
    draw.line([pT, pR, pB, pL, pT], fill=COL_EDGE_BRIGHT, width=3)
    # 2x2 cell divider cross inside footprint
    draw.line([_lerp(pT, pL, 0.5), _lerp(pR, pB, 0.5)], fill=COL_REF_LINE, width=2)
    draw.line([_lerp(pT, pR, 0.5), _lerp(pL, pB, 0.5)], fill=COL_REF_LINE, width=2)
    # Upright 2x2 volume box (height 210px)
    h2 = 210
    tT, tR, tB, tL = _up(pT, h2), _up(pR, h2), _up(pB, h2), _up(pL, h2)
    draw.polygon([tL, tB, pB, pL], fill=(255, 180, 60, 34))
    draw.polygon([tB, tR, pR, pB], fill=(235, 140, 50, 44))
    draw.polygon([tT, tR, tB, tL], fill=(255, 220, 100, 45))
    draw.line([pL, tL, tT, tR, pR], fill=COL_EDGE_BRIGHT, width=2)
    draw.line([tL, tB, tR], fill=COL_EDGE_ACCENT, width=2)
    draw.line([pB, tB], fill=COL_EDGE_INNER, width=2)
    draw.line([(cx - 10, cy), (cx + 10, cy)], fill=COL_BASELINE, width=2)
    draw.line([(cx, cy - 10), (cx, cy + 10)], fill=COL_BASELINE, width=2)
    return im


# ---------------------------------------------------------------------------
# v2 Midpoint Bevel (wall-nw/ne/se/sw) & Diagonal (wall-custom) Guides
# ---------------------------------------------------------------------------

def _draw_horizontal_wall_prism(
    draw: ImageDraw.ImageDraw,
    p_left: tuple[float, float],
    p_right: tuple[float, float],
    height: float,
    thick_dy: float,
    is_railing: bool = False,
) -> None:
    if thick_dy >= 0:
        back_l, back_r = p_left, p_right
        front_l, front_r = _add(p_left, (0, thick_dy)), _add(p_right, (0, thick_dy))
    else:
        front_l, front_r = p_left, p_right
        back_l, back_r = _add(p_left, (0, thick_dy)), _add(p_right, (0, thick_dy))

    bl_t, br_t = _up(back_l, height), _up(back_r, height)
    fl_t, fr_t = _up(front_l, height), _up(front_r, height)
    face_col = COL_RAIL_FACE if is_railing else COL_FRONT_FACE
    edge_col = COL_RAIL_LINE if is_railing else COL_EDGE_BRIGHT
    top_col = (145, 235, 195, 125) if is_railing else COL_TOP_FACE

    draw_dashed_line(draw, back_l, back_r, (180, 200, 220, 110), width=1)
    draw_dashed_line(draw, back_l, bl_t, (180, 200, 220, 110), width=1)
    draw_dashed_line(draw, back_r, br_t, (180, 200, 220, 110), width=1)
    draw.polygon([fl_t, fr_t, front_r, front_l], fill=face_col)
    draw.polygon([bl_t, br_t, fr_t, fl_t], fill=top_col)

    if is_railing:
        for frac in (0.0, 0.25, 0.5, 0.75, 1.0):
            draw.line([_lerp(front_l, front_r, frac), _lerp(fl_t, fr_t, frac)], fill=edge_col, width=3 if frac in (0.0, 0.5, 1.0) else 2)
        draw.line([_up(front_l, height * 0.52), _up(front_r, height * 0.52)], fill=edge_col, width=2)
    else:
        for frac in (0.25, 0.5, 0.75):
            draw.line([_lerp(front_l, front_r, frac), _lerp(fl_t, fr_t, frac)], fill=(120, 235, 255, 95), width=1)

    draw.line([front_l, front_r, fr_t, br_t, bl_t, fl_t, front_l], fill=edge_col, width=3)
    draw.line([fl_t, fr_t], fill=COL_EDGE_ACCENT if not is_railing else edge_col, width=2)
    draw.line([p_left, p_right], fill=COL_BASELINE, width=3)


def _draw_vertical_edgeon_prism(
    draw: ImageDraw.ImageDraw,
    p_top: tuple[float, float],
    p_bot: tuple[float, float],
    height: float,
    thick_dx: float,
    is_railing: bool = False,
) -> None:
    out_t, out_b = p_top, p_bot
    in_t, in_b = _add(p_top, (thick_dx, 0)), _add(p_bot, (thick_dx, 0))
    out_t_top, out_b_top = _up(out_t, height), _up(out_b, height)
    in_t_top, in_b_top = _up(in_t, height), _up(in_b, height)

    face_col = COL_RAIL_FACE if is_railing else COL_SIDE_FACE
    edge_col = COL_RAIL_LINE if is_railing else COL_EDGE_BRIGHT
    top_col = (145, 235, 195, 125) if is_railing else COL_TOP_FACE

    draw_dashed_line(draw, out_t, out_t_top, (180, 200, 220, 110), width=1)
    draw_dashed_line(draw, in_t, in_t_top, (180, 200, 220, 110), width=1)
    draw_dashed_line(draw, in_t, in_b, (180, 200, 220, 110), width=1)
    draw.polygon([in_b_top, out_b_top, out_b, in_b], fill=face_col)
    draw.polygon([in_t_top, out_t_top, out_b_top, in_b_top], fill=top_col)

    if is_railing:
        for frac in (0.0, 0.5, 1.0):
            pb = _lerp(out_t, out_b, frac)
            draw.line([pb, _up(pb, height)], fill=edge_col, width=2)
    else:
        draw.line([in_b_top, in_b], fill=COL_EDGE_INNER, width=2)
        draw.line([out_b_top, out_b], fill=COL_EDGE_INNER, width=2)

    draw.line([in_b, out_b, out_b_top, out_t_top, in_t_top, in_b_top, in_b], fill=edge_col, width=3)
    draw.line([in_b_top, out_b_top], fill=COL_EDGE_ACCENT if not is_railing else edge_col, width=2)
    draw.line([p_top, p_bot], fill=COL_BASELINE, width=3)


def make_bevel_nw() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_horizontal_wall_prism(draw, MW, MN, WALL_H, +BEVEL_THICK_Y)
    return im


def make_bevel_se() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_horizontal_wall_prism(draw, MS, ME, WALL_H, -BEVEL_THICK_Y)
    return im


def make_bevel_ne() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_vertical_edgeon_prism(draw, MN, ME, WALL_H, -BEVEL_THICK_X)
    return im


def make_bevel_sw() -> Image.Image:
    return make_bevel_ne().transpose(Image.FLIP_LEFT_RIGHT)


def make_railing_nw() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_horizontal_wall_prism(draw, MW, MN, RAIL_H, +10, is_railing=True)
    return im


def make_railing_se() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_horizontal_wall_prism(draw, MS, ME, RAIL_H, -10, is_railing=True)
    return im


def make_railing_ne() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_vertical_edgeon_prism(draw, MN, ME, RAIL_H, -12, is_railing=True)
    return im


def make_diag_LR_back() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_horizontal_wall_prism(draw, L, R, WALL_H, +BEVEL_THICK_Y)
    return im


def make_diag_LR_front() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_horizontal_wall_prism(draw, L, R, WALL_H, -BEVEL_THICK_Y)
    return im


def make_diag_TB_right() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_vertical_edgeon_prism(draw, T, B, WALL_H, -BEVEL_THICK_X)
    return im


def make_railing_LR() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_horizontal_wall_prism(draw, L, R, RAIL_H, +10, is_railing=True)
    return im


def make_railing_TB() -> Image.Image:
    im, draw = new_canvas()
    draw_ground_reference(draw, show_midpoints=True)
    _draw_vertical_edgeon_prism(draw, T, B, RAIL_H, -12, is_railing=True)
    return im


def make_bridge_deck() -> Image.Image:
    """Removable bridge/plank deck diamond with shallow underside rim."""
    im, draw = new_canvas()
    drop = 20
    L_d, B_d, R_d = (L[0], L[1] + drop), (B[0], B[1] + drop), (R[0], R[1] + drop)
    draw.polygon([L, B, B_d, L_d], fill=(255, 155, 70, 95))
    draw.polygon([B, R, R_d, B_d], fill=(220, 120, 50, 115))
    draw.line([L, L_d, B_d, R_d, R], fill=COL_EDGE_ACCENT, width=2)
    draw.line([B, B_d], fill=COL_EDGE_ACCENT, width=2)
    draw_ground_reference(draw, strong=True)
    for vx, vy in (T, R, B, L):
        draw.ellipse((vx - 5, vy - 5, vx + 5, vy + 5), fill=COL_BASELINE)
    return im


def make_contact_sheet(guides: dict[str, Image.Image], out_path: str) -> None:
    names = list(guides.keys())
    cols = 5
    rows = (len(names) + cols - 1) // cols
    cell = 250
    hdr = 34
    sheet = Image.new("RGBA", (cols * cell + 16, rows * (cell + 24) + hdr + 16), (24, 28, 34, 255))
    draw = ImageDraw.Draw(sheet, "RGBA")
    font = font_h = ImageFont.load_default()
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", "/usr/share/fonts/adwaita-mono-fonts/AdwaitaMono-Bold.ttf"):
        if os.path.exists(p):
            font = ImageFont.truetype(p, 11)
            font_h = ImageFont.truetype(p, 15)
            break
    draw.text((14, 8), f"foundry-isomap v2 Canonical 512x512 Tile Guides ({len(names)} guides, magenta = engine baseline)", fill=(235, 240, 245, 255), font=font_h)
    for idx, name in enumerate(names):
        c, r = idx % cols, idx // cols
        x0 = 8 + c * cell
        y0 = hdr + 8 + r * (cell + 24)
        draw.rectangle((x0 + 4, y0 + 4, x0 + cell - 4, y0 + cell - 4), fill=(236, 240, 244, 255), outline=(85, 130, 175, 220))
        thumb = guides[name].resize((cell - 12, cell - 12), Image.LANCZOS)
        sheet.alpha_composite(thumb, (x0 + 6, y0 + 6))
        draw.text((x0 + 6, y0 + cell), name.replace(".png", ""), fill=(225, 232, 240, 255), font=font)
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    sheet.save(out_path, "PNG", optimize=True)


STANDARD_GUIDES: dict[str, Callable[[], Image.Image]] = {
    "guide_floor_diamond.png": make_floor_diamond,
    "guide_catwalk_skirt.png": make_catwalk_skirt,
    "guide_bridge_deck.png": make_bridge_deck,
    "guide_wall_S.png": make_wall_S,
    "guide_wall_N.png": make_wall_N,
    "guide_corner_S.png": make_corner_S,
    "guide_corner_N.png": make_corner_N,
    "guide_column.png": make_column,
    "guide_door_S.png": make_door_S,
    "guide_door_E.png": make_door_E,
    "guide_prop_center.png": make_prop_center,
    "guide_prop_2x2.png": make_prop_2x2,
}

BEVEL_GUIDES: dict[str, Callable[[], Image.Image]] = {
    "guide_bevel_nw.png": make_bevel_nw,
    "guide_bevel_se.png": make_bevel_se,
    "guide_bevel_ne.png": make_bevel_ne,
    "guide_bevel_sw.png": make_bevel_sw,
    "guide_railing_nw.png": make_railing_nw,
    "guide_railing_se.png": make_railing_se,
    "guide_railing_ne.png": make_railing_ne,
    "guide_diag_LR_back.png": make_diag_LR_back,
    "guide_diag_LR_front.png": make_diag_LR_front,
    "guide_diag_TB_right.png": make_diag_TB_right,
    "guide_railing_LR.png": make_railing_LR,
    "guide_railing_TB.png": make_railing_TB,
}


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate canonical 512x512 RGBA isometric geometry guides for foundry-isomap v2.")
    ap.add_argument("--out-dir", required=True, help="Output directory for guide PNGs.")
    ap.add_argument("--set", choices=("standard", "bevels", "all"), default="all", help="Which guide subset to emit (default: all).")
    ap.add_argument("--contact-sheet", default=None, help="Path for labeled contact sheet PNG (default: <out-dir>/_guides_contact_sheet.png).")
    ap.add_argument("--no-contact-sheet", action="store_true", help="Skip generating the labeled contact sheet PNG.")
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    factories: dict[str, Callable[[], Image.Image]] = {}
    if args.set in ("standard", "all"):
        factories.update(STANDARD_GUIDES)
    if args.set in ("bevels", "all"):
        factories.update(BEVEL_GUIDES)

    rendered: dict[str, Image.Image] = {}
    for fname, fn in factories.items():
        im = fn()
        rendered[fname] = im
        out_p = os.path.join(args.out_dir, fname)
        im.save(out_p, "PNG", optimize=True)
        print(f"wrote {out_p} ({im.size[0]}x{im.size[1]} {im.mode})")

    if not args.no_contact_sheet:
        cs_path = args.contact_sheet or os.path.join(args.out_dir, "_guides_contact_sheet.png")
        make_contact_sheet(rendered, cs_path)
        print(f"wrote {cs_path}")


if __name__ == "__main__":
    main()
