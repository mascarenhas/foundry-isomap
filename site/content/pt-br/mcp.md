---
{"title":"Servidor MCP Headless","description":"Automatize criação e edição semântica de mapas .isomap.webp v2, exportação de tilesets .webp, ajuste de spritesheets, validação e capturas PNG offscreen em GPU por agentes de IA usando isomap-editor --mcp (v0.7.1, 24 ferramentas)."}
---

## Visão geral e configuração rápida

O executável nativo Linux `isomap-editor` incorpora um servidor **Model Context Protocol (MCP)** (`serverInfo.version = "0.7.1"`) via stdio JSON-RPC 2.0 (`isomap-editor --mcp` ou `isomap-editor mcp`) com **24 ferramentas** cobrindo mapas isométricos v2 (`Session`), tilesets independentes e spritesheets de token (`SheetSession`). Ele não abre janela gráfica, não abre porta de rede e não se conecta ao Foundry. Capturas PNG offscreen inicializam um dispositivo Mesa EGL surfaceless sob demanda na primeira chamada. As versões web (`map-editor.wasm.bin`, `token-editor.wasm.bin`) e o binário `isomap-token-editor` não incluem o servidor MCP.

Requer Linux 5.6+ (`openat2` + `RESOLVE_BENEATH` confina todo acesso a arquivos estritamente dentro de `--root`). Exemplo de configuração de cliente:

```json
{
  "mcpServers": {
    "isomap-editor": {
      "command": "isomap-editor",
      "args": ["--mcp", "--root", "./projeto"]
    }
  }
}
```

### Fronteira de arquivos e transporte

- **Sandbox rígido em `--root`:** caminhos das ferramentas são sempre relativos a `--root` (padrão: diretório atual). Caminhos absolutos, `..`, diretórios ocultos iniciados por `.`, URLs, pipes e **todos os links simbólicos** (mesmo apontando para dentro de `--root`) são recusados.
- **Saídas seguras (WebP exclusivo + capturas PNG):** exportações de mapa gravam apenas **`.isomap.webp`**; tilesets e spritesheets gravam apenas **`.webp`** (recusando `.isomap.webp`); capturas offscreen permanecem **`.png`**. Gravações usam arquivo temporário no mesmo diretório com renomeação atômica (`overwrite: true` obrigatório para substituir arquivo existente).
- **Mapas v1 legados:** `map_open` edita exclusivamente pacotes `version: 2` e retorna o erro estruturado `v1_unsupported` para mapas v1 (seja `.zip` ou `.isomap.webp`). Atualize antes pela CLI com `isomap-editor --upgrade-v1 [--rename antigo=novo] <entrada.zip|entrada.isomap.webp> <saida.isomap.webp>` (ou `tools/upgrade_v1_map.titan`).
- **JSON-RPC 2.0 por linha:** um objeto UTF-8 por linha em stdin/stdout (máximo `4 MiB` entrada, `16 MiB` resposta); diagnósticos vão para `stderr`. Aceita `protocolVersion` `2025-11-25`, `2025-06-18` e `2025-03-26`, além de `ping` e `notifications/cancelled`. Inspecione `result.isError` e o array `issues` (`severity`, `code`, `path`, `message`, `params?`).
- **Limites de lote:** até `256` arquivos, `64 MiB` por arquivo e `128 MiB` por lote. Coordenadas, índices de camada, linhas, colunas e quadros começam em `0`. Passe `ifRevision` para evitar edições sobre revisões obsoletas.

---

## Ferramentas de mapa e sandbox (14 ferramentas)

Argumentos com `?` são opcionais. Opções de codificação (`quality` `1..100`, padrão `90` com alpha sem perda; `lossless` booleano) são aceitas em `map_bake` (que sempre empacota e codifica novas folhas WebP, inclusive a partir de entradas `.webp` soltas) e em importações não-WebP (`map_open` em `.zip` legado, `map_tileset` em `.png` legado e `sheet_open` em `.png` legado); passá-las a `map_open`, `map_tileset` ou `sheet_open` para uma entrada que já é WebP retorna `invalid_argument`, pois pixels WebP importados entram verbatim e nunca são recodificados na exportação.

