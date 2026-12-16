#!/usr/bin/env python3
"""Standalone gait alternation, foot-drift, and cross-cell bleed auditor for foundry-isomap
character token spritesheets (compiled ISOS WebPs, legacy tEXt PNGs, and raw 4x2/3x2 strips).

Measures half-cycle lower-half leg IoU (F0vF4..F3vF7 for 8-frame runs; F0vF3..F2vF5 for 6-frame),
lower-34% shin/boot IoU (immune to trench coats/cloaks), lower-half RGB difference, foot-baseline
drift (dy1), and outer cell-border bleed pixels.

Usage:
  python3 check_gait.py build/duster.webp build/wraith.webp
  python3 check_gait.py build/                          # audits all compiled sheets in directory
  python3 check_gait.py raw/duster/nw_run.png           # auto-detects raw 4x2/3x2 strip!
  python3 check_gait.py raw/duster/sw_idle.png --idle   # audits idle foot stability & bleed
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import struct
import sys
from typing import Any

from PIL import Image

import isomap_webp

BASE_FACINGS_8 = ("s", "sw", "w", "nw", "n")
BASE_FACINGS_4 = ("sw", "nw")


def read_isomap_text_chunk(path: str) -> dict[str, Any] | None:
    """Read ISOS metadata, with legacy PNG tEXt support for raw authoring workflows."""
    data = open(path, "rb").read()
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return isomap_webp.load(path)["metadata"].get("ISOS")
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    pos = 8
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        cdata = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"tEXt":
            nul = cdata.find(b"\x00")
            if nul != -1 and cdata[:nul] == b"isomap":
                return json.loads(cdata[nul + 1 :].decode("utf-8"))
        elif ctype == b"IEND":
            break
    return None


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


def count_border_bleed(cell: Image.Image, alpha_thresh: int = 64) -> int:
    w, h = cell.size
    px = cell.load()
    bleed = 0
    for x in range(w):
        if px[x, 0][3] >= alpha_thresh:
            bleed += 1
        if px[x, h - 1][3] >= alpha_thresh:
            bleed += 1
    for y in range(1, h - 1):
        if px[0, y][3] >= alpha_thresh:
            bleed += 1
        if px[w - 1, y][3] >= alpha_thresh:
            bleed += 1
    return bleed


def audit_compiled_sheet(path: str, meta: dict[str, Any], quadruped: bool = False) -> dict[str, Any]:
    im = Image.open(path).convert("RGBA")
    fw, fh = meta["frame"]
    ay = int(round(meta["anchor"][1]))
    facings: list[str] = meta["facings"]
    is_quad = quadruped or (fw > fh)
    run_def = meta.get("animations", {}).get("run")
    idle_def = meta.get("animations", {}).get("idle")

    base_facings = [f for f in (BASE_FACINGS_8 if len(facings) == 8 else BASE_FACINGS_4) if f in facings]
    th = float(fh) * 0.67
    leg_y0, leg_y1 = max(0, int(round(ay - th * 0.48))), min(fh, ay + 6)
    shin_y0, shin_y1 = max(0, int(round(ay - th * 0.34))), min(fh, ay + 6)

    errors: list[str] = []
    facings_out: dict[str, Any] = {}

    for facing in base_facings:
        row = facings.index(facing)
        info: dict[str, Any] = {}
        if run_def:
            rs, rc = int(run_def["start"]), int(run_def["count"])
            half = rc // 2
            frames = [im.crop(((rs + c) * fw, row * fh, (rs + c + 1) * fw, (row + 1) * fh)) for c in range(rc)]
            leg_ious, shin_ious, rgb_diffs = [], [], []
            for i in range(half):
                li, rd = measure_band_iou(frames[i], frames[i + half], leg_y0, leg_y1)
                si, _ = measure_band_iou(frames[i], frames[i + half], shin_y0, shin_y1)
                leg_ious.append(round(li, 3))
                shin_ious.append(round(si, 3))
                rgb_diffs.append(round(rd, 3))
            mean_leg = round(sum(leg_ious) / len(leg_ious), 3)
            max_leg = round(max(leg_ious), 3)
            mean_shin = round(sum(shin_ious) / len(shin_ious), 3)
            mean_rgb = round(sum(rgb_diffs) / len(rgb_diffs), 3)
            info["run"] = {
                "count": rc,
                "leg_iou": leg_ious,
                "shin_iou": shin_ious,
                "rgb_diff": rgb_diffs,
                "mean_leg_iou": mean_leg,
                "max_leg_iou": max_leg,
                "mean_shin_iou": mean_shin,
                "mean_rgb_diff": mean_rgb,
            }
            if (not is_quad) and rc == 8:
                if facing == "w":
                    if (mean_leg > 0.80 and mean_shin > 0.78) or (max_leg > 0.90 and mean_rgb < 0.42):
                        errors.append(f"{os.path.basename(path)} {facing.upper()}: duplicated-leg run (leg={mean_leg:.2f}, shin={mean_shin:.2f}, rgb={mean_rgb:.2f})")
                else:
                    if mean_leg > 0.74 or max_leg > 0.86 or mean_shin > 0.72:
                        errors.append(f"{os.path.basename(path)} {facing.upper()}: duplicated-leg run (leg={mean_leg:.2f}, max={max_leg:.2f}, shin={mean_shin:.2f})")
        if idle_def:
            is_, ic = int(idle_def["start"]), int(idle_def["count"])
            foot_ys = []
            for c in range(ic):
                fr = im.crop(((is_ + c) * fw, row * fh, (is_ + c + 1) * fw, (row + 1) * fh))
                bb = fr.getchannel("A").point(lambda a: 255 if a >= 28 else 0).getbbox()
                if bb:
                    foot_ys.append(bb[3])
            dy1 = (max(foot_ys) - min(foot_ys)) if len(foot_ys) >= 2 else 0
            info["idle_foot_drift_px"] = dy1
        facings_out[facing] = info

    return {
        "kind": "compiled_spritesheet",
        "path": path,
        "size": list(im.size),
        "frame": [fw, fh],
        "quadruped": is_quad,
        "ok": len(errors) == 0,
        "errors": errors,
        "facings": facings_out,
    }


def audit_raw_strip(
    path: str,
    grid_spec: str | None = None,
    facing: str | None = None,
    idle_mode: bool = False,
    quadruped: bool = False,
) -> dict[str, Any]:
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    px = im.load()
    corners_a = [px[0, 0][3], px[w - 1, 0][3], px[0, h - 1][3], px[w - 1, h - 1][3]]

    if grid_spec:
        gcols, grows = (int(x) for x in grid_spec.lower().split("x"))
    else:
        ar = w / max(1, h)
        if ar >= 1.65:
            gcols, grows = (4, 2)
        elif ar >= 1.25:
            gcols, grows = (3, 2)
        else:
            gcols, grows = (2, 2)

    base_name = os.path.basename(path).lower()
    if facing is None:
        for cand in ("sw", "nw", "s", "w", "n"):
            if base_name.startswith(f"{cand}_"):
                facing = cand
                break
        facing = facing or "sw"
    is_idle = idle_mode or ("_idle" in base_name)

    cells: list[Image.Image] = []
    bleed_cells: list[dict[str, int]] = []
    foot_ys: list[int] = []
    normed: list[Image.Image] = []

    for r in range(grows):
        y0, y1 = int(round(r * h / grows)), int(round((r + 1) * h / grows))
        for c in range(gcols):
            x0, x1 = int(round(c * w / gcols)), int(round((c + 1) * w / gcols))
            sub = im.crop((x0, y0, x1, y1))
            cells.append(sub)
            bp = count_border_bleed(sub)
            if bp > 0:
                bleed_cells.append({"cell": r * gcols + c, "border_px": bp})
            bb = sub.getchannel("A").point(lambda a: 255 if a >= 28 else 0).getbbox()
            canvas = Image.new("RGBA", (192, 224), (0, 0, 0, 0))
            if bb:
                foot_ys.append(bb[3])
                crop = sub.crop(bb)
                sc = min(170.0 / max(1, crop.width), 150.0 / max(1, crop.height))
                nw, nh = max(2, int(round(crop.width * sc))), max(2, int(round(crop.height * sc)))
                canvas.paste(crop.resize((nw, nh), Image.LANCZOS), (96 - nw // 2, 184 - nh))
            normed.append(canvas)

    errors: list[str] = []
    if any(a > 8 for a in corners_a):
        errors.append(f"Non-transparent corners_a={corners_a}")
    severe_bleed = [b for b in bleed_cells if b["border_px"] >= 6]
    if severe_bleed:
        errors.append(f"Cross-cell border bleed in {len(severe_bleed)} cell(s): {severe_bleed}")

    result: dict[str, Any] = {
        "kind": "raw_strip",
        "path": path,
        "size": [w, h],
        "grid": f"{gcols}x{grows}",
        "facing": facing,
        "corners_a": corners_a,
        "bleed_cells": bleed_cells,
        "foot_drift_px": (max(foot_ys) - min(foot_ys)) if len(foot_ys) >= 2 else 0,
    }

    if not is_idle and len(normed) >= 4:
        half = len(normed) // 2
        leg_ious, shin_ious, rgb_diffs = [], [], []
        for i in range(half):
            li, rd = measure_band_iou(normed[i], normed[i + half], 112, 188)
            si, _ = measure_band_iou(normed[i], normed[i + half], 133, 188)
            leg_ious.append(round(li, 3))
            shin_ious.append(round(si, 3))
            rgb_diffs.append(round(rd, 3))
        mean_leg = round(sum(leg_ious) / len(leg_ious), 3)
        max_leg = round(max(leg_ious), 3)
        mean_shin = round(sum(shin_ious) / len(shin_ious), 3)
        mean_rgb = round(sum(rgb_diffs) / len(rgb_diffs), 3)
        result["gait"] = {
            "leg_iou": leg_ious,
            "shin_iou": shin_ious,
            "rgb_diff": rgb_diffs,
            "mean_leg_iou": mean_leg,
            "max_leg_iou": max_leg,
            "mean_shin_iou": mean_shin,
            "mean_rgb_diff": mean_rgb,
        }
        if (not quadruped) and len(normed) == 8:
            if facing == "w":
                if (mean_leg > 0.80 and mean_shin > 0.78) or (max_leg > 0.90 and mean_rgb < 0.42):
                    errors.append(f"Duplicated-leg W run (leg={mean_leg:.2f}, shin={mean_shin:.2f}, rgb={mean_rgb:.2f})")
            else:
                if mean_leg > 0.74 or max_leg > 0.86 or mean_shin > 0.72:
                    errors.append(f"Duplicated-leg {facing.upper()} run (leg={mean_leg:.2f}, max={max_leg:.2f}, shin={mean_shin:.2f})")

    result["ok"] = len(errors) == 0
    result["errors"] = errors
    return result


def collect_targets(paths: list[str]) -> list[str]:
    out: list[str] = []
    for p in paths:
        if os.path.isdir(p):
            for png in sorted(glob.glob(os.path.join(p, "*.webp")) + glob.glob(os.path.join(p, "*.png"))):
                bn = os.path.basename(png)
                if bn.endswith("_qc.png") or "lineup" in bn or "contact" in bn:
                    continue
                out.append(png)
        elif os.path.exists(p):
            out.append(p)
        else:
            sys.exit(f"Path not found: {p}")
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description="Audit compiled foundry-isomap WebP/PNG tokens or raw 4x2/3x2 strips for gait alternation, foot drift, and cell bleed.")
    ap.add_argument("paths", nargs="+", help="WebP/PNG file(s) or build directory to audit.")
    ap.add_argument("--grid", default=None, help="Override raw strip grid (e.g. 4x2, 3x2, 2x2).")
    ap.add_argument("--facing", default=None, choices=("sw", "nw", "w", "s", "n"), help="Override raw strip facing.")
    ap.add_argument("--idle", action="store_true", help="Treat raw strip(s) as idle (skip run half-cycle gate, report foot drift & bleed).")
    ap.add_argument("--quadruped", action="store_true", help="Treat target as quadruped (skip bipedal strict L/R gate).")
    ap.add_argument("--json", action="store_true", help="Output full machine-readable JSON report.")
    args = ap.parse_args()

    targets = collect_targets(args.paths)
    if not targets:
        sys.exit("No WebP or PNG files found to audit.")

    reports: list[dict[str, Any]] = []
    all_ok = True
    for p in targets:
        meta = read_isomap_text_chunk(p)
        rep = audit_compiled_sheet(p, meta, quadruped=args.quadruped) if meta is not None else audit_raw_strip(p, args.grid, args.facing, args.idle, args.quadruped)
        reports.append(rep)
        if not rep["ok"]:
            all_ok = False
        if not args.json:
            tag = "PASS" if rep["ok"] else "FAIL"
            if rep["kind"] == "compiled_spritesheet":
                brief = ", ".join(
                    f"{f}:{v['run']['mean_leg_iou']:.2f}/{v['run']['mean_shin_iou']:.2f}"
                    for f, v in rep["facings"].items() if "run" in v
                )
                print(f"[{tag}] {os.path.basename(p):24s} | {rep['size'][0]:4d}x{rep['size'][1]:4d} | leg/shin=[{brief}] | errors={rep['errors']}")
            else:
                g = rep.get("gait")
                gstr = f"leg={g['mean_leg_iou']:.2f} shin={g['mean_shin_iou']:.2f} rgb={g['mean_rgb_diff']:.2f}" if g else f"foot_drift={rep['foot_drift_px']}px"
                print(f"[{tag}] {os.path.basename(p):24s} | {rep['grid']} {rep['facing'].upper()} | {gstr} | bleed={len(rep['bleed_cells'])} | errors={rep['errors']}")

    if args.json:
        print(json.dumps({"ok": all_ok, "results": reports}, indent=2))
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
