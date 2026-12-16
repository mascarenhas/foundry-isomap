---
{"title":"Formato de Metadados de Tileset","description":"Especificação do contêiner WebP ISOT e do formato foundry-isomap-tileset v2 para tilesets autodescritivos, importação de PNGs legados, paredes semânticas, portas, luzes acopladas e objetos Liga/Desliga."}
---

## O que é um tileset autodescritivo

Um tileset descreve arte reutilizável de mapa para o **Editor de Mapas Isomap** (não é um mapa nem um token). Ao importar um tileset, o editor preenche a paleta semântica de um [mapa `version: 2`](/pt-br/docs/maps/) e grava seus padrões em `studio.tileDefaults`. O pacote `.isomap.webp` exportado carrega suas próprias folhas WebP aninhadas e definições de tiles; o Foundry VTT nunca precisa do manifesto original em tempo de execução.

### Contêiner WebP (`ISOT`) e fontes aceitas

Tilesets independentes gravados pelo Studio, pelo MCP (`tileset_export`) e pelo `isomap-convert` são arquivos **WebP Estendido RFC 9649 (`.webp`)** contendo um chunk **`ISOT`** ao final do fluxo RIFF (usando o [envelope binário de 8 bytes](/pt-br/docs/maps/#envelope-binário-de-8-bytes-e-fourccs), limite descomprimido de **4 MiB**, canal alpha sempre sem perda):

```text
RIFF/WEBP
├── VP8X                 flags: ALPHA (+ICC/EXIF/XMP se presentes), tamanho da folha
├── ALPH + VP8  | VP8L   lossy q90 + alpha sem perda (padrão) ou bitstream VP8L sem perda
├── [EXIF] [XMP ]        preservados se presentes
├── ISOT                 envelope(JSON foundry-isomap-tileset v2, <= 4 MiB)
└── [chunks desconhecidos, preservados na ordem original]
```

- **Normalização autossuficiente (`ISOT` v2):** todo chunk `ISOT` gravado pelo Studio, MCP ou `isomap-convert` é normalizado para **`version: 2`** e **não contém campo `image`** (nem no topo nem por tile). Como o metadado embutido descreve a própria imagem, renomear o arquivo ou adicionar `--hash` nunca quebra referências. Leitores toleram metadados legados com `image`, resolvendo-os para a própria imagem.
- **Zero recodificação:** edições de metadados emendam apenas `ISOT`, preservando bitstreams de imagem byte a byte. Importar um tileset `.webp` em um mapa grava seus bytes verbatim como `ISOF`; exportar um tileset de um mapa extrai o corpo `ISOF` verbatim (emendando `ISOT` apenas se `tileDefaults` diferirem). Um `.webp` com `ISOT` e `ISOS` juntos é rejeitado como ambíguo.
- **WebP autodescritivo (`ISOT`) ou PNG legado (`isomap.tileset`):** soltar um tileset `.webp` — ou um `.png` legado com chunk `tEXt`/`iTXt` `isomap.tileset` — no Editor de Mapas preenche imediatamente a paleta semântica (`Todos`, `Pisos`, `Paredes`, `Portas`, `Objetos`, com tiles luminosos em `Objetos` com distintivos de luz). Abrir pacotes v2 com folhas autodescritivas (`sheets/kenney.webp` em `arcane-library.isomap.webp` ou `sheets/terrain.webp` e `sheets/props.webp` em `scifi-dungeon.isomap.webp`, via `make scifi-studio` / `tools/attach_tile_defaults.titan`) também preenche `studio.tileDefaults` e `studio.palette` antes de qualquer heurística.
- **Folha compartilhada + JSON complementar:** forneça um `.json` UTF-8 ao lado da imagem `.webp` ou `.png`. Havendo ambos, o JSON complementar prevalece com aviso `metadata_precedence`.
- **Imagens soltas individuais (`.webp` ou `.png`):** selecione ou arraste múltiplos arquivos (com ou sem manifesto JSON) para empacotá-los uma única vez em folhas WebP v2 (`prefix-%04d.webp`, até `4.096` px por lado) com espaçamento transparente de 2 px.
- **Fallback para folha sem metadados:** se um otimizador removeu `ISOT` ou `isomap.tileset`, o Editor de Mapas abre o corte assistido por grade (`frame`, `margin`, `gap`, pulando células vazias) para classificar e reexportar um `.webp` v2 autodescritivo.

Todas as imagens seguem os limites de mapa: WebP ou PNG 8-bit não entrelaçado, até `8.192` px por lado e `16.777.216` px no total. Um lote aceita até `256` arquivos, `64 MiB` por arquivo e `128 MiB` no total. Nomes em manifestos complementares são relativos, diferenciam maiúsculas/minúsculas e rejeitam nomes-base duplicados.

---

## Exemplo completo `foundry-isomap-tileset` v2

```json
{
  "format": "foundry-isomap-tileset",
  "version": 2,
  "name": "Masmorra Básica",
  "tileWidth": 128,
  "tileHeight": 64,
  "grid": { "frame": [128, 128], "margin": [0, 0], "gap": [2, 2] },
  "tiles": [
    {
      "name": "stone_N",
      "label": { "en": "Stone Floor", "pt-BR": "Piso de Pedra" },
      "cell": [0, 0],
      "anchor": [64, 96],
      "category": "floor",
      "floor": true,
      "terrain": "#",
      "tags": ["stone", "dungeon"]
    },
    {
      "name": "stoneWall_S",
      "label": { "en": "Stone Wall (S)", "pt-BR": "Parede de Pedra (S)" },
      "cell": [1, 0],
      "anchor": [64, 104],
      "category": "wall",
      "wall": { "side": "s", "twoSided": true, "move": true, "sight": true, "cutaway": true },
      "tags": ["stone", "wall"]
    },
    {
      "name": "ironGrate_S",
      "label": { "en": "Iron Grate (S)", "pt-BR": "Grade de Ferro (S)" },
      "cell": [2, 0],
      "anchor": [64, 104],
      "category": "wall",
      "wall": { "side": "s", "twoSided": true, "move": true, "sight": false, "cutaway": true },
      "tags": ["window", "grate"]
    },
    {
      "name": "doorClosed_S",
      "label": { "en": "Stone Door (S)", "pt-BR": "Porta de Pedra (S)" },
      "cell": [3, 0],
      "anchor": [64, 104],
      "category": "door",
      "door": {
        "pair": "doorOpen_S",
        "side": "s",
        "defaultState": "closed",
        "move": true,
        "sight": true,
        "cutaway": true,
        "twoSided": true
      }
    },
    {
      "name": "doorOpen_S",
      "label": { "en": "Stone Door Open (S)", "pt-BR": "Porta de Pedra Aberta (S)" },
      "cell": [4, 0],
      "anchor": [64, 104],
      "category": "door",
      "role": "openLeaf"
    },
    {
      "name": "candleStand_N",
      "label": { "en": "Candle Stand", "pt-BR": "Candelabro" },
      "rect": [0, 130, 64, 96],
      "anchor": [32, 84],
      "category": "prop",
      "prop": { "piece": "prop", "footprint": [1, 1], "cutaway": false, "move": true, "sight": false },
      "lights": [
        {
          "offset": [0, 0],
          "height": 38,
          "radius": 5.0,
          "color": [1.0, 0.7, 0.36],
          "flicker": true,
          "halo": true,
          "haloRadius": 1.0,
          "optics": { "bright": 2.0, "intensity": 1.0, "angle": 360, "direction": 0 }
        }
      ],
      "tags": ["candle", "light"]
    },
    {
      "name": "brazierOff",
      "label": { "en": "Brazier (Toggle)", "pt-BR": "Braseiro (Liga/Desliga)" },
      "rect": [66, 130, 64, 96],
      "anchor": [32, 84],
      "category": "prop",
      "prop": { "piece": "prop", "footprint": [1, 1], "cutaway": false, "move": true, "sight": false },
      "toggle": {
        "off": "brazierOff",
        "on": "brazierOn",
        "defaultState": "off",
        "offState": { "move": true, "sight": false, "geometry": "footprint", "lights": [] },
        "onState": {
          "move": true,
          "sight": false,
          "geometry": "footprint",
          "lights": [
            { "offset": [0, 0], "height": 34, "radius": 6.0, "color": [1.0, 0.62, 0.25], "flicker": true, "halo": true }
          ]
        }
      }
    },
    {
      "name": "brazierOn",
      "label": { "en": "Brazier Lit", "pt-BR": "Braseiro Aceso" },
      "rect": [132, 130, 64, 96],
      "anchor": [32, 84],
      "category": "prop",
      "role": "toggleOn"
    }
  ]
}
```

---

## Campos do manifesto raiz

| Campo | Obrigatório / padrão | Significado |
|---|---|---|
| `format` | Obrigatório | Deve ser `"foundry-isomap-tileset"`. |
| `version` | Obrigatório | `2` (recomendado) ou `1` (convertido automaticamente na leitura para o modelo v2). |
| `name` | Opcional | Nome legível do tileset. |
| `tileWidth`, `tileHeight` | `128`, `64` | Dimensões em pixels do losango isométrico de chão (mesmos limites de `map.json`). |
| `image` | Omitido em `ISOT` embutido; única imagem fornecida em JSON complementar | Nome relativo padrão da imagem em manifestos complementares (removido automaticamente ao gravar `ISOT` embutido). |
| `grid` | Obrigatório quando algum item usa `cell` | `{ "frame": [w, h], "margin": [esq, topo], "gap": [horiz, vert] }`. `margin` e `gap` têm padrão `[0, 0]`. |
| `tiles` | Obrigatório | Array ordenado não vazio. A ordem na paleta segue exatamente este array. |

---

## Campos de cada item em `tiles[]` (v2)

| Campo | Obrigatório / padrão | Significado |
|---|---|---|
| `name` | Obrigatório | Identificador lógico único usado em `map.json`. |
| `image` | Padrão do manifesto | Nome relativo da imagem de origem (apenas JSON complementar; removido ao embutir em `ISOT`). |
| `cell` | Opcional | `[coluna, linha]` inteiros (base 0). Exige `grid`; não pode coexistir com `rect`. |
| `rect` | Opcional | `[x, y, w, h]` em pixels de origem (`w, h >= 1`). Sem `cell` nem `rect`, usa a imagem inteira. |
| `anchor` | Piso: `[w/2, h/2]`; parede/objeto: `[w/2, h]` | `[ax, ay]` em pixels relativos ao recorte. Valores fora do recorte geram aviso `anchor_outside`. |
| `flipX` | `false` | Espelha horizontalmente; informe `anchor` na orientação exibida. |
| `label` | Opcional | Rótulos localizados por idioma, ex.: `{ "en": "Stone Wall", "pt-BR": "Parede de Pedra" }`. |
| `category` | Inferida pelos blocos semânticos | Categoria semântica do tile: `"floor"`, `"wall"`, `"door"`, `"prop"` ou `"light"`. Na paleta `2×3` do Editor de Mapas (**Todos**, **Pisos**, **Paredes**, **Portas**, **Objetos**, **Especiais**), tiles com `category: "light"` ou `lights[]` acopladas ficam agrupados em **Objetos** com distintivos de luz (enquanto a **Fonte de Luz Livre** fica em **Especiais**). |
| `role` | Opcional | Marca tiles auxiliares ocultos da paleta principal: `"openLeaf"` (folha aberta de porta) ou `"toggleOn"` (arte ligada de objeto `toggle`). |
| `terrain` | `"#"` em pisos | Caractere de terreno aplicado ao pintar (`"#"`, `"x"`, `"~"`, `"_"` ou `"."`). |
| `floor` | `true` em pisos | Indica se fornece suporte caminhável (`false` para tapetes decorativos ou sobreposições). |
| `wall`, `door`, `prop`, `lights`, `toggle` | Opcionais | Blocos semânticos detalhados abaixo. |
| `tags` | Opcional | Lista de termos para busca na paleta. |

### Blocos semânticos

- **`wall`:** `side` (`n`, `e`, `s`, `w`, `nw`, `ne`, `sw`, `se` ou `"custom"` exigindo `span: [[ax, ay], [bx, by]]`), `twoSided` (padrão `false`), `move` (`true | false | "walk"`, padrão `true`), `sight` (padrão `true`) e `cutaway` (padrão `true`). Combinações independentes de `move` e `sight` cobrem parede sólida (`true`/`true`), janela/grade (`true`/`false`), mureta baixa (`"walk"`/`false`), cortina/folhagem (`false`/`true`) e arco aberto (`false`/`false`).
- **`door`:** `pair` (nome do tile aberto correspondente no mesmo tileset), `side` (+ `span` se `custom`), `defaultState` (`"closed"`, `"open"`, `"locked"` ou `"secret"`, padrão `"closed"`), `move` (`true` → `blockMove`), `sight` (`true` → `blockSight`), `cutaway` (`true`) e `twoSided` (`true`).
- **`prop`:** `piece` (`prop`, `pillar`, `corner-s`, `corner-n`, `column-top`, `column-left` ou `column-right`, padrão `"prop"`), `footprint` (`[w, h]`, `1..16`, padrão `[1, 1]`), `cutaway` (`false`), `move` (`false`) e `sight` (`false`).
- **`lights[]`:** lista de luzes acopladas alinhadas ao `map.json` v2: `offset` (`[0, 0]`), `height` (`0`), `radius` (`(0, 10000]`, obrigatório), `color` (`[r, g, b]` linear em `[0, 16]`, obrigatório), `flicker` (`true`), `halo` (`true`), `haloRadius` (`1.0`, em `(0, 100]`) e `optics` opcional (`{ "bright", "intensity", "angle", "direction" }`).
- **`toggle`:** entidade atômica Liga/Desliga com `off` (tile desligado), `on` (tile ligado), `defaultState` (`"off"` ou `"on"`), `offState` e `onState` (cada um com `move`, `sight`, `geometry: "footprint" | "wall"` e `lights[]`).

---

## Compatibilidade de leitura v1 → v2

Manifestos `foundry-isomap-tileset` versão `1` continuam legíveis com mapeamento determinístico:

| Campo v1 | Equivalente interno v2 |
|---|---|
| `format`, `tileWidth`, `tileHeight`, `image`, `grid`, `tiles[]`, `cell`, `rect`, `anchor`, `flipX`, `tags` | Preservados integralmente na ordem exata da paleta. |
| `kind: "ground"` | `category: "floor"`, `floor: true`, `terrain: "#"`. |
| `kind: "wall"` + `side` (`n..sw` ou `custom` + `span`) + `twoSided` | `category: "wall"`, `wall: { side, span?, twoSided, move: true, sight: true, cutaway: true }`. |
| `kind: "upright"` + `piece` (todos os 7 valores) | `category: "prop"`, `prop: { piece, footprint: [1, 1], cutaway: false, move: false, sight: false }`. |

Exportar um tileset reutilizável sempre grava um arquivo `.webp` com chunk `ISOT` `version: 2` normalizado sem campo `image` (tilesets `.png` legados podem ser convertidos em lote via `isomap-convert`). Todas as folhas de um mapa ainda precisam caber no único atlas de textura em tempo de execução da GPU (junto com peões, anel de seleção e bordas de mipmap).
