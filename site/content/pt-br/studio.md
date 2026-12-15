---
{"title":"Editores e CLI","description":"Guia e referência dos dois aplicativos puros em titan-cui — Editor de Mapas e Editor de Tokens — no navegador e no Linux nativo, além da migração v1 por CLI e garantias de privacidade."}
---

## Dois aplicativos dedicados sobre o mesmo núcleo Titan

O **Isometric Maps** oferece dois aplicativos independentes escritos integralmente em `titan-cui`, compartilhando o mesmo motor validado de renderização WebGL2, iluminação linear e codecs usado no Foundry VTT — sem exigir servidor Foundry, mundo ou login:

1. **[Editor de Mapas](/pt-br/editor/) (`isomap-editor` no Linux):** espaço de trabalho para desktop e tablets em paisagem (`>= 9"`, `>= 768 × 500`) voltado a pacotes `version: 2` e tilesets PNG autodescritivos (`isomap.tileset` v2).
2. **[Editor de Tokens](/pt-br/tokens/) (`isomap-token-editor` no Linux):** espaço responsivo para desktop (`>= 860 pt`) e compacto/mobile (`< 860 pt`, alternando ao vivo ao redimensionar a janela) voltado a animações, condições do Foundry, bloodsplats procedurais, escala `1.00×` e ancoragem dos pés em PNGs sem recodificar pixels.

Ambos os aplicativos são bilíngues (**Inglês `en`** e **Português do Brasil `pt-BR`**) a partir de um único catálogo gerado (`studio/i18n/catalog.json`). Os dois arquivos levados ao Foundry são o **ZIP do mapa (`version: 2`)** e o **PNG do token**; tokens de teste, câmera e prévias nunca são gravados dentro do mapa.

---

## Como abrir (Navegador e Linux Nativo)

### Navegador (sem instalação e sem envios ao servidor)

Abra o [Editor de Mapas](/pt-br/editor/) ou o [Editor de Tokens](/pt-br/tokens/) (URLs antigas `/tuner/` redirecionam `301` para `/tokens/` e `/pt-br/tuner/` para `/pt-br/tokens/`) em um navegador baseado em Chromium com WebGL2 e WebAssembly JSPI.

- **Privacidade local-first:** arquivos escolhidos ou arrastados permanecem estritamente na aba do navegador (`worker-src 'none'`, zero uploads). Cada aplicativo carrega apenas seu próprio pacote WebAssembly isolado (`map-editor.wasm.bin` ou `token-editor.wasm.bin`).
- **Sem download de trace no carregamento:** arquivos `.wasm.trace.bin` não são baixados no carregamento inicial (`0 B` transferidos). Adicione `?debug=trace` à URL apenas ao diagnosticar um erro.
- **Troca de idioma ao vivo:** alternar `EN | PT-BR` dentro de qualquer editor atualiza toda a interface sem recarregar nem perder edições, sincronizando a rota via `history.replaceState` (`/editor/` ↔ `/pt-br/editor/`, `/tokens/` ↔ `/pt-br/tokens/`) e salvando em `localStorage("isomap.lang")`.
- **Fallback de download:** se o navegador bloquear o download automático, clique em **Download pronto** (*Save ready*).

### Executáveis nativos Linux e CLI

Instale ambos os binários com `make studio-install` (em `$(PREFIX)/bin/`):

```sh
# Editor de Mapas (GUI desktop, servidor MCP headless e conversor v1->v2)
isomap-editor                                                 # Abre o Editor de Mapas
isomap-editor [--lang en|pt-BR] masmorra.zip                  # Abre um pacote v2 diretamente
isomap-editor masmorra.zip --token batedor.png                # Abre mapa v2 + token de teste
isomap-editor --upgrade-v1 [--rename antigo=novo] in.zip out.zip  # Converte mapa v1 para v2
isomap-editor --mcp --root ./projeto                          # Inicia servidor MCP (alias: mcp)

# Editor de Tokens (GUI responsiva desktop <-> compacto/mobile)
isomap-token-editor                                           # Abre o Editor de Tokens
isomap-token-editor [--lang en|pt-BR] batedor.png             # Abre um PNG bruto ou configurado
```

