# Gait, Animation & Prompting Playbook (`foundry-isomap`)

Practical art-direction, animation choreography, Preston Blair gait engineering, and QC manual for producing production-grade isometric token spritesheets for `foundry-isomap` in any tabletop genre.

For binary WebP/JSON format rules, `tile_size` resampling math, and GPU atlas limits, see [Spritesheet Contract & Sizing](./spritesheet-contract-and-sizing.md). For the `generate_image --model google/gemini-nano-banana-3` request contract, job manifests, and transparency wording, see [Nano Banana 3 Generation](./nano-banana-3-generation.md).

---

## 1. Character Brief Extraction and Lore Research

Great isometric tokens read instantly at `0.25×–1.0×` tabletop zoom because their **silhouette, palette, gear, and idle habit** reflect who the character actually is in play — not a generic archetype.

### Sourcing and Reconciling Canon
Before writing prompts, audit three sources into a structured `design/character-briefs.json`:
1. **Visual references** (portraits, full-body art, existing top-down tokens).
2. **Mechanical character sheets** (actual equipped armor, weapons, size category, signature powers/spells).
3. **Session logs or encounter keys** (combat habits, catchphrases, emotional demeanor, favorite tricks, companions).

Always document explicit **canon corrections** in the brief so stale portrait artifacts do not propagate into dozens of frames:
- **Weapon mismatches:** An old portrait might depict a glowing energy sword or generic staff while the current character sheet equips a physical steel greatsword, twin daggers, or a glowing rifle. Lock the exact physical material and silhouette explicitly.
- **Immobile props in portraits:** Portraits often show a character seated in an office chair, leaning on a tavern bar, or a beast chewing a heavy object in its den. For mobile tokens, explicitly keep bipedal characters **standing on both feet** and keep beast jaws/claws **empty** so walking and combat animations look natural on any map tile.
- **Signature visual anchors:** Identify 2–3 high-contrast silhouette landmarks that survive at `100–200px` height (e.g., crimson-lined duster hem, glowing helmet visor, white red-cross medical hip pouch, forehead circlet gem, three glossy eyes + leather neck tag, yellow chest panel + oversized clamp hands).

### Lighting and Albedo Discipline (`foundry-isomap` Dynamic Lights)
`foundry-isomap` multiplies tokens by linear-RGB dynamic point lights and has **no normal maps or unlit token shader**:
- **Strictly neutral centered top-down diffuse lighting:** Derived facings (`se = flipX(sw)`, `e = flipX(w)`, `ne = flipX(nw)`) mirror pixels horizontally. Any strong left-side or right-side key light will invert abruptly when a token turns!
- **Balanced mid-value diffuse albedo (`+15–25%` brighter than moody portraits):** Dark stealth suits, black leather coats, midnight robes, and wet iron armor MUST be painted as rich readable charcoal/slate/gunmetal midtones with subtle edge highlights — never crushed `#000000` ink that turns into featureless blobs in dim rooms.
- **High-value paint for glowing details:** Paint glowing optics, visors, runes, plasma vents, and psychic/arcane sparks at **85–100% sRGB luminance** with soft translucent outer halos so they remain vivid under Foundry lighting.

---

## 2. Pipeline Architecture by Token Tier

### 8-Facing Heroes / PCs (`22×8`, `192×224` at `2×` HiDPI)
Player tokens are constantly rotated, zoomed in on, and toggled through jump/status states. Author **5 unique base facings** and mirror the remaining 3 deterministically:
- **Base facings authored:** `sw` (front-left 3/4), `nw` (back-left 3/4), `s` (front-on), `w` (pure left profile), `n` (rear-on).
- **Mirrored via `flipX`:** `se = flipX(sw)`, `e = flipX(w)`, `ne = flipX(nw)`.
- **Recommended row order (`facings`):** `["sw", "w", "nw", "n", "ne", "e", "se", "s"]` (clockwise starting at Foundry `0° = sw`; `v0.3.1` `Ctrl+ArrowLeft/Right` cycles facings in angular order regardless of sheet row order).
- **Column layout (`22` columns):**
  - `0..7`: `idle` (`8` frames, `6 fps`, `loop: true`)
  - `8..15`: `run` (`8` frames, `12 fps`, `loop: true`)
  - `16..19`: `jump` (`4` frames, `10 fps`, `loop: false` — crouch, takeoff, apex, land)
  - `20`: `prone` (`1` frame — alert, conscious, weapon ready)
  - `21`: `unconscious` (`1` frame — collapsed limp, weapon dropped, glowing eyes/visor dimmed)

