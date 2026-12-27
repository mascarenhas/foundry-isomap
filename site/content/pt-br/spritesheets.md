---
{"title":"Formato de Spritesheets de Token","description":"Referência completa do contêiner WebP ISOS e metadados PNG isomap legados para spritesheets de tokens isométricos no Foundry VTT V14: quadros, frameGrid, âncora, tile_size, direções e prioridade de animações."}
---

## Visão geral e contêiner WebP (`ISOS`)

A **Isometric Spritesheet** de um token (`flags.foundry-isomap.spritesheet`, na aba **Appearance** da configuração de Token ou Prototype Token) é uma imagem **WebP (`.webp`)** — ou um **PNG 8-bit não entrelaçado** legado (suportado para leitura e importação). Ambos seguem os mesmos limites de imagem dos [mapas](/pt-br/docs/maps/) (`8.192 × 8.192` px por lado, `16.777.216` px totais, `64 MiB` no arquivo), mais o limite rígido de **4.096 quadros** (`colunas × linhas <= 4096`).

Spritesheets gravadas pelo **[Editor de Tokens](/pt-br/tokens/)** (embutido no Foundry, navegador ou `isomap-token-editor`), pelo MCP (`sheet_export`) e pelo `isomap-convert` são arquivos **WebP Estendido RFC 9649 (`.webp`)** contendo o JSON de metadados em um chunk **`ISOS`** (envelope binário de 8 bytes, limite descomprimido **4 MiB**, ~69% menores que PNG com alpha sem perda):

```text
RIFF/WEBP
├── VP8X                 flags: ALPHA (+ICC/EXIF/XMP se presentes), tamanho da folha
├── ALPH + VP8  | VP8L   lossy q90 + alpha sem perda (padrão) ou bitstream VP8L sem perda
├── [EXIF] [XMP ]        preservados se presentes
├── ISOS                 envelope(JSON UTF-8, <= 4 MiB)
└── [chunks desconhecidos, preservados na ordem original]
```

- **Zero recodificação em edições de metadados:** salvar um `.webp` existente emenda apenas `ISOS` no fim do fluxo RIFF, preservando bitstreams de pixels, alpha, `EXIF`, `XMP `, chunks desconhecidos e campos JSON extras byte a byte.
- **Compatibilidade PNG legada:** PNGs 8-bit com chunk `tEXt`/`iTXt` `isomap` continuam legíveis em todo o stack; ao abrir um PNG legado no Editor de Tokens, os pixels são codificados uma única vez para WebP e todas as edições seguintes emendam apenas `ISOS`. Um `.webp` com `ISOS` e `ISOT` juntos é rejeitado como ambíguo. Para o passo a passo visual, veja o [Guia de Ajuste de Tokens](/pt-br/docs/tuning/).

```json
{
  "frame": [62, 79],
  "anchor": [31.0, 72.0],
  "tile_size": 128,
  "facings": ["ne", "e", "se", "s", "sw", "w", "nw", "n"],
  "animations": {
    "idle": { "start": 0, "count": 1, "fps": 6 },
    "run": { "start": 1, "count": 10, "fps": 14 },
    "fly": { "start": 11, "count": 4, "fps": 10 },
    "jump": { "start": 15, "count": 6, "fps": 12, "loop": false },
    "teleport": { "start": 21, "count": 6, "fps": 16, "loop": false },
    "stunned": { "start": 27, "count": 2, "fps": 4 },
    "prone": { "start": 29, "count": 1, "fps": 1, "loop": false },
    "unconscious": { "start": 30, "count": 1, "fps": 1 }
  }
}
```

---

## Campos de nível superior

| Campo | Tipo | Obrigatório / padrão | Significado |
|---|---|---|---|
| `frame` | `[int, int]` | Obrigatório | `[largura, altura]` de um quadro em pixels (`1..tamanho_da_imagem`). Sem `frameGrid`, a grade usa `floor(largura_img / w)` colunas por `floor(altura_img / h)` linhas. |
| `frameGrid` | objeto | Opcional (módulo **0.4.0+**) | `cols`, `rows`, `margin` e `gap` explícitos para folhas com margens ou espaçamentos entre quadros. |
| `anchor` | `[num, num]` | Opcional (`[w / 2, h]`) | Pixel dentro de cada quadro que pousa no ponto de chão do token (normalmente entre os pés). |
| `tile_size` (ou `tileSize`) | número | Opcional (omitido) | `tileWidth` em pixels para o qual a arte foi criada (`> 0` e `< 1e9`). Quando válido, quadros e `anchor` reamostram automaticamente para o `tileWidth` do mapa ativo. `tile_size` prevalece sobre `tileSize`. |
| `facings` | string[] | Opcional (linha `0` para todas) | Direção na tela de cada linha de cima para baixo: `"nw"`, `"w"`, `"sw"`, `"s"` (para o espectador), `"se"`, `"e"`, `"ne"`, `"n"`. Direções omitidas herdam a direção listada mais próxima. |
| `animations` | objeto | Opcional (`idle` na coluna `0`, `count: 1`, `fps: 6`) | Mapa de nome de animação para faixa de colunas. |

---

## Quadros espaçados (`frameGrid`, módulo `0.4.0+`)