- **Precedência de idioma no nativo:** `--lang <en|pt-BR>` > preferência salva em `~/.config/foundry-isomap/prefs.json` > `LC_ALL` > `LC_MESSAGES` > `LANG` > `"en"`.
- **Conversão de mapas v1 legados e remoção de `--tuner`:** mapas `version: 1` continuam rodando no Foundry VTT, mas o Editor de Mapas trabalha exclusivamente em `version: 2`. Converta qualquer mapa v1 pela linha de comando com `isomap-editor --upgrade-v1 <entrada.zip> <saida.zip> [--rename antigo=novo ...]` (ou `tools/upgrade_v1_map.titan`). Passar a antiga flag `--tuner` em `isomap-editor` retorna erro indicando o binário `isomap-token-editor`.
- **Backend gráfico:** janelas nativas usam OpenGL; capturas headless do MCP e o fallback por software usam Mesa surfaceless EGL com OpenGL ES 3 (incluindo `llvmpipe`).
- **Regras de caminho:** escolha sempre arquivos regulares (nunca links simbólicos) sem ponto inicial, `:` ou `\`. Caminhos digitados para salvar precisam ser arquivos novos; use o seletor do sistema para confirmar sobrescrita.

---

## Fluxo do Editor de Mapas

### Fontes de importação

| Origem | Como abrir | Observações |
|---|---|---|
| Pacote `.zip` v2 | **Arquivo → Abrir Mapa (.zip)…** ou arraste para o canvas. Teste a [Masmorra Sci-Fi](/pt-br/editor/?sample=scifi) ou a [Biblioteca Arcana](/pt-br/editor/?sample=library). | Executa reconciliação determinística sem sujar o documento: limpa `studioId`s obsoletos, adota paredes livres coincidentes (`<= 1e-4` célula na mesma superfície e condição de feature) em `studio.owned` e preenche `studio.tileDefaults` na precedência `map.json` `studio.tileDefaults` > chunk PNG `tEXt` `isomap.tileset` embutido > inferência heurística. As duas amostras (`scifi-dungeon.zip` via `make scifi-studio` e `arcane-library.zip`) já trazem folhas `isomap.tileset` v2 autodescritivas. |
| PNG de tileset autodescritivo (`isomap.tileset` v2) | Arraste o PNG ou clique em **Importar Tileset / Tiles Soltos…** | Preenche a paleta semântica (`Todos`, `Pisos`, `Paredes`, `Portas`, `Objetos`) sem diálogos extras, gravando padrões em `studio.tileDefaults` (tiles luminosos aparecem em `Objetos` com distintivos de luz). Manifestos v1 são convertidos automaticamente na leitura. |
| PNGs soltos (+ JSON opcional) | Arraste ou selecione vários PNGs (ou uma pasta no desktop) | Empacota em folhas v2 compartilhadas com folga transparente de 2 px. Exporte uma folha única em **Exportar Tileset PNG Reutilizável** para embutir `isomap.tileset` v2 sem perda. |
| PNG compartilhado sem `tEXt` | Arraste no fluxo de importação | Abre o corte assistido por grade (`frame`, `margin`, `gap`, pulando células vazias) para classificar e salvar como tileset v2. |
| PNGs de token para teste | Arraste no modo **Testar Visão** | Posiciona tokens de sandbox (`1×1`–`3×3`) para validar rotas A*, portas, interruptores, recorte de paredes e linhas de visão sem gravar no `.zip`. |

Lotes aceitam até `256` arquivos, `64 MiB` por arquivo e `128 MiB` no total.

### Navegação não-modal, barra de destino e 4 ferramentas universais

O Editor de Mapas usa uma barra superior única de `48 pt`, uma **barra de destino** de `34 pt` logo acima do canvas, um painel esquerdo de `268 pt` com abas (**Tiles** | **Decks e Camadas**) e uma barra lateral direita sempre acessível de `280 pt` (aberta por padrão em telas largas e alternável pela barra de status). Câmera e apagar nunca são modos separados:

1. **`Selecionar` (`V` / `S` / `I`):** clique seleciona a entidade, piso ou objeto livre sob o cursor (cliques repetidos alternam itens empilhados na célula); arraste na grade para fazer uma **seleção em retângulo isométrico** no Deck Ativo (capturando tanto objetos quanto células de piso); `Shift+Clique` / `Shift+Arraste` adiciona ou alterna itens (seleções de piso ficam em um único deck); arrastar objetos selecionados move tudo junto com paredes, luzes e pares ON/OFF vinculados; **`Delete` / `Backspace`** remove seleção, tiles de piso e filhos derivados em um único passo desfazível.
2. **`Pintar` (`B`):** pinta no Deck Ativo com prévia ao vivo do ponto de pouso, gerando automaticamente paredes, janelas, cortinas, portas, luzes acopladas ou objetos Liga/Desliga e substituindo paredes coincidentes na mesma aresta sem duplicatas.
3. **`Preencher` (`G`):** preenche regiões contíguas de células equivalentes no Deck Ativo (com diálogo de confirmação se o traço adicionar mais de `8` luzes).
4. **`Retângulo` (`R`):** arrasta um retângulo isométrico no Deck Ativo (com a mesma proteção de `> 8` luzes).

- **Barra de destino (modo de edição):** acima do canvas, controla exatamente onde novos tiles entram:
  - Seletor de **Deck** (`1` / `2` alternam decks) escolhe o Deck Ativo (**Base** ou qualquer deck suspenso).
  - **Visualização** alterna entre **Todos os níveis** e **Focar deck** (`A`). Em **Focar deck**, você só seleciona e pinta no deck focado.
  - **Decks inferiores** (exibido ao focar um deck suspenso) escolhe **Mostrar** (padrão), **Esmaecer** ou **Ocultar** em um clique.
  - **Camada** mostra **`Auto · <camada>`** (a camada resolvida para o tile ativo e a célula sob o cursor) ou permite fixar uma camada compatível do Deck Ativo.
  - **Elev.** define a elevação de pintura em células vazias (`Shift+1` / `Shift+2` ajustam em passos de `studio.elevationStep`, padrão `0.25`; **`0`** volta ao padrão do deck).
  - **Aderir ao piso** (ativo por padrão) faz novos tiles sobre um piso existente herdarem a elevação desse piso em vez da elevação de pintura.
- **Câmera e atalhos em qualquer ferramenta:** arraste com **botão direito (`>= 5 px`)** ou **botão do meio** (`Space + arraste`) move a câmera; **clique direito (`< 5 px`)** cancela o pincel ou abre o menu contextual em `Selecionar`; roda do mouse ou **`+` (`=`) / `-`** aplicam zoom; **`F`** enquadra o mapa; **`C`** alterna o **Recorte de Paredes**; **`Alt+Clique`** aciona portas e interruptores (em **Testar Visão** e na edição) ou funciona como conta-gotas na edição (capturando tile, Deck Ativo e elevação de pintura); **`[` / `]`** alternam orientações da paleta e **`X`** espelha itens selecionados horizontalmente (`flipX`).

### Paleta semântica, Decks e Camadas, sobreposições e barra lateral direita

- **Painel esquerdo — aba `Tiles` (paleta `2×3`):** **Todos**, **Pisos**, **Paredes**, **Portas**, **Objetos** e **Especiais** (*Parede Invisível*, *Bloqueio de Visão*, *Mureta Baixa*, *Zona de Água*, *Abismo / Vazio*, *Escada / Ligação de Deck*, *Interruptor do Mestre*, *Fonte de Luz Livre*). Tiles emissores de luz (incluindo tilesets com `category: "light"`) ficam agrupados em **Objetos** com distintivos de luz, enquanto a **Fonte de Luz Livre** fica em **Especiais**. Um indicador de pouso ao vivo (`{tipo} → {camada} · z {z}`) confirma onde o tile ativo será inserido.
- **Painel esquerdo — aba `Decks e Camadas` (`L`):** substitui o antigo diálogo modal por uma lista virtualizada agrupada por deck (**Base** mais até **3** decks suspensos via **`+ Deck`**; `"Topo"` foi removido dos decks e substituído pela alternância **Todos os níveis** / **Focar deck**). Cada cabeçalho de deck seleciona o Deck Ativo, mostra elevação padrão e contagens, alterna a visibilidade do deck e abre controles em linha para renomear, ajustar elevação padrão, **Subir deck** / **Descer deck** ou **Excluir deck** (com confirmação desfazível). Cada camada mostra o nome completo sem corte, botão de visibilidade, selo **`destino`** ativo, tipo (**Piso**, **Decalque**, **Efeitos**, **Objetos**), elevação (`z`, `tiles variam` ou `tiles definem z`), condição de feature e contagem de objetos em outros decks, além de edição em linha (renomear, elevação, condição de feature, **Subir** / **Descer**, **Fixar como destino** / **Usar destino automático** e **Excluir camada**). Adicione **`+ Piso`**, **`+ Decalque`** ou **`+ Objetos`** direto em qualquer deck, abra **Features…** para CRUD completo ou execute **Normalizar ordem de desenho da camada**.
- **Sobreposições e grade Plano / Seguir o piso:** clique em **Sobreposições** na barra superior para alternar **Grade**, **Paredes e Barreiras**, **Portas**, **Luzes**, **Ligações e Interruptores** e **Tinta de Terreno**, além da legenda de 6 linhas acessível a daltonismo (Parede Sólida, Janela/Grade, Mureta Baixa, Cortina/Folhagem, Parede Invisível e Bloqueio de Visão) e anéis sólidos vs. tracejados para luzes acopladas vs. livres. Na linha **Grade**, alterne entre **Plano** (plano horizontal na elevação de pintura) e **Seguir o piso** (contornos por célula acompanhando a altura de cada piso).
- **Barra lateral direita — `Resumo do Mapa` (sem seleção):** sempre visível em telas largas (ou pelo botão `<` / `>` na barra de status). Permite editar o **Título** do mapa, alterar o **Tamanho** (`Colunas × Linhas`, `1..200`) com **Aplicar** (reduzir o mapa mostra contagem exata de tiles, paredes, portas, luzes, outros objetos e células caminháveis afetados antes de **Reduzir e remover**, desfazível com `Ctrl+Z`), consultar contagens e **Problemas** (incluindo o reparo desfazível **Normalizar ordem de desenho da camada** para `painter_order`) e disparar **Ações rápidas** (**Testar Visão**, **Decks e Camadas**, **Enquadrar mapa (F)**, **Exportar ZIP**).
- **Barra lateral direita — Inspetor individual e pilha `Nesta célula`:** exibe o cartão de identidade do item (camada, deck, célula, origem da elevação — *própria*, *da camada* ou *segue o piso* — com **Voltar à camada** e **Mover para camada**), controles do tipo selecionado (terreno *Caminhável*, *Bloqueado*, *Água*, *Abismo / Vazio*, *Vazio*; `move`/`sight` em paredes e objetos; **Luz Acoplada** com *Emitir luz*, raio/cor/cintilação/`optics`, *Restaurar padrão do tileset*, *Desacoplar luz*; estado inicial de porta, *Recortar perto de tokens* e *Testar Porta*; ou controles Liga/Desliga) e a pilha **`Nesta célula`**. **`Nesta célula`** mostra a **Altura caminhável** com botões `−`/`+` para subir ou descer tudo na célula junto, lista de cima para baixo cada tile e objeto empilhado em `(x, y)` (incluindo pisos sobrepostos, decalques de escada, pisos encobertos, paredes e objetos) com seleção ou exclusão direta, e botões **`Ir`** para saltar para outros decks na mesma célula.
- **Barra lateral direita — Edição em lote (seleção múltipla):** selecionar vários itens ou arrastar um retângulo isométrico abre controles em lote: filtros removíveis por categoria (`células`, `paredes`, `objetos de cena`, `portas`, `luzes`, `outros itens`), **Terreno** em lote para as células selecionadas, **Elevação** em lote por passos (`−2×passo`, `−passo`, `+passo`, `+2×passo`) ou valor exato em **Definir** para células e objetos, **Mover objetos para o deck** (*Pisos permanecem no deck atual*), **Espelhar X** / **Duplicar** para objetos e **Excluir N itens selecionados**.
- **Modo `Testar Visão` em um clique:** clique em **Testar Visão** na barra superior (ou no Resumo do Mapa) para posicionar automaticamente um token observador na célula caminhável mais próxima e entrar direto na prévia ao vivo de visão e iluminação — sem precisar importar um token antes. (Se o mapa ainda não tiver piso caminhável, um aviso orienta a pintar um primeiro.) A barra de destino muda para **Superfície visível** (impedindo ocultar o deck do observador), e a barra lateral oferece **Adicionar Token PNG…**, **Token observador**, **Deck do token**, **Luz Global**, **Escuridão**, **Recorte de Paredes**, **Aplicar como Estado Inicial** e **Reiniciar Sandbox**. Sair de **Testar Visão** restaura a visualização de edição anterior (**Todos os níveis** / **Focar deck** e **Decks inferiores**).

### Atalhos do Editor de Mapas

| Ação | Atalho |
|---|---|
| Selecionar, Pintar, Preencher, Retângulo | `V` (ou `S`, `I`), `B`, `G`, `R` |
| Alternar aba Decks e Camadas | `L` |
| Deck Ativo anterior / próximo | `1` / `2` |
| Alternar Todos os níveis / Focar deck | `A` |
| Baixar / Subir elevação de pintura (`studio.elevationStep`) | `Shift+1` / `Shift+2` |
| Voltar elevação de pintura ao padrão do deck | `0` |
| Alternar orientação do tile / Espelhar X | `[` / `]`, `X` |
| Alternar Recorte de Paredes | `C` |
| Acionar porta ou interruptor / Conta-gotas (edição) | `Alt` + clique |
| Excluir itens selecionados, tiles de piso e filhos derivados | `Delete` ou `Backspace` |
| Duplicar seleção | `Ctrl+D` |
| Desfazer, Refazer | `Ctrl+Z`, `Ctrl+Shift+Z` ou `Ctrl+Y` |
| Enquadrar mapa, Zoom, Pan | `F`, `+` (`=`) / `-` ou roda do mouse, arraste direito/meio ou `Space` + arraste |
| Novo, Abrir, Exportar ZIP | `Ctrl+N`, `Ctrl+O`, `Ctrl+S` |
| Somente desktop: Abrir por caminho, Salvar em caminho, Sair | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancelar diálogo / traço, sair de Testar Visão, voltar a Selecionar ou limpar seleção | `Escape` |

---

## Fluxo e atalhos do Editor de Tokens

O [Editor de Tokens](/pt-br/tokens/) (e o nativo `isomap-token-editor`) alterna ao vivo entre layout **Desktop** (`>= 860 pt`) e **Compacto/Mobile** (`< 860 pt`, retrato ou paisagem) com:

- Botões de ícone para **Animação** e **Condição** + pílula localizada no palco (incluindo fallback procedural de `Teleporte` e `Derrotado · Splat` com `isomap.bloodsplat`);
- Bússola / faixa de **8 direções** + **Girar 360°**, pegada `1×1`/`2×2`/`3×3`, fantasma **Comparar** e régua `0.0`–`2.0×`;
- Slider ao vivo de **Escala** (`1.00×` absoluto = altura opaca igual à largura de 1 tile, presets `0.75×`/`1.00×`/`1.25×`/`1.50×`, **Restaurar do arquivo**);
- **Alça âmbar explícita dos pés (`>= 44 × 44 pt`)** com zona morta de `8 pt` (arrastes fora da alça nunca alteram `anchor` nem `revision`), além de **Detectar pés** e **Centralizar no tile**;
- Assistente de **3 passos** para PNGs brutos, acordeão **Avançado** recolhido no desktop (omitido `< 860 pt`) e exportação PNG sem perda (`tEXt` `isomap`).

| Ação (Editor de Tokens) | Atalho |
|---|---|
| Reproduzir / Pausar animação | `Space` |
| Girar direção anti-horário / horário | `Esquerda` / `Direita` ou `[` / `]` |
| Enquadrar palco / Aproximar / Afastar | `F`, `+` (`=`), `-` |
| Desfazer, Refazer | `Ctrl+Z`, `Ctrl+Shift+Z` ou `Ctrl+Y` |
| Abrir PNG, Exportar PNG | `Ctrl+O`, `Ctrl+S` |
| Somente desktop: Abrir por caminho, Salvar em caminho, Sair | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancelar arraste da alça dos pés | `Escape` |

Para os esquemas completos e o servidor headless para agentes, consulte [Mapas](/pt-br/docs/maps/), [Tilesets](/pt-br/docs/tilesets/), [Spritesheets](/pt-br/docs/spritesheets/) e [MCP](/pt-br/docs/mcp/).
