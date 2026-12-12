#!/usr/bin/env python3
"""Generate canonical transparent RGBA wireframe layout guides and color-coded Preston Blair
8-frame (4x2, 16:9) directional runner guides for foundry-isomap token spritesheets.

All guide PNGs contain ZERO text labels so image generators never leak letters into sprites:
  - Turnaround guides (2x1 humanoid/quadruped, 3-panel 16:9 cardinal S/W/N)
  - 2x2 (4-frame) and 4x2 (8-frame, 16:9) idle grids (humanoid & quadruped)
  - 3x2 (6-frame) quadruped gallop & PC jump/prone/unconscious status grids
  - 5 directional 4x2 (8-frame, 1536x864, 16:9) Preston Blair color-coded stick-figure run guides:
      BRIGHT CYAN   (#00d8ff) = character LEFT leg & LEFT arm (Top Row F1..F4 lead)
      BRIGHT ORANGE (#ff6a00) = character RIGHT leg & RIGHT arm (Bottom Row F5..F8 lead)
      MAGENTA       (#ff33cc) = head, torso & ground facing arrow (Down < Contact < Passing < Flight)
      PALE SOLE PAD (#fff5d2) = lifted rear boot sole highlight on N/NW back views

Usage:
  python3 make_sprite_guides.py --out-dir ./guides
  python3 make_sprite_guides.py --out-dir ./guides --contact-sheet ./guides/_run_guides_contact.png
"""
from __future__ import annotations

import argparse
import math
import os
from typing import Any

from PIL import Image, ImageDraw, ImageFont

CELL = 512

COL_BORDER = (45, 55, 72, 165)
COL_SAFE_FILL = (0, 175, 225, 16)
COL_SAFE_LINE = (0, 160, 215, 185)
COL_FOOT_LINE = (215, 25, 155, 235)
COL_GROUND_REF = (215, 25, 155, 95)
COL_PLUMB = (20, 165, 85, 165)
COL_HEAD_CAP = (215, 130, 20, 205)
COL_AIR_FOOT = (245, 105, 15, 245)

# Color-coded Preston Blair runner skeleton colors (ZERO text in raw guide PNGs!)
COL_RUN_LEFT = (0, 216, 255, 255)      # #00d8ff LEFT leg & arm
COL_RUN_RIGHT = (255, 106, 0, 255)     # #ff6a00 RIGHT leg & arm
COL_RUN_TORSO = (255, 51, 204, 255)    # #ff33cc HEAD, TORSO & FACING ARROW
COL_RUN_OUTLINE = (16, 18, 26, 255)    # crisp dark outline for limb crossings
COL_RUN_SOLE = (255, 245, 210, 255)    # raised rear boot sole highlight (N/NW)

# Right-handed world ground frame: +X = screen right (East), +Y = screen up/away (North), +Z = up
RUN_DIRECTIONS: dict[str, tuple[float, float]] = {
    "sw": (-math.sqrt(0.5), -math.sqrt(0.5)),  # screen (-2, +1) front-left 3/4
    "nw": (-math.sqrt(0.5),  math.sqrt(0.5)),  # screen (-2, -1) back-left 3/4
    "w":  (-1.0, 0.0),                         # screen (-1,  0) pure left profile
    "s":  (0.0, -1.0),                         # screen ( 0, +1) front-on toward camera
    "n":  (0.0,  1.0),                         # screen ( 0, -1) rear-on away from camera
}