```json
{
  "frame": [32, 48],
  "frameGrid": { "cols": 4, "rows": 4, "margin": [2, 1], "gap": [2, 2] },
  "anchor": [16, 44],
  "facings": ["sw", "se", "nw", "ne"],
  "animations": { "idle": { "start": 0, "count": 4, "fps": 5 } }
}
```

- `cols` e `rows` são inteiros positivos obrigatórios (`cols × rows <= 4.096`).
- `margin: [esq, topo]` e `gap: [horiz, vert]` são pares de inteiros não negativos até `8.192` (padrão `[0, 0]`).
- O quadro `(col, lin)` (base 0) começa em `esq + col × (w + horiz)` e `topo + lin × (h + vert)`, devendo caber integralmente dentro da imagem. `anchor` é sempre relativo ao quadro, nunca à origem da imagem.
- Folhas sem margens/espaçamentos omitem `frameGrid` automaticamente e permanecem compatíveis com versões anteriores do módulo.

---

## Ancoragem e escala no Editor de Tokens

Mover a arte para a direita em `dx` e para baixo em `dy` pixels originais subtrai `(dx, dy)` de `anchor` (por exemplo, baixar um personagem flutuando 3 px muda `[16, 44]` para `[16, 41]`).

No **Editor de Tokens**, o slider **Escala** adota uma referência física absoluta: **`1.00×`** equivale à altura opaca medida do sprite (`H` pixels no `idle` padrão) igual a `1.00` largura de tile (`tile_size = H / scale`). Um multiplicador relativo `k` equivale a `tile_size_anterior / k` (usando `128` quando omitido). **Restaurar do arquivo** devolve os metadados originais do arquivo aberto em uma etapa desfazível.

---

## Animações (`animations`) e prioridade no Foundry V14

Cada entrada seleciona uma fatia contígua de colunas válida em todas as linhas de direção:

| Campo | Tipo | Básicas (`idle`, `run`) | Opcionais | Restrições |
|---|---|---|---|---|
| `start` | inteiro | Opcional (padrão `0`) | Obrigatório | Coluna inicial base 0 (`0 <= start < cols`) |
| `count` | inteiro | Opcional (padrão `1`) | Obrigatório | Quantidade de quadros (`1 <= count <= cols - start`) |
| `fps` | número | Opcional (`idle`: `6.0`, `run`: `12.0`) | Opcional (`12.0` para movimento; `6.0` para demais chaves) | Número finito `> 0` |
| `loop` | booleano | Opcional (`true`) | Opcional (`false` para `teleport` e `jump`; `true` nas demais) | Com `false`, trava no último quadro ao terminar |

### Ordem de seleção em jogo

Tokens vivos escolhem o clipe ativo nesta ordem:

1. **Teleporte (`teleport`):** reproduz `"teleport"` para frente na origem e de trás para frente no destino; sem `"teleport"`, usa o fallback procedural de `0,22 s` por fase sobre `"idle"`.
2. **Em movimento (`TokenDocument.movementAction`):** procura a ação ativa (`"fly"`, `"jump"`, `"swim"`, `"burrow"`, `"crawl"`, `"climb"`) e recai para `"run"` se ausente.
3. **Parado (prioridade de condições e repouso):**
   1. `"unconscious"`
   2. `"prone"`
   3. `"stun"` / `"stunned"` (verifica o ID exato primeiro e faz fallback para a forma alternativa)
   4. Qualquer outro ID de status ativo em `actor.statuses` presente em `animations`
   5. `"fly_idle"`, depois `"fly"`, quando `movementAction` é `"fly"`
   6. `"idle"`

Animações paradas em loop iniciam em um quadro deslocado por token derivado do ID do token (evitando que cópias na mesma cena fiquem sincronizadas, mantendo a mesma cadência `1 / fps` de redesenho); animações sem loop sempre começam no quadro `0`, e o picking parado sempre consulta o quadro `0`.

Tokens derrotados/mortos exibem o bloodsplat procedural animado no chão e restauram a spritesheet imediatamente ao reviver.

---

## Reamostragem automática (`tile_size`) e limites `sheetfit`

Com `tile_size` válido, o carregador calcula `ratio = map.tileWidth / tile_size` e reamostra cada quadro em **RGBA pré-multiplicado em luz linear** (Lanczos-3 para redução, Mitchell-Netravali para ampliação), escalando `anchor` proporcionalmente e respeitando os limites do `isomap.sheetfit`:

| Limite | Valor | Finalidade |
|---|---|---|
| Máximo de quadros por folha | `4.096` | Vale para folhas escaladas ou não (`cols × rows <= 4.096`) |
| Lado máximo de quadro reamostrado | `2.048` px (limitado por `atlas_limit - 4`) | Limita dimensões por quadro |
| Total máximo de pixels reamostrados | `8.388.608` px | Limita pegada total em Wasm e atlas |
| Buffer intermediário máximo | `16 MiB` (`16.777.216` B) | Limita buffer de passagem horizontal |
| Lado máximo do atlas na GPU | `min(max_texture_size, 8.192)` px | Alinhamento de 4 px e folga mínima de 4 px entre quadros |
| Escala residual máxima na GPU | `10.000` | Rejeita razões extremas (`ratio >= 1e6`) |

Se o tamanho desejado ultrapassar algum limite, o carregador aplica clamp uniforme, compensa com escala residual na GPU e exibe um aviso. Imagens sem chunk `ISOS` (ou `isomap` legado) válido recaem para um único quadro estático ancorado em `[largura / 2, altura]`.
