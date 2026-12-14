---
{"title":"Servidor MCP Headless","description":"Automatize criação e edição semântica de mapas v2, empacotamento de tilesets, ajuste de spritesheets, validação e capturas GPU offscreen por agentes de IA usando isomap-editor --mcp."}
---

## Visão geral e configuração rápida

O executável nativo Linux `isomap-editor` incorpora um servidor **Model Context Protocol (MCP)** via stdio JSON-RPC 2.0 (`isomap-editor --mcp` ou `isomap-editor mcp`) com **23 ferramentas** cobrindo tanto mapas isométricos v2 (`Session`) quanto spritesheets de token (`SheetSession`). Ele não abre janela gráfica, não abre porta de rede e não se conecta ao Foundry. Capturas PNG offscreen inicializam um dispositivo Mesa EGL surfaceless sob demanda na primeira chamada. As versões web (`map-editor.wasm.bin`, `token-editor.wasm.bin`) e o binário `isomap-token-editor` não incluem o servidor MCP.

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
- **Saídas seguras:** exportações gravam apenas `.zip` (mapas) ou `.png` (spritesheets e capturas) por arquivo temporário no mesmo diretório seguido de renomeação atômica (`overwrite: true` obrigatório para substituir arquivo existente).
- **Mapas v1 legados:** `map_open` edita exclusivamente pacotes `version: 2` e retorna o erro estruturado `v1_unsupported` para mapas v1. Converta antes pela CLI com `isomap-editor --upgrade-v1 [--rename antigo=novo] entrada.zip saida.zip` (ou `tools/upgrade_v1_map.titan`).
- **JSON-RPC 2.0 por linha:** um objeto UTF-8 por linha em stdin/stdout (máximo `4 MiB` entrada, `16 MiB` resposta); diagnósticos vão para `stderr`. Aceita `protocolVersion` `2025-11-25`, `2025-06-18` e `2025-03-26`, além de `ping` e `notifications/cancelled`. Inspecione `result.isError` e o array `issues` (`severity`, `code`, `path`, `message`, `params?`).
- **Limites de lote:** até `256` arquivos, `64 MiB` por arquivo e `128 MiB` por lote. Coordenadas, índices de camada, linhas, colunas e quadros começam em `0`. Passe `ifRevision` para evitar edições sobre revisões obsoletas.

---

## Ferramentas de mapa e sandbox (13 ferramentas)

Argumentos com `?` são opcionais.