### 4-Facing Bipedal NPCs (`16×4`, `192×224` at `2×` HiDPI)
NPCs and enemies rarely need cardinal profile/front-on art or jump/status rows:
- **Base facings authored:** `sw` (front-left 3/4) and `nw` (back-left 3/4).
- **Mirrored via `flipX`:** `se = flipX(sw)` and `ne = flipX(nw)`.
- **Row order (`facings`):** `["sw", "se", "nw", "ne"]`.
  - **Why `sw/se/nw/ne` beats `s/w/n/e`:** On an isometric grid, all four orthogonal corridor axes (`+x`, `-x`, `+y`, `-y`) and Foundry's `0°/90°/180°/270°` rotations map **directly** to `sw`, `nw`, `ne`, `se`, while omitted diagonals (`w`, `s`, `e`, `n`) borrow symmetrically at 1 step. Using `s/w/n/e` forces every corridor walk to borrow an off-axis view.
- **Column layout (`16` columns):** `idle` `0..7` (`6 fps`), `run` `8..15` (`12 fps`; drop to `8–10 fps` for shambling undead or heavy juggernauts).

### Multi-Cell Quadrupeds & Large Creatures (`2×2`+, `14×4`, `224×168` at `2×` HiDPI)
- Use wide landscape frames (`224×168` at `2×` / `112×84` at `1×`, `anchor: [112, 128]`) matching `guide_turnaround_quadruped.png`, `guide_grid_quadruped_4x2_idle.png`, and `guide_grid_quadruped_3x2_run.png`.
- **Critical scaling invariant:** Author at **1-cell `tile_size`** (`256` for `2×` maps, `128` for `1×` maps). Because `foundry-isomap` multiplies rendered size by `max(token.width, token.height)`, a `2×2` Foundry token scales `224×168` automatically to `448×336` at `2×` (filling the `512×256` `2×2` isometric footprint naturally).
- **Quadruped locomotion:** Use a **6-frame (`3×2`) bounding gallop/scuttle** rather than a bipedal stick-figure guide: `[0]` front reach / rear push → `[1]` front plant / spine arch → `[2]` coiled mid-gather under belly → `[3]` explosive hind drive → `[4]` full stretched bound → `[5]` front landing / rear gather. Quadruped gallops naturally achieve low half-cycle overlap (`0.28–0.38`) with zero one-legged artifacts.
- **Tail/wing overhang hygiene:** Wide beasts frequently poke a tail tip or whisker `5–20px` across a vertical grid divider. Instead of regenerating a great strip, extract connected components (threshold `alpha >= 6`) per cell, assign every component by centroid to its cell, and shift or gently fit (`<= 3%`) overflowing components cleanly inside each cell so `bleed_px == 0` with 100% intact tails.

---

## 3. Single-Facing Hero-Pose Extraction (Preventing Mid-Strip Flips)

The #1 failure mode when generating multi-frame action grids is **mid-cycle facing flips** — e.g., top-row frames running `SW` (down-left) while bottom-row frames mirror to `SE` (down-right), or rear `NW`/`N` walks twisting around to show the character's face.

**Root cause:** Passing a multi-angle turnaround sheet or a front-facing portrait into a `NW`, `N`, or `W` action prompt gives the image model conflicting visual angles, which it leaks into the second row.

