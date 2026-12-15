---
{"title":"Formato de Pacotes de Mapa","description":"Especificação dos contêineres WebP RFC 9649 (.isomap.webp), compatibilidade de leitura .zip e referência completa dos esquemas v1 e v2 de foundry-isomap, metadados studio v2, tilesheets, decks empilhados, luzes, portas e interruptores."}
---

## Visão geral

Um pacote de mapa `foundry-isomap` é um único arquivo **`.isomap.webp`** — um contêiner **WebP Estendido RFC 9649 (`VP8X`)** válido contendo o manifesto `map.json` (chunk `ISOM`), uma ou mais folhas WebP aninhadas (`ISOF`) e uma miniatura de capa visível no `FilePicker` do Foundry VTT, em navegadores e em gerenciadores de arquivos (para tokens, veja o [Formato de Spritesheets](/pt-br/docs/spritesheets/)). Uma Cena do Foundry VTT renderiza em modo isométrico quando o plano de fundo do Nível visualizado aponta para `#caminho/do/mapa.isomap.webp` (ou um `#caminho/do/mapa.zip` legado; o formulário do Foundry adiciona `#` automaticamente, enquanto imagens `.webp` simples continuam sendo planos de fundo comuns).

```text
arcane-library.isomap.webp  (WebP Estendido RFC 9649)
├── VP8X + [ALPH] VP8 / VP8L   miniatura de capa informativa (160 px)
├── ISOM                       envelope(map.json)
└── ISOF*                      entradas aninhadas ordenadas por caminho:
    ├── LICENSE.txt
    └── sheets/kenney.webp     (WebP completo e independente, pode conter ISOT)
```

Pacotes `.zip` legados (`map.json` + entradas PNG, v1 e v2) continuam legíveis para jogo e importação nos editores/CLI, mas os editores Studio e o servidor MCP gravam exclusivamente `.isomap.webp`. Como o Foundry VTT V14 permite envios `.webp` nativamente (e recusa `.zip`), `.isomap.webp` viabiliza os editores embutidos no Foundry e reduz o tamanho dos pacotes em ~70–79% mantendo o canal alpha sem perda.

O pacote define geometria, materiais e iluminação fixa do mapa; o Foundry VTT permanece como fonte única de verdade para tokens, condições, movimento, visão, unidades de grade, regras diagonais, escuridão, iluminação global, estados de portas (`flags.foundry-isomap.doorStates.<levelKey>` em v2; `flags.foundry-isomap.doors` em v1), overrides de features (`flags.foundry-isomap.features.<levelKey>`), superfície do token (`flags.foundry-isomap.surface`), gabaritos de magia e névoa explorada (`FogExploration`).

### Versões do esquema vs. contêineres

A versão do esquema (`version: 1` ou `version: 2`) e o contêiner (`.isomap.webp` ou `.zip` legado) são independentes:

- **`"version": 1`:** suportada no runtime do Foundry VTT (tanto em `.isomap.webp` quanto em `.zip` legado) desde a v0.1.0. O conversor `isomap-convert` preserva `version: 1` ao reempacotar um `.zip` v1 em `.isomap.webp`. O **[Editor de Mapas](/pt-br/editor/)** (embutido ou independente) e o MCP `map_open` editam exclusivamente `version: 2` e rejeitam v1 com `v1_unsupported`; atualize mapas v1 explicitamente usando `isomap-editor --upgrade-v1 <entrada.zip|entrada.isomap.webp> <saida.isomap.webp>` (ou `tools/upgrade_v1_map.titan`), que lista portas renomeadas e avisa que flags de porta v1 e v2 ficam em chaves separadas.
- **`"version": 2`:** formato atual de autoria e execução para masmorras com múltiplas elevações, decks empilhados `passUnder`, geometria diagonal e `twoSided`, materiais emissivos/aditivos, portas secretas, features alternáveis, interruptores do Mestre no mapa (`switches`), folhas compartilhadas (`rect`), até 5 níveis de mipmap e metadados semânticos opcionais `studio` v2. Os dois mapas de referência — **`arcane-library.isomap.webp`** (`24 × 24`, com `sheets/kenney.webp` embutido) e **`scifi-dungeon.isomap.webp`** (`76 × 54`, com 13 interruptores do Mestre, 10 features, 12 portas e 29 luzes) — usam `version: 2`.
- **Ótica de luzes pontuais (`lights[].optics`, módulo `0.4.0+`):** campo opcional em luzes v2 sem alterar `version`. Clientes `0.3.4` antigos ignoram `optics` (tratando cones como luz de 360°).

---

## Especificação do contêiner WebP (RFC 9649)

