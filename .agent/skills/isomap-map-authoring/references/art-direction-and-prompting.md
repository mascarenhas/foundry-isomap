# Art Direction, Prompting & Tile Calibration Manual (`foundry-isomap` v2)

This reference defines the genre-agnostic art-direction, prompting, calibration, and visual-QC workflow for producing cohesive, pixel-aligned `2:1` isometric tilesets for `foundry-isomap` (Map Format v2, `1×` `128×64` or `2×` HiDPI `256×128`).

See [`../SKILL.md`](../SKILL.md) for the end-to-end authoring workflow, [`v2-format-pitfalls.md`](v2-format-pitfalls.md) for engine schema/scaling rules, [`from-scratch-vs-overhead.md`](from-scratch-vs-overhead.md) for layout planning, and [`examples/scifi-dungeon/map/`](../../../../examples/scifi-dungeon/map/) for a complete CC0 reference tileset built with these rules.

---

## 1. Writing a Genre-Agnostic Style Bible

Before generating a single tile, author a concise `design/art-style-guide.md` for your project. Keep it concrete enough that multiple artists or AI generation batches converge on one unified visual world.

### Required Sections of a Project Style Bible

1. **World Tone & Negative Style Guardrails:** State the exact genre, rendering finish, and explicit anti-targets (what to reject).
   - *Fantasy stone dungeon:* Hand-painted painterly stonework, soot-darkened ashlar, mossy mortar, hammered iron — *never smooth plastic 3D renders, never neon sci-fi, never flat vector cartoon.*
   - *Sci-fi industrial facility:* Gritty hard-surface riveted steel, damp concrete, mineral staining, faded caution striping — *never clean sterile white sci-fi, never medieval stonework.*
   - *Cyberpunk / modern street:* Rain-slicked asphalt, concrete curb cuts, weathered sheet metal, painted signage — *never painterly medieval textures.*
   - *Wilderness / cavern:* Layered organic strata, wet soil, root tangles, irregular rock ledges — *never perfectly squared masonry blocks.*
2. **Sampled Material Palette Table:** Lock explicit sRGB hex ranges (`Shadow`, `Midtone`, `Highlight`, `Notes`) for every major surface family (primary floor, secondary floor, hazard/water, structural walls, organic walls, trim/metal, emissive/accent lights).
3. **Landmark & Keyed-Feature Fidelity List:** If working from an AI-upscaled concept or mood image, explicitly list any gameplay landmarks that the concept art blurred or omitted (e.g., secret door seams, readable switches, glass display contents, hazard barriers) so individual tile prompts restore them accurately.
4. **Hero-Tile Consistency Anchoring (Mandatory Order of Operations):**
   - **Wave 1 — Generate 3–4 Hero Tiles first:** primary floor, primary hazard/water/exterior floor, primary architectural wall (`_S`), and primary secondary/organic wall (`_S`).
   - Visually inspect Wave 1 on a dark checkerboard (`read_file` / image viewer) to lock silhouette angle, brush grain, line weight, lighting neutrality, and palette. Re-roll any hero tile that drifts before proceeding.
   - **Wave 2+ — Pass Approved Hero Tiles as Style References:** Feed the matching approved hero tile(s) alongside the canonical geometry guide into every subsequent parallel batch:
     - All floors & bridges reference the primary floor hero tile.
     - All structural walls, bevels, doors, windows, stairs, and railings reference the primary wall hero tile.
     - All organic walls/bevels/overhangs reference the secondary/organic wall hero tile.
     - State-swap prop variants (`open`, `broken`, `active`) reference their approved base (`closed`/`intact`) tile directly.

---

## 2. Engine Lighting, Albedo & Material Discipline

In `foundry-isomap` (Map Format v2 / `v0.3.1`), standard diffuse tiles have no normal maps—they are multiplied in linear space by the dynamic scene lightmap (plus optional GM Global Light and token lights). Emissive and additive materials are supported explicitly at the layer or placement level.

### Four Mandatory Paint Rules