**Permanent workflow fix:**
1. Generate and visually QC Stage 1 references. With Nano Banana 3, ask for **one facing per call** from the canon portrait (the model holds a character best one view at a time) and save each result directly as that facing's hero pose. With multi-panel turnarounds (`SW/NW` and, for 8-facing PCs, `S/W/N`), slice the panels; if one faces the wrong mirror direction (e.g., `SE` instead of `SW`), slice and horizontally mirror that panel rather than burning a full regeneration.
2. **Isolate single-facing hero poses** (`raw/_hero_poses/<slug>_<dir>_pose.png`) — one clean standing PNG per base facing — and freeze baseline approved idles in a separate backup directory before running upgrades or re-rolls so a prompt **never overwrites its own reference image**.
3. Enforce **Pure Single-Facing Reference Triples (`<= 3` refs per prompt):**
   - **Front/3/4-Front (`sw`, `s`):** `[guide_grid_*.png, <slug>_<dir>_pose.png, canon_portrait.png]`
   - **Rear & Profile (`nw`, `n`, `w`):** `[guide_grid_*.png, <slug>_<dir>_pose.png, approved_<dir>_idle_or_jump.png]` — **ZERO front portraits in rear or pure-profile prompts!**
   - **Never** pass a previously broken run strip as a reference when regenerating a run strip; old limb geometry biases the model away from the new gait guide.

---

## 4. Expressive 8-Frame (`4×2`, `16:9` @ `6 fps`) Lore-Driven Idle Design

Four-frame idles frequently collapse into `1–2px` micro-twitches (`bbox_spread <= 4px`) that look frozen on a battlemap. Upgrading to **8 frames (`4 cols × 2 rows`, `16:9`) at `6 fps` (`1.33s` seamless loop)** provides room for a memorable, readable 3-act character beat while keeping feet planted at the ground anchor.

### The 3-Act Idle Loop Structure
| Frames | Role | Guidelines |
|---|---|---|
| **`F1–F2`** | **Setup / Breath** | **`F1` (`idle` frame 0) MUST be a clean, centered, upright rest pose solidly planted on `anchor`** (`foundry-isomap` `v0.3.1` samples frame 0 for stationary pointer hover/click picking); `F2` adds subtle weight settle, cloth/hair sway, or chest heave. |
| **`F3–F5`** | **Signature Lore Peak** | Unmistakable character-driven micro-action peaking at `F4–F5`: a weapon flourish, spell/tech power surge, visor/sensor scan, friendly gesture, playful bounce, or uncanny twitch (`dw >= 30–90px` or peak `sil_diff >= 15–35%`). |
| **`F6–F8`** | **Recovery & Closure** | Clean wind-down returning body, weapon, and glowing VFX back to `F1` (`F8→F1 sil_diff <= 16%`) so the loop never snaps or pops. |

### Genre-Agnostic Archetype Examples
- **Frontline Vanguard / Bruiser** *(e.g. `duster`, knight, barbarian):* Coat/cloak billow + casual heavy weapon balance-roll on wrist + brief arcane/psychic gauntlet spark flare (`F3–F5`), then clenched-fist snuff back to ready (`F6–F8`).
- **Stealth Infiltrator / Rogue** *(e.g. `wraith`, shadowblade, ranger):* Coiled crouch → brisk off-hand dagger toss-spin/flip with metallic glint (`F3–F5`) + subtle cloak/stealth shimmer ripple → crisp catch and drop back to crouch (`F6–F8`).
- **Tactical Caster / Combat Medic** *(e.g. `doc`, artificer, battle-mage):* Forehead focus/circlet/lens flares bright for a quick tactical scan (`F2–F5`) while tapping/priming weapon or arcane focus with a vivid energy surge (`F3–F5`), settling back to low-ready (`F6–F8`).
- **Polite Construct / Automaton / Merchant** *(e.g. `smoca`, clockwork butler):* Chassis bob → inquisitive head-tilt left with brightening optical lenses (`F3`) → chest-high open-palm shrug (`F4`) → courteous little wave + opposite head-tilt (`F5–F6`) → arms lower cleanly (`F7–F8`).
- **Companion Beast / Hound / Monster** *(e.g. `sparky`, wolf, drake):* Heavy panting crouch → eager play-bow dipping forequarters low while ears perk and tail whips high (`F3–F4`) → playful front-paw hop/sniff with collar tag swinging (`F5–F6`) → broad tail sweep settling back (`F7–F8`).
- **Undead / Puppeted Horror** *(e.g. `preserved`, revenant, ghoul):* Rigid waterlogged sway + dripping ichor/brine (`F1–F2`) → sudden sharp puppet neck-jerk & uneven shoulder yank (`F3`) → grasping claws jerking chest-high while filaments/wisps writhe wider (`F4–F5`) → abrupt second head-twitch (`F6`) → strings slackening heavily back down (`F7–F8`).
- **Heavy Armored Juggernaut** *(e.g. `preserved_mercenary`, paladin, ogre):* Heavy armored shoulder heave (`F1–F2`) → visibly hoists massive two-handed hammer/axe shoulder-high (`F3–F4`) while free gauntlet opens and snaps shut into a crushing fist (`F4–F5`) → menacing helmet tilt (`F6`) → lowers weapon with dead weight (`F7–F8`).