Todos os contêineres WebP do `foundry-isomap` (mapas `.isomap.webp`, tilesets `.webp` e spritesheets de token `.webp`) são arquivos **WebP Estendido RFC 9649 (`VP8X`)** válidos. Os chunks da aplicação ficam ao final do fluxo RIFF, após o bitstream da imagem e eventuais `EXIF`/`XMP ` (conforme RFC 9649 §2.7.1.6), para que leitores padrão exibam a imagem normalmente ignorando chunks desconhecidos.

### Envelope binário de 8 bytes e FourCCs

Os quatro FourCCs compartilham um **envelope little-endian de 8 bytes**:

```text
off 0  u8   format    deve ser 1
off 1  u8   codec     0 = armazenado (stored), 1 = zlib
off 2  u16  name_len  0 em ISOM/ISOS/ISOT; 1..1024 bytes de caminho UTF-8 em ISOF
off 4  u32  size      tamanho descomprimido em bytes (verificado contra o limite antes de inflar)
off 8  u8[] name      caminho relativo POSIX UTF-8 (apenas ISOF)
...    u8[] body      bytes armazenados (len == size) ou um fluxo zlib completo consumindo todo o
                      payload restante e inflando exatamente para `size` bytes
```

| FourCC | Papel | Conteúdo | Limite descomprimido |
|---|---|---|---|
| `ISOM` | Manifesto do mapa | `map.json` UTF-8 (sem BOM), exatamente um por pacote | **16 MiB** (`16.777.216` B) |
| `ISOF` | Entrada aninhada do mapa | Bytes de arquivo nomeado, repetível, ordenado por caminho (byte a byte) | **64 MiB** (`67.108.864` B) por entrada |
| `ISOT` | Metadados de tileset | JSON `foundry-isomap-tileset` v2 UTF-8 (sem campo `image`) | **4 MiB** (`4.194.304` B) |
| `ISOS` | Metadados de spritesheet de token | JSON `isomap` de spritesheet UTF-8 | **4 MiB** (`4.194.304` B) |