| Ferramenta | Argumentos e efeito |
|---|---|
| `map_open` | `path`, `discardDirty?`, `repair?`, `quality?`, `lossless?` — abre um pacote `version: 2` (`.isomap.webp` ou `.zip` legado; `.zip` codifica para WebP uma vez e abre alterado). Executa reconciliação determinística, adoção de paredes livres e preenchimento de `studio.tileDefaults` (`map.json` > `ISOT` / `tEXt` `isomap.tileset` > inferência). Rejeita v1 com `v1_unsupported`. |
| `map_new` | `cols`, `rows`, `name?`, `tileWidth?`, `tileHeight?`, `terrain?`, `discardDirty?` — cria um mapa `version: 2` vazio. |
| `map_tileset` | `png`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?`, `quality?`, `lossless?` — importa folha compartilhada `.webp` ou `.png` legado (lendo `ISOT` / `isomap.tileset` v1/v2 ou JSON complementar). Tilesets `.webp` entram verbatim sem recodificar. `target`: `new` ou `append`. |
| `map_bake` | `files`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?`, `quality?`, `lossless?` — empacota imagens soltas (`.webp` ou `.png`) uma vez em folhas WebP v2 (`prefix-%04d.webp`). |
| `map_inspect` | `section?`, `id?`, `index?`, `layer?`, `rect?`, `offset?`, `limit?`, `summary?`, `cols?`, `rows?`, `tile?`, `surface?`, `x?`, `y?`, `elevation?`, `snap?`, `state?`, `hiddenLayers?`, `hiddenDecks?`, `flipX?`, `replace?`, `feature?`, `invertFeature?` — inspeciona `summary` (incluindo `owned`, `toggles`, `placements` e `decks`), `source`, `cells`, `tiles`, `palette`, `tileDefaults`, `owned`, `toggles`, `layers` (`summary: true` retorna linhas de tipo/deck/elevação/condição), `placements`, `surfaces` (com `foreignStored` separado de `objects`/`foreign`, contagens de itens livres em `walls`/`lights`/`switches`, `elevation` e `definingLayer`), `walls`, `doors`, `lights`, `features`, `switches`, `cellOverrides`, `links`, `tokens`, `preview`, `assets`, `history`, `resizeImpact` (impacto de corte em `cols`, `rows`) ou `landing` (prévia do pouso de `paint_semantic`). Padrão `100`, máximo `1.000`. |
| `map_edit` | `ops`, `ifRevision?` — executa uma transação atômica v2 (operações de documento, pincel, elevação de célula, semânticas, seleção e coleções abaixo). |
| `map_pick` | `x`, `y`, `surface?`, `layer?`, `hiddenLayers?`, `hiddenDecks?` — retorna terreno, elevação, índices de colocação, pilha `stack` de cima para baixo na célula, contagens de outros `decks` ocupados, geometria próxima e controles na célula. |
| `map_validate` | `from?` — valida esquema, ativos, ordem de pintor (`painter_order`), toggles sem vínculo (`unlinked_toggle`), orçamento `> 64` luzes ativas, ligações, overrides e interruptores. |
| `map_export` | `out`, `overwrite?` — exporta o pacote `.isomap.webp` v2 validado e determinístico (emendando apenas `ISOM` quando as folhas não mudaram). Retorna `{out, revision, bytes, sha256, spliced}`. Sem opções de qualidade. |
| `tileset_export` | `out`, `overwrite?`, `sheet?` — extrai um tileset `.webp` reutilizável (chunk `ISOT` v2 normalizado sem `image`, zero recodificação) do mapa aberto. `out` termina em `.webp` (nunca `.isomap.webp`). `sheet` escolhe o caminho da folha aninhada e é obrigatório quando o mapa tem mais de uma imagem (erros listam as candidatas). Nunca marca o mapa como salvo. |
| `token_import` | `files`, `names?`, `replace?` — registra folhas de token (`.webp` ou `.png` legado) na biblioteca do sandbox (imagens brutas precisam primeiro ser confirmadas via `sheet_edit`). |
| `token_edit` | `ops`, `ifRevision?` — `add`, `spawn` (`id`, opcionais `near: [x, y]`, `surface`, `value` — posiciona ou realoca na célula caminhável mais próxima, retornando `no_spawn` se não houver piso caminhável), `update`, `remove`, `move`, `step`, `traverse` ou `turn` tokens de teste (`walk`, `fly`, `swim`, `jump`, `blink`, `semi-ghost`). |
| `map_preview` | `view?`, `doors?`, `features?`, `switch?`, `reset?`, `applyInitial?`, `advanceSeconds?`, `explore?` — testa portas, features, interruptores, visão e movimento; apenas `applyInitial: true` grava overrides no mapa. |
| `map_capture` | `view?`, `region?`, `out?`, `inline?`, `overwrite?` — renderiza captura PNG offscreen em GPU do sandbox do mapa. |

### Operações aceitas em `map_edit.ops`