1. **Balanced Mid-Value Diffuse Albedo:** Never bake pitch-black shadows into diffuse floors or walls. Paint diffuse midtones roughly **15–25% brighter** than their intended final moody appearance so real-time point lights illuminate surfaces richly without crushing details into black silhouettes.
2. **Neutral Centered Top-Down Lighting (`flipX`-Safe):** Many base tiles are horizontally mirrored at draw time via `flipX` (`_S ↔ _E`, `_N ↔ _W`, `_bevel_NE ↔ _SW`, `_diag_TB_right ↔ _left`, symmetric props). Use **centered overhead diffuse lighting and soft ambient occlusion**—**never** strong left-only or right-only directional sunlight, or mirrored corners will show an abrupt lighting seam.
3. **Choosing Diffuse vs `emissive` vs `blend: "additive"` (`unlit`):**
   - **Architectural fixtures with built-in glow** (consoles, arcane runes, lava fissures, glowing control panels, lanterns): paint glow cores at **85–100% sRGB luminance** and assign moderate `emissive` (`0.35–0.75`) on the layer/placement, paired with dynamic point lights. Never put both `unlit` and `emissive` on the same JSON object (schema error).
   - **Pure energy / volumetric overlays** (laser curtains, magic wards, electrical arcs, glowing caustics, holo fields): place on a `floor: false` layer or upright layer with `"blend": "additive", "unlit": true`. Additive tiles use premultiplied `ONE + ONE` blending (brightening without darkening) and never occlude tokens or write stencil masks.
   - Both `emissive`/`unlit` and `"additive"` strictly obey Fog Privacy (`LOS`)—they never leak through unseen fog of war.
4. **Painted Underside Depth for Elevated Decks (`passUnder`):**
   - Elevated decks (catwalks, balconies, wooden bridges, loft ledges) render cleanly above lower bands, especially when viewed over water or pits.
   - Paint an **underside structural girder/beam skirt and short vertical pylon stubs** hanging **`~48–56px` at `2×` (`24–28px` at `1×`)** beneath the lower-left (`N`) and lower-right (`W`) diamond edges so decks unmistakably float above the base level.
   - Removable/deployable temporary bridges work best with a shallower structural edge lip (`~20px` at `2×` / `10px` at `1×`) so they read as modular spans dropped onto existing supports.

---

## 3. Canonical `512×512` `2:1` Guide Discipline (`scripts/make_tile_guides.py`)

Every generated tile should be authored against a deterministic wireframe guide generated by `scripts/make_tile_guides.py`. This eliminates perspective convergence and keeps every wall, bevel, door, railing, and floor locked to the exact `2:1` orthographic dimetric projection (`26.565°`, zero vanishing points).

### Canonical `2×` Authoring Canvas

- **Canvas:** `512 × 512` px transparent RGBA (target `2×` tile projection `256×128`; downsamples cleanly `0.5×` for `1×` `128×64`).
- **Ground center (`GROUND_X, GROUND_Y`):** `(256, 352)` — gives `288px` vertical headroom above top vertex `T` for tall walls/machinery and `96px` below bottom vertex `B` for catwalk skirts/pylons.
- **Diamond vertices (`2×`):**
  - Top `T` `(x-0.5, y-0.5)`: `(256, 288)`
  - Right `R` `(x+0.5, y-0.5)`: `(384, 352)`
  - Bottom `B` `(x+0.5, y+0.5)`: `(256, 416)`
  - Left `L` `(x-0.5, y+0.5)`: `(128, 352)`
- **Grid cardinal edge midpoints (`2×`, used by v2 `wall-nw/ne/se/sw` bevels):**
  - `MN` `(0, -0.5)` [mid `T→R`, back-right `S` edge]: `(320, 320)`
  - `ME` `(+0.5, 0)` [mid `R→B`, front-right `W` edge]: `(320, 384)`
  - `MS` `(0, +0.5)` [mid `B→L`, front-left `N` edge]: `(192, 384)`
  - `MW` `(-0.5, 0)` [mid `L→T`, back-left `E` edge]: `(192, 320)`
- **Standard architectural proportions (`2×` / `1×`):**
  - Full wall height (`WALL_H`): `176px` / `88px`
  - Low guardrail/parapet height (`RAIL_H`): `68px` / `34px`
  - Orthogonal wall inward thickness: `0.25` cell (`dx = ±32px, dy = ±16px` at `2×`)
  - Door jamb posts: `0.22` cell each side (`0.56` center doorway opening)
  - Horizontal bevel thickness (`BEVEL_THICK_Y`, `NW`/`SE`/`LR`): `24px` screen `Y` (`10px` for railings)
  - Vertical edge-on bevel thickness (`BEVEL_THICK_X`, `NE`/`SW`/`TB`): `28px` screen `X` (`12px` for railings)

