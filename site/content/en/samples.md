---
{"title":"Samples & CC0 Assets","description":"Download CC0 1.0 isometric map bundles and token spritesheets for Foundry VTT V14, or launch them directly in the browser Map Editor and Token Editor."}
---

Every map bundle and token spritesheet on this page is dedicated to the public domain under **CC0 1.0 Universal**. Launch any sample directly inside your browser with zero setup, or download the RFC 9649 **`.isomap.webp`** and **`.webp`** files (~70–79% smaller than PNG/ZIP with lossless alpha, uploadable directly via Foundry VTT V14's `FilePicker`) for your own world.

---

## Map bundles (`.isomap.webp`)

| Map bundle | Schema | Grid & projection | Highlights | Actions |
|---|---|---|---|---|
| **Sci-Fi Dungeon** | `version: 2` | `76 × 54` (`256 × 128` 2× HiDPI, embedded self-describing `sheets/terrain.webp` & `sheets/props.webp`, ~1.0 MB) | Flooded subterranean lake (`-1.5`) beneath `catwalk` decks (`0.0`, 1.5 cells above the lake), sunken cistern (`-2.5`), 8 vertical ladder/hoist links, 29 lights, 13 in-world GM switches, 10 toggleable features (bridges, laser gates, cable ferry, blackout), 12 two-sided doors including 3 secret vents, plus curated `ISOT` v2 defaults for all 110 tiles | [Open in Map Editor](/editor/?sample=scifi) · [Download `scifi-dungeon.isomap.webp`](/samples/scifi-dungeon.isomap.webp) |
| **Arcane Library** | `version: 2` | `24 × 24` (`128 × 64` standard, embedded `sheets/kenney.webp`, ~205 KB) | Multi-room stone library with an embedded self-describing `ISOT` v2 sheet, bookshelves, pillars, paired doors, and warm candle lights built from Kenney's CC0 isometric packs | [Open in Map Editor](/editor/?sample=library) · [Download `arcane-library.isomap.webp`](/samples/arcane-library.isomap.webp) |

![Full 76 by 54 Sci-Fi Dungeon map with rooms, catwalks, green pod-bay lasers, and gold secret-door markers](/shots/55-scifi-overview.png)

---

## Token spritesheets (`.webp`)

All token WebPs encode lossy q90 color with **lossless alpha** (~69% smaller combined than PNG) and embed **`ISOS`** metadata in an RFC 9649 RIFF chunk. The seven Sci-Fi Dungeon sheets set explicit `tile_size` values for linear auto-resampling, while **Kenney Adventurer** omits `tile_size` and scales via legacy nominal `128` draw scaling (`map.tileWidth / 128`).

| Token | Role & tier | Layout | Frame & anchor | `tile_size` | Animations | Actions |
|---|---|---|---|---|---|---|
| **Kenney Adventurer** | Classic dungeon hero (8-dir) | `11 × 8` | `62 × 79`, `[31, 72]` | omitted (nominal `128`) | `idle`, `run` | [Open in Token Editor](/tokens/?sample=kenney) · [Download WebP](/samples/kenney-adventurer.webp) |
| **Duster** | Trench-coated vanguard (`pc_full`, 8-dir) | `22 × 8` (`4224 × 1792`) | `192 × 224`, `[96, 184]` | `246` | `idle`, `run`, `jump`, `prone`, `unconscious` | [Open in Token Editor](/tokens/?sample=duster) · [Download WebP](/samples/duster.webp) |
| **Wraith** | Hooded stealth blade (`pc_full`, 8-dir) | `22 × 8` (`4224 × 1792`) | `192 × 224`, `[96, 184]` | `259` | `idle`, `run`, `jump`, `prone`, `unconscious` | [Open in Token Editor](/tokens/?sample=wraith) · [Download WebP](/samples/wraith.webp) |
| **Doc** | Tactical rifle medic (`pc_full`, 8-dir) | `22 × 8` (`4224 × 1792`) | `192 × 224`, `[96, 184]` | `249` | `idle`, `run`, `jump`, `prone`, `unconscious` | [Open in Token Editor](/tokens/?sample=doc) · [Download WebP](/samples/doc.webp) |
| **Preserved** | Waterlogged miner (`npc_simple`, 4-dir) | `16 × 4` (`3072 × 896`) | `192 × 224`, `[96, 184]` | `278` | `idle`, `run` | [Open in Token Editor](/tokens/?sample=preserved) · [Download WebP](/samples/preserved.webp) |
| **Preserved Mercenary** | Armored maul trooper (`npc_simple`, 4-dir) | `16 × 4` (`3072 × 896`) | `192 × 224`, `[96, 184]` | `237` | `idle`, `run` | [Open in Token Editor](/tokens/?sample=preserved_mercenary) · [Download WebP](/samples/preserved_mercenary.webp) |
| **Smoca** | Retro maintenance android (`npc_simple`, 4-dir) | `16 × 4` (`3072 × 896`) | `192 × 224`, `[96, 184]` | `267` | `idle`, `run` | [Open in Token Editor](/tokens/?sample=smoca) · [Download WebP](/samples/smoca.webp) |
| **Sparky** | Giant 3-eyed quadruped (`2 × 2`, 4-dir) | `14 × 4` (`3136 × 672`) | `224 × 168`, `[112, 128]` | `256` | `idle`, `run` (scales `×2` on a `2 × 2` Token) | [Open in Token Editor](/tokens/?sample=sparky) · [Download WebP](/samples/sparky.webp) |

> **Tip:** Click **Test Sight** in the [Map Editor](/editor/?sample=scifi) to auto-spawn a preview viewer immediately, or drop any downloaded token `.webp` (or legacy `.png`) onto the canvas to test `1 × 1` or `2 × 2` footprints, cutaway, shadows, and live sightlines.

---

## Loading samples into Foundry VTT V14

`arcane-library.isomap.webp` and `kenney-adventurer.webp` are already bundled inside every installed copy of **Isometric Maps** (`modules/foundry-isomap/maps/arcane-library.isomap.webp` and `modules/foundry-isomap/tokens/kenney-adventurer.webp`).

To load **Sci-Fi Dungeon** and its seven tokens into Foundry VTT V14:

1. Upload `scifi-dungeon.isomap.webp` directly through Foundry's `FilePicker` (or copy it into your Foundry user data folder, for example `Data/maps/scifi-dungeon.isomap.webp`).
2. Upload or copy the downloaded token `.webp` files into `Data/tokens/isomap/`.
3. Create a **Square**-grid Scene (for example, `2 m` per cell), click the cube button in **Background Image**, and pick `maps/scifi-dungeon.isomap.webp` (saved as `#maps/scifi-dungeon.isomap.webp`).
4. On each Actor's Prototype Token **Appearance** tab, set **Isometric Spritesheet** to `tokens/isomap/<name>.webp` (or click **Edit spritesheet** to tune it live inside Foundry). For **Sparky**, set Token dimensions to `2 × 2`.

---

## Credits & licenses

- **Arcane Library & Kenney Adventurer:** Built from [Kenney](https://www.kenney.nl)'s *Isometric Dungeon* and *Isometric Library* asset packs, released under [CC0 1.0 Universal (Public Domain)](https://creativecommons.org/publicdomain/zero/1.0/).
- **Sci-Fi Dungeon & 7 Character Spritesheets (`duster`, `wraith`, `doc`, `preserved`, `preserved_mercenary`, `smoca`, `sparky`):** Created for the `foundry-isomap` example project and dedicated to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/).
- **Runtime & third-party notices:** Browser runtime licenses and bundled component attributions (including vendored `libwebp v1.6.0`) are published in [Third-Party Notices](/THIRD_PARTY_NOTICES.md) ([titan-cui](/licenses/titan-cui.txt), [titan-gpu](/licenses/titan-gpu.txt), [Inter font](/licenses/LICENSE-Inter.txt)).
- **Privacy:** Downloading or opening samples in the browser editors fetches static files only. Local files you open or export never leave your browser.
