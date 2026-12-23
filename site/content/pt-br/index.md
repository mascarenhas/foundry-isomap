---
{"title":"Mapas Isométricos para Foundry VTT","description":"Renderização isométrica WebGL2 e editores de Mapas e Tokens embutidos no Foundry VTT V14 sobre contêineres WebP RFC 9649, além de aplicativos locais no navegador/Linux, CLI isomap-convert e servidor MCP com 24 ferramentas."}
---

## Crie, ajuste e jogue sem sair da grade

**Isometric Maps** (`v0.7.0`) renderiza cenas do Foundry VTT **V14** a partir de pacotes **`.isomap.webp`** autossuficientes (com total compatibilidade de leitura e importação para pacotes `.zip` e folhas `.png` legados) usando um motor WebAssembly e WebGL2 escrito em [Titan](https://titan-lang.dev). O Foundry permanece como a fonte única de verdade para atores, tokens, visão, iluminação, condições, encontros de combate, unidades de grade, regras diagonais e névoa explorada.

Dois aplicativos independentes escritos integralmente em `titan-cui` — o **[Editor de Mapas](/pt-br/editor/)** e o **[Editor de Tokens](/pt-br/tokens/)** — rodam **embutidos diretamente no Foundry VTT V14**, de forma independente no navegador (em **Português do Brasil** e **[English](/)**) ou nativamente no Linux (`isomap-editor`, `isomap-token-editor` e `isomap-convert`). Ambos salvam exclusivamente em contêineres **WebP RFC 9649** (~70–79% menores que PNG/ZIP com canal alpha sem perda, envio nativo pelo `FilePicker` do Foundry e zero recodificação de pixels em edições de metadados ou mapa via emenda de chunks RIFF). Nos aplicativos independentes no navegador, nenhum arquivo sai do seu dispositivo.

### Abra ao vivo no navegador

| Amostra | O que demonstra | Abrir no Navegador |
|---|---|---|
| **Masmorra Sci-Fi (v2)** | Mapa HiDPI `.isomap.webp` `76 × 54` (~1,0 MB, 79% menor que o ZIP PNG) com tilesets autodescritivos `sheets/terrain.webp` e `sheets/props.webp` embutidos, passarelas elevadas sobre lago alagado, 29 luzes, 13 interruptores do Mestre no mapa, 10 features alternáveis e 12 portas dupla-face (3 dutos secretos) | [Abrir no Editor de Mapas](/pt-br/editor/?sample=scifi) |
| **Biblioteca Arcana (v2)** | Masmorra isométrica `.isomap.webp` `24 × 24` feita com arte CC0 do Kenney, tileset autodescritivo `sheets/kenney.webp` embutido, portas pareadas e penumbras quentes de velas | [Abrir no Editor de Mapas](/pt-br/editor/?sample=library) |
| **Aventureiro Kenney** | Spritesheet CC0 `.webp` de 8 direções (metadados `ISOS`) com ciclos `idle` e `run` ancorados para tiles `128 × 64` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=kenney) |
| **Duster (8 direções)** | Spritesheet HiDPI `.webp` `4224 × 1792` em 8 direções com animações `idle`, `run`, `jump`, `prone` e `unconscious` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=duster) |

---

## Principais recursos

### Renderização isométrica em tempo real no Foundry V14

- **Iluminação linear dinâmica e sombras suaves:** luzes de mapa e de token projetam penumbras amostradas em disco em espaço linear, com atualização incremental de portas, cones direcionais `optics`, cintilação de chamas e perfis de **Qualidade Gráfica** por cliente (`Low`, `Medium`, `High`).
- **Mapas empilhados com múltiplas elevações (v2):** crie até quatro superfícies por Nível (`base` mais três decks `passUnder` onde tokens passam por baixo), ligações verticais de escada e guincho, água (`~`), abismos (`_`), muretas baixas (`"walk"`), camadas aditivas de energia, portas secretas e interruptores do Mestre no mapa (`Alt+Clique`).
- **Recorte de paredes e silhuetas exatas:** paredes altas e pilares próximos aos tokens selecionados esmaecem suavemente com a distância. Tokens atrás de geometria opaca continuam visíveis como silhuetas de estêncil exatas na cor da sua disposição.
- **Controles táteis de mesa:** rotas A* de pegada completa respeitam todas as sete regras diagonais do Foundry V14. Pressione `Escape` para cancelar uma caminhada em andamento, segure `X` para apontar ou marcar um anel compartilhado, use o Token HUD simplificado no botão direito e o Combat Tracker, ou posicione gabaritos de magia recortados pela névoa.
- **Cache persistente de atlas em OPFS:** spritesheets decodificadas, atlas de mapas empacotados e bloodsplats procedurais ficam em cache no Origin Private File System do navegador e revalidam automaticamente quando os bytes originais mudam.