```text
           (0, 0) ────────────────────────── (512, 0)
             │            288 px headroom            │
             │        (walls 176px, tall props)      │
             │               T (256, 288)            │
             │                 /    \                │
             │     E (L→T)    /      \    S (T→R)    │
             │    MW(192,320)●        ●MN(320,320)   │
             │   L(128,352) ◄  (256,   ► R(384,352)  │
             │    MS(192,384)●  352)  ●ME(320,384)   │
             │     N (L→B)    \      /    W (R→B)    │
             │                 \    /                │
             │               B (256, 416)            │
             │        96 px underside skirt/pylons   │
           (0, 512) ──────────────────────── (512, 512)
```

### Guide Color Hygiene (Zero Text on Guides!)

- **Never put text labels inside guide PNGs**—image generators frequently copy diagram text into the painted art.
- Use high-contrast color coding solely as visual geometry cues: pale cyan floor reference diamond, blue front/inner face, yellow top cap, salmon side/end-cap, green door/railing opening, and bright magenta exact engine baseline.
- Every prompt MUST include the strict strip-guide clause (see §4) so none of those wireframe colors appear in the final sprite.

### Deterministic Reuse Matrix (Save 30–40% Generation Cost)

Never generate a separate base tile when a zero-cost transform reproduces it cleanly:

| Base Generated Tile | Derived Runtime Tile(s) | Transform in v2 `map.json` |
|---|---|---|
| `wall_*_S`, `door_*_S`, `stairs_*_S` | `*_E` | `flipX: true` (post-flip anchor `[rect_w - ax, ay]`) |
| `wall_*_N` | `*_W` | `flipX: true` |
| `wall_*_bevel_NE`, `railing_NE` | `*_bevel_SW`, `railing_SW` | `flipX: true` |
| `wall_*_diag_TB_right`, `window_diag_TB_right` | `*_diag_TB_left` | `flipX: true` |
| `prop_*_EW`, `overlay_*_NE` | `prop_*_NS`, `overlay_*_NW` | `flipX: true` |
| Thin symmetric `wall_window_S`, `railing_S` | `*_E`, `*_N`, `*_W` | `_E`: `flipX`; `_N`: `anchorShift(+halfW, -halfH)`; `_W`: `flipX + anchorShift(-halfW, -halfH)` |
| Floor diamonds on `TB` / `LR_back` diagonals | `*_halfL`, `*_halfR`, `*_halfB` | Compiler `clipHalf` synthesis (§8; `halfR` is zero-pixel `flipX` of `halfL`) |

---

## 4. Prompt Engineering Playbook & Anti-Patterns

Structure every image prompt in five deterministic blocks. With Nano Banana 3 (`google/gemini-nano-banana-3`) these map onto the `subject`, `composition`, `lighting`, and `style` fields of a `generate_image` job; [`nano-banana-3-generation.md`](nano-banana-3-generation.md) has the request contract, the job manifest, and the exact transparency wording.

1. **Exact Geometry & Guide Lock:** Reference 1 (`guide_*.png`) orientation, pixel width/height proportions, and what must remain transparent.
2. **Hero Style Reference Lock:** Reference 2 (and optional Reference 3) matching material palette, wear level, line weight, and seam continuity.
3. **Specific Gameplay / Structural Details:** Exact functional cues (open vs closed state, translucent pane %, underside girders, hazard markings, micro-tells).
4. **Projection & Lighting Lock:** Exact `2:1` orthographic isometric (`26.565°`, zero perspective convergence), centered neutral top-down diffuse lighting (`flipX`-safe), balanced mid-value diffuse albedo.
5. **Strict Alpha & Anti-Guide Clause:**
   > *"One isometric game tile sprite, isolated on a transparent background. No cast shadow, no border, no text. Image 1 is an invisible geometry guide: match its position, angle and proportions, and paint none of its lines, dots, diamond, or colours."*

   Nano Banana 3 returns real alpha from that wording. **Do not name a background colour and do not write "checkerboard"**, even to forbid them: either word can make the model paint the squares or leave a pale fringe. (Older image models needed the opposite, a shouted list of forbidden backdrops.)

### Five High-Impact Prompt Traps & How to Prevent Them

