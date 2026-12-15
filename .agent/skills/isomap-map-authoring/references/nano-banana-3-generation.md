# Generating Tiles with Nano Banana 3 (`google/gemini-nano-banana-3`)

How to produce raw tile art for Phase 4 with Google's Nano Banana 3 image model. It returns true transparent RGBA PNGs, follows HEX colours, and accepts up to 14 reference images, so the guide-plus-hero-tile discipline in [`art-direction-and-prompting.md`](art-direction-and-prompting.md) maps onto it directly.

Two paths produce the same files:

| Path | When | How |
|---|---|---|
| **Harness tool `generate_image`** (primary) | You work inside an agent harness (for example `omp`) that exposes it. No API key in the shell. | `generate_image --model google/gemini-nano-banana-3 ...`, one call per tile. |
| **`scripts/generate_assets_gemini.py`** (fallback) | Standalone runs with `GEMINI_API_KEY` in the environment or `.env`. | `python3 scripts/generate_assets_gemini.py --manifest design/prompts/jobs_terrain.json --workers 3` |

Both read the same **job manifest**, so write prompts once.

---

## 1. The `generate_image` request contract

Verified against the live tool on 2026-12-14.

| Key (CLI flag) | Values | Notes |
|---|---|---|
| `model` (`--model`) | `"google/gemini-nano-banana-3"` | Exact selector. |
| `subject` (`--subject`) | string, required | What to paint. When inputs are attached, name them `Image 1`, `Image 2`, ... here. |
| `action`, `scene`, `composition`, `lighting`, `style` | strings, optional | Structured prompt fields; the tool joins them into one prompt. |
| `changes` (`--changes`, repeatable) | `string[]` | Edit instructions when an input image is being modified. |
| `text` (`--text`) | string | Text to render. Tiles never use it. |
| `image_size` (`--image-size`) | `1024x1024`, `1536x1024`, `1024x1536` | Exact pixels. |
| `aspect_ratio` (`--aspect-ratio`) | `1:1`, `3:4`, `4:3`, `9:16`, `16:9`, `3:2`, `2:3` | Model picks pixels within the 1K tier. |
| `input` (`--input '{"path":"/abs/ref.png"}'`, repeatable) | `[{ "path": "/abs/..." }]` | Reference images, in order. Absolute paths. |

**Pass `image_size` or `aspect_ratio`, never both.** Sending both returns HTTP 400: `aspect_ratio cannot be specified when image_size is set to custom pixel dimensions`.

The tool prints the path of the PNG it wrote (`/tmp/omp-image-<hash>.png`). Move that file to `raw_tiles/{terrain,props}/<tile_id>.png` straight away; the next call writes a new temp file.

```bash
generate_image --model google/gemini-nano-banana-3 --image-size 1024x1024 \
  --input '{"path":"/abs/map/guides/guide_floor_diamond.png"}' \
  --subject "Image 1 is an invisible geometry guide. One flat 2:1 isometric floor diamond of rain-slick grey limestone flagstones with dark moss in the joints, filling exactly the diamond outlined in Image 1." \
  --composition "Exact 2:1 orthographic isometric projection, no perspective convergence. One tile, centred, with clear margin on all sides." \
  --lighting "Neutral overhead diffuse light with soft ambient occlusion, no directional sun, balanced mid-value albedo." \
  --style "Realistic hand-painted tabletop game art. Isolated on a transparent background. No cast shadow, no guide lines, no text."
```

### Swarm workers

In a multi-agent swarm, `generate_image` usually belongs to the coordinating session only; worker shells answer `command not found`. Workers then write the job manifest below, validate it offline, and ask the coordinator to run it:

```bash
python3 scripts/generate_assets_gemini.py --manifest design/prompts/jobs_terrain.json --dry-run
```

`--dry-run` needs no key. It rejects a job that sets both size fields, an unknown size, or a missing reference file.

---

## 2. Job manifest

```json
{
  "jobs": [
    {
      "id": "floor_limestone",
      "output_path": "/abs/map/raw_tiles/terrain/floor_limestone.png",
      "request": {
        "model": "google/gemini-nano-banana-3",
        "subject": "Image 1 is an invisible geometry guide. One flat 2:1 isometric floor diamond of ...",
        "composition": "Exact 2:1 orthographic isometric projection ...",
        "lighting": "Neutral overhead diffuse light ...",
        "style": "... Isolated on a transparent background. No cast shadow, no guide lines, no text.",
        "image_size": "1024x1024",
        "input": [{ "path": "/abs/map/guides/guide_floor_diamond.png" }]
      }
    }
  ]
}
```

- One job is one image. `id` matches the tile's `id` in `tile-manifest.json`; `output_path` is where the compiler's `--raw-dir` will look.
- Keep one manifest per wave (`jobs_wave1_heroes.json`, `jobs_wave2_walls.json`, ...). A wave may only reference files that an earlier, approved wave produced.
- A re-roll is a new manifest holding only the failed jobs, with the prompt changed. Never re-run an unchanged prompt and hope.

---

## 3. Transparency rules

Nano Banana 3 returns a real alpha channel when the prompt asks for it in its own words.

