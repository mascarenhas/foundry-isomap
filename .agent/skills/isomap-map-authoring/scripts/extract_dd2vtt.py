#!/usr/bin/env python3
"""Inspect a Dungeondraft / Universal VTT (`.dd2vtt`, `.uvtt`, `.df2vtt`) export and translate its
geometry into foundry-isomap v2 cell space for Mode A (overhead map conversion).

Reads `resolution`, `line_of_sight`, `objects_line_of_sight`, `portals`, `lights` and `environment`,
then writes under --out-dir:

  <stem>.cells.json   Clean cell-space JSON: grid sizes, per-axis wall-phase analysis, merged
                      wall segments, portals mapped to v2 door edges, lights converted to linear
                      RGB, enclosed regions, and ready-to-paste v2 `walls` / `doors` / `lights`.
  <stem>.ascii.txt    Two ASCII overlays: an edge map (walls `|` `-`, doors `%`, lights `*`) and a
                      compact region map with column/row rulers in isomap cell indices.
  <stem>.png          (--image) The embedded overhead image, decoded as-is.
  <stem>.overlay.png  (--overlay) The overhead image with the isomap cell grid, cell indices, walls
                      (red), portals (green) and lights (yellow) drawn on top.

Coordinate contract
  Universal VTT measures in grid squares from the top-left corner of the image; square (i, j) spans
  [i, i + 1] x [j, j + 1]. An isomap cell (x, y) is centred on integer (x, y) and spans +-0.5, so
  with `--subdivide s` (default 1; use 2 when 1 source square = 10 ft / 3-4 m so each isomap cell
  matches 5 ft / 1.5-2 m combat scale):

      iso = (dd - origin) * s + margin - 0.5 + shift
      cell = floor((dd - origin) * s + shift) + margin

  `--margin` (default 1) reserves the mandatory void ring around the map. `--subdivide 2` doubles
  cols, rows, walls, portals, light positions, and light radii, and turns Dungeondraft 0.5-square
  walls into exact integer cell edges with zero snapping. `--shift` moves the cell lattice by a
  fraction of a cell per axis; `--shift auto` (default) picks 0 or 0.5 per axis by length-weighted
  vote so that most axis-aligned walls land on cell edges.

Usage:
  python3 extract_dd2vtt.py maps/keep.dd2vtt --out-dir design/dd2vtt --overlay
  python3 extract_dd2vtt.py maps/keep_10ft.dd2vtt --subdivide 2 --out-dir design/dd2vtt --overlay
  python3 extract_dd2vtt.py maps/keep.dd2vtt --shift 0,0.5 --margin 1 --stdout
"""
from __future__ import annotations

import argparse
import base64
import collections
import io
import json
import math
import os
import sys
from typing import Any

EDGE_EPS = 1e-3
REGION_LABELS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

Segment = tuple[float, float, float, float]


def srgb_hex_to_linear(hex_color: str) -> list[float]:
    """Universal VTT colours are `aarrggbb` (or `rrggbb`) sRGB hex; isomap lights use linear RGB."""
    h = hex_color.strip().lstrip("#")
    rgb = h[-6:]
    out = []
    for i in (0, 2, 4):
        c = int(rgb[i:i + 2], 16) / 255.0
        out.append(round(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4, 4))
    return out


def frac(v: float) -> float:
    f = v - math.floor(v)
    return 0.0 if f > 1.0 - EDGE_EPS else f


def on_cell_edge(v: float) -> bool:
    """True when an isomap coordinate lies on a cell boundary (k + 0.5)."""
    return abs(frac(v) - 0.5) <= EDGE_EPS


def polyline_segments(polys: list[list[dict[str, float]]]) -> list[tuple[int, Segment]]:
    out: list[tuple[int, Segment]] = []
    for pi, poly in enumerate(polys):
        for p, q in zip(poly, poly[1:]):
            if math.hypot(q["x"] - p["x"], q["y"] - p["y"]) > 1e-9:
                out.append((pi, (float(p["x"]), float(p["y"]), float(q["x"]), float(q["y"]))))
    return out


