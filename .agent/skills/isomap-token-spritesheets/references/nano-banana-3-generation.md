# Generating Token Art with Nano Banana 3 (`google/gemini-nano-banana-3`)

How to produce hero poses and action strips for Stages 1 and 2 with Google's Nano Banana 3 image model. It returns true transparent RGBA PNGs and keeps a character's look across calls when you pass reference images, which is what a spritesheet pipeline needs.

Two paths produce the same files:

| Path | When | How |
|---|---|---|
| **Harness tool `generate_image`** (primary) | You work inside an agent harness (for example `omp`) that exposes it. No API key in the shell. | `generate_image --model google/gemini-nano-banana-3 ...`, one call per image. |
| **`scripts/generate_assets_gemini.py`** (fallback) | Standalone runs with `GEMINI_API_KEY` in the environment or `.env`. | `python3 scripts/generate_assets_gemini.py --manifest design/prompts/jobs_<slug>.json --workers 3` |

Both read the same **job manifest**.

---

## 1. The `generate_image` request contract

Verified against the live tool on 2026-12-14.

| Key (CLI flag) | Values | Notes |
|---|---|---|
| `model` (`--model`) | `"google/gemini-nano-banana-3"` | Exact selector. |
| `subject` (`--subject`) | string, required | Who and what. When inputs are attached, name them `Image 1`, `Image 2`, ... here. |
| `action`, `scene`, `composition`, `lighting`, `style` | strings, optional | Structured prompt fields; the tool joins them into one prompt. Leave `scene` empty for sprites. |
| `changes` (`--changes`, repeatable) | `string[]` | Edit instructions when an input image is being modified. |
| `image_size` (`--image-size`) | `1024x1024`, `1536x1024`, `1024x1536` | Exact pixels. |
| `aspect_ratio` (`--aspect-ratio`) | `1:1`, `3:4`, `4:3`, `9:16`, `16:9`, `3:2`, `2:3` | Model picks pixels within the 1K tier. |
| `input` (`--input '{"path":"/abs/ref.png"}'`, repeatable) | `[{ "path": "/abs/..." }]` | Reference images, in order. Absolute paths. |

**Pass `image_size` or `aspect_ratio`, never both.** Sending both returns HTTP 400: `aspect_ratio cannot be specified when image_size is set to custom pixel dimensions`.

The tool prints the path of the PNG it wrote (`/tmp/omp-image-<hash>.png`). Move it to `raw/<slug>/<facing>_<strip>.png` (or `raw/_hero_poses/<slug>_<facing>_pose.png`) straight away.

| Deliverable | Guide | Size field |
|---|---|---|
| Single-facing hero pose | `guide_turnaround_*.png` (optional) | `"image_size": "1024x1024"` |
| 8-frame idle or bipedal run (`4×2`) | `guide_grid_4x2_idle.png`, `guide_run_4x2_<dir>.png` | `"aspect_ratio": "16:9"` |
| 6-frame quadruped run, jump/status (`3×2`) | `guide_grid_quadruped_3x2_run.png`, `guide_grid_3x2_*.png` | `"image_size": "1536x1024"` |
| Quadruped 8-frame idle (`4×2`) | `guide_grid_quadruped_4x2_idle.png` | `"aspect_ratio": "16:9"` |

The compiler slices each strip by grid proportion, so the exact pixel count the model returns does not matter; the aspect ratio does.

### Swarm workers

In a multi-agent swarm, `generate_image` usually belongs to the coordinating session only; worker shells answer `command not found`. Workers write the job manifest, validate it offline with `generate_assets_gemini.py --manifest <jobs.json> --dry-run` (no key needed), and ask the coordinator to run it.

---

## 2. Job manifest

```json
{
  "jobs": [
    {
      "id": "warden_sw_pose",
      "output_path": "/abs/tokens/raw/_hero_poses/warden_sw_pose.png",
      "request": {
        "model": "google/gemini-nano-banana-3",
        "subject": "Image 1 is the character reference. The same woman, full body, standing at rest ...",
        "composition": "Isometric game sprite view, camera above and in front at a 2:1 isometric pitch. She faces down-left toward the viewer (front three-quarter). One figure, centred, whole body in frame with clear margin.",
        "lighting": "Neutral overhead diffuse light, no side key light, balanced mid-value albedo.",
        "style": "Realistic painted tabletop game art. Isolated on a transparent background. No cast shadow, no ground, no text.",
        "image_size": "1024x1024",
        "input": [{ "path": "/abs/campaign/Assets/NPCs/warden.png" }]
      }
    }
  ]
}
```