| Trap | Symptom | Exact Prompt Fix |
|---|---|---|
| **Horizontal bevel drawn slanted** | `bevel_NW`, `bevel_SE`, or `diag_LR` comes out tilted at `26.5°` like a normal `S`/`E` wall instead of flat horizontal. | Explicitly lead with: *"Paint ONLY the PURELY HORIZONTAL (0-degree straight across, NO diagonal isometric slant!) wall slab matching the flat level bottom base and flat top cap of Reference 1."* |
| **Edge-on vertical bevel drawn too wide** | `bevel_NE` or `diag_TB_right` widens into a `90px` angled wall, overlapping the adjacent floor and triggering height shrink during calibration. | Explicitly lead with: *"Paint ONLY the VERY NARROW PURELY VERTICAL EDGE-ON (90-degree straight front-to-back!) wall blade matching the ultra-slim 28px-wide vertical bar in Reference 1 — STRICTLY stay inside that exact 28px-wide vertical column (DO NOT widen into an angled face!)."* |
| **Secret door telegraphs itself** | `door_secret_*_closed` glows or has bright contrasting trim, spoiling the secret for players. | Pass the host wall (`wall_*_S`) as Reference 2 and require it to *"blend seamlessly into Reference 2 with identical masonry/plating and palette — add ONLY a subtle, low-contrast micro-tell (recessed dusty louver with loose screws / hairline mortar crack / slight bookcase seam), ZERO glowing highlights."* |
| **Opaque background or fake checkerboard** | Generator paints a gray/white grid behind the tile, requiring destructive chroma-keying that eats metallic highlights. | Write `"isolated on a transparent background, no cast shadow"`, delete every background colour word and the word "checkerboard" from the prompt, and verify `corners_a == [0, 0, 0, 0]` automatically. |
| **Guide colors bleeding into art** | Faint cyan diamond floor or bright magenta baseline strip gets painted under walls or props. | List every guide color explicitly in the negative clause (`cyan floor diamond`, `magenta baseline`, `orange dots`, `'+' crosshair`, `yellow/blue/salmon wireframe faces`) and tell the model to leave the floor diamond area 100% pure transparent on upright tiles. |

---

## 5. Single-Pass `1024 → 2×` Calibration & the `near_guide` Lock

Raw image-generator outputs typically arrive at `1024×1024` (or `512×512`). When compiling a `2×` HiDPI tileset (`256×128`), `scripts/compile_isomap_v2.py` avoids double resampling and protects narrow architectural pieces using four specialized calibration paths.

### 5.1 Single-Pass `1024 → 2×` Lanczos Rule (Never Double-Resample!)

Downsampling `1024 → 512` and then scaling a cropped piece *again* softens fine rivets, mortar lines, and texturing. Always crop directly from the high-resolution `1024×1024` raw source and apply **one single `Image.LANCZOS` resize** to the target `2×` dimensions:

- **Flat Floor Diamonds (`256×128` at `2×`, anchor `[128, 64]`):**
  1. Compute tight alpha bbox (`threshold=36`). If height exceeds `0.54 × width` (accidental thick 3D slab edge painted below the diamond), trim bottom to `by0 + 0.50 × width` unless `keepFullHeight: true`.
  2. Resize directly in one Lanczos pass to `260×130` (`+2px` bleed margin), apply `16`-pass RGB bleed dilation across transparent borders so bilinear/mip filtering never pulls dark transparent fringes inward, then center-crop to `256×128`.
  3. Apply the crisp analytical diamond alpha mask (`u = |dx|/128 + |dy|/64`):
     - `u <= 1.004`: `alpha = 255` (opaque — `+0.4%` overlap eliminates 1px dark diamond seams between adjacent tiles!)
     - `1.004 < u <= 1.012`: smooth linear anti-alias ramp `255 → 0`
     - `u > 1.012`: strict zeroed RGBA `(0, 0, 0, 0)`.
- **Elevated Catwalks / Skirted Decks (`catwalk_skirt_2x_direct`):**
  1. Fit the top diamond width strictly to `256px` in one direct Lanczos pass from the raw crop, placing top vertex `T` at `(256, 288)`.
  2. Trim stray alpha pixels above the top `T→L` / `T→R` diamond edges (`y + 0.5 < 288 + 0.5 * |x + 0.5 - 256| - 2.0`), while preserving the full underside I-beam girders and pylon stubs below `L→B→R`!
  3. Tight-crop natively at `1:1` (`tight_crop_2x`) with `anchor = [256 - x0, 352 - y0]`.
  4. **Raised solid ground needs a skirt as tall as its lift.** A floor at `elevation: e` is drawn `e × 128px` higher at `2×`, and only its own skirt closes the gap to the lower cell in front. Image models do not paint a skirt to a requested height (asked for a `96px` cliff skirt, one returned `220px`). Set `"skirtDrop2x": <e × 128>` on the base tile: the compiler fits the top diamond as above, then keeps exactly that many pixels below the two lower edges, cut parallel to them, without squeezing the top. The `512` canvas holds at most `96px` below `B`, so `+0.75` is the tallest single step a skirt can close; split a taller rise into terraces or front it with a wall or cliff tile. Prompt for a skirt that runs past the bottom of the picture and let the compiler cut it.