def vote_shift(segments: list[Segment]) -> tuple[list[float], dict[str, Any]]:
    """Pick a 0 / 0.5 lattice shift per axis so axis-aligned walls fall on cell edges."""
    votes = {"x": collections.Counter(), "y": collections.Counter()}
    for ax, ay, bx, by in segments:
        length = math.hypot(bx - ax, by - ay)
        if abs(ax - bx) <= EDGE_EPS:
            votes["x"][round(frac(ax), 3)] += length
        elif abs(ay - by) <= EDGE_EPS:
            votes["y"][round(frac(ay), 3)] += length
    shift = []
    for axis in ("x", "y"):
        shift.append(0.5 if votes[axis].get(0.5, 0.0) > votes[axis].get(0.0, 0.0) else 0.0)
    report = {
        axis: {f"{k:g}": round(v, 2) for k, v in sorted(votes[axis].items())} for axis in ("x", "y")
    }
    return shift, report


def merge_collinear(segments: list[Segment]) -> list[Segment]:
    """Merge touching/overlapping axis-aligned segments on the same line; keep diagonals as-is."""
    lines: dict[tuple[str, float], list[tuple[float, float]]] = collections.defaultdict(list)
    rest: list[Segment] = []
    for ax, ay, bx, by in segments:
        if abs(ax - bx) <= EDGE_EPS:
            lines[("v", round(ax, 4))].append((min(ay, by), max(ay, by)))
        elif abs(ay - by) <= EDGE_EPS:
            lines[("h", round(ay, 4))].append((min(ax, bx), max(ax, bx)))
        else:
            rest.append((ax, ay, bx, by))
    out: list[Segment] = []
    for (axis, c), spans in sorted(lines.items()):
        spans.sort()
        lo, hi = spans[0]
        merged = []
        for s, e in spans[1:]:
            if s <= hi + EDGE_EPS:
                hi = max(hi, e)
            else:
                merged.append((lo, hi))
                lo, hi = s, e
        merged.append((lo, hi))
        for lo, hi in merged:
            out.append((c, lo, c, hi) if axis == "v" else (lo, c, hi, c))
    return out + rest


def crosses(px: float, py: float, qx: float, qy: float, seg: Segment) -> bool:
    """Step p->q between adjacent cell centres crosses a wall (half-open at the start so walls that
    run exactly through cell centres still separate cells deterministically)."""
    ax, ay, bx, by = seg
    rx, ry = qx - px, qy - py
    sx, sy = bx - ax, by - ay
    denom = rx * sy - ry * sx
    if abs(denom) < 1e-12:
        return False
    t = ((ax - px) * sy - (ay - py) * sx) / denom
    u = ((ax - px) * ry - (ay - py) * rx) / denom
    return (-1e-9 <= t < 1.0 - 1e-9) and (-1e-9 <= u <= 1.0 + 1e-9)


def r3(v: float) -> float:
    return round(v, 3) + 0.0


