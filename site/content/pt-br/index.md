---
{"title":"Mapas Isométricos para Foundry VTT","description":"Renderização isométrica WebGL2 para Foundry VTT V14, além de dois aplicativos locais em WebAssembly — Editor de Mapas e Editor de Tokens — aplicativos nativos Linux e servidor MCP headless."}
---

## Crie, ajuste e jogue sem sair da grade

**Isometric Maps** renderiza cenas do Foundry VTT **V14** a partir de pacotes `.zip` autossuficientes usando um motor WebAssembly e WebGL2 escrito em [Titan](https://titan-lang.dev). O Foundry permanece como a fonte única de verdade para atores, tokens, visão, iluminação, condições, encontros de combate, unidades de grade, regras diagonais e névoa explorada.

Dois aplicativos independentes escritos integralmente em `titan-cui` — o **[Editor de Mapas](/pt-br/editor/)** e o **[Editor de Tokens](/pt-br/tokens/)** — rodam direto no navegador (em **Português do Brasil** e **[English](/)**) ou nativamente no Linux (`isomap-editor` e `isomap-token-editor`). Pinte masmorras v2 em múltiplos níveis a partir de tilesets PNG autodescritivos, alinhe spritesheets brutas sem recodificar pixels e teste linhas de visão, luzes, portas, interruptores e passarelas offline. Nenhum arquivo sai do seu dispositivo.

### Abra ao vivo no navegador

| Amostra | O que demonstra | Abrir no Navegador |
|---|---|---|
| **Masmorra Sci-Fi (v2)** | Mapa HiDPI `76 × 54` com tilesets autodescritivos `sheets/terrain.png` e `sheets/props.png` embutidos, passarelas elevadas sobre lago alagado, 29 luzes, 13 interruptores do Mestre no mapa, 10 features alternáveis e 12 portas dupla-face (3 dutos secretos) | [Abrir no Editor de Mapas](/pt-br/editor/?sample=scifi) |
| **Biblioteca Arcana (v2)** | Masmorra isométrica `24 × 24` feita com arte CC0 do Kenney, tileset autodescritivo `sheets/kenney.png` embutido, portas pareadas e penumbras quentes de velas | [Abrir no Editor de Mapas](/pt-br/editor/?sample=library) |
| **Aventureiro Kenney** | Spritesheet CC0 de 8 direções com ciclos `idle` e `run` ancorados para tiles `128 × 64` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=kenney) |
| **Duster (8 direções)** | Spritesheet HiDPI `4224 × 1792` em 8 direções com animações `idle`, `run`, `jump`, `prone` e `unconscious` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=duster) |

---

## Principais recursos

### Renderização isométrica em tempo real no Foundry V14

- **Iluminação linear dinâmica e sombras suaves:** luzes de mapa e de token projetam penumbras amostradas em disco em espaço linear, com atualização incremental de portas, cones direcionais `optics`, cintilação de chamas e perfis de **Qualidade Gráfica** por cliente (`Low`, `Medium`, `High`).
- **Mapas empilhados com múltiplas elevações (v2):** crie até quatro superfícies por Nível (`base` mais três decks `passUnder` onde tokens passam por baixo), ligações verticais de escada e guincho, água (`~`), abismos (`_`), muretas baixas (`"walk"`), camadas aditivas de energia, portas secretas e interruptores do Mestre no mapa (`Alt+Clique`).
- **Recorte de paredes e silhuetas exatas:** paredes altas e pilares próximos aos tokens selecionados esmaecem suavemente com a distância. Tokens atrás de geometria opaca continuam visíveis como silhuetas de estêncil exatas na cor da sua disposição.
- **Controles táteis de mesa:** rotas A* de pegada completa respeitam todas as sete regras diagonais do Foundry V14. Pressione `Escape` para cancelar uma caminhada em andamento, segure `X` para apontar ou marcar um anel compartilhado, use o Token HUD simplificado no botão direito e o Combat Tracker, ou posicione gabaritos de magia recortados pela névoa.
- **Cache persistente de atlas em OPFS:** spritesheets decodificadas, atlas de mapas empacotados e bloodsplats procedurais ficam em cache no Origin Private File System do navegador e revalidam automaticamente quando os bytes originais mudam.

### Dois editores dedicados e automação MCP headless

- **Editor de Mapas (`/pt-br/editor/` e `isomap-editor`):** espaço não-modal para desktop e tablets paisagem (`>= 9"`) com quatro ferramentas (`Selecionar`, `Pintar`, `Preencher`, `Retângulo`), barra de destino (Deck Ativo, **Todos os níveis** / **Focar deck**, **Decks inferiores**, camada automática/fixa, elevação de pintura, **Aderir ao piso**), abas **Tiles** e **Decks e Camadas**, barra lateral direita sempre acessível (**Resumo do Mapa** + redimensionamento, pilha **Nesta célula**, edição em lote por seleção em retângulo isométrico), tilesets PNG autodescritivos (`isomap.tileset` v2), sobreposições com grade **Plano** / **Seguir o piso** e **Testar Visão** em um clique.
- **Editor de Tokens (`/pt-br/tokens/` e `isomap-token-editor`):** interface responsiva para desktop (`>= 860 pt`) e celular (`< 860 pt`) com botões de ícone para Animação e Condição (incluindo prévia procedural `Derrotado · Splat`), escala absoluta `1.00×` ao vivo com **Restaurar do arquivo**, alça âmbar explícita dos pés (`>= 44 × 44 pt`), assistente em 3 passos para PNGs brutos e exportação PNG sem perda (`tEXt`).
- **Sem download de trace no carregamento:** os dois aplicativos carregam imagens WebAssembly isoladas (`map-editor.wasm.bin` e `token-editor.wasm.bin`) e baixam `0 B` de `.wasm.trace.bin` no carregamento inicial (`?debug=trace` sob demanda).
- **MCP headless e migração v1 por CLI:** `isomap-editor --mcp --root ./projeto` expõe todas as 23 ferramentas de mapa, sandbox, spritesheet e captura EGL via stdio JSON-RPC 2.0. Converta pacotes v1 antigos com `isomap-editor --upgrade-v1` (ou `tools/upgrade_v1_map.titan`).

---

## Por onde começar

- **Vai jogar no Foundry V14?** Siga o guia de [Instalação e Início Rápido](/pt-br/install/) e mantenha o [Guia de Uso](/pt-br/guide/) à mão na sessão.
- **Vai criar mapas ou tokens?** Abra direto o [Editor de Mapas](/pt-br/editor/) ou o [Editor de Tokens](/pt-br/tokens/), baixe as [Amostras CC0](/pt-br/samples/) e consulte os guias de [Mapas](/pt-br/docs/maps/), [Tilesets](/pt-br/docs/tilesets/), [Spritesheets](/pt-br/docs/spritesheets/) e [Ajuste de Tokens](/pt-br/docs/tuning/).
- **Quer automatizar por CLI ou agentes de IA?** Veja [Editores e CLI](/pt-br/docs/studio/) e a [Referência do Servidor MCP](/pt-br/docs/mcp/).
- **Prefere ver capturas reais primeiro?** Explore a [Galeria Visual](/pt-br/gallery/).