- Write **"isolated on a transparent background"** and **"no cast shadow"** (or "a soft, semi-transparent contact shadow" when a prop needs one).
- **Never name a background colour and never write "checkerboard".** Either one makes the model paint the squares or leave a light or dark fringe. This replaces older advice to shout `100% PURE TRANSPARENT ... NO checkerboard`.
- Do not mention a floor, plinth, or ground plane on upright tiles. Say "the floor area of Image 1 stays empty" instead.
- **Transparent pixels still carry colour.** Where `alpha == 0` the RGB is grey noise, never black (corners measured `(139, 140, 136, 0)`). `compile_isomap_v2.py` zeroes RGB under `alpha == 0` when it loads each raw tile, before any Lanczos resample, and again on the packed sheets; `--validate-only` warns if a sheet still has dirty transparent pixels. Do the same in any ad-hoc script before you scale or crop.
- About 1% of edge pixels come back with alpha 1 to 15. The compiler treats alpha below 24 as empty for bounding boxes (10 for `softAlpha` tiles) and strips alpha 6 and below on opaque tiles.
- **Glass and panes usually come back opaque.** Ask for it pixel by pixel ("the two panes are see-through at about 40% opacity; mullions and sill fully opaque"), then measure the pane alpha. If it is 255, re-roll once, then attenuate the pane region yourself (see §7 of the art-direction manual for the `< 0.55` occlusion rule).
- Smoke, glow, and contact shadows do return partial alpha. Mark those tiles `softAlpha: true` in the tile manifest.

Check every raw tile before compiling:

```python
from PIL import Image
im = Image.open(path).convert("RGBA")
w, h = im.size
corners = [im.getpixel(p)[3] for p in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1))]
assert corners == [0, 0, 0, 0], corners
```

---

## 4. Writing the prompt

Write sentences that describe the tile you want, not a list of keywords or prohibitions. Keep negatives for clean exclusions at the end.

| Field | Put here |
|---|---|
| `subject` | The role of each input image, then the object: material, wear, state, and the exact part of the guide it occupies. |
| `composition` | The projection lock: "exact 2:1 orthographic isometric projection, no perspective convergence", the facing (which guide edge the wall stands on), one object, clear margin. |
| `lighting` | "Neutral overhead diffuse light with soft ambient occlusion, no directional sun". This keeps `flipX` mirrors seamless and leaves room for dynamic lights. Name every light source that is painted in (a lit brazier, a glowing crystal). |
| `style` | The style-bible sentence, HEX colours with the element each one applies to, then the alpha clause: "Isolated on a transparent background. No cast shadow, no guide lines, no text." |

Rules that matter for tiles:

- **Give every input a role and say what not to copy.** "Image 1 is an invisible geometry guide: match its position, angle and proportions, and paint none of its lines or colours. Image 2 is the approved wall tile: match its stone, mortar, wear and palette, not its shape."
- **Order inputs guide first, then style references.** Two or three inputs is the useful range for tiles. A state-swap partner goes in as the last input.
- **Give colours as HEX and bind each to an element:** "logs in weathered cedar `#6E5440`, iron bands in `#3F4146`". On lit 3D surfaces the hue lands and the value shifts with shading, so sample the result against the style bible rather than trusting the number.
- **Point at one thing by position**: "the wall stands on the upper-right edge of the diamond", "the door fills the green opening".
- **State lengths and proportions in words** when a guide alone is not enough: "the wall is 2.75 times as tall as the diamond is high".
- **State-swap pairs are edits.** Send the approved closed tile as the input and describe one change: `"changes": ["Swing the door leaf open inward. Keep the frame, threshold, scale, camera angle and canvas position identical. Change nothing else."]`.
- **Draft at 1K.** `1024x1024` is the right size for every single-cell tile: the compiler resamples once to the 512 canvas at `2×`. Use `1536x1024` only for wide multi-cell props.

The five-block structure in the art-direction manual still applies; this table is where each block goes.

---

## 5. Waves, cost, and review

- **Wave 1** is the three or four hero tiles (primary floor, secondary floor or water, primary wall `_S`, organic wall `_S`). Review them by eye on a dark background before anything else runs. Every later job cites one of them as a style input.
- A 1K image costs about $0.034 and takes 6 to 20 seconds. A 70-tile set is about $2.50 per full pass; budget one targeted re-roll pass at roughly a quarter of that.
- The model does not always follow a guide's position. That is expected: the compiler's `near_guide` lock and calibration modes fix placement. Reject a tile only for wrong angle, wrong facing, leaked guide colours, opaque background, or drifted style.
- `seed` does not repeat an image. To get a variant, change the prompt.

## 6. Fixes

| Fault | Fix |
|---|---|
| HTTP 400 mentioning `aspect_ratio` | The job set both `image_size` and `aspect_ratio`. Remove one. |
| Grey squares or a pale fringe | Remove every background colour word and "checkerboard" from the prompt. |
| Guide lines or guide colours in the art | Say once that Image 1 is invisible and name what to leave empty ("the floor diamond of Image 1 stays empty"). |
| Horizontal bevel painted slanted, or edge-on bevel painted wide | Lead `subject` with the geometry sentence from §4 of the art-direction manual. |
| Style drifts between waves | Add the approved hero tile as an input and say which properties to match. |
| Open and closed states differ in scale | Generate the second state as an edit of the first with a keep clause. |
| Opaque glass | Describe pane opacity explicitly; measure; re-roll once; then attenuate the pane alpha. |
| Odd glow with no source | Name each painted light source in `lighting`. |