def extract(doc: dict[str, Any], margin: int, shift_arg: str, source: str, subdivide: int = 1) -> dict[str, Any]:
    res = doc.get("resolution", {})
    size = res.get("map_size", {})
    origin = res.get("map_origin", {"x": 0, "y": 0})
    dd_cols, dd_rows = float(size.get("x", 0)), float(size.get("y", 0))
    ox, oy = float(origin.get("x", 0)), float(origin.get("y", 0))
    s = int(subdivide)

    wall_src = [("line_of_sight", seg) for seg in polyline_segments(doc.get("line_of_sight", []))]
    wall_src += [("objects_line_of_sight", seg) for seg in polyline_segments(doc.get("objects_line_of_sight", []))]
    dd_walls = [seg for _src, (_pi, seg) in wall_src]

    auto_shift, vote = vote_shift([((a - ox) * s, (b - oy) * s, (c - ox) * s, (d - oy) * s) for a, b, c, d in dd_walls])
    if shift_arg == "auto":
        shift = auto_shift
    else:
        parts = [float(p) for p in shift_arg.split(",")]
        if len(parts) != 2 or any(not 0.0 <= p < 1.0 for p in parts):
            sys.exit("--shift must be 'auto' or 'sx,sy' with 0 <= s < 1")
        shift = parts
    tx, ty = margin - 0.5 + shift[0], margin - 0.5 + shift[1]

    def iso(x: float, y: float) -> tuple[float, float]:
        return (x - ox) * s + tx, (y - oy) * s + ty

    cols = int(math.ceil(dd_cols * s + shift[0] - 1e-9)) + 2 * margin
    rows = int(math.ceil(dd_rows * s + shift[1] - 1e-9)) + 2 * margin

    walls: list[dict[str, Any]] = []
    iso_walls: list[Segment] = []
    for src, (pi, (ax, ay, bx, by)) in wall_src:
        iax, iay = iso(ax, ay)
        ibx, iby = iso(bx, by)
        iso_walls.append((iax, iay, ibx, iby))
        if abs(iax - ibx) <= EDGE_EPS:
            axis, edge = "v", on_cell_edge(iax)
        elif abs(iay - iby) <= EDGE_EPS:
            axis, edge = "h", on_cell_edge(iay)
        else:
            axis, edge = "diag", False
        walls.append({
            "a": [r3(iax), r3(iay)], "b": [r3(ibx), r3(iby)], "axis": axis, "onCellEdge": edge,
            "length": r3(math.hypot(ibx - iax, iby - iay)), "source": src, "polyline": pi,
            "dd": {"a": [ax, ay], "b": [bx, by]},
        })

    portals: list[dict[str, Any]] = []
    iso_portals: list[Segment] = []
    for idx, p in enumerate(doc.get("portals", [])):
        b0, b1 = p["bounds"][0], p["bounds"][1]
        iax, iay = iso(float(b0["x"]), float(b0["y"]))
        ibx, iby = iso(float(b1["x"]), float(b1["y"]))
        iso_portals.append((iax, iay, ibx, iby))
        mx, my = (iax + ibx) * 0.5, (iay + iby) * 0.5
        entry: dict[str, Any] = {
            "id": f"portal_{idx:02d}",
            "a": [r3(iax), r3(iay)], "b": [r3(ibx), r3(iby)], "center": [r3(mx), r3(my)],
            "width": r3(math.hypot(ibx - iax, iby - iay)),
            "closed": bool(p.get("closed", True)), "freestanding": bool(p.get("freestanding", False)),
            "dd": {"position": [p["position"]["x"], p["position"]["y"]], "bounds": [[b0["x"], b0["y"]], [b1["x"], b1["y"]]], "rotation": p.get("rotation")},
        }
        if abs(iax - ibx) <= EDGE_EPS:
            cy = int(round(my))
            entry.update(kind="wall-e", cell=[int(round(iax + 0.5)), cy], onCellEdge=on_cell_edge(iax), alongOffset=r3(my - cy))
        elif abs(iay - iby) <= EDGE_EPS:
            cx = int(round(mx))
            entry.update(kind="wall-s", cell=[cx, int(round(iay + 0.5))], onCellEdge=on_cell_edge(iay), alongOffset=r3(mx - cx))
        else:
            entry.update(kind="wall-custom", cell=[int(round(mx)), int(round(my))], onCellEdge=False, alongOffset=0.0)
        portals.append(entry)

    lights: list[dict[str, Any]] = []
    for idx, l in enumerate(doc.get("lights", [])):
        lx, ly = iso(float(l["position"]["x"]), float(l["position"]["y"]))
        nearest = min((math.hypot(lx - (seg[0] + seg[2]) * 0.5, ly - (seg[1] + seg[3]) * 0.5) for seg in iso_walls), default=None)
        lights.append({
            "id": f"light_{idx:02d}",
            "x": r3(lx), "y": r3(ly), "cell": [int(round(lx)), int(round(ly))],
            "radius": r3(float(l.get("range", 0)) * s), "intensity": float(l.get("intensity", 1.0)),
            "color": srgb_hex_to_linear(str(l.get("color", "ffffffff"))), "hex": l.get("color"),
            "shadows": bool(l.get("shadows", True)),
            "nearestWallMidpoint": r3(nearest) if nearest is not None else None,
            "dd": {"position": [l["position"]["x"], l["position"]["y"]]},
        })

    # Enclosed-region flood fill over isomap cells (walls and portals both separate regions)
    blockers = iso_walls + iso_portals

    def blocked(x: int, y: int, nx: int, ny: int, segs: list[Segment]) -> bool:
        return any(crosses(float(x), float(y), float(nx), float(ny), s) for s in segs)

    edge_v = [[" "] * (cols - 1) for _ in range(rows)]   # between (x, y) and (x + 1, y)
    edge_h = [[" "] * cols for _ in range(rows - 1)]     # between (x, y) and (x, y + 1)
    for y in range(rows):
        for x in range(cols - 1):
            if blocked(x, y, x + 1, y, iso_walls):
                edge_v[y][x] = "|"
            elif blocked(x, y, x + 1, y, iso_portals):
                edge_v[y][x] = "%"
    for y in range(rows - 1):
        for x in range(cols):
            if blocked(x, y, x, y + 1, iso_walls):
                edge_h[y][x] = "-"
            elif blocked(x, y, x, y + 1, iso_portals):
                edge_h[y][x] = "%"

    region = [[-1] * cols for _ in range(rows)]
    regions: list[dict[str, Any]] = []
    order = [(0, 0)] + [(x, y) for y in range(rows) for x in range(cols)]
    for sx, sy in order:
        if region[sy][sx] != -1:
            continue
        rid = len(regions)
        region[sy][sx] = rid
        q = collections.deque([(sx, sy)])
        cells_n, x0, y0, x1, y1 = 0, sx, sy, sx, sy
        while q:
            x, y = q.popleft()
            cells_n += 1
            x0, y0, x1, y1 = min(x0, x), min(y0, y), max(x1, x), max(y1, y)
            for nx, ny, open_ in (
                (x + 1, y, x + 1 < cols and edge_v[y][x] == " "),
                (x - 1, y, x - 1 >= 0 and edge_v[y][x - 1] == " "),
                (x, y + 1, y + 1 < rows and edge_h[y][x] == " "),
                (x, y - 1, y - 1 >= 0 and edge_h[y - 1][x] == " "),
            ):
                if open_ and region[ny][nx] == -1:
                    region[ny][nx] = rid
                    q.append((nx, ny))
        regions.append({"cells": cells_n, "bbox": [x0, y0, x1, y1]})
    labels = ["."] + [REGION_LABELS[i] if i < len(REGION_LABELS) else "?" for i in range(len(regions) - 1)]
    region_rows = ["".join(labels[region[y][x]] for x in range(cols)) for y in range(rows)]

    env = doc.get("environment", {})
    axis_len = sum(w["length"] for w in walls if w["axis"] != "diag")
    on_edge_len = sum(w["length"] for w in walls if w["onCellEdge"])

    v2_walls = [{"a": [r3(a), r3(b)], "b": [r3(c), r3(d)], "move": True, "sight": True} for a, b, c, d in merge_collinear(iso_walls)]
    v2_doors = []
    for p in portals:
        d: dict[str, Any] = {
            "id": p["id"], "x": p["cell"][0], "y": p["cell"][1], "kind": p["kind"],
            "a": p["a"], "b": p["b"], "state": "closed" if p["closed"] else "open",
            "blockMove": True, "blockSight": True, "twoSided": True,
            "tiles": {"closed": "TODO_door_closed", "open": "TODO_door_open"},
        }
        if p["kind"] == "wall-custom":
            d["span"] = [p["a"], p["b"]]
        v2_doors.append(d)
    v2_lights = []
    for l in lights:
        entry = {"x": l["x"], "y": l["y"], "radius": l["radius"], "color": l["color"], "height": 40}
        if abs(l["intensity"] - 1.0) > 1e-6:
            entry["optics"] = {"intensity": l["intensity"]}
        v2_lights.append(entry)

    return {
        "source": os.path.basename(source),
        "format": doc.get("format"),
        "dd": {"cols": dd_cols, "rows": dd_rows, "origin": [ox, oy], "pixelsPerGrid": res.get("pixels_per_grid")},
        "isomap": {
            "margin": margin, "subdivide": s, "shift": shift, "cols": cols, "rows": rows,
            "transform": (
                f"iso = (dd - [{r3(ox)}, {r3(oy)}]) * {s} + [{r3(tx)}, {r3(ty)}]; cell = round(iso)"
                if s != 1 or ox != 0 or oy != 0
                else f"iso = dd + [{r3(tx)}, {r3(ty)}]; cell = round(iso)"
            ),
        },
        "alignment": {
            "wallPhaseVotes": vote, "autoShift": auto_shift,
            "axisAlignedLength": r3(axis_len), "onCellEdgeLength": r3(on_edge_len),
            "onCellEdgeFraction": r3(on_edge_len / axis_len) if axis_len else None,
            "offEdgeWalls": [i for i, w in enumerate(walls) if not w["onCellEdge"]],
            "offEdgePortals": [p["id"] for p in portals if not p["onCellEdge"] or abs(p["alongOffset"]) > 0.26],
        },
        "environment": {
            "bakedLighting": env.get("baked_lighting"),
            "ambientHex": env.get("ambient_light"),
            "ambientLinear": srgb_hex_to_linear(env["ambient_light"]) if isinstance(env.get("ambient_light"), str) else None,
        },
        "counts": {"walls": len(walls), "portals": len(portals), "lights": len(lights), "enclosedRegions": len(regions) - 1},
        "walls": walls,
        "portals": portals,
        "lights": lights,
        "regions": {labels[i]: r for i, r in enumerate(regions)},
        "regionRows": region_rows,
        "_edges": {"v": ["".join(r) for r in edge_v], "h": ["".join(r) for r in edge_h]},
        "v2": {"walls": v2_walls, "doors": v2_doors, "lights": v2_lights},
    }