# Preston Blair 4-phase half-cycle kinematics (Down < Contact < Passing < Flight)
PRESTON_BLAIR_HALF_CYCLE: list[dict[str, float]] = [
    {  # Phase 0: Contact (F1=L, F5=R)
        "hip_z": 122.0, "lean_fwd": 26.0,
        "lead_thigh": 36.0, "lead_shin_rel": -14.0,
        "trail_thigh": -38.0, "trail_shin_rel": -32.0,
        "arm_lead_u": -46.0, "arm_lead_f_rel": 76.0,
        "arm_trail_u": 38.0, "arm_trail_f_rel": 74.0,
        "lead_foot_pitch": 12.0, "trail_foot_pitch": -52.0,
    },
    {  # Phase 1: Down / Recoil (F2=L, F6=R) — LOWEST pelvis & head
        "hip_z": 102.0, "lean_fwd": 30.0,
        "lead_thigh": 48.0, "lead_shin_rel": -76.0,
        "trail_thigh": -26.0, "trail_shin_rel": -88.0,
        "arm_lead_u": -34.0, "arm_lead_f_rel": 72.0,
        "arm_trail_u": 26.0, "arm_trail_f_rel": 82.0,
        "lead_foot_pitch": 0.0, "trail_foot_pitch": -85.0,
    },
    {  # Phase 2: Passing / Push-off (F3=L, F7=R) — RISING, high trail knee
        "hip_z": 134.0, "lean_fwd": 28.0,
        "lead_thigh": -12.0, "lead_shin_rel": -10.0,
        "trail_thigh": 82.0, "trail_shin_rel": -106.0,
        "arm_lead_u": 14.0, "arm_lead_f_rel": 82.0,
        "arm_trail_u": -12.0, "arm_trail_f_rel": 76.0,
        "lead_foot_pitch": -24.0, "trail_foot_pitch": -25.0,
    },
    {  # Phase 3: Up / Flight (F4=L, F8=R) — HIGHEST airborne apex
        "hip_z": 162.0, "lean_fwd": 30.0,
        "lead_thigh": -50.0, "lead_shin_rel": -18.0,
        "trail_thigh": 62.0, "trail_shin_rel": -32.0,
        "arm_lead_u": 48.0, "arm_lead_f_rel": 74.0,
        "arm_trail_u": -52.0, "arm_trail_f_rel": 66.0,
        "lead_foot_pitch": -60.0, "trail_foot_pitch": 10.0,
    },
]