- **Documento e ordem de pintor:** `properties` (`set`, `unset?`), `resize` (`cols`, `rows`, `crop?`, `fill?` — `crop: true` confirma redução com corte/remoção de geometria fora dos limites e `fill` define o terreno de novas células da Base) e `normalize_layer_order` (`layer?`, ordena camadas `ground` não aditivas em `(x + y, y, x)`).
- **Pintura direta, elevação de células e terreno:**
  - `paint`, `erase`, `fill`, `rect`, `terrain` (com `fill?`, `skipUnsupported?`, `state?`, `exceptLayers?`, `exceptDecks?`) e `elevation` (com `state?`, `exceptLayers?`, `exceptDecks?`) aceitam `at` | `points` | `rect` | `cells`. Em camadas `ground` não aditivas, `paint` insere novos tiles diretamente em `(x + y, y, x)` sem reordenar tiles pré-existentes.
  - `elevate` (`at` | `rect` | `cells`, `delta` | `value`, opcionais `surface`, `scope`: `"support"` | `"ground"` | `"cell"`, `state`, `exceptLayers`, `exceptDecks`): ajusta ou define a elevação do piso de suporte, de todas as camadas de piso ou de toda a célula respeitando camadas e decks ocultos.
  - `clear_cells` (`at` | `rect` | `cells`, opcionais `surface`, `scope`: `"ground"` | `"cell"`, `exceptLayers`, `exceptDecks`): remove tiles de piso ou todo o conteúdo da célula respeitando camadas e decks ocultos.
  - `move_placement` (`layer`, `index`, `to`, opcionais `exceptLayers`, `exceptDecks`): move uma colocação (ou ambas as metades de um toggle vinculado) para outra camada compatível no mesmo deck preservando o terreno efetivo.
- **Operações semânticas v2 (`studio.owned` e `studio.toggles`):**
  - `paint_semantic` (`tile`, `at` | `rect` | `points` | `cells`, opcionais `fill`, `surface`, `elevation`, `snap`, `flipX`, `layer`, `replace`, `emitLights`, `feature`, `invertFeature`, `placement`, `state`, `exceptLayers`, `exceptDecks`): pinta pelo mesmo resolvedor de pouso do editor usando `studio.tileDefaults` (criando paredes/portas/luzes vinculadas e substituindo paredes coincidentes na mesma aresta).
  - `toggle_place` (`tile`, `at`, opcionais `surface`, `elevation`, `snap`, `flipX`, `layer`, `feature`, `inverted`, `switch`, `emitLights`, `state`, `exceptLayers`, `exceptDecks`) e `toggle_update` (`id`, opcionais `active`, `feature`, `inverted`, `switch`, `emitLights`): criam ou atualizam uma entidade pareada Liga/Desliga (`active` edita `features[id].active`, `switch` valida todas as regras de `switches[]`).
  - `move_selection` (`ids?`, `refs?`, `free?`, `dx`, `dy`, `exceptLayers?`, `exceptDecks?`), `clone_selection` (`ids?`, `refs?`, `free?`, `dx?`, `dy?`, `exceptLayers?`, `exceptDecks?`), `flip_selection` (`ids?`, `refs?`, `free?`, `exceptLayers?`, `exceptDecks?`), `set_surface_elevation` (`ids?`, `refs?`, `free?`, `surface?`, `elevation?: number | null`, `delta?`, `exceptLayers?`, `exceptDecks?`) e `delete_selection` (`ids?`, `refs?`, `free?`, `exceptLayers?`, `exceptDecks?`): endereçam colocações por `studioId` (`ids`) ou `{layer, index}` (`refs`), e/ou objetos livres via `free` (`{walls?, lights?, doors?, switches?, links?}` em `move_selection`, `clone_selection` e `delete_selection`; `{walls?, lights?, doors?, switches?}` em `set_surface_elevation`; `{lights?, doors?}` em `flip_selection`; seleções apenas com `free` são aceitas em todas as cinco operações) para mover, clonar com novos `studioId`s, espelhar (`flipX` + paredes/luzes), alterar deck/elevação (`elevation: null` volta à elevação da camada) ou remover pais e filhos derivados atomicamente respeitando máscaras de ocultação.
  - `override_owned` (`id`, `wall?: {move?, sight?}`, `light?: {slot?, enabled?, radius?, color?, height?, offset?, flicker?, halo?, haloRadius?, optics?}`, `feature?`, `invertFeature?`), `reset_owned` (`id`) e `detach_light` (`id`, `slot?` | `lightId?`): aplicam deltas por instância, restauram `studio.tileDefaults` ou promovem uma luz acoplada para luz livre.
  - `feature_crud` (`action`: `"create"` | `"rename"` | `"toggle"` | `"delete"`, `id`, opcionais `to`, `active`, `label`, `gmOnly`): gerencia `features` mantendo referências e toggles consistentes.
