---
{"title":"Formato de Pacotes de Mapa","description":"Referência completa dos pacotes .zip foundry-isomap v1 e v2: projeção isométrica, múltiplas elevações, iluminação linear, optics, portas secretas, switches, features e metadados studio v2."}
---

## Visão geral

Um pacote de mapa `foundry-isomap` é um arquivo `.zip` portável contendo um manifesto `map.json` na raiz e os arquivos PNG referenciados por ele (para tokens, veja o [Formato de Spritesheets](/pt-br/docs/spritesheets/)). Uma Cena do Foundry VTT renderiza em modo isométrico quando o plano de fundo do Nível visualizado aponta para `#caminho/do/mapa.zip` (o formulário do Foundry adiciona `#` automaticamente ao escolher um `.zip`).

```text
arcane-library.zip
├── map.json
├── LICENSE.txt
└── sheets/
    └── kenney.png
```

O pacote define geometria, materiais e iluminação fixa do mapa; o Foundry VTT permanece como fonte única de verdade para tokens, condições, movimento, visão, unidades de grade, regras diagonais, escuridão, iluminação global, estados de portas (`flags.foundry-isomap.doorStates.<levelKey>` em v2; `flags.foundry-isomap.doors` em v1), overrides de features (`flags.foundry-isomap.features.<levelKey>`), superfície do token (`flags.foundry-isomap.surface`), gabaritos de magia e névoa explorada (`FogExploration`).

### Versões do esquema

- **`"version": 1`:** suportada no runtime do Foundry VTT desde a v0.1.0 para compatibilidade retroativa. O **[Editor de Mapas](/pt-br/editor/)** edita exclusivamente pacotes `version: 2`; converta mapas v1 antigos antes de editar usando `isomap-editor --upgrade-v1 <entrada.zip> <saida.zip>` (ou `tools/upgrade_v1_map.titan`).
- **`"version": 2`:** formato atual de autoria e execução para masmorras com múltiplas elevações, decks empilhados `passUnder`, geometria diagonal e `twoSided`, materiais emissivos/aditivos, portas secretas, features alternáveis, interruptores do Mestre no mapa (`switches`), folhas compartilhadas (`rect`), até 5 níveis de mipmap e metadados semânticos opcionais `studio` v2. Os dois mapas de referência distribuídos — **`arcane-library.zip`** (`24 × 24`, com tileset autodescritivo `sheets/kenney.png` embutido) e **`scifi-dungeon.zip`** (`76 × 54`, com 13 interruptores do Mestre, 10 features, 12 portas e 29 luzes) — usam `version: 2`.
- **Ótica de luzes pontuais (`lights[].optics`, módulo `0.4.0+`):** campo opcional em luzes v2 sem alterar `version`. Clientes `0.3.4` antigos ignoram `optics` (tratando cones como luz de 360°).

---

## Limites de arquivo e imagem

| Ativo | Formatos suportados | Limites rígidos | Não suportado |
|---|---|---|---|
| Pacote `.zip` | Store (método 0) ou Deflate (método 8) | **64 MiB** (`67.108.864` B) descomprimidos por entrada | ZIP64, criptografia, arquivos divididos |
| PNGs de tiles e tokens | 8 bits por canal: cinza (0), RGB (2), paleta (3), cinza+alpha (4), RGBA (6) e `tRNS` | **8.192 × 8.192** px por lado; **16.777.216** px totais | 1/2/4/16 bits, PNG entrelaçado, WebP/JPEG/SVG/GIF |
| Atlas empacotado na GPU | Construído no carregamento a partir de recortes únicos + peões + anel de seleção | Cabe em `min(GPU max_texture_size, 8.192)` px por lado | Atlas maiores que o limite da GPU |

Em `version: 2`, o carregador deduplica recortes físicos por `(image, rect normalizado)` e empacota até **5 níveis de mipmap** (`q = 16`, recuando para `q = 8` ou `q = 4` se necessário). Os pacotes são buscados com `no-cache`, `map.json` é sempre relido do zero e o atlas base fica em cache OPFS indexado pelos bytes exatos do `.zip`.

---

## Coordenadas, projeção e arestas