- **Compressão e JSON:** escritores usam `zlib` (`codec = 1`) quando economiza ao menos 1 byte, **exceto** em entradas `ISOF` cujo corpo começa com assinatura WebP ou PNG (sempre armazenadas com `codec = 0`, permitindo cópia byte a byte). Reescritas JSON preservam valores `null` explícitos e gravam UTF-8 direto sem escape ASCII.
- **Detecção por assinatura e conflitos:** leitores identificam o formato pelos bytes mágicos (`RIFF????WEBP`, `PK\x03\x04` ou `\x89PNG\r\n\x1a\n`), nunca pela extensão. Um arquivo com `ISOM` não pode conter `ISOS` nem `ISOT` no nível superior; `ISOS` + `ISOT` juntos são recusados como ambíguos; chunks `ISOM`/`ISOS`/`ISOT` duplicados são recusados; FourCCs desconhecidos são ignorados na leitura e preservados em ordem na escrita.
- **Capa e entradas aninhadas (`.isomap.webp`):** a capa é um recorte quadrado central (`min(w, h)`) da primeira imagem em ordem de caminho, reamostrado em sRGB para caber em `160 × 160` px e codificado em lossy **q75** com alpha sem perda (mapas vazios usam uma capa canônica `1 × 1` transparente sem perda). Entradas `ISOF` usam caminhos relativos POSIX sem `/`, `\`, `:`, `.` ou `..`, até `1.024` bytes, sem duplicatas (`map.json` reservado); imagens aninhadas não podem conter `ISOM` ou `ISOF` (profundidade máxima `1`) e podem carregar `ISOT`.
- **Garantias de zero recodificação (emenda de chunks RIFF):**
  - **Edição apenas do mapa** (paredes, portas, luzes, interruptores, posicionamentos, metadados): reescreve apenas `ISOM`; capa, todos os `ISOF` e chunks desconhecidos ficam idênticos byte a byte.
  - **Edição de metadados de token ou tileset:** reescreve apenas `ISOS` ou `ISOT`; bitstreams (`ALPH`, `VP8 `/`VP8L`), `EXIF`, `XMP ` e chunks desconhecidos ficam idênticos byte a byte.
  - **Importação/extração de tileset `.webp`:** importa os bytes verbatim como `ISOF` e extrai o corpo `ISOF` verbatim (emendando `ISOT` apenas se `tileDefaults` diferirem).
  - **Importação/conversão de `.zip` ou `.png` legado:** pixels são codificados **uma única vez** na entrada (padrão `VP8 ` q90 + `ALPH` sem perda, ou `VP8L` sem perda opcional).

---

## Limites de arquivo e imagem

| Ativo | Formatos suportados | Limites rígidos | Não suportado |
|---|---|---|---|
| Pacote `.isomap.webp` | WebP Estendido RFC 9649 (`VP8X` + `ISOM` + `ISOF*`) | **64 MiB** (`67.108.864` B) arquivo total; **16 MiB** `ISOM`; **64 MiB** por `ISOF`; **256 MiB** descomprimidos no total; **4.096** entradas | `ISOM`/`ISOF` aninhados, `ISO*` duplicados/ambíguos, WebP animado (`ANIM`) |
| Pacote `.zip` legado (leitura/importação) | Store (método 0) ou Deflate (método 8) | **64 MiB** por arquivo/entrada; **256 MiB** descomprimidos; **4.096** entradas | ZIP64, criptografia, arquivos divididos |
| Imagens de tiles e tokens | **WebP** (`VP8 ` + `ALPH`, `VP8L`, `VP8X`) e **PNG 8-bit** legado (cinza, RGB, paleta, cinza+alpha, RGBA, `tRNS`) | **8.192 × 8.192** px por lado; **16.777.216** px totais | WebP animado, PNG 1/2/4/16-bit ou entrelaçado, JPEG/SVG/GIF |
| Atlas empacotado na GPU | Construído no carregamento a partir de recortes únicos + peões + anel de seleção | Cabe em `min(GPU max_texture_size, 8.192)` px por lado | Atlas maiores que o limite da GPU |

Em `version: 2`, o carregador deduplica recortes físicos por `(image, rect normalizado)` e empacota até **5 níveis de mipmap** (`q = 16`, recuando para `q = 8` ou `q = 4` se necessário). Os pacotes são buscados com `no-cache` (teto de `64 MiB` no stream), `map.json` é sempre relido do zero e o atlas base fica em cache OPFS indexado pelos bytes exatos do pacote.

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
| `switches` | objeto[] | Até 256 interruptores do Mestre no mapa `{ "id", "x", "y", "surface"?, "feature" \| "secretDoor" }` acionáveis com `Alt+Clique` no Foundry. No `scifi-dungeon.isomap.webp`, há 13 interruptores posicionados sobre alavancas, consoles, guinchos e pontes. |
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
| `tileDefaults` | objeto | Padrões semânticos importados do [`foundry-isomap-tileset` v2](/pt-br/docs/tilesets/) (`wall`, `door`, `prop`, `lights`, `toggle`, `floor`, `terrain`). Viaja dentro do pacote `.isomap.webp` para que **Restaurar padrão do tileset** funcione após reabrir; reimportar um tileset atualiza `tileDefaults` preservando `overrides` por instância. |
| `owned` | objeto | Vincula um `studioId` pai (parede, porta ou objeto luminoso) às suas `walls[]` e `lights[]` derivadas (mais `overrides` e `detached`). Mover, clonar, espelhar (`flipX`), mudar elevação/superfície, aplicar `feature` ou apagar o pai atualiza os filhos atomicamente. |
| `toggles` | objeto | Registro de entidade atômica Liga/Desliga (`tile`, `feature?`, `inverted`, `offPlacement?`, `onPlacement?`, `offWalls`, `onWalls`, `offLights`, `onLights`, `switchId?`, `overrides`, `emitLights?`). Exporta como pares `feature` / `invertFeature`, paredes/luzes por estado e interruptor opcional, recombinando em uma única entidade ao reabrir. |

- **Reconciliação na abertura, adoção de paredes livres e precedência de `tileDefaults`:** ao abrir um pacote v2 (`.isomap.webp` ou `.zip` legado, como `scifi-dungeon.isomap.webp` com suas 422 paredes; `.zip` legados convertem uma vez para WebP na abertura e ficam marcados como alterados), o editor executa uma reconciliação determinística:
  1. Limpa `studioId`s obsoletos e adota em `studio.owned` qualquer segmento livre único em `walls[]` que coincida em até `1e-4` célula com uma arte de parede na mesma superfície e condição de feature (`surface`, `feature`/`invertFeature`) — assim, apagar ou substituir a arte da parede atualiza sua colisão sem duplicar paredes.
  2. Garante um registro explícito em `studio.tileDefaults` para cada tile na ordem estrita de precedência: **(a)** entrada existente em `map.json` `studio.tileDefaults`; **(b)** chunk `ISOT` embutido (ou `tEXt`/`iTXt` `isomap.tileset` legado) na folha dentro do pacote (também preenchendo dicas ausentes em `studio.palette`); **(c)** inferência heurística marcada com `inferred: true`. Use `tools/attach_tile_defaults.titan` (`make scifi-studio` na Masmorra Sci-Fi) para gravar padrões curados em `map.json` e emendar chunks `ISOT` v2 nas folhas WebP aninhadas sem recodificar pixels.
- **Ordem de pintor apenas na autoria:** em camadas `ground` não aditivas, pintar um novo tile insere apenas esse tile na posição canônica `(x + y, y, x)` sem embaralhar tiles já existentes. Diagnósticos sinalizam inversões com o aviso não bloqueante `painter_order` e oferecem o reparo desfazível `normalize_layer_order`. O runtime do Foundry (`sort_flats_v2` em `src/isomap/model.titan`) permanece intocado para preservar sobreposições intencionais em mapas publicados.