### 5.2 The `near_guide` Native `1.0×` Lock (Critical for Narrow `TB` / `NE` Bevels!)

Naive canonical-box width fitting (`scale = target_width / raw_width`) works poorly on narrow vertical walls (`wall_*_bevel_NE`, `wall_*_diag_TB_right`, `railing_TB`), where the target width is only `12–28px` at `2×`: a mere `4px` of rough stone or bolt trim expands `raw_width` from `28px` to `36px`, causing naive fitting to shrink the entire wall vertically by `28/36 = 0.78×`—breaking roof alignment with neighboring walls!

**How `near_guide` solves this:** Normalize the raw alpha bbox (`threshold=24`, or `10` for soft-alpha tiles) into canonical `512×512` space `(bx0, by0, bx1, by1)` and compare directly against the canonical target box `(tx0, ty0, tx1, ty1)`:

- **Standard orthogonal walls, doors, windows, railings:**
  - Lock `scale = 1.0` (native guide coordinates, zero rescaling!) whenever `|bx0 - tx0| <= 10`, `|bx1 - tx1| <= 10`, `|by1 - ty1| <= 10`, and `|by0 - ty0| <= 16` (with no manual override).
- **v2 bevels, full-cell diagonals & diagonal railings (`_bevel_*`, `_diag_*`, `_railing_*`):**
  - Lock `scale = 1.0` (native guide coordinates) whenever all four bbox edges lie within **`±16px`** of the canonical box (`|sx0 - tx0| <= 16`, `|sx1 - tx1| <= 16`, `|sy0 - ty0| <= 16`, `|sy1 - ty1| <= 16`) and no manual override is present.
- **Fallback (only when an AI tile drifted far off-guide):** Fit proportionally (`min(tw/sw, th/sh)` for bevels; clamped `0.55..1.85` width fit for orthogonal walls) bottom-anchored to `ty1`, and log the fallback in the build report so you can inspect or re-roll it.

#### Canonical `512×512` (`2×`) Target Bounding-Box Reference (`GROUND = (256, 352)`)

| Geometry Class / Suffix | Canonical `2×` Box `(tx0, ty0, tx1, ty1)` | Screen Span (`W × H`) | Notes |
|---|---|---|---|
| Orthogonal back wall / door / window (`*_S`) | `(224, 112, 384, 368)` | `160 × 256` | `flipX` → `*_E` |
| Orthogonal front cutaway wall (`*_N`) | `(128, 160, 288, 416)` | `160 × 256` | `flipX` → `*_W` |
| Back L-corner (`*_corner_S`) | `(128, 112, 384, 368)` | `256 × 256` | Full `E + S` apex |
| Front L-corner (`*_corner_N`) | `(128, 160, 384, 416)` | `256 × 256` | Full `N + W` apex |
| Corner pillar (`*_column`) | `(224, 112, 288, 320)` | `64 × 208` | Centered on `T` |
| Orthogonal railing (`*_railing_S`) | `(244, 232, 386, 360)` | `142 × 128` | `flipX`/`anchorShift` → `E/N/W` |
| Midpoint bevel back (`_bevel_nw`) | `(192, 144, 320, 344)` | `128 × 200` | `0°` horizontal `MW→MN` |
| Midpoint bevel front (`_bevel_se`) | `(192, 184, 320, 384)` | `128 × 200` | `0°` horizontal `MS→ME` |
| Midpoint bevel edge-on (`_bevel_ne`) | `(292, 144, 320, 384)` | `28 × 240` | `90°` narrow blade; `flipX` → `_sw` |
| Full-cell diagonal back (`_diag_lr_back`) | `(128, 176, 384, 376)` | `256 × 200` | `0°` full `L→R` back wall/window |
| Full-cell diagonal front (`_diag_lr_front`) | `(128, 152, 384, 352)` | `256 × 200` | `0°` full `L→R` front cutaway |
| Full-cell diagonal edge-on (`_diag_tb_right`) | `(228, 112, 256, 416)` | `28 × 304` | `90°` narrow `T→B`; `flipX` → `_left` |
| Bevel / diagonal railings (`_railing_nw/se/ne/lr/tb`) | `(192,252,320,330)` / `(192,306,320,384)` / `(308,252,320,384)` / `(128,284,384,362)` / `(244,220,256,416)` | `128×78`, `12×132`, `256×78`, `12×196` | Pure transparent gaps between bars |