- One job is one image. Name `id` `<slug>_<facing>_<strip>` so `--only` and re-roll manifests stay readable.
- Order manifests by stage: poses first, strips after the poses are approved. A strip job may only reference files that an approved earlier job produced.
- A re-roll is a new manifest with only the failed jobs and a changed prompt.

---

## 3. Stage 1 with Nano Banana 3: one facing per call

The model holds a character best when each call asks for **one view**. Skip the multi-panel turnaround and generate each base facing as its own hero pose from the canon portrait:

- `sw`: "faces down-left toward the viewer, front three-quarter view".
- `nw`: "seen from behind, back three-quarter view, walking away up-left. Her face is not visible."
- PCs add `s` ("faces the viewer straight on"), `w` ("pure left profile"), `n` ("seen straight from behind").

Give the portrait a role and say what to keep and what to drop: "Image 1 is the character reference: keep the face, build, costume, gear and palette. Do not copy its pose, crop, lighting or background." Up to four characters and ten objects keep their look in one request, so a rider and mount, or a creature and its handler, can share a call.

A portrait is usually a bust. State everything below the frame in words (boots, leg armour, tail, how a weapon is carried), or the model invents it differently in every strip. Write those sentences once in `design/character-briefs.json` and reuse them verbatim.

Approve each pose by eye before any strip runs. Then every strip for that facing takes `[guide, that facing's pose, one more same-facing reference]`: the pure single-facing triple from the gait playbook still applies, and it is what stops mid-strip facing flips.

---

## 4. Stage 2: strips

Use the sprite-sheet sentence pattern, then the frame list:

> "Sprite sheet for a 2D isometric game: 8 frames of [character] [action], arranged in a grid of 4 columns and 2 rows with even spacing. Image 1 is an invisible layout guide: one frame per cell, feet on its baseline, and none of its lines or colours painted. Image 2 is the character in this exact facing. Every frame is fully separated from the others by empty space. Same character, size and proportions in every frame. Isolated on a transparent background. No text, no grid lines, no ground, no cast shadows."

- **Count what comes back.** The model does not always draw the number of frames asked for. The compiler fails on empty cells; look at the strip before you compile.
- **Say the facing in every row description** of a run strip ("still facing down-left"). The second row is where facing drifts.
- **Describe the motion, not the guide colours.** Name the colour code once, then write "left leg" and "right leg" (see the playbook's anti-patterns).
- **Glow, sparks, smoke and contact shadows return partial alpha**; solid things return opaque. Detached effects survive compilation at `keep_thresh = 0.003`.
- **Draft at 1K.** A `4×2` strip at 16:9 gives cells about 340 px wide, more than the `192×224` frame needs.

---

## 5. Transparency rules

- Write **"isolated on a transparent background"** and **"no cast shadow"**. **Never name a background colour and never write "checkerboard"**: either one can make the model paint the squares or leave a pale fringe.
- Do not mention a floor or ground plane. Say "no ground".
- **Transparent pixels still carry colour.** Where `alpha == 0` the RGB is grey noise, not black. `compile_spritesheets.py` zeroes RGB under `alpha == 0` when it loads each raw strip, before slicing, resizing or mirroring, and fails the build if the final sheet has any transparent pixel with non-zero RGB. Do the same in any ad-hoc script before you scale.
- About 1% of edge pixels come back with alpha 1 to 15; the compiler strips alpha 8 and below and measures bodies at alpha 28 and above.

```python
from PIL import Image
im = Image.open(path).convert("RGBA")
w, h = im.size
assert [im.getpixel(p)[3] for p in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1))] == [0, 0, 0, 0]
```

## 6. Cost and fixes

A 1K image costs about $0.034 and takes 6 to 20 seconds. A 4-facing NPC is 2 poses and 4 strips (about $0.20 per pass); an 8-facing PC is 5 poses and 15 strips (about $0.70).

| Fault | Fix |
|---|---|
| HTTP 400 mentioning `aspect_ratio` | The job set both `image_size` and `aspect_ratio`. Remove one. |
| Grey squares or a pale fringe | Remove every background colour word and "checkerboard". |
| Face or costume drifts from the portrait | Add the portrait as an input to the **pose** job, not to rear-facing strips; list the two or three anchors that must survive. |
| Rear strip shows the face | Remove every front-facing reference from that job; pass only the rear pose. |
| Seven or nine figures in an 8-frame strip | Re-roll with the count stated twice ("8 frames ... 4 columns and 2 rows"), or regenerate the row that failed. |
| Figures touch or overlap between cells | Add "every frame is fully separated from the others by empty space" and "clear margin inside each cell". |
| Guide colours on clothing | State the colour key once; never repeat colour words in per-frame text. |
| Character looks plastic | Describe material and wear (weave, scuffs, dust); add "Avoid: airbrushed skin, CGI sheen". |