def render_ascii(report: dict[str, Any]) -> str:
    cols, rows = report["isomap"]["cols"], report["isomap"]["rows"]
    edge_v, edge_h = report["_edges"]["v"], report["_edges"]["h"]
    region_rows = report["regionRows"]
    light_cells = {tuple(l["cell"]) for l in report["lights"]}
    out: list[str] = []
    out.append(f"# {report['source']}: isomap grid {cols}x{rows} (subdivide {report['isomap']['subdivide']}, margin {report['isomap']['margin']}, shift {report['isomap']['shift']})")
    out.append("# Edge map: cell centres at odd columns/rows; '|' '-' wall, '%' portal, '*' light, letters = enclosed regions, '.' = open/exterior")
    pad = "    "
    out.append(pad + " " + "".join(f"{x // 10 if x % 10 == 0 else ' '} " for x in range(cols)))
    out.append(pad + " " + "".join(f"{x % 10} " for x in range(cols)))
    for y in range(rows):
        line = [" "]
        for x in range(cols):
            line.append("*" if (x, y) in light_cells else region_rows[y][x])
            if x < cols - 1:
                line.append(edge_v[y][x])
        out.append(f"{y:3d} " + "".join(line))
        if y < rows - 1:
            sep = [" "]
            for x in range(cols):
                sep.append(edge_h[y][x])
                if x < cols - 1:
                    near = (
                        edge_h[y][x] != " " or edge_h[y][x + 1] != " " or edge_v[y][x] != " " or edge_v[y + 1][x] != " "
                    )
                    sep.append("+" if near else " ")
            out.append(pad + "".join(sep))
    out.append("")
    out.append("# Region map (one char per isomap cell): '.' open/exterior, letters = enclosed regions")
    out.append(pad + "".join(str(x // 10) if x % 10 == 0 else " " for x in range(cols)))
    out.append(pad + "".join(str(x % 10) for x in range(cols)))
    for y in range(rows):
        out.append(f"{y:3d} " + region_rows[y])
    out.append("")
    out.append("# Regions: label cells bbox[x0,y0,x1,y1]")
    for label, r in report["regions"].items():
        out.append(f"#   {label} {r['cells']:5d} {r['bbox']}")
    out.append("# Portals: id kind cell onCellEdge alongOffset closed")
    for p in report["portals"]:
        out.append(f"#   {p['id']} {p['kind']:11s} {p['cell']} edge={p['onCellEdge']} along={p['alongOffset']:+.2f} closed={p['closed']}")
    out.append("# Lights: id iso(x,y) radius intensity hex")
    for l in report["lights"]:
        out.append(f"#   {l['id']} ({l['x']:.2f},{l['y']:.2f}) r={l['radius']} i={l['intensity']} {l['hex']}")
    return "\n".join(out) + "\n"


def render_overlay(doc: dict[str, Any], report: dict[str, Any], out_path: str, ppc: int) -> None:
    from PIL import Image, ImageDraw

    iso_cols, iso_rows = report["isomap"]["cols"], report["isomap"]["rows"]
    margin = report["isomap"]["margin"]
    sub = int(report["isomap"].get("subdivide", 1))
    sx, sy = report["isomap"]["shift"]
    dd_cols, dd_rows = report["dd"]["cols"], report["dd"]["rows"]
    canvas = Image.new("RGBA", (iso_cols * ppc, iso_rows * ppc), (12, 14, 18, 255))
    with Image.open(io.BytesIO(base64.b64decode(doc["image"]))) as im:
        scaled = im.convert("RGBA").resize((max(1, int(round(dd_cols * sub * ppc))), max(1, int(round(dd_rows * sub * ppc)))), Image.LANCZOS)
    canvas.paste(scaled, (int(round((margin + sx) * ppc)), int(round((margin + sy) * ppc))))
    d = ImageDraw.Draw(canvas, "RGBA")

    def px(x: float, y: float) -> tuple[float, float]:
        return (x + 0.5) * ppc, (y + 0.5) * ppc

    for x in range(iso_cols + 1):
        d.line([(x * ppc, 0), (x * ppc, iso_rows * ppc)], fill=(255, 255, 255, 60), width=1)
    for y in range(iso_rows + 1):
        d.line([(0, y * ppc), (iso_cols * ppc, y * ppc)], fill=(255, 255, 255, 60), width=1)
    for x in range(iso_cols):
        d.text((x * ppc + 3, 2), str(x), fill=(255, 255, 255, 230))
        d.text((x * ppc + 3, (iso_rows - 1) * ppc + 2), str(x), fill=(255, 255, 255, 230))
    for y in range(1, iso_rows - 1):
        d.text((3, y * ppc + 2), str(y), fill=(255, 255, 255, 230))
        d.text(((iso_cols - 1) * ppc + 3, y * ppc + 2), str(y), fill=(255, 255, 255, 230))
    for w in report["walls"]:
        d.line([px(*w["a"]), px(*w["b"])], fill=(255, 60, 60, 255) if w["onCellEdge"] else (255, 60, 220, 255), width=3)
    for p in report["portals"]:
        d.line([px(*p["a"]), px(*p["b"])], fill=(60, 255, 120, 255), width=5)
    for l in report["lights"]:
        cx, cy = px(l["x"], l["y"])
        d.ellipse((cx - 5, cy - 5, cx + 5, cy + 5), fill=(255, 230, 60, 255), outline=(0, 0, 0, 255))
        rad = l["radius"] * ppc
        d.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), outline=(255, 230, 60, 110))
    canvas.convert("RGB").save(out_path, "PNG", optimize=True)


def main() -> None:
    ap = argparse.ArgumentParser(description="Extract Dungeondraft/Universal VTT geometry into foundry-isomap v2 cell space.")
    ap.add_argument("dd2vtt", help="Path to a .dd2vtt / .uvtt / .df2vtt export.")
    ap.add_argument("--out-dir", default=None, help="Directory for <stem>.cells.json and <stem>.ascii.txt (default: alongside --stdout only).")
    ap.add_argument("--margin", type=int, default=1, help="Void margin in cells added on every side (default 1).")
    ap.add_argument("--subdivide", type=int, default=1, help="Isomap cells per source square (default 1; use 2 when 1 dd2vtt square = 10 ft / 3-4 m for 5 ft combat scale).")
    ap.add_argument("--shift", default="auto", help="'auto' (default) or 'sx,sy' lattice shift in cells, each in [0, 1).")
    ap.add_argument("--image", action="store_true", help="Also write the embedded overhead image as <stem>.png.")
    ap.add_argument("--overlay", action="store_true", help="Also write <stem>.overlay.png (grid, cell indices, walls, portals, lights).")
    ap.add_argument("--overlay-ppc", type=int, default=48, help="Overlay pixels per cell (default 48).")
    ap.add_argument("--stdout", action="store_true", help="Print the ASCII overlays to stdout.")
    args = ap.parse_args()
    if args.margin < 0:
        ap.error("--margin must be >= 0")
    if args.subdivide < 1:
        ap.error("--subdivide must be >= 1")
    if not (args.out_dir or args.stdout):
        ap.error("give --out-dir and/or --stdout")

    with open(args.dd2vtt, "r", encoding="utf-8") as f:
        doc = json.load(f)
    report = extract(doc, args.margin, args.shift, args.dd2vtt, args.subdivide)
    ascii_text = render_ascii(report)
    stem = os.path.splitext(os.path.basename(args.dd2vtt))[0]
    if args.out_dir:
        os.makedirs(args.out_dir, exist_ok=True)
        if args.overlay:
            render_overlay(doc, report, os.path.join(args.out_dir, f"{stem}.overlay.png"), args.overlay_ppc)
        if args.image:
            with open(os.path.join(args.out_dir, f"{stem}.png"), "wb") as f:
                f.write(base64.b64decode(doc["image"]))
        public = {k: v for k, v in report.items() if not k.startswith("_")}
        with open(os.path.join(args.out_dir, f"{stem}.cells.json"), "w", encoding="utf-8") as f:
            json.dump(public, f, indent=1)
        with open(os.path.join(args.out_dir, f"{stem}.ascii.txt"), "w", encoding="utf-8") as f:
            f.write(ascii_text)
        a = report["alignment"]
        print(
            f"{stem}: isomap {report['isomap']['cols']}x{report['isomap']['rows']} subdivide={report['isomap']['subdivide']} shift={report['isomap']['shift']} "
            f"walls={report['counts']['walls']} portals={report['counts']['portals']} lights={report['counts']['lights']} "
            f"regions={report['counts']['enclosedRegions']} onCellEdge={a['onCellEdgeFraction']} "
            f"offEdgePortals={len(a['offEdgePortals'])} -> {args.out_dir}"
        )
        if args.subdivide == 1 and any(v.get("0.5", 0) > 0 for v in a["wallPhaseVotes"].values()):
            print("  note: source has 0.5-square walls; if the room key uses 10 ft/square, re-run with --subdivide 2 for 5 ft/cell combat scale.")

    if args.stdout:
        sys.stdout.write(ascii_text)


if __name__ == "__main__":
    main()