### 5.3 Soft-Alpha Preservation & Straight-Alpha Hygiene

- **Zero RGB on transparent pixels (`alpha == 0`):** Always clear `(r, g, b)` to `(0, 0, 0)` wherever `alpha == 0` **before the first resample** and again before packing shared tilesheets. Image models return grey noise, not black, under transparent pixels (measured `(139, 140, 136, 0)` at a Nano Banana 3 corner); a resize that does not premultiply drags it into the edge, and mipmap generation leaks it as a pale halo. `compile_isomap_v2.py` zeroes on load (`load_raw_rgba`) and on pack, and `--validate-only` reports any sheet that still has dirty transparent pixels.
- **Soft-Alpha Allowlist (`PRESERVE_SOFT_ALPHA`):** Standard opaque walls/props strip stray noise (`alpha <= 6 → 0`) and compute bboxes at `alpha >= 24`. For glowing overlays, glass cabinets, translucent windows, and feathered floor decals, lower the bbox threshold to `alpha >= 10` and disable the `alpha <= 6` hard cutoff so soft optical halos stay smooth.

---

## 6. `0px`-Pop State-Swap Prop & Door Pairs

Whenever a map toggles between two visual states on the same cell—closed vs open doors, sealed vs open pods/chests, intact vs sprung traps, levers up vs down, lit vs shattered fixtures—even a `3–5px` scale or anchor mismatch produces an obvious visual "pop" at runtime.

### Two-Step `0px`-Pop Guarantee

1. **Paired Prompting:**
   - Generate and visually approve the primary state (`closed` / `intact`) FIRST.
   - Generate the secondary state (`open` / `active` / `sprung`) using **BOTH** the exact same `512×512` guide (Reference 1) AND the approved primary tile (Reference 2).
   - Instruct explicitly: *"Keep the EXACT same outer frame, base footprint, pixel scale, camera angle, and canvas position as Reference 2 — modify ONLY the hinged leaf/door/lid/interior state."*
2. **Paired Compiler Calibration:**
   - **Symmetric-bbox doors/vents** (sliding doors, shutters, grates): Both `closed` and `open` hit the same `near_guide` `1.0×` box → automatic `0px` pop.
   - **Swung-open hinged doors** (where the open leaf legitimately extends farther into the room than the closed frame): Keep `tx0, ty0, ty1` locked to the closed box and widen ONLY the protrusion edge (`tx1` for an `_E` inward-swinging hatch) so `near_guide` preserves the exact frame position without compressing the doorway!
   - **Free-standing state-swap props** (cryopods, chests, sarcophagi, hatches whose open lid changes raw crop height/width): Lock the secondary tile's calibration directly to the **exact resolved `scale` factor and bottom baseline `py`** of the primary tile (instead of auto-fitting its new wider/taller bbox independently). The base plinth stays frozen to the exact subpixel during every live `api.setFeature()` toggle.

---

## 7. Translucent Windows, Glass & Open Barriers

`foundry-isomap` triggers token occlusion silhouettes behind upright sprites where pixel **`alpha >= 0.55`**. Designing glass and open railings around that exact threshold keeps interiors readable and prevents false wall occlusion:

- **Armored / Observation / Stained Glass Panes (`wall_window_*`, `wall_window_diag_LR_back`, `wall_window_diag_TB_right`):**
  - Keep mullions, top header beam, side frames, and waist-high lower sill **100% opaque (`alpha = 255`)**.
  - Author the glass panes themselves at **`35–42%` alpha (`alpha ≈ 90–108 / 255`, strictly `< 0.55`!)** with cool or warm tinting, subtle corner grime/condensation, and faint diagonal specular reflection streaks.
  - Because `0.38 < 0.55`, tokens standing behind an observation window remain genuinely visible *through* the glass without turning into silhouette cutouts, while the window frame reads unmistakably as solid architecture.
- **Open Guardrails, Portcullises, Iron Cages & Grates:**
  - All open gaps between horizontal bars and vertical stanchions MUST be **100% pure transparent alpha (`0`)**, never tinted gray or hazy semi-opaque fill—especially on elevated catwalks where lower water, shadows, and swimming tokens must show cleanly between the bars.
- **QC Check for Glass Alpha:** Sample the interior pane region in Python during QC and verify mean pane alpha sits in `[75, 120]` (`0.29–0.47`) while outer frame alpha is `>= 240`. If an AI generator renders opaque blue-painted glass (`alpha == 255`), re-roll (or carefully isolate and attenuate only the interior pane alpha while preserving opaque mullions).