Um mapa é uma grade de `cols × rows` células quadradas (`1..200` por lado; `tileWidth >= 8`, `tileHeight >= 4`, máximo `4.096` px por lado e `tileWidth × tileHeight <= 4.194.304`). A célula `(x, y)` tem centro no chão em `(x, y)` e arestas em coordenadas de meia célula (`x ± 0.5`, `y ± 0.5`). Na tela, `x` cresce para baixo-direita, `y` cresce para baixo-esquerda e a elevação `z` (com sinal em v2) sobe `z × tileHeight` pixels:

```text
screen_x = (x - y) * tileWidth / 2
screen_y = (x + y) * tileHeight / 2 - z * tileHeight
```

- **Arestas ortogonais (convenção Kenney):** `S` (`y - 0.5`, superior direita), `E` (`x - 0.5`, superior esquerda), `N` (`y + 0.5`, inferior esquerda), `W` (`x + 0.5`, inferior direita).
- **Chanfros diagonais v2 (pontos médios da grade):** `wall-nw` (`W → N`), `wall-ne` (`N → E`), `wall-se` (`E → S`), `wall-sw` (`S → W`), ou `wall-custom` com `span: [[ax, ay], [bx, by]]`.

---

## Campos principais de `map.json` v2

| Campo | Tipo | Significado |
|---|---|---|
| `format`, `version` | string, inteiro | `"foundry-isomap"` e `2` (ou `1` no runtime legado). |
| `name`, `description`, `credits`, `license` | string | Identificação e créditos opcionais. |
| `grid`, `projection`, `maxStep` | objetos, número | `{ "cols", "rows" }`, `{ "tileWidth", "tileHeight" }` e degrau máximo caminhável sem escada (`maxStep`, padrão `0.5`). |
| `tiles` | objeto | Mapa de nome lógico → `{ "image", "rect"?: [x, y, w, h], "anchor": [ax, ay], "flipX"?: boolean }`. |
| `cells` | string[] | Grade base de terreno (`rows` strings de `cols` caracteres): `#` caminhável, `x` prop bloqueado, `~` água, `_` abismo aberto, `.` vazio. |
| `layers` | objeto[] | Camadas `kind: "ground"` (com `elevation`, `surface`, `passUnder`, `floor`, materiais) ou `kind: "upright"` (paredes, pilares, objetos com `footprint`, `twoSided`, `cutaway`, `sortLine`, `lightOffset`, `flipX`, `offset`). |
| `walls` | objeto[] | Segmentos `{ "a": [ax, ay], "b": [bx, by], "move": true \| false \| "walk", "sight": boolean, "surface"?, "feature"?, "invertFeature"? }`. |
| `doors` | objeto[] | Portas `{ "id", "x", "y", "kind", "a", "b", "state": "closed" \| "open" \| "locked" \| "secret", "blockMove", "blockSight", "twoSided", "tiles": { "closed", "open" }, "surface"?, "feature"? }`. |
| `lights` | objeto[] | Luzes pontuais `{ "x", "y", "height", "elevation"?, "surface"?, "color": [r, g, b], "radius", "flicker", "halo", "haloRadius", "optics"?: { "bright", "intensity", "angle", "direction" }, "feature"? }`. |
| `features` | objeto | Alternadores nomeados `{ "<id>": { "active": boolean, "gmOnly"?: boolean, "label"?: string } }` referenciáveis em camadas, tiles, paredes, portas, luzes, ligações e `cellOverrides` via `feature` + `invertFeature`. |
| `cellOverrides` | objeto[] | Sobrescritas condicionais de terreno `{ "x", "y", "surface"?, "terrain", "feature"?, "invertFeature"? }` aplicadas em ordem de declaração. |
| `links` | objeto[] | Ligações de escada, elevador ou deck `{ "from": [x, y, surface], "to": [x, y, surface], "oneWay"?, "feature"? }`. |
| `switches` | objeto[] | Até 256 interruptores do Mestre no mapa `{ "id", "x", "y", "surface"?, "feature" \| "secretDoor" }` acionáveis com `Alt+Clique` no Foundry. No `scifi-dungeon.zip`, há 13 interruptores posicionados sobre alavancas, consoles, guinchos e pontes. |
| `studio` | objeto | Metadados opcionais de autoria v2 (ignorados pelo Foundry VTT). |

### Materiais em v2 e privacidade de névoa

