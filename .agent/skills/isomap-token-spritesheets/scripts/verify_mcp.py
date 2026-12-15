#!/usr/bin/env python3
"""Headless verification of map bundles, tileset WebPs and token spritesheets through the real
`isomap-editor --mcp` server (same Titan codecs, validator and GPU renderer as Foundry VTT).

  map      map_open -> optional map_preview feature/door overrides -> map_validate (optional
           link-reachability origin) -> optional token_edit route probes (--walk) ->
           map_capture (whole map and/or cell regions)
  tileset  map_tileset on one self-describing sheet WebP (`ISOT`) -> palette census
  sheet    sheet_open -> sheet_validate -> sheet_inspect -> sheet_capture (contact strip or pose)

Exit status is 1 when the server reports an error, an issue of severity `error`, or (with
--strict) any warning. The server only reads and writes inside one root directory, refuses
symlinks and dot-directories, and needs Linux 5.6+; this helper roots it at the input file's
directory and moves captures to wherever you asked for them.

Usage:
  python3 verify_mcp.py map build/keep.isomap.webp --strict --capture build/qc/full.png \
      --region 4,4,12,10:build/qc/gate.png --plane top --overlays switches,doors,lights
  python3 verify_mcp.py map build/keep.isomap.webp --feature bridge=true --mode sight --capture qc/bridge.png
  python3 verify_mcp.py map build/keep.isomap.webp --walk '2,8>20,9' --walk '!2,8>31,5' --walk '6,14>12,18@swim'
  python3 verify_mcp.py map build/keep.isomap.webp --feature bridge_w_cut=true --walk '!12,18>15,18#2'
  python3 verify_mcp.py tileset build/sheets/terrain.webp
  python3 verify_mcp.py sheet build/guard.webp --tile-width 256 --capture build/guard_contact.png
  python3 verify_mcp.py sheet build/beast.webp --footprint 2 --animation run --facing sw --capture qc/beast_run.png

A `--walk` passes only on the exact expected outcome: a route record that ends on the requested
cell (and surface, when named), or, for `!`, the engine's own `blocked` issue. Any other tool error
fails the walk either way. Each result lists `cost`, `steps` and the `surfaces` the route crossed.
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from typing import Any

import isomap_webp

DEFAULT_EDITOR = os.path.expanduser("~/.local/titan/bin/isomap-editor")


class McpError(RuntimeError):
    """A JSON-RPC error or a tool result flagged isError; `codes` holds the tool's issue codes."""

    def __init__(self, message: str, codes: tuple[str, ...] = ()) -> None:
        super().__init__(message)
        self.codes = codes