---

## 8. Zero-New-Art `clipHalf(L|R|B)` Diagonal Floor Trims

When a full-cell `wall-custom` diagonal bisects a square grid cell (`diag_TB_right`, `diag_TB_left`, or a back-facing translucent `diag_LR_back` window overlooking a lower deck or chasm), placing a standard full floor diamond underneath causes half of the floor tile to stick out *outside* the room wall!

Instead of generating separate half-diamond art for every floor type, `scripts/compile_isomap_v2.py` synthesizes pixel-perfect half-diamond floor tiles directly from the calibrated full floor diamonds right along their anchor centerlines `(cx, cy) = (round(ax), round(ay))`:

| Diagonal Wall on Cell | Room Interior Side | Synthesized Floor Variant | Exact Crop & Anchor | Atlas Cost |
|---|---|---|---|---|
| `*_diag_TB_right` | Screen **LEFT** (`x <= cx`) | `<floor_id>_halfL` | `crop(0, 0, cx, h)` · `anchor: [cx, ay]` | Half a floor diamond |
| `*_diag_TB_left` | Screen **RIGHT** (`x >= cx`) | `<floor_id>_halfR` | **`flipX: true` alias of `_halfL`** · post-flip `anchor: [0.0, ay]` | **Zero extra atlas pixels!** |
| Translucent `*_diag_LR_back` | Screen **BOTTOM** (`y >= cy`) | `<floor_id>_halfB` | `crop(0, cy, w, h)` · `anchor: [ax, 0.0]` | Half a floor diamond |

- **Why this matters for art direction:** Floor textures automatically match their full-tile neighbors with zero color shift, zero line-weight shift, and exact `0px` seam continuity right up to the diagonal wall baseline.
- Always zero transparent RGB on cropped halves before packing into the shared terrain tilesheet.

---

## 9. Partition-of-Unity Seamless Additive Curtains (Lasers, Magic Wards, Force Barriers)

When building continuous wall-to-wall glowing barriers (security laser grids, arcane force walls, plasma fences, spectral curtains) across multiple consecutive isometric cells on an additive layer (`"blend": "additive", "unlit": true`, `floor: false`), raw AI-generated tiles almost always suffer from three artifacts:

1. **1px dark seam hairlines** if the beam stops slightly short of the cell boundary.
2. **Double-bright additive "knots"** if adjacent cells overlap at full brightness (`1.0 + 1.0 = 2.0` under `ONE + ONE` blending).
3. **Visible diamond haze boxes** if soft background glow gets hard-clipped by the diamond boundary.

### Partition-of-Unity Mathematical Construction

For crisp, completely seamless unbroken curtains at every zoom and mip level, synthesize the base `NE↔SW` curtain procedurally (as `compile_isomap_v2.py` does via its seamless additive curtain generator) and mirror it via zero-cost `flipX` for `NW↔SE`:

1. **Canvas & Anchor:** Even dimensions with a `1px` transparent outer guard ring (`132×164` at `2×`, anchor `[66, 118]`; `66×82` at `1×`, anchor `[33, 59]`).
2. **Exact Half-Stride & `2px` Linear Seam Ramp:**
   - Let `sf = scale_factor / 2.0` (`1.0` at `2×`, `0.5` at `1×`), `half_span = 64.0 * sf` (exact half cell-to-cell screen X stride), and `feather = max(1.0, 2.0 * sf)`.
   - Define `f_lo = half_span - feather / 2` and `f_hi = half_span + feather / 2`.
   - For each pixel at `x_rel = (x + 0.5) - ax`:
     - `|x_rel| <= f_lo` → `ramp = 1.0`
     - `f_lo < |x_rel| < f_hi` → `ramp = (f_hi - |x_rel|) / feather`
     - `|x_rel| >= f_hi` → `ramp = 0.0` (transparent guard ring)
   - Across any boundary between consecutive cells `i` and `i+1`, the trailing ramp of cell `i` and the leading ramp of cell `i+1` overlap symmetrically and sum to **`t + (1 - t) = 1.000`** everywhere!