Camadas, tiles e folhas de porta v2 aceitam `emissive` (`0..1`, ou atalho `unlit: true|false`), `blend: "normal" | "additive"` (mistura aditiva `ONE + ONE` sem oclusão de tokens), `alpha` (`0..1`) e `tint: [r, g, b]`. Sob **Token Vision**, tiles emissivos ou aditivos são estritamente mascarados pela linha de visão viva (`LOS`) e nunca vazam através da névoa não vista.

---

## Metadados de autoria (`studio` v2) e ordem de pintor

O **Editor de Mapas Isomap** grava metadados opcionais sob `"studio"` no topo de `map.json` (`version: 2`). O Foundry VTT ignora `"studio"` por completo; toda geometria, luz, porta, feature e interruptor jogável é emitida nos arrays v2 padrão.

| Campo (`studio.*`) | Tipo | Finalidade |
|---|---|---|
| `version` | inteiro | `2` (também lê `1` legado). |
| `elevationStep`, `gridDistance`, `gridUnits`, `preview` | números, string, objeto | Preferências de autoria e prévia do sandbox (`darkness`, `globalLight`, `sky`). |
| `palette` | objeto | Dicas de exibição na paleta (`category`, `order`, `label`, `tags`, `side`, `piece`). |
| `nextId` | inteiro | Contador monotônico (`>= 1`) para gerar identificadores `studioId` estáveis. |
| `tileDefaults` | objeto | Padrões semânticos importados do [`foundry-isomap-tileset` v2](/pt-br/docs/tilesets/) (`wall`, `door`, `prop`, `lights`, `toggle`, `floor`, `terrain`). Viaja dentro do `.zip` para que **Restaurar padrão do tileset** funcione após reabrir; reimportar um tileset atualiza `tileDefaults` preservando `overrides` por instância. |
| `owned` | objeto | Vincula um `studioId` pai (parede, porta ou objeto luminoso) às suas `walls[]` e `lights[]` derivadas (mais `overrides` e `detached`). Mover, clonar, espelhar (`flipX`), mudar elevação/superfície, aplicar `feature` ou apagar o pai atualiza os filhos atomicamente. |
| `toggles` | objeto | Registro de entidade atômica Liga/Desliga (`tile`, `feature?`, `inverted`, `offPlacement?`, `onPlacement?`, `offWalls`, `onWalls`, `offLights`, `onLights`, `switchId?`, `overrides`, `emitLights?`). Exporta como pares `feature` / `invertFeature`, paredes/luzes por estado e interruptor opcional, recombinando em uma única entidade ao reabrir. |

- **Reconciliação na abertura, adoção de paredes livres e precedência de `tileDefaults`:** ao abrir um `.zip` v2 (como `scifi-dungeon.zip` com suas 422 paredes), o editor executa uma reconciliação determinística sem sujar o documento:
  1. Limpa `studioId`s obsoletos e adota em `studio.owned` qualquer segmento livre único em `walls[]` que coincida em até `1e-4` célula com uma arte de parede na mesma superfície e condição de feature (`surface`, `feature`/`invertFeature`) — assim, apagar ou substituir a arte da parede atualiza sua colisão sem duplicar paredes.
  2. Garante um registro explícito em `studio.tileDefaults` para cada tile na ordem estrita de precedência: **(a)** entrada existente em `map.json` `studio.tileDefaults`; **(b)** chunk `tEXt` `isomap.tileset` embutido no PNG da própria folha dentro do pacote (também preenchendo dicas ausentes em `studio.palette`); **(c)** inferência heurística marcada com `inferred: true`. Use `tools/attach_tile_defaults.titan` (`make scifi-studio` na Masmorra Sci-Fi) para gravar padrões curados em `map.json` e embutir chunks `isomap.tileset` v2 sem perda nas folhas PNG do pacote.
- **Ordem de pintor apenas na autoria:** em camadas `ground` não aditivas, pintar um novo tile insere apenas esse tile na posição canônica `(x + y, y, x)` sem embaralhar tiles já existentes. Diagnósticos sinalizam inversões com o aviso não bloqueante `painter_order` e oferecem o reparo desfazível `normalize_layer_order`. O runtime do Foundry (`sort_flats_v2` em `src/isomap/model.titan`) permanece intocado para preservar sobreposições intencionais em mapas publicados.