Keep `F1` (`start + 0`) centered and upright for `v0.3.1` picking stability, and keep standing characters' boot soles anchored steadily on the magenta baseline (`dy1 <= 6px`; ideally `0–2px`) across all 8 idle frames so the token never floats, flickers on hover, or bounces vertically while stationary.

---

## 5. Preston Blair 8-Frame Color-Coded Gait Guides (Solving One-Legged Hops)

### Why Empty Box Grids Produce One-Legged Hops
When given an empty `3×2` or `4×2` cell grid for a bipedal run cycle, image generators almost always copy-paste the top row's lead leg onto the bottom row. Measuring lower-leg Intersection-over-Union (`leg_IoU`) between half-cycles (`F0 vs F3` on `3×2` or `F0 vs F4` on `4×2`) reveals **`0.74–0.95` overlap** — the character literally hops on one leg at `12 fps`.

### The Color-Coded Anatomical Solution (`guide_run_4x2_{sw,nw,w,s,n}.png`)
`scripts/make_sprite_guides.py` renders a **3D-projected Preston Blair stick-figure runner** inside every cell of an exact `1536×864` (`4×2`, `16:9`) wireframe:
- **BRIGHT CYAN (`#00d8ff`)** = Character's **LEFT** leg & **LEFT** arm (Top Row `F1..F4` stride).
- **BRIGHT ORANGE (`#ff6a00`)** = Character's **RIGHT** leg & **RIGHT** arm (Bottom Row `F5..F8` opposite stride).
- **MAGENTA (`#ff33cc`)** = Head, torso, pelvis, true vertical run bounce (`Down < Contact < Passing < Flight`), and ground facing arrow:
  - Front views (`SW`, `S`): white eye dot on head.
  - Rear views (`NW`, `N`): dark `X` occipital mark on back of head + pale lifted boot sole on kicking rear foot.
  - Pure profile (`W`): near-side CYAN limb explicitly drawn crossing cleanly in front of far-side ORANGE limb.

### Exact 8-Frame Preston Blair Alternation Table
| Cell | Phase | Body Height | Left Leg (`CYAN`) | Right Leg (`ORANGE`) | Opposite Arm Counter-Swing |
|---|---|---|---|---|---|
| **`[0]` `F1`** | Contact L | Mid | Reaching forward onto ground | Trailing far behind | Right (`ORANGE`) arm forward |
| **`[1]` `F2`** | Down / Recoil L | **Lowest** | Knee bent absorbing weight | Boot tucked lifted behind | Right arm bent forward |
| **`[2]` `F3`** | Passing L | Mid-High | Straight vertical pushing off | **Knee lifted HIGH forward** | Arms passing torso |
| **`[3]` `F4`** | Up / Flight L | **Highest** | Pushing far back (airborne) | Reaching far forward (airborne) | Left (`CYAN`) arm swinging forward |
| **`[4]` `F5`** | Contact R | Mid | Trailing far behind | Reaching forward onto ground | Left (`CYAN`) arm forward |
| **`[5]` `F6`** | Down / Recoil R | **Lowest** | Boot tucked lifted behind | Knee bent absorbing weight | Left arm bent forward |
| **`[6]` `F7`** | Passing R | Mid-High | **Knee lifted HIGH forward** | Straight vertical pushing off | Arms passing torso |
| **`[7]` `F8`** | Up / Flight R | **Highest** | Reaching far forward (airborne) | Pushing far back (airborne) | Right (`ORANGE`) arm swinging forward |