3. **Stacked Isometric Beam Geometry:**
   - Ground centerline along `NE↔SW` (constant grid `x`, varying `y`): `y_ground = -0.5 * x_rel`.
   - Perpendicular distance to each stacked beam at elevation `dz` (e.g., ankle/thigh/waist at `dz = 18, 45, 72 * sf`):
     `dp = |y_rel - (y_ground - dz)| * (2 / sqrt(5))` (`cos_slope = 0.89442719`).
   - Sum tight Gaussian core + mid inner halo + broad outer glow (recolor `(er, eg, eb)` for any genre: emerald sci-fi lasers, violet arcane wards, amber flame walls, cyan force shields!), plus an optional faint volumetric ionization veil strictly between the lowest and highest beam and a soft specular floor reflection along `y_ground`.
4. **Straight-Alpha Encoding for Premultiplied `ONE + ONE`:**
   - Multiply clamped linear emission `(er, eg, eb)` by `ramp`.
   - Set `a = max(er, eg, eb)`. Where `a > 1/255`, encode straight-alpha `(R, G, B, A) = (er/a, eg/a, eb/a, a)`.
   - When the WebGL renderer premultiplies `RGB * A`, it recovers the exact `(er, eg, eb)` emission—producing unbroken wall-to-wall curtains with **zero seams, zero knots, zero box haze**, and bright natural `3×3` crossing flares wherever `NE` and `NW` curtains intersect!

---

## 10. Visual, Alpha & Alignment QC Checklist

Run BOTH automated checks and visual contact-sheet inspection before packing the final `.isomap.webp`:

### Automated Pre-Flight Checks (Every Raw Tile)

- [ ] **Format:** 8-bit non-interlaced RGBA PNG (`1024×1024` or `512×512`).
- [ ] **Pure Transparent Backdrop:** All 4 corners transparent (`corners_a == [0, 0, 0, 0]`); zero stray checkerboard or solid backdrop pixels.
- [ ] **Zero RGB Under Transparent Alpha:** Every pixel with `alpha == 0` has `(R, G, B) == (0, 0, 0)`.
- [ ] **Guide-Fit Report (`compile_isomap_v2.py`):** Verify architectural walls/doors/bevels hit `near_guide` (`scale = 1.0`) rather than falling back to aggressive rescaling; investigate any tile whose scale drifts outside `0.90..1.12`.
- [ ] **Translucent Glass Alpha:** Mean interior glass pane alpha in `0.30–0.47` (`< 0.55` occlusion cutoff), framing mullions `>= 0.94`.
- [ ] **Atlas Budget Fit:** Confirm `simulate_v2_atlas_pack` fits cleanly inside `<= 4096×4096` (hard cap `8192×8192`) at `q=16` (5 mip levels).

### Visual Contact-Sheet & Seam Inspection

Render raw batches onto a medium-dark checkerboard (`#38383c` / `#4a4a50`) AND inspect the compiler's offline multi-band preview (`--preview`) at `1:1` before deploying to Foundry:

- [ ] **Parallel `2:1` Isometric Edges:** No perspective convergence or vanishing-point warping on floors, crates, machinery, or bulkheads.
- [ ] **Zero Guide Leakage:** No cyan floor diamonds, magenta baselines, crosshairs, or wireframe colors visible in any final sprite.
- [ ] **`flipX` Corner Stitch Test:** Inspect an `E + S` inner corner and `N + W` outer corner side-by-side—lighting must match seamlessly across the crease with zero hard bright/dark jump.
- [ ] **Bevel & Diagonal Seam Test:** Confirm `0°` horizontal `bevel_NW/SE` and `diag_LR` walls sit flat and level, `90°` narrow `bevel_NE/SW` and `diag_TB` blades match adjacent wall roof heights, and `clipHalf` floor trims show zero floor overhang outside diagonal rooms.
- [ ] **State-Swap Toggle Test:** Compare `closed` vs `open` (and `before` vs `after` feature toggle previews) side-by-side—zero horizontal/vertical chassis shift (`0px` pop!).
- [ ] **Secret Door Camouflage:** Confirm closed secret doors blend naturally with host walls at gameplay zoom without bright glowing tells.
- [ ] **Engine Capture (`verify_mcp.py map`):** Repeat the seam, stitch, and toggle checks on `map_capture` regions rendered by `isomap-editor --mcp`, once with full illumination and once with `--no-global-light`; the offline preview does not light, cut away, or depth-sort exactly like the engine.
- [ ] **Elevated Deck Readability:** Confirm upper catwalks/bridges visibly float with underside girders/pylons, transparent railing gaps, and clear separation from lower bands.
- [ ] **Continuous Additive Curtains:** Inspect zoomed `NE`/`NW` runs and intersections for zero dark hairlines, zero seam knots, and clean stopping at solid walls or multi-cell obstacles.