class IsomapMcp:
    """Minimal JSON-RPC 2.0 stdio client for `isomap-editor --mcp --root <dir>`."""

    def __init__(self, editor: str, root: str) -> None:
        self.root = root
        self.proc = subprocess.Popen(
            [editor, "--mcp", "--root", root],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
        )
        self._id = 0
        self._rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "verify_mcp", "version": "1"}})
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def _send(self, msg: dict[str, Any]) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(msg) + "\n")
        self.proc.stdin.flush()

    def _rpc(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        self._id += 1
        self._send({"jsonrpc": "2.0", "id": self._id, "method": method, "params": params})
        assert self.proc.stdout is not None
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise McpError(f"isomap-editor closed the pipe during {method}")
            line = line.strip()
            if not line:
                continue
            msg = json.loads(line)
            if msg.get("id") == self._id:
                if "error" in msg:
                    raise McpError(f"{method}: {msg['error']}")
                return msg["result"]

    def call(self, tool: str, **arguments: Any) -> dict[str, Any]:
        """Call one tool; returns its JSON payload. Raises McpError when the tool reports isError."""
        result = self._rpc("tools/call", {"name": tool, "arguments": arguments})
        payload: dict[str, Any] = {}
        for block in result.get("content", []):
            if block.get("type") == "text":
                try:
                    payload = json.loads(block["text"])
                except ValueError:
                    payload = {"text": block["text"]}
                break
        if result.get("isError"):
            issues = payload.get("issues") if isinstance(payload.get("issues"), list) else []
            codes = tuple(str(i.get("code")) for i in issues if isinstance(i, dict))
            raise McpError(f"{tool}: {json.dumps(payload)}", codes)
        return payload

    def close(self) -> None:
        if self.proc.stdin:
            self.proc.stdin.close()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()


def capture_to(mcp: IsomapMcp, tool: str, dest: str, **arguments: Any) -> dict[str, Any]:
    """Capture inside the server root under a temporary name, then move it to `dest`."""
    tmp_name = f"mcp-capture-{uuid.uuid4().hex}.png"
    info = mcp.call(tool, out=tmp_name, inline=False, overwrite=True, **arguments)
    dest = os.path.abspath(dest)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.move(os.path.join(mcp.root, tmp_name), dest)
    return {"out": dest, "width": info.get("width"), "height": info.get("height"), "bytes": info.get("bytes")}


def parse_bool_map(items: list[str], what: str) -> dict[str, bool]:
    out: dict[str, bool] = {}
    for item in items:
        key, sep, val = item.partition("=")
        if not sep or val.lower() not in ("true", "false", "on", "off"):
            sys.exit(f"--{what} expects id=true|false, got {item!r}")
        out[key] = val.lower() in ("true", "on")
    return out


def map_view(args: argparse.Namespace) -> dict[str, Any]:
    view: dict[str, Any] = {"width": args.width, "height": args.height, "mode": args.mode, "globalLight": args.global_light}
    if args.plane:
        view["plane"] = args.plane
    if args.darkness is not None:
        view["darkness"] = args.darkness
    if args.overlays:
        view["overlays"] = [o for o in args.overlays.split(",") if o]
    return view


def issue_exit(issues: list[dict[str, Any]], strict: bool) -> int:
    severities = collections.Counter(i.get("severity") for i in issues)
    return 1 if severities.get("error") or (strict and severities.get("warning")) else 0


def parse_walk(spec: str) -> dict[str, Any]:
    """`[!]X,Y[,SURFACE]>X,Y[,SURFACE][@ACTION][#SIZE]`; a leading `!` expects the route to be blocked."""
    expect_ok = not spec.startswith("!")
    body = spec.lstrip("!")
    body, _, size = body.partition("#")
    body, _, action = body.partition("@")
    src, sep, dst = body.partition(">")

    def cell(text: str) -> dict[str, Any]:
        parts = text.split(",")
        if len(parts) not in (2, 3):
            sys.exit(f"--walk expects [!]X,Y[,SURFACE]>X,Y[,SURFACE][@ACTION][#SIZE], got {spec!r}")
        out: dict[str, Any] = {"x": int(parts[0]), "y": int(parts[1])}
        if len(parts) == 3:
            out["surface"] = parts[2]
        return out

    if not sep:
        sys.exit(f"--walk expects FROM>TO, got {spec!r}")
    return {"spec": spec, "expect": expect_ok, "from": cell(src), "to": cell(dst), "action": action or "walk", "size": int(size or 1)}


# The one tool error that means "the engine found no route": everything else is a broken probe.
BLOCKED_CODES = ("blocked",)


def run_walk(mcp: IsomapMcp, walk: dict[str, Any], index: int) -> dict[str, Any]:
    """Place a test token and ask the engine to route it: the same supports, steps, walls, doors,
    links and footprint rules a Foundry token obeys in the current preview state.

    Outcomes: `route` (a route record came back and the token stands on the requested cell and,
    when one was named, surface), `blocked` (the move failed with exactly the engine's `blocked`
    issue), or a failure outcome that never satisfies either expectation: `cannot_place`,
    `error` (any other tool error), `no_route_record`, `wrong_destination`.
    """
    tid = f"verify-{index}"
    value = {**walk["from"], "action": walk["action"], "width": walk["size"], "height": walk["size"]}
    result: dict[str, Any] = {"walk": walk["spec"], "expected": "route" if walk["expect"] else "blocked"}
    try:
        mcp.call("token_edit", ops=[{"op": "add", "id": tid, "value": value}])
    except McpError as exc:
        result.update(outcome="cannot_place", detail=str(exc))
        result["pass"] = False
        return result
    try:
        try:
            reply = mcp.call("token_edit", ops=[{"op": "move", "id": tid, "action": walk["action"], **walk["to"]}])
        except McpError as exc:
            only_blocked = bool(exc.codes) and all(code in BLOCKED_CODES for code in exc.codes)
            result.update(outcome="blocked" if only_blocked else "error", detail=str(exc))
        else:
            route = next((r for r in reply.get("routes", []) if isinstance(r, dict) and r.get("id") == tid), None)
            end = next((t for t in mcp.call("map_inspect", section="tokens").get("items", []) if t.get("id") == tid), {})
            result.update(end=[end.get("x"), end.get("y"), end.get("surface")])
            want = walk["to"]
            arrived = end.get("x") == want["x"] and end.get("y") == want["y"] and ("surface" not in want or end.get("surface") == want["surface"])
            if route is None or not route.get("points"):
                result.update(outcome="no_route_record")
            elif not arrived:
                result.update(outcome="wrong_destination", cost=route.get("cost"), steps=len(route["points"]))
            else:
                surfaces = list(dict.fromkeys(p.get("surface") for p in route["points"] if isinstance(p, dict)))
                result.update(outcome="route", cost=route.get("cost"), steps=len(route["points"]), surfaces=surfaces)
    finally:
        try:
            mcp.call("token_edit", ops=[{"op": "remove", "id": tid}])
        except McpError:
            pass
    result["pass"] = result["outcome"] == ("route" if walk["expect"] else "blocked")
    return result


def export_map(mcp: IsomapMcp) -> dict[str, Any]:
    """Check unchanged exports and extract every tileset through the public MCP contract."""
    with tempfile.TemporaryDirectory(prefix="mcp-export-", dir=mcp.root) as directory:
        relative = os.path.basename(directory)
        first, second = f"{relative}/first.isomap.webp", f"{relative}/second.isomap.webp"
        result = mcp.call("map_export", out=first, overwrite=True)
        mcp.call("map_export", out=second, overwrite=True)
        first_path, second_path = Path(mcp.root, first), Path(mcp.root, second)
        if first_path.read_bytes() != second_path.read_bytes():
            raise McpError("Unchanged map exports are not byte-identical")
        entries = isomap_webp.load(str(first_path))["entries"]
        sheets = sorted(name for name, data in entries.items() if isomap_webp.is_image(data))
        for index, sheet in enumerate(sheets):
            arguments = {"sheet": sheet} if len(sheets) > 1 else {}
            dest = f"{relative}/tileset-{index}.webp"
            mcp.call("tileset_export", out=dest, overwrite=True, **arguments)
            isomap_webp.meta(str(Path(mcp.root, dest)))
        return {"byteIdentical": True, "tilesets": sheets, "bytes": result.get("bytes")}


def run_map(mcp: IsomapMcp, name: str, args: argparse.Namespace) -> int:
    summary = mcp.call("map_open", path=name)
    exports = export_map(mcp)
    issues = list(summary.pop("issues", []))
    features = parse_bool_map(args.feature, "feature")
    doors = dict(item.split("=", 1) for item in args.door)
    if features or doors:
        # Overrides first, so validation, routes and captures all see the same state.
        mcp.call("map_preview", features=features, doors=doors)
    validate_args: dict[str, Any] = {}
    if args.reach_from:
        parts = args.reach_from.split(",")
        validate_args["from"] = {"x": int(parts[0]), "y": int(parts[1]), "surface": parts[2] if len(parts) > 2 else "base"}
    issues += [i for i in mcp.call("map_validate", **validate_args).get("issues", []) if i not in issues]
    walks = [run_walk(mcp, parse_walk(spec), i) for i, spec in enumerate(args.walk)]
    if args.viewer:
        # A selected token is the viewer for `--mode sight`: captures then show real line of sight.
        parts = args.viewer.split(",")
        value: dict[str, Any] = {"x": int(parts[0]), "y": int(parts[1]), "selected": True}
        if len(parts) > 2:
            value["surface"] = parts[2]
        mcp.call("token_edit", ops=[{"op": "add", "id": "verify-viewer", "value": value}])
    captures = []
    view = map_view(args)
    if args.viewer and args.mode == "sight":
        view["viewer"] = "verify-viewer"
    if args.capture:
        captures.append(capture_to(mcp, "map_capture", args.capture, view={**view, "fit": True}))
    for spec in args.region:
        rect, sep, dest = spec.partition(":")
        nums = [int(v) for v in rect.split(",")]
        if not sep or len(nums) != 4:
            sys.exit(f"--region expects x,y,w,h:out.png, got {spec!r}")
        captures.append(capture_to(mcp, "map_capture", dest, view=view, region=nums))
    print(json.dumps({"summary": summary, "exports": exports, "preview": {"features": features, "doors": doors}, "issues": issues, "walks": walks, "captures": captures}, indent=2))
    return 1 if any(not w["pass"] for w in walks) else issue_exit(issues, args.strict)


def run_tileset(mcp: IsomapMcp, name: str, args: argparse.Namespace) -> int:
    summary = mcp.call("map_tileset", png=name, target="new", discardDirty=True)
    issues = list(summary.pop("issues", []))
    defaults = mcp.call("map_inspect", section="tileDefaults", limit=1000).get("items", [])
    census = collections.Counter(d.get("category", "?") for d in defaults)
    doors = {d["id"]: d["door"].get("pair") for d in defaults if "door" in d}
    missing_pt = sorted(d["id"] for d in defaults if "pt-BR" not in d.get("label", {}))
    print(json.dumps({
        "tiles": summary.get("tiles"), "projection": summary.get("projection"), "categories": dict(census),
        "doorPairs": doors, "tilesWithLights": sorted(d["id"] for d in defaults if d.get("lights")),
        "missingPtBRLabels": missing_pt, "issues": issues,
    }, indent=2))
    return issue_exit(issues, args.strict)


def run_sheet(mcp: IsomapMcp, name: str, args: argparse.Namespace) -> int:
    summary = mcp.call("sheet_open", path=name)
    issues = list(summary.pop("issues", []))
    sizing = {"tileWidth": args.tile_width, "footprint": args.footprint}
    issues += [i for i in mcp.call("sheet_validate", **sizing).get("issues", []) if i not in issues]
    inspect = mcp.call("sheet_inspect", section="summary", **sizing)
    with tempfile.TemporaryDirectory(prefix="mcp-export-", dir=mcp.root) as directory:
        relative = os.path.basename(directory)
        mcp.call("sheet_export", out=f"{relative}/sheet.webp", overwrite=True)
        isomap_webp.meta(os.path.join(directory, "sheet.webp"))
    captures = []
    if args.capture:
        view: dict[str, Any] = {"width": args.width, "height": args.height, "background": args.background, **sizing}
        if args.animation:
            view["animation"] = args.animation
        if args.facing:
            view["facing"] = args.facing
        else:
            view["contact"] = True
        if args.frame is not None:
            view["frame"] = args.frame
        captures.append(capture_to(mcp, "sheet_capture", args.capture, view=view))
    print(json.dumps({"summary": summary, "inspect": inspect, "issues": issues, "captures": captures}, indent=2))
    return issue_exit(issues, args.strict)


def main() -> None:
    ap = argparse.ArgumentParser(description="Verify isomap bundles, tilesets and token sheets via isomap-editor --mcp.")
    ap.add_argument("--editor", default=os.environ.get("ISOMAP_EDITOR", DEFAULT_EDITOR), help="Path to the isomap-editor executable.")
    sub = ap.add_subparsers(dest="cmd", required=True)

    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("path", help="Input .isomap.webp map, .webp tileset/token sheet, or legacy .zip/.png.")
    common.add_argument("--strict", action="store_true", help="Treat warnings as failures.")
    common.add_argument("--width", type=int, default=1600)
    common.add_argument("--height", type=int, default=1000)

    pm = sub.add_parser("map", parents=[common], help="Open, validate and capture a v2 map bundle.")
    pm.add_argument("--reach-from", default=None, metavar="X,Y[,SURFACE]", help="Walkable origin for map_validate's link reachability check (links only; use --walk to prove a route).")
    pm.add_argument("--walk", action="append", default=[], metavar="[!]X,Y[,S]>X,Y[,S][@ACTION][#SIZE]",
                    help="Route a test token with token_edit in the previewed state (repeatable). '!' expects no route; ACTION is walk|swim|jump|fly; SIZE is the footprint in cells.")
    pm.add_argument("--viewer", default=None, metavar="X,Y[,SURFACE]", help="Place a selected test token before capturing; with --mode sight the captures show what it sees.")
    pm.add_argument("--capture", default=None, help="Write a whole-map capture PNG.")
    pm.add_argument("--region", action="append", default=[], metavar="X,Y,W,H:OUT.png", help="Capture a cell rectangle (repeatable).")
    pm.add_argument("--plane", default=None, help="View plane: top, base, or a deck surface name.")
    pm.add_argument("--mode", choices=("gm", "sight"), default="gm")
    pm.add_argument("--global-light", action=argparse.BooleanOptionalAction, default=True, help="Full illumination (use --no-global-light to judge authored lights).")
    pm.add_argument("--darkness", type=float, default=None, help="Scene darkness 0..1 (with --no-global-light).")
    pm.add_argument("--overlays", default="", help="Comma list: grid,walls,doors,lights,links,switches,terrain,sight,selection.")
    pm.add_argument("--feature", action="append", default=[], metavar="ID=true|false", help="Preview a feature state (repeatable).")
    pm.add_argument("--door", action="append", default=[], metavar="ID=open|closed|locked|secret", help="Preview a door state (repeatable).")

    sub.add_parser("tileset", parents=[common], help="Import one self-describing tileset WebP and report its palette.")

    ps = sub.add_parser("sheet", parents=[common], help="Open, validate and capture a token spritesheet.")
    ps.add_argument("--tile-width", type=int, default=256, help="Target map tileWidth for sheetfit preflight (default 256).")
    ps.add_argument("--footprint", type=int, choices=(1, 2, 3), default=1, help="Token footprint in cells.")
    ps.add_argument("--capture", default=None, help="Write a capture PNG (multi-facing contact strip unless --facing is given).")
    ps.add_argument("--animation", default=None)
    ps.add_argument("--facing", default=None, choices=("n", "ne", "e", "se", "s", "sw", "w", "nw"))
    ps.add_argument("--frame", type=int, default=None, help="0-based frame within the animation.")
    ps.add_argument("--background", default="checker", choices=("dark", "light", "black", "white", "checker"))

    args = ap.parse_args()
    if not os.path.exists(args.editor):
        sys.exit(f"isomap-editor not found at {args.editor} (run `make studio-install`, or pass --editor / set ISOMAP_EDITOR)")
    path = os.path.realpath(args.path)
    if not os.path.isfile(path):
        sys.exit(f"No such file: {args.path}")
    root, name = os.path.dirname(path), os.path.basename(path)
    if any(part.startswith(".") for part in name.split(os.sep)):
        sys.exit("The MCP server refuses dot-files; rename the input.")

    mcp = IsomapMcp(args.editor, root)
    try:
        code = {"map": run_map, "tileset": run_tileset, "sheet": run_sheet}[args.cmd](mcp, name, args)
    except McpError as exc:
        print(json.dumps({"error": str(exc)}, indent=2))
        code = 1
    finally:
        mcp.close()
    sys.exit(code)


if __name__ == "__main__":
    main()
