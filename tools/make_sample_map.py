#!/usr/bin/env python3
"""Builds the sample isometric map bundle `module/maps/arcane-library.zip` from Kenney's CC0
"Isometric Dungeon" and "Isometric Library" packs.

The bundle is what a Scene's background points to (see doc/map-format.md):

    map.json          grid, tiles, layers, walls, doors, lights
    tiles/<name>.png  one RGBA image per tile, cropped, with its anchor recorded in map.json

The floorplan below is plain text so that it stays readable and diffable:

    size W H
    region NAME FLOORS BACK FRONT   floors: tile[*weight] list joined by ','; walls: tile families
    room NAME X0 Y0 X1 Y1           fills a rectangle of cells with a region (later wins)
    open arch X Y SIDE              an always-open archway in the wall drawn by cell (X, Y) on SIDE
    door ID KIND X Y SIDE STATE     a door there: KIND door|gate, STATE open|closed|locked
    prop TILE X Y [solid] [tall]    solid: the cell cannot be entered; tall: blocks sight, cut away
    pillar TILE X Y                 a free-standing column (solid, tall, small footprint)
    rug TILE X Y                    a flat tile over the floor
    light X Y HEIGHT R G B RADIUS   a flame at cell (X, Y), HEIGHT pixels above the ground

Grid: x grows toward the lower right of the screen, y toward the lower left; a cell's ground
point is its center (x, y). Sides are named like the Kenney tile suffixes: S is a cell's
upper-right edge (y - 0.5), E its upper-left edge (x - 0.5), N its lower-left edge (y + 0.5),
W its lower-right edge (x + 0.5).

Usage: tools/make_sample_map.py [--kenney DIR] [--out module/maps/arcane-library.zip]
"""
import argparse
import io
import json
import os
import sys
import zipfile

from PIL import Image