### Editores embutidos no Foundry, apps independentes, CLI e automação MCP

- **Embutidos no Foundry VTT V14 (`v0.6.0+`):** abra o diálogo compacto do **Editor de Tokens** ao lado de **Isometric Spritesheet** na configuração de Token/Prototype Token (`FILES_UPLOAD`), ou abra a sobreposição em tela cheia do **Editor de Mapas** (Mestre) pelos Controles de Cena ou pela configuração de Cena/Nível. Ao salvar, os arquivos WebP endereçados por conteúdo são enviados à pasta **Editor asset folder** (`foundry-isomap.assetFolder`), tokens fora dos novos limites são ajustados, flags `surface` de faixas removidas são limpas e o palco ao vivo é restaurado sem vazamentos — com `0 B` baixados durante o jogo normal.
- **Editor de Mapas (`/pt-br/editor/` e `isomap-editor`):** espaço não-modal para desktop e tablets paisagem (`>= 9"`) com quatro ferramentas (`Selecionar`, `Pintar`, `Preencher`, `Retângulo`), barra de destino, abas **Tiles** e **Decks e Camadas**, barra lateral direita sempre acessível (**Resumo do Mapa** + redimensionamento, pilha **Nesta célula**, edição em lote por seleção em retângulo isométrico), tilesets `.webp` autodescritivos (`ISOT` v2, incluindo seletor de múltiplas folhas na exportação), sobreposições com grade **Plano** / **Seguir o piso** e **Testar Visão** em um clique.
- **Editor de Tokens (`/pt-br/tokens/` e `isomap-token-editor`):** interface responsiva para desktop (`>= 860 pt`) e celular (`< 860 pt`) com botões de ícone para Animação e Condição (incluindo prévia procedural `Derrotado · Splat`), escala absoluta `1.00×` ao vivo com **Restaurar do arquivo**, alça âmbar explícita dos pés (`>= 44 × 44 pt`), assistente em 3 passos para folhas brutas e exportação WebP `ISOS` sem recodificar pixels.
- **Sem download de trace no carregamento:** os dois aplicativos carregam imagens WebAssembly isoladas (`map-editor.wasm.bin` e `token-editor.wasm.bin`) e baixam `0 B` de `.wasm.trace.bin` no carregamento inicial (`?debug=trace` sob demanda).
- **Conversor em lote por CLI e servidor MCP (24 ferramentas):** converta pacotes `.zip` e folhas/tilesets `.png` legados em lote com `isomap-convert --verify` (preservando a versão do esquema do mapa e normalizando tilesets para `ISOT` v2). Atualize mapas v1 antigos para `.isomap.webp` v2 com `isomap-editor --upgrade-v1`. Automatize fluxos headless via `isomap-editor --mcp --root ./projeto` (**24 ferramentas**, incluindo `tileset_export`).

---

## Por onde começar

- **Vai jogar no Foundry V14?** Siga o guia de [Instalação e Início Rápido](/pt-br/install/) e mantenha o [Guia de Uso](/pt-br/guide/) à mão na sessão.
- **Vai criar mapas ou tokens?** Abra direto o [Editor de Mapas](/pt-br/editor/) ou o [Editor de Tokens](/pt-br/tokens/), baixe as [Amostras CC0](/pt-br/samples/) e consulte os guias de [Mapas](/pt-br/docs/maps/), [Tilesets](/pt-br/docs/tilesets/), [Spritesheets](/pt-br/docs/spritesheets/) e [Ajuste de Tokens](/pt-br/docs/tuning/).
- **Quer automatizar por CLI ou agentes de IA?** Veja [Editores e CLI](/pt-br/docs/studio/) e a [Referência do Servidor MCP](/pt-br/docs/mcp/).
- **Prefere ver capturas reais primeiro?** Explore a [Galeria Visual](/pt-br/gallery/).
