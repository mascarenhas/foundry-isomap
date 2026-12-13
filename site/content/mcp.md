---
{"title":"Headless MCP Server","description":"Automate isometric map creation, tileset baking, spritesheet tuning, validation, and offscreen GPU screenshot capture from AI agents using isomap-editor --mcp.","reference":"mcp.md"}
---

## Overview & quick setup

The native `isomap-editor` executable includes a built-in **Model Context Protocol (MCP)** server over stdio JSON-RPC 2.0 (`isomap-editor --mcp` or `isomap-editor mcp`). It never opens a desktop window, never binds a network port, and exposes the exact same validated session and GPU renderer used by the interactive Studio—including offscreen PNG screenshot capture via Linux Mesa surfaceless EGL.

### Client configuration example

Point any MCP-compatible agent client at `isomap-editor --mcp` and pin `--root` to the dedicated project folder the agent is allowed to read and write:

```json
{
  "mcpServers": {
    "isometric-studio": {
      "command": "isomap-editor",
      "args": ["--mcp", "--root", "./project"]
    }
  }
}
```

### Filesystem boundary and protocol guarantees

- **Strict `--root` sandbox:** Every input and output path must stay strictly inside the canonical `--root` directory (defaults to the current working directory). Absolute paths, `..` parent traversal, dot-directories, and **all symlinks** (even symlinks targeting files inside `--root`) are refused before reading or writing.
- **Safe outputs only:** Export tools write only `.zip` or `.png` files via atomic same-directory temp rename (`overwrite: true` required to replace an existing file).
- **Clean stdio framing:** One UTF-8 JSON-RPC 2.0 message per line on a dedicated protocol descriptor; all diagnostics go to `stderr` so library output can never corrupt protocol framing.
- **Visual verification without a display:** `map_capture` and `sheet_capture` load EGL lazily on first capture, render the exact GPU frame plus optional guides/debug overlays, and return an inline `image/png` block (up to `2,097,152` pixels inline; up to `8,388,608` pixels total with `out` and `inline: false`, sides `64`–`4096` px).

### Tool catalog at a glance (23 tools)

| Category | Tools |
|---|---|
| **Map I/O & baking** | `map_open`, `map_new`, `map_tileset`, `map_bake`, `map_export` |
| **Map inspection & atomic edits** | `map_inspect`, `map_edit`, `map_pick`, `map_validate` |
| **Sandbox, sightlines & capture** | `token_import`, `token_edit`, `map_preview`, `map_capture` |
| **Spritesheet Tuner & capture** | `sheet_open`, `sheet_detect`, `sheet_inspect`, `sheet_edit`, `sheet_validate`, `sheet_preview`, `sheet_capture`, `sheet_export` |
| **Session & undo/redo** | `history`, `session` |

The complete protocol, schema, and tool reference follows below.