With this guide, half-cycle `leg_IoU` drops cleanly from `0.74–0.95` down to **`0.17–0.45`** on `SW`/`NW` (`shin_IoU` **`0.06–0.32`**) and **`0.26–0.56`** on front/rear/profile views (`S`/`N`/`W`) — eliminating the one-legged hop completely!

---

## 6. Critical Prompting Anti-Patterns & Hard-Won Fixes

Every failure below occurred in real production runs and has a deterministic fix:

### 1. Color-Word Leakage onto Character Armor
- **Failure:** Writing `"dress the CYAN arm and ORANGE leg"` repeatedly inside every frame description causes the generator to paint literal neon cyan and orange sleeves/boots onto dark stealth armor or medieval plate!
- **Fix:** State the Reference 1 color key **once** at the top of the prompt (`"Reference 1 color code: cyan = LEFT leg, orange = RIGHT leg"`), then describe limbs as `"left/near leg"` and `"right/far leg"` in the per-frame sequence. Explicitly add: **`"100% uniform [character palette] armor/sleeves — ZERO cyan, orange, or magenta guide paint anywhere on clothing or limbs."`**

### 2. Empty-Fist Overwrite (Vanishing Weapons on `Flight` or `W` Profile Frames)
- **Failure:** Because stick-figure guides depict unarmed pumping fists, models frequently drop heavy weapons on airborne `F4`/`F8` frames or hide a sword/katana behind a cloak/torso on pure-profile `W` frames (`F3–F5`), creating a glaring `12 fps` weapon strobe.
- **Fix:** Explicitly instruct the model to **override the stick-figure's empty pumping hands**: *"Follow Reference 1 strictly for LEGS and vertical bounce ONLY; keep both hands locked in a steady combat-sprint carry so [weapon] remains unmistakably visible on the [LEFT/RIGHT] side across ALL 8/8 frames — explicitly including `[2]`, `[3]`, `[6]`, and `[7]`!"*

### 3. Over-Long Weapon Repetitions Starving Leg-Trace Attention
- **Failure:** Stuffing a re-roll prompt with repetitive weapon paragraphs causes the model to ignore the stick-figure legs on `F3`/`F4` and copy-paste `F7`/`F8` (`leg_IoU` spikes back to `0.78`).
- **Fix:** Keep prompts balanced and concise: exact 8-cell leg sequence first (calling out straight-LEFT `[2]` vs straight-RIGHT `[6]` explicitly), followed by one crisp, non-repetitive weapon-carry block.

### 4. Bottom-Row Facing Drift
- **Failure:** Even with single-facing references, models sometimes flip Bottom Row (`F5..F8`) to face the opposite horizontal direction when reading `"exact opposite stride"`.
- **Fix:** Clarify `"EXACT OPPOSITE LEG LEAD — STILL FACING [DIRECTION] WITH [WEAPON] ON [SIDE]!"` right at the start of the Bottom Row description.

### 5. Merged Dual Weapons or Blurred Prone vs. Unconscious States
- **Failure:** Dual-wielding characters sometimes fuse a sword and dagger into a double-ended polearm in one hand; `prone` and `unconscious` frames sometimes look identical.
- **Fix:** Anchor each dual weapon explicitly to near vs. far hand and check `F1..F8` visually. In `3×2` jump/status prompts, make **`prone`** unmistakably *conscious and tactical* (propped low on elbows/stomach, weapon aimed/ready, glowing eyes/visor ON) and **`unconscious`** unmistakably *incapacitated* (collapsed limp sideways/back, weapon dropped loose beside body, glowing eyes/visor dimmed dark!).

---

## 7. Detached VFX Island Preservation (`keep_thresh = 0.003`)