def draw_dashed(
    draw: ImageDraw.ImageDraw,
    a: tuple[float, float],
    b: tuple[float, float],
    fill: tuple[int, int, int, int],
    width: int = 2,
    dash: float = 10.0,
    gap: float = 7.0,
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
        draw.line([(a[0] + dx * t0, a[1] + dy * t0), (a[0] + dx * t1, a[1] + dy * t1)], fill=fill, width=width)
        pos += step


def draw_cell_guide(
    draw: ImageDraw.ImageDraw,
    ox: int,
    oy: int,
    safe_x0: int,
    safe_x1: int,
    head_y: int,
    foot_y: int,
    box_bottom_y: int | None = None,
    airborne_foot_y: int | None = None,
) -> None:
    draw.rectangle((ox + 1, oy + 1, ox + CELL - 2, oy + CELL - 2), outline=COL_BORDER, width=2)
    by1 = box_bottom_y if box_bottom_y is not None else foot_y
    draw.rectangle((ox + safe_x0, oy + head_y, ox + safe_x1, oy + by1), fill=COL_SAFE_FILL, outline=COL_SAFE_LINE, width=2)
    cx = ox + CELL // 2
    draw_dashed(draw, (cx, oy + 24), (cx, oy + CELL - 24), COL_PLUMB, width=2, dash=8, gap=7)
    draw_dashed(draw, (ox + safe_x0 - 16, oy + head_y), (ox + safe_x1 + 16, oy + head_y), COL_HEAD_CAP, width=2, dash=10, gap=6)

    if airborne_foot_y is not None:
        draw_dashed(draw, (ox + 32, oy + foot_y), (ox + CELL - 32, oy + foot_y), COL_GROUND_REF, width=2, dash=6, gap=8)
        draw_dashed(draw, (ox + 32, oy + airborne_foot_y), (ox + CELL - 32, oy + airborne_foot_y), COL_AIR_FOOT, width=3, dash=12, gap=6)
        mid_y = (oy + foot_y + oy + airborne_foot_y) // 2
        draw.line([(cx - 8, mid_y + 6), (cx, mid_y - 6), (cx + 8, mid_y + 6)], fill=COL_AIR_FOOT, width=2)
    else:
        draw.line([(ox + 32, oy + foot_y), (ox + CELL - 32, oy + foot_y)], fill=COL_FOOT_LINE, width=3)
        draw.line([(cx - 12, oy + foot_y - 6), (cx + 12, oy + foot_y + 6)], fill=COL_FOOT_LINE, width=2)
        draw.line([(cx - 12, oy + foot_y + 6), (cx + 12, oy + foot_y - 6)], fill=COL_FOOT_LINE, width=2)


def make_grid(cols: int, rows: int, cell_fn) -> Image.Image:
    im = Image.new("RGBA", (cols * CELL, rows * CELL), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    for r in range(rows):
        for c in range(cols):
            cell_fn(draw, c, r, c * CELL, r * CELL)
    return im


def make_rect_grid(cols: int, rows: int, cw: int, ch: int, safe_x0: int, safe_x1: int, head_y: int, foot_y: int) -> Image.Image:
    im = Image.new("RGBA", (cols * cw, rows * ch), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    for r in range(rows):
        for c in range(cols):
            ox, oy = c * cw, r * ch
            draw.rectangle((ox + 1, oy + 1, ox + cw - 2, oy + ch - 2), outline=COL_BORDER, width=2)
            draw.rectangle((ox + safe_x0, oy + head_y, ox + safe_x1, oy + foot_y), fill=COL_SAFE_FILL, outline=COL_SAFE_LINE, width=2)
            cx = ox + cw // 2
            draw_dashed(draw, (cx, oy + 20), (cx, oy + ch - 20), COL_PLUMB, width=2, dash=8, gap=7)
            draw_dashed(draw, (ox + max(16, safe_x0 - 14), oy + head_y), (ox + min(cw - 16, safe_x1 + 14), oy + head_y), COL_HEAD_CAP, width=2, dash=10, gap=6)
            draw.line([(ox + 24, oy + foot_y), (ox + cw - 24, oy + foot_y)], fill=COL_FOOT_LINE, width=3)
            draw.line([(cx - 12, oy + foot_y - 6), (cx + 12, oy + foot_y + 6)], fill=COL_FOOT_LINE, width=2)
            draw.line([(cx - 12, oy + foot_y + 6), (cx + 12, oy + foot_y - 6)], fill=COL_FOOT_LINE, width=2)
    return im


def _draw_capsule(draw: ImageDraw.ImageDraw, p0: tuple[float, float], p1: tuple[float, float], radius: float, fill: tuple[int, int, int, int], outline: tuple[int, int, int, int] = COL_RUN_OUTLINE, border: float = 2.2) -> None:
    x0, y0 = p0
    x1, y1 = p1
    dx, dy = x1 - x0, y1 - y0
    dist = math.hypot(dx, dy)
    for r_pad, col in ((radius + border, outline), (radius, fill)):
        if dist < 1e-4:
            draw.ellipse((x0 - r_pad, y0 - r_pad, x0 + r_pad, y0 + r_pad), fill=col)
            continue
        nx, ny = -dy / dist * r_pad, dx / dist * r_pad
        draw.polygon([(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)], fill=col)
        draw.ellipse((x0 - r_pad, y0 - r_pad, x0 + r_pad, y0 + r_pad), fill=col)
        draw.ellipse((x1 - r_pad, y1 - r_pad, x1 + r_pad, y1 + r_pad), fill=col)


def _draw_dot(draw: ImageDraw.ImageDraw, p: tuple[float, float], radius: float, fill: tuple[int, int, int, int], outline: tuple[int, int, int, int] = COL_RUN_OUTLINE, border: float = 2.0) -> None:
    x, y = p
    r_out = radius + border
    draw.ellipse((x - r_out, y - r_out, x + r_out, y + r_out), fill=outline)
    draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=fill)


def _draw_arrow_2d(draw: ImageDraw.ImageDraw, p0: tuple[float, float], p1: tuple[float, float], fill: tuple[int, int, int, int], width: int = 4, head_len: float = 14.0, head_w: float = 9.0) -> None:
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    dist = math.hypot(dx, dy)
    if dist < 1e-4:
        return
    ux, uy = dx / dist, dy / dist
    px, py = -uy, ux
    base = (p1[0] - ux * head_len, p1[1] - uy * head_len)
    draw.line([p0, base], fill=fill, width=width)
    draw.polygon([p1, (base[0] + px * head_w, base[1] + py * head_w), (base[0] - px * head_w, base[1] - py * head_w)], fill=fill)


def draw_runner_cell(draw: ImageDraw.ImageDraw, ox: int, oy: int, cw: int, ch: int, direction: str, phase_idx: int, left_leads: bool) -> None:
    foot_y, head_cap_y = 354, 66
    safe_x0, safe_x1 = 40, cw - 40
    cx, fy_px = ox + cw // 2, oy + foot_y

    draw.rectangle((ox + 1, oy + 1, ox + cw - 2, oy + ch - 2), outline=(45, 55, 72, 145), width=2)
    draw.rectangle((ox + safe_x0, oy + head_cap_y, ox + safe_x1, oy + foot_y), fill=(0, 175, 225, 8), outline=(0, 160, 215, 75), width=1)
    draw_dashed(draw, (cx, oy + 20), (cx, oy + ch - 20), (20, 165, 85, 85), width=1, dash=7, gap=7)
    draw_dashed(draw, (ox + 28, oy + head_cap_y), (ox + cw - 28, oy + head_cap_y), (215, 130, 20, 110), width=1, dash=8, gap=6)
    draw.line([(ox + 24, fy_px), (ox + cw - 24, fy_px)], fill=(255, 51, 204, 175), width=2)

    fx, fy = RUN_DIRECTIONS[direction]
    rx, ry = fy, -fx

    draw.ellipse((cx - 56, fy_px - 22, cx + 56, fy_px + 22), outline=(255, 51, 204, 95), width=2)
    arr_len = 66.0 if direction in ("s", "n") else 78.0
    ax0, ay0 = cx - fx * (arr_len * 0.42), fy_px + 0.5 * fy * (arr_len * 0.42)
    ax1, ay1 = cx + fx * (arr_len * 0.82), fy_px - 0.5 * fy * (arr_len * 0.82)
    if direction == "s":
        ay0, ay1 = fy_px + 8.0, fy_px + 42.0
    elif direction == "n":
        ay0, ay1 = fy_px - 4.0, fy_px - 38.0
    _draw_arrow_2d(draw, (ax0, ay0), (ax1, ay1), (255, 51, 204, 215), width=4)

    def project(pt: tuple[float, float, float]) -> tuple[float, float]:
        x, y, z = pt
        persp = (1.0 + (-y / 720.0)) if direction in ("s", "n") else 1.0
        return (cx + x * persp, fy_px - 0.5 * y - z)

    def nearness(pt: tuple[float, float, float]) -> float:
        return -pt[1] * 0.8944 + pt[2] * 0.4472

    def body_pt(s_fwd: float, s_right: float, z: float) -> tuple[float, float, float]:
        return (fx * s_fwd + rx * s_right, fy * s_fwd + ry * s_right, z)

    pose = PRESTON_BLAIR_HALF_CYCLE[phase_idx]
    hip_z, lean = pose["hip_z"], pose["lean_fwd"]
    w_hip = 24.0 if direction in ("s", "n") else 18.0
    w_sh = 34.0 if direction in ("s", "n") else 27.0
    torso_h, l_thigh, l_shin, l_uarm, l_farm = 88.0, 68.0, 66.0, 52.0, 46.0

    pelvis_c, hip_l, hip_r = body_pt(0.0, 0.0, hip_z), body_pt(0.0, -w_hip, hip_z), body_pt(0.0, w_hip, hip_z)
    chest_c, sh_l, sh_r = body_pt(lean, 0.0, hip_z + torso_h), body_pt(lean, -w_sh, hip_z + torso_h), body_pt(lean, w_sh, hip_z + torso_h)
    neck, head_c = body_pt(lean + 4.0, 0.0, hip_z + torso_h + 12.0), body_pt(lean + 10.0, 0.0, hip_z + torso_h + 36.0)

    def solve_limb(root: tuple[float, float, float], s_right_off: float, l1: float, l2: float, a1_deg: float, a2_rel_deg: float):
        a1, a2 = math.radians(a1_deg), math.radians(a1_deg + a2_rel_deg)
        df1, dz1 = l1 * math.sin(a1), -l1 * math.cos(a1)
        df2, dz2 = l2 * math.sin(a2), -l2 * math.cos(a2)
        mid = (root[0] + fx * df1 + rx * s_right_off, root[1] + fy * df1 + ry * s_right_off, root[2] + dz1)
        end = (mid[0] + fx * df2, mid[1] + fy * df2, mid[2] + dz2)
        return mid, end

    if left_leads:
        l_th, l_sh, l_fp = pose["lead_thigh"], pose["lead_shin_rel"], pose["lead_foot_pitch"]
        r_th, r_sh, r_fp = pose["trail_thigh"], pose["trail_shin_rel"], pose["trail_foot_pitch"]
        l_au, l_af, r_au, r_af = pose["arm_lead_u"], pose["arm_lead_f_rel"], pose["arm_trail_u"], pose["arm_trail_f_rel"]
    else:
        r_th, r_sh, r_fp = pose["lead_thigh"], pose["lead_shin_rel"], pose["lead_foot_pitch"]
        l_th, l_sh, l_fp = pose["trail_thigh"], pose["trail_shin_rel"], pose["trail_foot_pitch"]
        r_au, r_af, l_au, l_af = pose["arm_lead_u"], pose["arm_lead_f_rel"], pose["arm_trail_u"], pose["arm_trail_f_rel"]

    kf = 3.0 if direction in ("s", "n") else 0.0
    ef = 7.0 if direction in ("s", "n") else 3.0
    knee_l, ankle_l = solve_limb(hip_l, -kf, l_thigh, l_shin, l_th, l_sh)
    knee_r, ankle_r = solve_limb(hip_r,  kf, l_thigh, l_shin, r_th, r_sh)
    elbow_l, hand_l = solve_limb(sh_l, -ef, l_uarm, l_farm, l_au, l_af)
    elbow_r, hand_r = solve_limb(sh_r,  ef, l_uarm, l_farm, r_au, r_af)

    dz_fix = max(0.0, 6.0 - min(ankle_l[2], ankle_r[2])) if phase_idx in (0, 1, 2) else 0.0
    sz = lambda p: (p[0], p[1], p[2] + dz_fix)
    pelvis_c, hip_l, hip_r, chest_c, sh_l, sh_r, neck, head_c = (sz(p) for p in (pelvis_c, hip_l, hip_r, chest_c, sh_l, sh_r, neck, head_c))
    knee_l, ankle_l, knee_r, ankle_r = sz(knee_l), sz(ankle_l), sz(knee_r), sz(ankle_r)
    elbow_l, hand_l, elbow_r, hand_r = sz(elbow_l), sz(hand_l), sz(elbow_r), sz(hand_r)

    def foot_pts(ankle: tuple[float, float, float], pitch_deg: float):
        p = math.radians(pitch_deg)
        heel = (ankle[0] - fx * 7.0 * math.cos(p), ankle[1] - fy * 7.0 * math.cos(p), ankle[2] - 7.0 * math.sin(p) - 5.0)
        toe = (ankle[0] + fx * 26.0 * math.cos(p), ankle[1] + fy * 26.0 * math.cos(p), ankle[2] + 26.0 * math.sin(p) - 5.0)
        return heel, toe

    heel_l, toe_l = foot_pts(ankle_l, l_fp)
    heel_r, toe_r = foot_pts(ankle_r, r_fp)

    items: list[tuple[float, int, Any]] = []

    def add_bone(a, b, rad, col, tie=0):
        mid = ((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5)
        sc = (1.0 + (-mid[1] / 460.0)) if direction in ("s", "n") else 1.0
        items.append((nearness(mid), tie, lambda p0=project(a), p1=project(b), r=max(4.0, rad * sc), c=col: _draw_capsule(draw, p0, p1, r, c)))

    def add_joint(p, rad, col, tie=1):
        sc = (1.0 + (-p[1] / 420.0)) if direction in ("s", "n") else 1.0
        items.append((nearness(p) + 0.5, tie, lambda pt=project(p), r=max(4.5, rad * sc), c=col: _draw_dot(draw, pt, r, c)))

    def add_boot(heel, toe, pitch_deg, col):
        mid = ((heel[0] + toe[0]) * 0.5, (heel[1] + toe[1]) * 0.5, (heel[2] + toe[2]) * 0.5)
        sc = (1.0 + (-mid[1] / 380.0)) if direction in ("s", "n") else 1.0
        r_eff = max(6.0, 8.5 * sc)

        def _draw_b(p0=project(heel), p1=project(toe), r=r_eff, c=col, pd=pitch_deg, my=mid[1]):
            _draw_capsule(draw, p0, p1, r, c, border=2.4)
            if direction in ("n", "nw") and pd <= -35.0:
                draw.ellipse((p0[0] - r * 0.72, p0[1] - r * 0.52, p0[0] + r * 0.72, p0[1] + r * 0.52), fill=COL_RUN_SOLE, outline=COL_RUN_OUTLINE, width=2)
            elif direction == "s" and my < -15.0:
                draw.ellipse((p1[0] - r * 0.55, p1[1] - r * 0.45, p1[0] + r * 0.55, p1[1] + r * 0.45), fill=COL_RUN_SOLE)
        items.append((nearness(mid) + 1.2, 2, _draw_b))

    tc = ((pelvis_c[0] + chest_c[0]) * 0.5, (pelvis_c[1] + chest_c[1]) * 0.5, (pelvis_c[2] + chest_c[2]) * 0.5)

    def _draw_torso():
        draw.polygon([project(sh_l), project(sh_r), project(hip_r), project(hip_l)], fill=(255, 51, 204, 92), outline=COL_RUN_OUTLINE)
        _draw_capsule(draw, project(pelvis_c), project(chest_c), 8.5, COL_RUN_TORSO)
        _draw_capsule(draw, project(hip_l), project(hip_r), 6.5, COL_RUN_TORSO)
        _draw_capsule(draw, project(sh_l), project(sh_r), 6.5, COL_RUN_TORSO)
        _draw_capsule(draw, project(chest_c), project(neck), 6.0, COL_RUN_TORSO)
    items.append((nearness(tc), 0, _draw_torso))

    def _draw_head():
        hc = project(head_c)
        _draw_dot(draw, hc, 21.0, COL_RUN_TORSO, border=2.6)
        if direction in ("sw", "w", "s"):
            if direction == "s":
                draw.rounded_rectangle((hc[0] - 13, hc[1] - 4, hc[0] + 13, hc[1] + 5), radius=3, fill=(255, 255, 255, 240), outline=COL_RUN_OUTLINE, width=2)
            else:
                vp = project((head_c[0] + fx * 15.0, head_c[1] + fy * 15.0, head_c[2] + 1.0))
                draw.ellipse((vp[0] - 6, vp[1] - 5, vp[0] + 6, vp[1] + 5), fill=(255, 255, 255, 240), outline=COL_RUN_OUTLINE, width=2)
        else:
            draw.ellipse((hc[0] - 11, hc[1] - 11, hc[0] + 11, hc[1] + 11), fill=(165, 22, 130, 210))
            draw.line([(hc[0] - 7, hc[1] - 7), (hc[0] + 7, hc[1] + 7)], fill=COL_RUN_OUTLINE, width=2)
            draw.line([(hc[0] + 7, hc[1] - 7), (hc[0] - 7, hc[1] + 7)], fill=COL_RUN_OUTLINE, width=2)
    items.append((nearness(head_c) + 2.0, 3, _draw_head))

    add_bone(hip_l, knee_l, 8.0, COL_RUN_LEFT)
    add_bone(knee_l, ankle_l, 7.2, COL_RUN_LEFT)
    add_joint(knee_l, 9.5, (185, 248, 255, 255), tie=2)
    add_boot(heel_l, toe_l, l_fp, COL_RUN_LEFT)

    add_bone(hip_r, knee_r, 8.0, COL_RUN_RIGHT)
    add_bone(knee_r, ankle_r, 7.2, COL_RUN_RIGHT)
    add_joint(knee_r, 9.5, (255, 224, 175, 255), tie=2)
    add_boot(heel_r, toe_r, r_fp, COL_RUN_RIGHT)

    add_bone(sh_l, elbow_l, 6.2, COL_RUN_LEFT)
    add_bone(elbow_l, hand_l, 5.5, COL_RUN_LEFT)
    add_joint(hand_l, 7.5, COL_RUN_LEFT, tie=2)

    add_bone(sh_r, elbow_r, 6.2, COL_RUN_RIGHT)
    add_bone(elbow_r, hand_r, 5.5, COL_RUN_RIGHT)
    add_joint(hand_r, 7.5, COL_RUN_RIGHT, tie=2)

    items.sort(key=lambda it: (it[0], it[1]))
    for _, _, fn in items:
        fn()


def make_run_4x2_guide(direction: str) -> Image.Image:
    cw, ch = 384, 432
    im = Image.new("RGBA", (4 * cw, 2 * ch), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, "RGBA")
    for r in range(2):
        for c in range(4):
            draw_runner_cell(draw, c * cw, r * ch, cw, ch, direction, phase_idx=c, left_leads=(r == 0))
    return im


def render_run_contact_sheet(guides: dict[str, Image.Image], out_path: str) -> None:
    dirs = [
        ("sw", "SW (-2,+1) Front-Left 3/4"),
        ("nw", "NW (-2,-1) Back-Left 3/4"),
        ("w",  "W (-1,0) Pure Left Profile (CYAN=near, ORANGE=far)"),
        ("s",  "S (0,+1) Front-On (CYAN=char L, ORANGE=char R)"),
        ("n",  "N (0,-1) Rear-On (CYAN=char L, ORANGE=char R)"),
    ]
    gw, gh, pad, hdr_h, row_hdr = 768, 432, 16, 46, 26
    canvas = Image.new("RGBA", (pad * 3 + gw * 2, hdr_h + 3 * (row_hdr + gh + pad) + pad), (18, 22, 28, 255))
    d = ImageDraw.Draw(canvas, "RGBA")
    fhdr = flbl = fsub = ImageFont.load_default()
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", "/usr/share/fonts/adwaita-mono-fonts/AdwaitaMono-Bold.ttf"):
        if os.path.exists(p):
            fhdr, flbl, fsub = ImageFont.truetype(p, 15), ImageFont.truetype(p, 12), ImageFont.truetype(p, 11)
            break
    d.text((pad, 12), "5 Directional 4x2 Preston Blair Run Guides | CYAN=LEFT  ORANGE=RIGHT  MAGENTA=TORSO/HEAD/ARROW", fill=(240, 246, 252, 255), font=fhdr)
    phase_names = [["F1 Contact L", "F2 Down L", "F3 Pass L", "F4 Flight L"], ["F5 Contact R", "F6 Down R", "F7 Pass R", "F8 Flight R"]]
    for (code, title), (sc, sr) in zip(dirs, [(0, 0), (1, 0), (0, 1), (1, 1), (0, 2)]):
        ox, oy = pad + sc * (gw + pad), hdr_h + sr * (row_hdr + gh + pad)
        d.text((ox, oy + 4), title, fill=(255, 220, 130, 255), font=flbl)
        gy = oy + row_hdr
        d.rectangle((ox, gy, ox + gw, gy + gh), fill=(28, 33, 41, 255))
        canvas.alpha_composite(guides[f"guide_run_4x2_{code}.png"].resize((gw, gh), Image.LANCZOS), (ox, gy))
        for r in range(2):
            for c in range(4):
                d.text((ox + c * (gw // 4) + 6, gy + r * (gh // 2) + 4), phase_names[r][c], fill=(220, 232, 245, 235), font=fsub)
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    canvas.save(out_path, "PNG", optimize=True)


def main() -> None:
    ap = argparse.ArgumentParser(description="Generate canonical transparent RGBA wireframe & Preston Blair gait guides for foundry-isomap token spritesheets.")
    ap.add_argument("--out-dir", required=True, help="Output directory for guide PNGs.")
    ap.add_argument("--contact-sheet", default=None, help="Optional path for labeled Preston Blair run-guides contact sheet PNG.")
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    guides: dict[str, Image.Image] = {}

    guides["guide_turnaround_humanoid.png"] = make_grid(2, 1, lambda d, c, r, ox, oy: draw_cell_guide(d, ox, oy, 112, 400, 88, 424))
    guides["guide_turnaround_quadruped.png"] = make_grid(2, 1, lambda d, c, r, ox, oy: draw_cell_guide(d, ox, oy, 48, 464, 156, 396))
    guides["guide_grid_2x2_idle.png"] = make_grid(2, 2, lambda d, c, r, ox, oy: draw_cell_guide(d, ox, oy, 112, 400, 88, 424))
    guides["guide_grid_3x2_run.png"] = make_grid(3, 2, lambda d, c, r, ox, oy: draw_cell_guide(d, ox, oy, 96, 416, 88, 424))

    def jump_status_cell(d: ImageDraw.ImageDraw, c: int, r: int, ox: int, oy: int) -> None:
        if r == 0 and c == 0:
            draw_cell_guide(d, ox, oy, 96, 416, 130, 424)
        elif r == 0 and c == 1:
            draw_cell_guide(d, ox, oy, 96, 416, 60, 424, box_bottom_y=380, airborne_foot_y=380)
        elif r == 0 and c == 2:
            draw_cell_guide(d, ox, oy, 96, 416, 36, 424, box_bottom_y=340, airborne_foot_y=340)
        elif r == 1 and c == 0:
            draw_cell_guide(d, ox, oy, 96, 416, 130, 424)
        elif r == 1 and c == 1:
            draw_cell_guide(d, ox, oy, 56, 456, 320, 412, box_bottom_y=448)
        elif r == 1 and c == 2:
            draw_cell_guide(d, ox, oy, 56, 456, 330, 416, box_bottom_y=452)

    guides["guide_grid_3x2_jump_status.png"] = make_grid(3, 2, jump_status_cell)
    guides["guide_grid_quadruped_2x2_idle.png"] = make_grid(2, 2, lambda d, c, r, ox, oy: draw_cell_guide(d, ox, oy, 48, 464, 156, 396))
    guides["guide_grid_quadruped_3x2_run.png"] = make_grid(3, 2, lambda d, c, r, ox, oy: draw_cell_guide(d, ox, oy, 36, 476, 156, 396))

    # 3-panel cardinal turnaround (1536x864, 16:9: Left=S, Center=W, Right=N)
    card = Image.new("RGBA", (1536, 864), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card, "RGBA")
    for c in range(3):
        ox, cx = c * 512, c * 512 + 256
        cd.rectangle((ox + 1, 1, ox + 510, 862), outline=COL_BORDER, width=2)
        cd.rectangle((ox + 96, 156, ox + 416, 740), fill=COL_SAFE_FILL, outline=COL_SAFE_LINE, width=2)
        draw_dashed(cd, (cx, 32), (cx, 832), COL_PLUMB, width=2, dash=10, gap=8)
        draw_dashed(cd, (ox + 76, 156), (ox + 436, 156), COL_HEAD_CAP, width=2, dash=10, gap=6)
        cd.line([(ox + 32, 740), (ox + 480, 740)], fill=COL_FOOT_LINE, width=3)
        cd.line([(cx - 14, 733), (cx + 14, 747)], fill=COL_FOOT_LINE, width=2)
        cd.line([(cx - 14, 747), (cx + 14, 733)], fill=COL_FOOT_LINE, width=2)
    guides["guide_turnaround_cardinal_3panel.png"] = card

    guides["guide_grid_4x2_idle.png"] = make_rect_grid(4, 2, 384, 432, 64, 320, 68, 368)
    guides["guide_grid_quadruped_4x2_idle.png"] = make_rect_grid(4, 2, 384, 432, 28, 356, 148, 344)

    for direction in ("sw", "nw", "s", "w", "n"):
        guides[f"guide_run_4x2_{direction}.png"] = make_run_4x2_guide(direction)

    for fname, im in guides.items():
        path = os.path.join(args.out_dir, fname)
        im.save(path, "PNG", optimize=True)
        print(f"wrote {path} ({im.size[0]}x{im.size[1]} {im.mode})")

    cs_path = args.contact_sheet or os.path.join(args.out_dir, "_run_guides_contact_sheet.png")
    render_run_contact_sheet(guides, cs_path)
    print(f"wrote {cs_path}")


if __name__ == "__main__":
    main()