LEVEL = """
size 24 24

region shrine   stoneTile_N*2,stone_N*3,stoneInset_N             stoneWall      stoneWall
region corridor stoneUneven_N*3,stoneMissingTiles_N,dirtTiles_N  stoneWallAged  stoneWallAged
region library  stone_N*3,stone_E*3,stoneUneven_E*2,stoneTile_N  wallBooks      stoneWall
region hall     stone_N*4,stone_E*4,stoneTile_N,stoneInset_N     stoneWall      stoneWall
region passage  planks_E*3,planksBroken_N                        stoneWallAged  stoneWallAged
region vault    dirtTiles_N*3,dirt_N*2,stoneMissingTiles_N       stoneWall      stoneWallAged

room shrine   2 2 7 7
room corridor 6 8 7 14
room corridor 8 9 10 10
room library  11 2 21 12
room hall     3 15 9 21
room passage  19 13 20 14
room passage  10 18 14 19
room vault    15 15 21 21

open arch 6 8 S
door hall     door 6 15 S open
door library  door 11 10 E closed
open arch 19 13 S
door vault    gate 19 15 S locked
open arch 10 18 E
door passage  door 15 18 E closed

# Shrine: a lectern between wooden columns, lit by a double candle stand.
pillar stoneColumnWood_N 3 4
pillar stoneColumnWood_N 6 4
prop bookStand_N 4 5 solid
prop chestClosed_S 5 2 solid
prop candleStandDouble_N 2 2 solid
light 2 2 40 1.00 0.66 0.32 4.5

# Hall: four pillars, a round table, two candle stands by the back wall.
pillar stoneColumn_N 5 17
pillar stoneColumn_N 7 17
pillar stoneColumn_N 5 19
pillar stoneColumn_N 7 19
prop tableRoundChairs_N 8 20 solid
prop barrel_N 3 21 solid
prop woodenCrates_N 9 15 solid
prop candleStandDouble_N 3 15 solid
prop candleStand_N 9 21 solid
light 3 15 40 1.00 0.68 0.34 5.0
light 9 21 38 1.00 0.62 0.30 4.0

# Library: shelving walls, two free-standing book stacks, a carpet runner, reading tables.
prop bookcaseWideBooks_S 13 5 solid tall
prop bookcaseBooksLadder_S 14 5 solid tall
prop bookcaseBooks_S 18 5 solid tall
prop bookcaseWideBooks_S 19 5 solid tall
prop bookcaseBooks_S 13 8 solid tall
prop bookcaseWideBooks_S 14 8 solid tall
prop bookcaseBooksLadder_S 18 8 solid tall
prop bookcaseBooks_S 19 8 solid tall
rug floorCarpetEnd_E 16 3
rug floorCarpet_E 16 4
rug floorCarpet_E 16 5
rug floorCarpet_E 16 6
rug floorCarpet_E 16 7
rug floorCarpet_E 16 8
rug floorCarpet_E 16 9
rug floorCarpet_E 16 10
rug floorCarpetEnd_W 16 11
prop displayCaseSword_E 16 2 solid
prop displayCaseBooks_N 16 7 solid
prop longTableDecoratedChairsBooks_N 13 11 solid
prop longTableChairs_N 19 11 solid
prop libraryChair_N 21 7 solid
prop bookStand_E 12 7 solid
prop candleStand_N 12 3 solid
prop candleStand_N 20 3 solid
prop candleStandDouble_N 21 10 solid
light 12 3 38 1.00 0.70 0.36 5.0
light 20 3 38 1.00 0.70 0.36 5.0
light 21 10 40 1.00 0.64 0.30 5.5
light 16 7 30 0.45 0.62 1.00 3.0

# Vault: chests, barrels and crates; one candle.
prop chestOpen_S 17 15 solid
prop chestClosed_E 15 16 solid
prop chestClosed_S 18 15 solid
prop barrelsStacked_N 21 15 solid
prop barrels_N 21 17 solid
prop barrel_N 21 18 solid
prop woodenCrates_E 16 21 solid
prop woodenCrate_N 17 21 solid
prop woodenPile_N 21 21 solid
prop barrels_E 15 21 solid
prop candleStand_N 20 15 solid
light 20 15 38 1.00 0.60 0.28 4.0

# Passages.
prop barrel_N 14 19 solid
"""

# The ground point of a tile in Kenney's 256 x 512 canvas; tiles are shipped at half that size,
# where one cell is a 128 x 64 diamond.
GROUND_X, GROUND_Y = 128, 428
SCALE = 0.5
TILE_WIDTH, TILE_HEIGHT = 128, 64
POST = 0.22  # how far a door or arch frame reaches into its cell edge from each end

DOOR_TILES = {
    "door": {"open": "stoneWallDoorOpen", "closed": "stoneWallDoorClosed"},
    "gate": {"open": "stoneWallGateOpen", "closed": "stoneWallGateClosed"},
}


def cell_hash(x, y):
    h = ((x * 73856093) ^ (y * 19349663)) & 0xFFFFFFFFFFFFFFFF
    h = ((h ^ (h >> 13)) * 0x5BD1E995) & 0xFFFFFFFF
    return h ^ (h >> 15)


def is_stone(family):
    return family in ("stoneWall", "stoneWallAged")


