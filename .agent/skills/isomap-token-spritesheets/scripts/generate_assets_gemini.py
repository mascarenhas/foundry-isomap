#!/usr/bin/env python3
"""Standalone Gemini Image API (Nano Banana 3: `models/gemini-nano-banana-3`) batch asset generator
for foundry-isomap tilesets and animated character token spritesheets.

This is the API-key FALLBACK. Inside an agent harness that exposes `generate_image`, run the same
`jobs` manifest through `generate_image --model google/gemini-nano-banana-3` instead (see the
skill's art-direction reference); `--dry-run` here still validates any manifest offline.

SECURITY: Reads `GEMINI_API_KEY` from the process environment or an optional `.env` file.
Never accepts keys on the command line and never logs or echoes credentials.

Supported manifest schemas:
  0. Harness job manifest (one `generate_image` request per job; preferred, works for both paths):
     {
       "jobs": [
         {
           "id": "floor_stone",
           "output_path": "/abs/raw_tiles/terrain/floor_stone.png",
           "request": {
             "model": "google/gemini-nano-banana-3",
             "subject": "...",                  // required; name inputs as Image 1, Image 2, ...
             "action": "...", "scene": "...", "composition": "...", "lighting": "...", "style": "...",
             "image_size": "1024x1024",          // 1024x1024 | 1536x1024 | 1024x1536
             // OR "aspect_ratio": "1:1"         // 1:1 3:4 4:3 9:16 16:9 3:2 2:3 -- NEVER both (HTTP 400)
             "input": [{"path": "/abs/guides/guide_floor_diamond.png"}]
           }
         }
       ]
     }
  1. Tile manifest:
     {
       "output_dir": "raw_tiles/terrain",   // optional default relative to --base-dir
       "tiles": [
         {
           "tile_id": "floor_stone",        // or "id"
           "output_path": "raw_tiles/terrain/floor_stone.png",  // optional if output_dir set
           "guide_path": "guides/guide_floor_diamond.png",      // optional
           "style_refs": ["raw_tiles/terrain/floor_base.png"],  // optional
           "aspect_ratio": "1:1",
           "prompt": "..."
         }
       ]
     }
  2. Sprite manifest:
     {
       "strips" | "stage1_turnarounds" | "stage2_strips": [
         {
           "id": "hero_sw_run",
           "character": "hero",
           "output_path": "raw/hero/sw_run.png",
           "ref_paths": ["guides/guide_run_4x2_sw.png", "raw/hero/sw_pose.png"],  // or "references"
           "aspect_ratio": "16:9",
           "prompt": "..."
         }
       ]
     }

Usage:
  python3 generate_assets_gemini.py --manifest design/prompts_terrain.json --base-dir . --workers 3
  python3 generate_assets_gemini.py --manifest design/runs_8f_prompts.json --only hero_w_run --force
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures
import io
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.request
from typing import Any

from PIL import Image

DEFAULT_MODEL = "gemini-nano-banana-3"
ASPECT_MAP = {
    "2:1": "16:9",
    "16:9": "16:9",
    "9:16": "9:16",
    "1:1": "1:1",
    "3:2": "3:2",
    "4:3": "4:3",
    "3:4": "3:4",
    "2:3": "2:3",
}
JOB_IMAGE_SIZES = {"1024x1024": "1:1", "1536x1024": "3:2", "1024x1536": "2:3"}
JOB_ASPECT_RATIOS = ("1:1", "3:4", "4:3", "9:16", "16:9", "3:2", "2:3")
JOB_PROMPT_FIELDS = ("subject", "action", "scene", "composition", "lighting", "style")
MAX_REFERENCES = 14


def job_to_task(job: dict[str, Any], base_dir: str) -> dict[str, Any]:
    """Translate one harness `generate_image` job into an API task, enforcing the request contract."""
    jid = job.get("id")
    req = job.get("request")
    if not jid or not job.get("output_path") or not isinstance(req, dict):
        raise ValueError(f"Job needs 'id', 'output_path' and a 'request' object: {job!r}")
    if not isinstance(req.get("subject"), str) or not req["subject"].strip():
        raise ValueError(f"Job '{jid}': request.subject is required")
    size, ratio = req.get("image_size"), req.get("aspect_ratio")
    if size and ratio:
        raise ValueError(f"Job '{jid}': pass EITHER image_size OR aspect_ratio, never both (the API answers HTTP 400)")
    if size and size not in JOB_IMAGE_SIZES:
        raise ValueError(f"Job '{jid}': image_size must be one of {sorted(JOB_IMAGE_SIZES)}, got {size!r}")
    if ratio and ratio not in JOB_ASPECT_RATIOS:
        raise ValueError(f"Job '{jid}': aspect_ratio must be one of {list(JOB_ASPECT_RATIOS)}, got {ratio!r}")
    inputs = req.get("input", [])
    if not isinstance(inputs, list) or any(not isinstance(i, dict) or not i.get("path") for i in inputs):
        raise ValueError(f"Job '{jid}': request.input must be a list of {{'path': ...}} objects")
    if len(inputs) > MAX_REFERENCES:
        raise ValueError(f"Job '{jid}': at most {MAX_REFERENCES} input images")
    prompt = " ".join(str(req[k]).strip() for k in JOB_PROMPT_FIELDS if req.get(k))
    for change in req.get("changes", []):
        prompt += f" {str(change).strip()}"
    if req.get("text"):
        prompt += f' Render this text, sharp, legible and correctly spelled: "{req["text"]}". No other text.'
    return {
        "id": jid,
        "output_path": resolve_path(job["output_path"], base_dir),
        "references": [resolve_path(i["path"], base_dir) for i in inputs],
        "aspect_ratio": ratio or JOB_IMAGE_SIZES.get(size, "1:1"),
        "prompt": prompt,
    }


def load_api_key(env_path: str | None) -> str:
    env_val = os.environ.get("GEMINI_API_KEY", "").strip()
    if env_val:
        return env_val
    candidates = [env_path] if env_path else [os.path.join(os.getcwd(), ".env")]
    for path in candidates:
        if not path or not os.path.exists(path):
            continue
        with open(path, "r", encoding="utf-8") as f:
            for raw_line in f:
                line = raw_line.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith("GEMINI_API_KEY="):
                    val = line.split("=", 1)[1].strip().strip('"').strip("'")
                    if val:
                        return val
    raise RuntimeError("GEMINI_API_KEY not found in environment or .env file (pass --env <path> or export GEMINI_API_KEY).")


def resolve_path(path: str, base_dir: str) -> str:
    return path if os.path.isabs(path) else os.path.normpath(os.path.join(base_dir, path))


def encode_image_part(path: str) -> dict[str, Any]:
    if not os.path.exists(path):
        raise FileNotFoundError(f"Reference image not found: {path}")
    mime, _ = mimetypes.guess_type(path)
    if not mime:
        mime = "image/png"
    with open(path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return {"inlineData": {"mimeType": mime, "data": b64}}


def call_gemini_image(
    api_key: str,
    model: str,
    prompt: str,
    references: list[str],
    aspect_ratio: str,
    image_size: str | None = None,
    max_retries: int = 5,
) -> tuple[bytes, str]:
    """Invoke Gemini generateContent with IMAGE output and exponential backoff on transient failures."""
    parts: list[dict[str, Any]] = [encode_image_part(p) for p in references[:MAX_REFERENCES]]
    parts.append({"text": prompt})

    mapped_ar = ASPECT_MAP.get(aspect_ratio, "1:1")
    image_cfg: dict[str, Any] = {"aspectRatio": mapped_ar}
    if image_size:
        image_cfg["imageSize"] = image_size

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "responseModalities": ["IMAGE"],
            "imageConfig": image_cfg,
        },
    }
    body = json.dumps(payload).encode("utf-8")
    model_id = model.replace("models/", "")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent"

    last_err: Exception | None = None
    for attempt in range(max_retries):
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                resp_data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:500]
            except Exception:
                pass
            last_err = RuntimeError(f"HTTP {e.code}: {err_body}")
            if e.code in (429, 500, 502, 503, 504) and attempt + 1 < max_retries:
                wait_s = min(60.0, (2.5 ** attempt) * 3.0)
                print(f"  [retry {attempt+1}/{max_retries}] HTTP {e.code}, sleeping {wait_s:.1f}s...", flush=True)
                time.sleep(wait_s)
                continue
            if e.code == 400 and image_size and "imageSize" in err_body:
                print("  [fallback] retrying without imageSize...", flush=True)
                payload["generationConfig"]["imageConfig"].pop("imageSize", None)
                body = json.dumps(payload).encode("utf-8")
                image_size = None
                continue
            raise last_err
        except Exception as e:
            last_err = e
            if attempt + 1 < max_retries:
                wait_s = min(45.0, (2.0 ** attempt) * 2.5)
                print(f"  [retry {attempt+1}/{max_retries}] {type(e).__name__}: {e}, sleeping {wait_s:.1f}s...", flush=True)
                time.sleep(wait_s)
                continue
            raise

        for cand in resp_data.get("candidates", []):
            for part in cand.get("content", {}).get("parts", []):
                inline = part.get("inlineData") or part.get("inline_data")
                if inline and inline.get("data"):
                    img_bytes = base64.b64decode(inline["data"])
                    mime = inline.get("mimeType") or inline.get("mime_type") or "image/png"
                    return img_bytes, mime

        last_err = RuntimeError(f"No image in response candidates: {str(resp_data)[:400]}")
        if attempt + 1 < max_retries:
            wait_s = 3.0 * (attempt + 1)
            print(f"  [retry {attempt+1}/{max_retries}] empty image candidate, sleeping {wait_s:.1f}s...", flush=True)
            time.sleep(wait_s)
            continue
        raise last_err

    raise last_err or RuntimeError("Unknown generation failure")


def load_manifest_tasks(
    manifest_path: str,
    base_dir: str,
    stage: str,
    only_ids: set[str] | None,
) -> list[dict[str, Any]]:
    with open(manifest_path, "r", encoding="utf-8") as f:
        doc = json.load(f)

    raw_items: list[dict[str, Any]] = []
    default_out_dir = doc.get("output_dir")

    job_tasks = [
        job_to_task(job, base_dir) for job in doc.get("jobs", [])
        if only_ids is None or job.get("id") in only_ids
    ]

    if "tiles" in doc:
        raw_items.extend(doc["tiles"])
    if stage in ("turnarounds", "all"):
        raw_items.extend(doc.get("stage1_turnarounds", []))
    if stage in ("strips", "all"):
        raw_items.extend(doc.get("stage2_strips", []))
        raw_items.extend(doc.get("strips", []))

    tasks: list[dict[str, Any]] = []
    for item in raw_items:
        tid = item.get("id") or item.get("tile_id")
        if not tid:
            raise ValueError(f"Manifest entry missing 'id' or 'tile_id': {item!r}")
        if only_ids is not None and tid not in only_ids and item.get("character") not in only_ids:
            continue

        out_p = item.get("output_path")
        if not out_p:
            if not default_out_dir:
                raise ValueError(f"Task '{tid}' missing 'output_path' and manifest has no 'output_dir'")
            out_p = os.path.join(default_out_dir, f"{tid}.png")
        out_abs = resolve_path(out_p, base_dir)

        # Normalize reference image list (guide first, then style/character refs, up to 3 total)
        refs: list[str] = []
        if item.get("references") or item.get("ref_paths"):
            refs = [resolve_path(p, base_dir) for p in (item.get("references") or item.get("ref_paths") or [])]
        else:
            if item.get("guide_path"):
                refs.append(resolve_path(item["guide_path"], base_dir))
            for sr in item.get("style_refs", []):
                refs.append(resolve_path(sr, base_dir))

        tasks.append({
            "id": tid,
            "output_path": out_abs,
            "references": refs[:3],
            "aspect_ratio": item.get("aspect_ratio", "1:1"),
            "prompt": item["prompt"],
        })
    return job_tasks + tasks


def inspect_png_alpha(img_bytes: bytes) -> tuple[tuple[int, int], str, list[int]]:
    im = Image.open(io.BytesIO(img_bytes))
    rgba = im.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    corners = [px[0, 0][3], px[w - 1, 0][3], px[0, h - 1][3], px[w - 1, h - 1][3]]
    return (w, h), im.mode, corners


def run_one(
    task: dict[str, Any],
    api_key: str,
    model: str,
    image_size: str | None,
    force: bool,
) -> dict[str, Any]:
    tid = task["id"]
    out_path = task["output_path"]
    if os.path.exists(out_path) and not force:
        with open(out_path, "rb") as f:
            sz, mode, corners = inspect_png_alpha(f.read())
        print(f"[SKIP] {tid:34s} | exists {sz[0]}x{sz[1]} {mode} corners_a={corners}", flush=True)
        return {"id": tid, "status": "skipped", "output_path": out_path, "size": list(sz), "corners_a": corners}

    t0 = time.monotonic()
    img_bytes, mime = call_gemini_image(
        api_key=api_key,
        model=model,
        prompt=task["prompt"],
        references=task["references"],
        aspect_ratio=task["aspect_ratio"],
        image_size=image_size,
    )
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    im = Image.open(io.BytesIO(img_bytes))
    if mime != "image/png" or im.mode not in ("RGBA", "RGB"):
        im = im.convert("RGBA")
        buf = io.BytesIO()
        im.save(buf, "PNG")
        img_bytes = buf.getvalue()
    with open(out_path, "wb") as f:
        f.write(img_bytes)

    sz, mode, corners = inspect_png_alpha(img_bytes)
    dt = time.monotonic() - t0
    print(f"[OK]   {tid:34s} | {dt:5.1f}s | {sz[0]}x{sz[1]} {mode:4s} | corners_a={corners} | {len(img_bytes):7d} B", flush=True)
    return {
        "id": tid,
        "status": "generated",
        "output_path": out_path,
        "size": list(sz),
        "mode": mode,
        "corners_a": corners,
        "bytes": len(img_bytes),
        "seconds": round(dt, 2),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Batch-generate foundry-isomap tiles or sprite sheets via Gemini Image API.")
    ap.add_argument("--manifest", required=True, help="Path to tile or sprite prompt manifest JSON.")
    ap.add_argument("--base-dir", default=None, help="Base directory for resolving relative paths in manifest (default: current working directory).")
    ap.add_argument("--stage", choices=("turnarounds", "strips", "all"), default="all", help="Subset for multi-stage sprite manifests (default: all).")
    ap.add_argument("--only", default=None, help="Comma-separated task IDs or character slugs to run.")
    ap.add_argument("--model", default=DEFAULT_MODEL, help=f"Gemini image model ID (default: {DEFAULT_MODEL}).")
    ap.add_argument("--image-size", default=None, help="Optional imageConfig.imageSize (e.g. 1K, 2K).")
    ap.add_argument("--workers", type=int, default=3, help="Max concurrent API requests (default: 3).")
    ap.add_argument("--force", action="store_true", help="Overwrite existing output PNG files.")
    ap.add_argument("--prompt-append", action="append", default=[], help="Append extra instruction to a task: id=text (repeatable).")
    ap.add_argument("--env", default=None, help="Optional .env file containing GEMINI_API_KEY (fallback after environment variable).")
    ap.add_argument("--dry-run", action="store_true", help="Validate manifest & reference image paths without calling the API.")
    args = ap.parse_args()

    base_dir = os.path.abspath(args.base_dir) if args.base_dir else os.getcwd()
    only_ids = {s.strip() for s in args.only.split(",") if s.strip()} if args.only else None
    tasks = load_manifest_tasks(args.manifest, base_dir, args.stage, only_ids)
    if not tasks:
        sys.exit("No matching tasks found in manifest.")

    appends: dict[str, str] = {}
    for item in args.prompt_append:
        if "=" in item:
            k, v = item.split("=", 1)
            appends[k.strip()] = v.strip()
    for t in tasks:
        if t["id"] in appends:
            t["prompt"] = t["prompt"].rstrip() + " " + appends[t["id"]]

    if args.dry_run:
        missing = []
        for t in tasks:
            for r in t["references"]:
                if not os.path.exists(r):
                    missing.append((t["id"], r))
            print(f"[DRY]  {t['id']:34s} | ar={t['aspect_ratio']:4s} | refs={len(t['references'])} -> {t['output_path']}")
        if missing:
            for tid, r in missing:
                print(f"  MISSING REF ({tid}): {r}")
            sys.exit(1)
        print(f"Dry-run OK: {len(tasks)} tasks, all reference images found.")
        return

    api_key = load_api_key(args.env)
    print(f"Model: {args.model} | Tasks: {len(tasks)} | Workers: {args.workers}", flush=True)
    results: list[dict[str, Any]] = []
    failed: list[tuple[str, str]] = []

    if args.workers <= 1 or len(tasks) == 1:
        for task in tasks:
            try:
                results.append(run_one(task, api_key, args.model, args.image_size, args.force))
            except Exception as e:
                print(f"[FAIL] {task['id']}: {e}", flush=True)
                failed.append((task["id"], str(e)))
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(run_one, t, api_key, args.model, args.image_size, args.force): t for t in tasks}
            for fut in concurrent.futures.as_completed(futs):
                t = futs[fut]
                try:
                    results.append(fut.result())
                except Exception as e:
                    print(f"[FAIL] {t['id']}: {e}", flush=True)
                    failed.append((t["id"], str(e)))

    print(f"\nDone: {len(results)} succeeded/skipped, {len(failed)} failed.")
    if failed:
        for tid, err in failed:
            print(f"  FAILED {tid}: {err}")
        sys.exit(1)


if __name__ == "__main__":
    main()