Raw sprite cells often contain 1–2px stray alpha specks that compilers strip using connected-component area filtering (`clean_cell_stray_islands`).
- **The trap:** A default area cutoff like `keep_thresh = 0.015` (`1.5%` of main body area) silently deletes legitimate detached effects — mid-air spinning thrown knives, crackling arcane/psychic sparks, floating spell runes, sword-glint streaks, and dripping water/brine droplets!
- **The fix:** On clean native-RGBA sheets (`corners_a == [0,0,0,0]`), lower the compiler's island cutoff to **`keep_thresh = 0.003`** (`0.3%`, with a minimum pixel floor around `~10–12px`). Always inspect compiled dark-checkerboard strips after compilation to verify every floating spark, blade, or droplet survived intact.

---

## 8. Visual & Automated `check_gait.py` QC Checklist

Inspect **every raw strip on a dark checkerboard with red cell dividers** (`read_file`) AND run `scripts/check_gait.py` before signing off for compilation:

| Check | Pass Criterion | Action on Fail |
|---|---|---|
| **Alpha & Matte Hygiene** | `corners_a == [0,0,0,0]`, zero white/gray edge halo on dark checkerboard, zero leaked cyan/orange/magenta stick-figure lines or cell borders. | Re-roll strip (or verify outer-border flood cleanup if generated without native alpha). |
| **Cell Isolation** | `bleed_px == 0` across all internal grid seams; zero clipped weapons, hats, or tails. | If `<20px` tail/whisker tip crosses seam with empty opposite margin, recenter component cleanly inside its cell; otherwise re-roll. |
| **Facing Lock** | **100%** of frames match target facing (`SW`, `NW`, `S`, `W`, `N`). Zero faces visible on `NW`/`N` rear rows; zero right-turning bottom rows. | Verify references are strictly single-facing (no front portrait in rear strips!) and re-roll. |
| **Weapon & Prop Continuity** | Primary weapon(s) visible and consistently handed on **8/8** run frames and **8/8** idle frames; zero unintended chairs/den props/lightsabers. | Apply empty-fist weapon-carry override and re-roll. |
| **Bipedal Gait Alternation (`check_gait.py`)** | `SW`/`NW`: `leg_IoU` avg **`< 0.50`** (target `0.17–0.42`), `shin_IoU` avg **`< 0.40`**. `S`/`N`/`W`: `leg_IoU` avg **`< 0.58`**, `shin_IoU` avg **`< 0.48`**, AND `rgb_diff >= 0.70` + `2×` hip/boot visual confirmation of true near/far L↔R swap (`F1↔F5..F4↔F8`). | Reject immediately if any half-cycle pair duplicates the same lead leg (`IoU >= 0.70` or visual hop) and re-roll with tightened leg trace. |
| **Idle Expressiveness & Anchor** | Clean, centered, upright `F1` rest pose on `anchor` (`v0.3.1` picking stability); standing feet steady (`dy1 <= 6px`); clear silhouette/VFX motion (`dw >= 25px` or peak `sil_diff >= 15%`); smooth loop closure (`F8→F1 <= 16%`). | Recenter `F1` if tilted/off-anchor; amplify `F3–F5` beat choreography and re-roll if frames look static (`dw < 10px`). |
| **Compiled Sheet & Scale** | Per-facing (`sw`, `nw`, `s`, `w`, `n`) idle heights match within `~2%`; `ISOS` metadata parses cleanly; `sheetfit.MAX_OUTPUT_PIXELS <= 8,388,608` at target map `tileWidth` (`tile_size >= 246` for `22×8` PCs at `256px`); proportional scale lineup looks right across all tokens. | Adjust `roster.json` target heights or `tile_size` and recompile. |
| **Engine Check (`verify_mcp.py sheet`)** | `sheet_validate` returns no issues, `clamped` is `false`, and the `sheet_capture` contact strip shows feet on the footprint centre in every facing (`--footprint 2` for `2×2` creatures). | Fix `anchor` or `tile_size` in `roster.json` and recompile, or nudge them in the Token Editor and export. |