- **Coleções de baixo nível:** `add`, `update`, `delete`, `duplicate`, `rename`, `reorder` em `collection` (`tiles`, `features`, `layers`, `placements`, `walls`, `doors`, `lights`, `links`, `cellOverrides`, `switches`, `surfaces`, ou exclusão de anexo não referenciado em `assets`). Em `surfaces` (máximo 3 decks suspensos acima da `base`), `add` aceita `objects: true` para criar também uma camada de objetos e `delete` aceita `cascade: true` (sem isso, recusa decks não vazios com `deck_not_empty`). Em `layers`, `reorder` aceita `to` ou `swap`.
- **Parâmetros de visualização (`map_preview.view` e `map_capture.view`):** aceitam `width`, `height`, `fit`, `center`, `zoom`, `plane` (`top`, `base` ou nome do deck), `lower` (`show` padrão, `dim` ou `hide`), `gridElevation` (`-64..64`), `cutaway`, `mode` (`gm` ou `sight`), `viewer`, `globalLight`, `darkness`, `sky`, `flicker`, `time`, `overlays` (`grid`, `grid_surface`, `walls`, `doors`, `lights`, `links`, `switches`, `toggles`, `terrain`, `sight`, `selection`), `hiddenLayers` e `hiddenDecks`.

---

## Ferramentas de spritesheet (8 ferramentas)

| Ferramenta | Argumentos e efeito |
|---|---|
| `sheet_open` | `path` ou `id` da biblioteca, `discardDirty?`, `quality?`, `lossless?` — abre uma folha `.webp` ou `.png` 8-bit legado (PNGs legados codificam uma vez para WebP na abertura e ficam alterados; folhas brutas sem `ISOS`/`isomap` abrem com proposta automática não confirmada). |
| `sheet_detect` | `threshold?`, `candidateCount?` — retorna até três candidatos de grade ranqueados com confiança sem modificar o documento. |
| `sheet_inspect` | `section?` (`summary`, `metadata`, `grid`, `bounds`, `animations`, `history`), `row?`, `column?`, `offset?`, `limit?`, `tileWidth?`, `footprint?` — inspeciona layout, `scaleFactor`, `opaqueHeight`, limites e variação de linha de base. |
| `sheet_edit` | `patch?`, `remove?`, `offset?`, `scale?`, `heightTiles?`, `autoFeet?`, `centerFeet?`, `resetScaleToFile?`, `resetToFile?`, `row?`, `column?`, `candidate?`, `ifRevision?` — aplica metadados; confirme folha bruta com `candidate: 0` ou `patch.frame`. `resetToFile: true` restaura os metadados originais do arquivo. |
| `sheet_validate` | `tileWidth?`, `footprint?` — verifica limites de quadros, âncora e empacotamento `sheetfit`. |
| `sheet_preview` | `view?`, `advanceSeconds?` — seleciona animação, condição (`normal`, `prone`, `unconscious`, `stunned`, `splat` ou customizada), direção ou avança o relógio de reprodução. |
| `sheet_capture` | `view?`, `out?`, `inline?`, `overwrite?` — renderiza uma pose, prévia de bloodsplat ou tira de contato das direções. |
| `sheet_export` | `out`, `overwrite?`, `registerAs?` — grava a folha `.webp` (emendando apenas `ISOS` em arquivos `.webp` existentes com zero recodificação; sem opções de qualidade) e opcionalmente registra o `.webp` salvo na biblioteca de tokens do sandbox. |

## Ferramentas de sessão (2 ferramentas) e limites de captura

| Ferramenta | Argumentos e efeito |
|---|---|
| `history` | `target` (`map`, `sandbox` ou `sheet`), `op` (`undo` ou `redo`), `count?` (padrão `1`). |
| `session` | `mode?` (`editor`, `tokens` ou `tuner`), `reset?` (`map`, `sandbox`, `sheet` ou `all`), `discardDirty?` — inspeciona o estado ou reinicia um documento. |

Capturas usam `1280 × 800` por padrão (`64`–`4096` px por lado, máximo `8.388.608` pixels totais; acima de `2.097.152` pixels, informe `out` com `inline: false`).

```jsonl
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"map_open","arguments":{"path":"ruinas.isomap.webp"}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"sheet_open","arguments":{"path":"batedor.webp"}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"sheet_edit","arguments":{"offset":[0,3]}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"sheet_export","arguments":{"out":"ajustado.webp","registerAs":"batedor"}}}
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"tileset_export","arguments":{"out":"terreno.webp","sheet":"sheets/terreno.webp"}}}
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"token_edit","arguments":{"ops":[{"op":"add","id":"guia","value":{"x":3,"y":3,"sheet":"batedor","sight":{"range":6,"angle":90}}}]}}}
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"map_capture","arguments":{"view":{"mode":"sight","viewer":"guia","width":2048,"height":1536,"overlays":["sight"]},"out":"visao.png","inline":false}}}
```

Veja também as referências completas de [Mapas](/pt-br/docs/maps/), [Tilesets](/pt-br/docs/tilesets/), [Spritesheets](/pt-br/docs/spritesheets/) e [Editores e CLI](/pt-br/docs/studio/).