def build(text):
    width = height = 0
    regions, region_index, rooms, arches, doors, props, lights = [], {}, [], {}, {}, [], []
    for line in text.splitlines():
        t = line.split()
        if not t or t[0].startswith("#"):
            continue
        k = t[0]
        if k == "size":
            width, height = int(t[1]), int(t[2])
        elif k == "region":
            floors = []
            for f in t[2].split(","):
                name, _, weight = f.partition("*")
                floors += [name] * int(weight or 1)
            regions.append({"name": t[1], "floors": floors, "back": t[3], "front": t[4]})
            region_index[t[1]] = len(regions)
        elif k == "room":
            rooms.append((region_index[t[1]], int(t[2]), int(t[3]), int(t[4]), int(t[5])))
        elif k == "open":
            arches[(int(t[2]), int(t[3]), t[4])] = "stoneWallArchway"
        elif k == "door":
            doors[(int(t[3]), int(t[4]), t[5])] = {"id": t[1], "kind": t[2], "state": t[6]}
        elif k in ("prop", "pillar", "rug"):
            props.append(t)
        elif k == "light":
            lights.append({"x": float(t[1]), "y": float(t[2]), "height": float(t[3]),
                           "color": [float(t[4]), float(t[5]), float(t[6])], "radius": float(t[7])})
        else:
            sys.exit(f"unknown line: {line}")

    region = [[0] * width for _ in range(height)]
    for r, x0, y0, x1, y1 in rooms:
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                region[y][x] = r

    def at(x, y):
        return region[y][x] if 0 <= x < width and 0 <= y < height else 0

    floor, rugs, upright, walls, door_list = [], [], [], [], []
    blocked = set()
    # Unit wall edges: horizontal line l = y is the edge y - 0.5; vertical line l = x is x - 0.5.
    edge_h = [[False] * width for _ in range(height + 1)]
    edge_v = [[False] * height for _ in range(width + 1)]

    def wall(a, b, move=True, sight=True):
        walls.append({"a": [round(a[0], 3), round(a[1], 3)], "b": [round(b[0], 3), round(b[1], 3)],
                      "move": move, "sight": sight})

    def box(cx, cy, hx, hy):
        for a, b in (((cx - hx, cy - hy), (cx + hx, cy - hy)), ((cx + hx, cy - hy), (cx + hx, cy + hy)),
                     ((cx + hx, cy + hy), (cx - hx, cy + hy)), ((cx - hx, cy + hy), (cx - hx, cy - hy))):
            wall(a, b, move=False)

    def posts(x, y, side):
        if side == "S":
            wall((x - 0.5, y - 0.5), (x - 0.5 + POST, y - 0.5))
            wall((x + 0.5 - POST, y - 0.5), (x + 0.5, y - 0.5))
        else:
            wall((x - 0.5, y - 0.5), (x - 0.5, y - 0.5 + POST))
            wall((x - 0.5, y + 0.5 - POST), (x - 0.5, y + 0.5))

    def piece(tile, kind, x, y, depth, cutaway=True):
        upright.append({"tile": tile, "x": x, "y": y, "kind": kind, "depth": depth, "cutaway": cutaway})

    for y in range(height):
        for x in range(width):
            r = at(x, y)
            if r == 0:
                continue
            reg = regions[r - 1]
            h = cell_hash(x, y)
            floor.append({"tile": reg["floors"][h % len(reg["floors"])], "x": x, "y": y})
            has = {"S": at(x, y - 1) != r, "E": at(x - 1, y) != r, "N": at(x, y + 1) == 0, "W": at(x + 1, y) == 0}
            opening = {}
            for side in ("S", "E"):
                if not has[side]:
                    continue
                door = doors.get((x, y, side))
                if door is not None:
                    opening[side] = "door"
                    posts(x, y, side)
                    a, b = (x - 0.5 + POST, y - 0.5), (x + 0.5 - POST, y - 0.5)
                    if side == "E":
                        a, b = (x - 0.5, y - 0.5 + POST), (x - 0.5, y + 0.5 - POST)
                    tiles = DOOR_TILES[door["kind"]]
                    door_list.append({"id": door["id"], "x": x, "y": y, "edge": side, "state": door["state"],
                                      "a": [round(a[0], 3), round(a[1], 3)], "b": [round(b[0], 3), round(b[1], 3)],
                                      "tiles": {"open": f"{tiles['open']}_{side}", "closed": f"{tiles['closed']}_{side}"},
                                      "kind": "wall-" + side.lower(), "depth": x + y - 0.5, "cutaway": True})
                elif (x, y, side) in arches:
                    opening[side] = arches[(x, y, side)]
                    posts(x, y, side)
                elif side == "S":
                    edge_h[y][x] = True
                else:
                    edge_v[x][y] = True
            if has["N"]:
                edge_h[y + 1][x] = True
            if has["W"]:
                edge_v[x + 1][y] = True

            # A closed back corner is always the stone corner piece (two back walls of any family
            # would overlap there); front corners only where the front walls are stone.
            plain = {"S": has["S"] and "S" not in opening, "E": has["E"] and "E" not in opening,
                     "N": has["N"] and is_stone(reg["front"]), "W": has["W"] and is_stone(reg["front"])}
            done = set()
            if plain["S"] and plain["E"]:
                piece("stoneWallCorner_S", "corner-s", x, y, x + y - 0.5)
                done |= {"S", "E"}
            if plain["N"] and plain["W"]:
                piece("stoneWallCorner_N", "corner-n", x, y, x + y + 0.5)
                done |= {"N", "W"}
            for side, depth in (("S", -0.5), ("E", -0.5), ("N", 0.5), ("W", 0.5)):
                if not has[side] or side in done or opening.get(side) == "door":
                    continue
                family = opening.get(side) or (reg["back"] if side in "SE" else reg["front"])
                if side not in opening and is_stone(family) and h % 3 == 0:
                    family = "stoneWallAged"
                piece(f"{family}_{side}", "wall-" + side.lower(), x, y, x + y + depth)
            if has["E"] and has["N"]:
                piece("stoneWallColumn_E", "column-left", x, y, x + y)
            if has["S"] and has["W"]:
                piece("stoneWallColumn_W", "column-right", x, y, x + y)
            if has["S"] and has["E"] and not (plain["S"] and plain["E"]):
                piece("stoneWallColumn_S", "column-top", x, y, x + y - 1.0)

    # Merge unit edges into maximal runs.
    for l in range(height + 1):
        x = 0
        while x < width:
            if edge_h[l][x]:
                x1 = x
                while x1 + 1 < width and edge_h[l][x1 + 1]:
                    x1 += 1
                wall((x - 0.5, l - 0.5), (x1 + 0.5, l - 0.5))
                x = x1 + 1
            else:
                x += 1
    for l in range(width + 1):
        y = 0
        while y < height:
            if edge_v[l][y]:
                y1 = y
                while y1 + 1 < height and edge_v[l][y1 + 1]:
                    y1 += 1
                wall((l - 0.5, y - 0.5), (l - 0.5, y1 + 0.5))
                y = y1 + 1
            else:
                y += 1

    for t in props:
        kind, tile, x, y = t[0], t[1], int(t[2]), int(t[3])
        if kind == "rug":
            rugs.append({"tile": tile, "x": x, "y": y})
        elif kind == "pillar":
            piece(tile, "pillar", x, y, float(x + y))
            box(x, y, 0.17, 0.17)
            blocked.add((x, y))
        else:
            tall = "tall" in t[4:]
            piece(tile, "prop", x, y, float(x + y), cutaway=tall)
            if tall:
                box(x, y, 0.42, 0.22)
            if "solid" in t[4:]:
                blocked.add((x, y))

    floor.sort(key=lambda f: f["x"] + f["y"])
    rugs.sort(key=lambda f: f["x"] + f["y"])
    upright.sort(key=lambda p: p["depth"])
    cells = ["".join("." if at(x, y) == 0 else ("x" if (x, y) in blocked else "#") for x in range(width))
             for y in range(height)]
    return {
        "grid": {"cols": width, "rows": height},
        "cells": cells,
        "layers": [
            {"name": "floor", "kind": "ground", "elevation": 0, "tiles": floor},
            {"name": "rugs", "kind": "ground", "elevation": 0, "tiles": rugs},
            {"name": "structure", "kind": "upright", "elevation": 0, "tiles": upright},
        ],
        "walls": walls,
        "doors": door_list,
        "lights": lights,
    }