| Ferramenta | Argumentos e efeito |
|---|---|
| `map_open` | `path`, `discardDirty?`, `repair?` — abre um pacote `version: 2` (executando reconciliação determinística e adoção de paredes livres). Rejeita v1 com `v1_unsupported`. |
| `map_new` | `cols`, `rows`, `name?`, `tileWidth?`, `tileHeight?`, `terrain?`, `discardDirty?` — cria um mapa `version: 2` vazio. |
| `map_tileset` | `png`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?` — importa PNG compartilhado (lendo `isomap.tileset` v1/v2 embutido ou JSON complementar). `target`: `new` ou `append`. |
| `map_bake` | `files`, `metadata?`, `target?`, `grid?`, `name?`, `terrain?`, `tileWidth?`, `tileHeight?`, `prefix?`, `discardDirty?` — empacota PNGs soltos em folhas compartilhadas v2. |
| `map_inspect` | `section?`, `id?`, `index?`, `layer?`, `rect?`, `offset?`, `limit?` — inspeciona `summary` (incluindo contagens `owned` e `toggles`), `source`, `cells`, `tiles`, `palette`, `tileDefaults`, `owned`, `toggles`, `layers`, `placements`, `surfaces`, `walls`, `doors`, `lights`, `features`, `switches`, `cellOverrides`, `links`, `tokens`, `preview`, `assets` ou `history` (padrão `100`, máximo `1.000`). |
| `map_edit` | `ops`, `ifRevision?` — executa uma transação atômica v2 (operações de coleção e operações semânticas abaixo). |
| `map_pick` | `x`, `y`, `surface?`, `layer?` — retorna terreno, elevação, índices de colocação, geometria próxima e controles na célula. |
| `map_validate` | `from?` — valida esquema, ativos, ordem de pintor (`painter_order`), toggles sem vínculo (`unlinked_toggle`), orçamento `> 64` luzes ativas, ligações, overrides e interruptores. |
| `map_export` | `out`, `overwrite?` — exporta o pacote `.zip` v2 validado e determinístico. |
| `token_import` | `files`, `names?`, `replace?` — registra PNGs de token na biblioteca do sandbox (PNGs brutos precisam primeiro ser confirmados via `sheet_edit`). |
| `token_edit` | `ops`, `ifRevision?` — `add`, `update`, `remove`, `move`, `step`, `traverse` ou `turn` tokens de teste (`walk`, `fly`, `swim`, `jump`, `blink`, `semi-ghost`). |
| `map_preview` | `view?`, `doors?`, `features?`, `switch?`, `reset?`, `applyInitial?`, `advanceSeconds?`, `explore?` — testa portas, features, interruptores, visão e movimento; apenas `applyInitial: true` grava overrides no mapa. |
| `map_capture` | `view?`, `region?`, `out?`, `inline?`, `overwrite?` — renderiza captura PNG offscreen em GPU do sandbox do mapa. |

### Operações aceitas em `map_edit.ops`

- **Documento e ordem de pintor:** `properties` (`set`, `unset?`), `resize` (`cols`, `rows`, `crop?`) e `normalize_layer_order` (`layer?`, ordena camadas `ground` não aditivas em `(x + y, y, x)`).
- **Pintura direta e terreno:** `paint`, `erase`, `fill`, `rect`, `terrain` e `elevation`. Em camadas `ground` não aditivas, `paint` insere novos tiles diretamente em `(x + y, y, x)` sem reordenar tiles pré-existentes.
- **Operações semânticas v2 (`studio.owned` e `studio.toggles`):**
  - `paint_semantic` (`tile`, `at` | `rect` | `points`, opcionais `fill`, `surface`, `elevation`, `flipX`, `layer`, `replace`, `emitLights`, `feature`, `invertFeature`, `placement`): pinta usando `studio.tileDefaults` (criando paredes/portas/luzes vinculadas e substituindo paredes coincidentes na mesma aresta).
  - `toggle_place` (`tile`, `at`, opcionais `surface`, `elevation`, `flipX`, `layer`, `feature`, `inverted`, `switch`, `emitLights`) e `toggle_update` (`id`, opcionais `active`, `feature`, `inverted`, `switch`, `emitLights`): criam ou atualizam uma entidade pareada Liga/Desliga (`active` edita `features[id].active`, `switch` valida todas as regras de `switches[]`).
  - `move_selection` (`ids`, `dx`, `dy`), `clone_selection` (`ids`, `dx?`, `dy?`), `flip_selection` (`ids`), `set_surface_elevation` (`ids`, `surface?`, `elevation?`) e `delete_selection` (`ids`): movem, clonam com novos `studioId`s, espelham (`flipX` + paredes/luzes), alteram deck/elevação ou removem pais e filhos derivados atomicamente.
  - `override_owned` (`id`, `wall?: {move?, sight?}`, `light?: {slot?, enabled?, radius?, color?, height?, offset?, flicker?, halo?, haloRadius?, optics?}`, `feature?`, `invertFeature?`), `reset_owned` (`id`) e `detach_light` (`id`, `slot?` | `lightId?`): aplicam deltas por instância, restauram `studio.tileDefaults` ou promovem uma luz acoplada para luz livre.
  - `feature_crud` (`action`: `"create"` | `"rename"` | `"toggle"` | `"delete"`, `id`, opcionais `to`, `active`, `label`, `gmOnly`): gerencia `features` mantendo referências e toggles consistentes.
- **Coleções de baixo nível:** `add`, `update`, `delete`, `duplicate`, `rename`, `reorder` em `collection` (`tiles`, `features`, `layers`, `placements`, `walls`, `doors`, `lights`, `links`, `cellOverrides`, `switches`, `surfaces`, ou exclusão de anexo não referenciado em `assets`).

---

## Ferramentas de spritesheet (8 ferramentas)

| Ferramenta | Argumentos e efeito |
|---|---|
| `sheet_open` | `path` ou `id` da biblioteca, `discardDirty?` — abre um PNG 8-bit (PNGs brutos abrem com proposta automática não confirmada). |
| `sheet_detect` | `threshold?`, `candidateCount?` — retorna até três candidatos de grade ranqueados com confiança sem modificar o documento. |
| `sheet_inspect` | `section?` (`summary`, `metadata`, `grid`, `bounds`, `animations`, `history`), `row?`, `column?`, `offset?`, `limit?`, `tileWidth?`, `footprint?` — inspeciona layout, `scaleFactor`, `opaqueHeight`, limites e variação de linha de base. |
| `sheet_edit` | `patch?`, `remove?`, `offset?`, `scale?`, `heightTiles?`, `autoFeet?`, `centerFeet?`, `resetScaleToFile?`, `resetToFile?`, `row?`, `column?`, `candidate?`, `ifRevision?` — aplica metadados; confirme PNG bruto com `candidate: 0` ou `patch.frame`. `resetToFile: true` restaura os metadados originais do arquivo. |
| `sheet_validate` | `tileWidth?`, `footprint?` — verifica limites de quadros, âncora e empacotamento `sheetfit`. |
| `sheet_preview` | `view?`, `advanceSeconds?` — seleciona animação, condição (`normal`, `prone`, `unconscious`, `stunned`, `splat` ou customizada), direção ou avança o relógio de reprodução. |
| `sheet_capture` | `view?`, `out?`, `inline?`, `overwrite?` — renderiza uma pose, prévia de bloodsplat ou tira de contato das direções. |
| `sheet_export` | `out`, `overwrite?`, `registerAs?` — grava o chunk `tEXt` `isomap` sem recodificar pixels (e opcionalmente registra o PNG salvo na biblioteca de tokens do sandbox). |

## Ferramentas de sessão (2 ferramentas) e limites de captura

| Ferramenta | Argumentos e efeito |
|---|---|
| `history` | `target` (`map`, `sandbox` ou `sheet`), `op` (`undo` ou `redo`), `count?` (padrão `1`). |
| `session` | `mode?` (`editor` ou `tuner`), `reset?` (`map`, `sandbox`, `sheet` ou `all`), `discardDirty?` — inspeciona o estado ou reinicia um documento. |

Capturas usam `1280 × 800` por padrão (`64`–`4096` px por lado, máximo `8.388.608` pixels totais; acima de `2.097.152` pixels, informe `out` com `inline: false`).

```jsonl
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"map_open","arguments":{"path":"ruinas.zip"}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"sheet_open","arguments":{"path":"batedor.png"}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"sheet_edit","arguments":{"offset":[0,3]}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"sheet_export","arguments":{"out":"ajustado.png","registerAs":"batedor"}}}
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"token_edit","arguments":{"ops":[{"op":"add","id":"guia","value":{"x":3,"y":3,"sheet":"batedor","sight":{"range":6,"angle":90}}}]}}}
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"map_capture","arguments":{"view":{"mode":"sight","viewer":"guia","width":2048,"height":1536,"overlays":["sight"]},"out":"visao.png","inline":false}}}
```

Veja também as referências completas de [Mapas](/pt-br/docs/maps/), [Tilesets](/pt-br/docs/tilesets/), [Spritesheets](/pt-br/docs/spritesheets/) e [Editores e CLI](/pt-br/docs/studio/).