def premultiplied_bleed(im):
    """Zeroes the color of fully transparent pixels so that the PNG compresses well."""
    px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            if px[x, y][3] == 0:
                px[x, y] = (0, 0, 0, 0)
    return im


def load_tile(path):
    """A tile at half size, cropped to its content: (image, anchor x, anchor y)."""
    im = Image.open(path).convert("RGBA")
    x0, y0, x1, y1 = im.getbbox()
    x0, y0 = x0 & ~1, y0 & ~1
    x1, y1 = x1 + (x1 & 1), y1 + (y1 & 1)
    crop = im.crop((x0, y0, x1, y1))
    half = crop.resize((int((x1 - x0) * SCALE), int((y1 - y0) * SCALE)), Image.LANCZOS)
    return premultiplied_bleed(half), (GROUND_X - x0) * SCALE, (GROUND_Y - y0) * SCALE


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--kenney", default=os.path.expanduser("~/Downloads"),
                    help="directory holding kenney_isometricDungeon/ and kenney_isometricLibrary/")
    ap.add_argument("--out", default=os.path.join(here, "..", "module", "maps", "arcane-library.zip"))
    args = ap.parse_args()
    sources = [os.path.join(args.kenney, "kenney_isometricDungeon", "Isometric"),
               os.path.join(args.kenney, "kenney_isometricLibrary", "Isometric")]

    data = build(LEVEL)
    names = set()
    for layer in data["layers"]:
        names |= {t["tile"] for t in layer["tiles"]}
    for door in data["doors"]:
        names |= set(door["tiles"].values())

    tiles, images = {}, {}
    for name in sorted(names):
        path = next((os.path.join(s, name + ".png") for s in sources if os.path.exists(os.path.join(s, name + ".png"))), None)
        if path is None:
            sys.exit(f"no tile image named {name}.png in the Kenney packs")
        im, ax, ay = load_tile(path)
        buf = io.BytesIO()
        im.save(buf, "PNG", optimize=True)
        images[name] = buf.getvalue()
        tiles[name] = {"image": f"tiles/{name}.png", "anchor": [ax, ay]}

    doc = {
        "format": "foundry-isomap",
        "version": 1,
        "name": "The Arcane Library",
        "description": "A stone entrance hall, a corridor, a candlelit library, a locked vault and a reading shrine.",
        "credits": "Tiles: Kenney (www.kenney.nl), Isometric Dungeon and Isometric Library packs, CC0 1.0",
        "license": "CC0-1.0",
        "projection": {"tileWidth": TILE_WIDTH, "tileHeight": TILE_HEIGHT},
        **data,
        "tiles": tiles,
    }
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    stamp = (2026, 1, 1, 0, 0, 0)  # fixed: the bundle is reproducible
    with zipfile.ZipFile(out, "w") as z:
        info = zipfile.ZipInfo("map.json", stamp)
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, json.dumps(doc, separators=(",", ":"), sort_keys=True), compresslevel=9)
        for name in sorted(images):
            info = zipfile.ZipInfo(f"tiles/{name}.png", stamp)
            info.compress_type = zipfile.ZIP_STORED
            z.writestr(info, images[name])
        info = zipfile.ZipInfo("LICENSE.txt", stamp)
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, "Tile images by Kenney (www.kenney.nl): Isometric Dungeon and Isometric Library packs.\n"
                         "License: Creative Commons Zero (CC0 1.0), http://creativecommons.org/publicdomain/zero/1.0/\n")
    n = {layer["name"]: len(layer["tiles"]) for layer in data["layers"]}
    print(f"{out}: {os.path.getsize(out)} bytes, {len(tiles)} tiles, {n}, {len(data['walls'])} walls, "
          f"{len(data['doors'])} doors, {len(data['lights'])} lights")


if __name__ == "__main__":
    main()
