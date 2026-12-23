---
{"title":"Editores e CLI","description":"Guia e referência dos editores embutidos no Foundry VTT V14, aplicativos independentes no navegador e Linux (Editor de Mapas e Editor de Tokens), gravação exclusiva em WebP sem recodificação e conversor CLI isomap-convert."}
---

## Dois editores sobre o mesmo núcleo Titan

O **Isometric Maps** oferece dois aplicativos independentes escritos integralmente em `titan-cui`, compartilhando o mesmo motor validado de renderização WebGL2, iluminação linear e codecs usado no Foundry VTT — rodando **embutidos no Foundry VTT V14 (`0.6.0+`)**, **no navegador** sem servidor Foundry ou **nativamente no Linux** junto ao conversor em lote `isomap-convert`:

1. **[Editor de Mapas](/pt-br/editor/) (`isomap-editor` / sobreposição embutida em tela cheia):** espaço para desktop e tablets em paisagem (`>= 9"`, `>= 768 × 500`) voltado a pacotes `version: 2` `.isomap.webp` e tilesets `.webp` autodescritivos (`ISOT` v2).
2. **[Editor de Tokens](/pt-br/tokens/) (`isomap-token-editor` / diálogo embutido no Token Config):** espaço responsivo para desktop (`>= 860 pt`) e compacto/mobile (`< 860 pt`, alternando ao vivo ao redimensionar) voltado a animações, condições do Foundry, bloodsplats procedurais, escala `1.00×` e ancoragem dos pés em folhas `.webp` (com importação de PNG 8-bit legado) sem recodificar pixels em edições de metadados.

Ambos os aplicativos são bilíngues (**Inglês `en`** e **Português do Brasil `pt-BR`**) a partir de um único catálogo gerado (`studio/i18n/catalog.json`) e **salvam exclusivamente em WebP** (`.isomap.webp` para mapas, `.webp` para tilesets e tokens): entradas `.zip`/`.png` legadas são codificadas uma única vez na importação (padrão q90 + alpha sem perda, ou `VP8L` opcional), enquanto edições seguintes emendam apenas o chunk RIFF `ISOM`/`ISOT`/`ISOS` sem recodificar pixels. Tokens de teste, câmera e prévias nunca são gravados dentro do mapa.

---

## Editores embutidos no Foundry VTT V14 (`v0.6.0+`)

Como o Foundry VTT V14 aceita envios `.webp` nativamente (e recusa `.zip`), o módulo **v0.6.0+** embarca ambos os editores em `module/wasm/studio/` com carregamento estritamente sob demanda (`0 B` transferidos durante o jogo normal):

### Pasta de ativos do mundo (`foundry-isomap.assetFolder`)

Configure **Configure Settings → Isometric Maps → Editor asset folder** (escopo de mundo, apenas Mestre; em branco usa `worlds/<world-id>/isomap`). O Mestre ativo cria automaticamente as subpastas `<pasta>/maps` e `<pasta>/tokens` no `ready` do mundo e ao alterar a configuração. Os salvamentos enviam arquivos WebP endereçados por hash (`<pasta>/maps/<slug>-<sha8>.isomap.webp` e `<pasta>/tokens/<slug>-<sha8>.webp`) via `FilePicker.upload`.

### Editor de Tokens embutido (Token e Prototype Token Configuration)

- **Como abrir:** qualquer usuário com permissão `FILES_UPLOAD` vê o botão **Edit spritesheet** ao lado de **Isometric Spritesheet** na aba **Appearance** da configuração de Token ou Prototype Token.
- **Diálogo compacto:** abre um diálogo `ApplicationV2` redimensionável (`460 × 780`, layout compacto) pré-carregado com o caminho atual do campo (`.webp` ou `.png` legado). O botão **Abrir Folha** local continua disponível para importar arquivos do disco.
- **Salvamento não destrutivo:** ao salvar, envia `<pasta>/tokens/<slug>-<sha8>.webp` e preenche o campo de entrada do formulário pai (disparando `change`) para preservar os demais campos ainda não enviados. Se o formulário pai tiver sido fechado, persiste a flag diretamente (`render: false`); se o campo mudou por fora enquanto o diálogo estava aberto, mantém o valor do usuário e notifica o caminho enviado. Fechar com alterações não salvas pede confirmação.

### Editor de Mapas embutido em tela cheia (apenas Mestre)

- **Como abrir:** Mestres com `FILES_UPLOAD` podem abrir o Editor de Mapas pela ferramenta **Edit map** no grupo de controles **Tokens** (editando o Nível atual) ou pelo botão **Edit map** / **Create map** ao lado de **Background Image** em **Scene Configuration** (alvo: `defaultLevel`) e **Level Configuration**. Níveis sem pacote abrem um mapa v2 em branco; pacotes v1 exibem aviso indicando `isomap-editor --upgrade-v1`.
- **Troca limpa de palco:** ao abrir, adquire um único `StageGate`, grava a névoa explorada, libera o bloqueio do cache OPFS, encerra a VM do palco ao vivo e monta uma sobreposição `100vw × 100vh` com isolamento de teclado.
- **Salvamento seguro e ajuste atômico de tokens:** envia `<pasta>/maps/<slug>-<sha8>.isomap.webp`, valida que Cena/Nível/origem não mudaram, executa pré-validação `modifyBatch` em *dry run*, aplica as atualizações de `Level` e `Token` (`render: false`, `animate: false` — ajustando tokens fora da nova grade com movimento `displace`, removendo `flags.foundry-isomap.surface` de faixas excluídas e mantendo flags de portas e features sobreviventes intactas), confere a gravação (com rollback compensatório em caso de veto), atualiza formulários abertos sem re-renderizar, encerra a VM e restaura o palco isométrico no novo mapa.
- **Exportar tileset e cancelar:** exportar um tileset `.webp` dentro do Editor embutido faz download local sem alterar o Nível, sem marcar o mapa como salvo e sem fechar a sobreposição. Fechar ou cancelar pede confirmação se houver alterações, encerra o contexto WebGL2 sem vazamentos e remonta o palco original.

---

## Como abrir editores independentes e CLI (Navegador e Linux Nativo)

### Navegador (sem instalação e sem envios ao servidor)

Abra o [Editor de Mapas](/pt-br/editor/) ou o [Editor de Tokens](/pt-br/tokens/) (URLs antigas `/tuner/` redirecionam `301` para `/tokens/` e `/pt-br/tuner/` para `/pt-br/tokens/`) em um navegador baseado em Chromium com WebGL2 e WebAssembly JSPI.

- **Privacidade local-first:** arquivos escolhidos ou arrastados permanecem estritamente na aba do navegador (`worker-src 'none'`, zero uploads). Cada aplicativo carrega apenas seu próprio pacote WebAssembly isolado (`map-editor.wasm.bin` ou `token-editor.wasm.bin`).
- **Sem download de trace no carregamento:** arquivos `.wasm.trace.bin` não são baixados no carregamento inicial (`0 B` transferidos). Adicione `?debug=trace` à URL apenas ao diagnosticar um erro.
- **Troca de idioma ao vivo:** alternar `EN | PT-BR` dentro de qualquer editor atualiza toda a interface sem recarregar nem perder edições, sincronizando a rota via `history.replaceState` (`/editor/` ↔ `/pt-br/editor/`, `/tokens/` ↔ `/pt-br/tokens/`) e salvando em `localStorage("isomap.lang")`.
- **Fallback de download:** se o navegador bloquear o download automático, clique em **Download pronto** (*Save ready*).

### Executáveis nativos Linux e CLI

Instale os três binários (`isomap-editor`, `isomap-token-editor` e `isomap-convert`) com `make studio-install PREFIX=~/.local/titan`:

```sh
# Editor de Mapas (GUI desktop, servidor MCP headless e atualizador v1->v2)
isomap-editor                                                        # Abre o Editor de Mapas
isomap-editor [--lang en|pt-BR] masmorra.isomap.webp                 # Abre um pacote v2 (ou .zip legado)
isomap-editor masmorra.isomap.webp --token batedor.webp              # Abre mapa v2 + token de teste
isomap-editor --upgrade-v1 [--rename antigo=novo] in.zip out.isomap.webp # Atualiza mapa v1 para v2 WebP
isomap-editor --mcp --root ./projeto                                 # Inicia servidor MCP (alias: mcp)

# Editor de Tokens (GUI responsiva desktop <-> compacto/mobile)
isomap-token-editor                                                  # Abre o Editor de Tokens
isomap-token-editor [--lang en|pt-BR] batedor.webp                   # Abre .webp ou .png legado

# Conversor em lote (preserva versão do esquema: .zip/.png -> WebP)
isomap-convert --verify --recursive ./legado -o ./saida-webp         # Converte árvore recursivamente
isomap-convert --verify --hash --json masmorra.zip                   # Arquivo único com hash e JSON
```

- **Precedência de idioma no nativo:** `--lang <en|pt-BR>` > preferência salva em `~/.config/foundry-isomap/prefs.json` > `LC_ALL` > `LC_MESSAGES` > `LANG` > `"en"`.
- **Atualizador v1→v2 (`--upgrade-v1`):** mapas `version: 1` continuam jogáveis no Foundry VTT (em `.zip` ou `.isomap.webp`), mas o Editor de Mapas trabalha exclusivamente em `version: 2`. Atualize qualquer mapa v1 com `isomap-editor --upgrade-v1 <entrada> <saida.isomap.webp> [--rename antigo=novo ...]` (ou `tools/upgrade_v1_map.titan`), que lista portas renomeadas e avisa sobre a separação de flags de porta v1/v2. Passar a antiga flag `--tuner` retorna erro indicando `isomap-token-editor`.
- **Backend gráfico:** janelas nativas usam OpenGL; capturas headless do MCP e o fallback por software usam Mesa surfaceless EGL com OpenGL ES 3 (incluindo `llvmpipe`).
- **Regras de caminho:** escolha arquivos regulares (nunca links simbólicos) sem ponto inicial, `:` ou `\`. Mapas salvos nativamente exigem o sufixo `.isomap.webp` (`.webp` simples é rejeitado para mapas); tilesets e tokens exigem `.webp` (rejeitando `.isomap.webp`). Caminhos digitados precisam ser arquivos novos; use o seletor do sistema para sobrescrever.

### Conversor em lote por CLI (`isomap-convert`)

`isomap-convert` (instalado em `<PREFIX>/bin/isomap-convert` por `make studio-install`, onde `PREFIX` usa `$(TITAN_ROOT_DIR)` por padrão) converte pacotes `.zip` em `.isomap.webp` e folhas/tilesets `.png` em `.webp` usando detecção por bytes mágicos:

```text
isomap-convert [opções] <entrada>...
  -o, --out <caminho>  Entrada única: arquivo de saída; caso contrário diretório espelhando caminhos relativos
                       (padrão: ao lado de cada entrada)
  -r, --recursive      Percorre diretórios (lstat; nunca segue symlinks; pula subárvore de --out)
  -q, --quality <n>    Qualidade lossy 1..100 (padrão 90); canal alpha sempre sem perda
      --lossless       Codificação VP8L sem perda em todas as imagens
      --hash           Adiciona -<sha8> (8 primeiros hex do SHA-256) antes de .isomap.webp / .webp
      --overwrite      Substitui saídas existentes (padrão: recusa aquele item)
      --verify         Relê o arquivo temporário no disco e valida com os leitores semânticos antes de publicar
      --json           Resumo estruturado JSON em stdout; mensagens humanas em stderr
  -h, --help / --version (0.7.0)
```

- **Preservação de esquema e normalização:** converte apenas o contêiner — mapas v1 permanecem v1 e v2 permanecem v2 (`--upgrade-v1` não é flag de `isomap-convert`). Metadados de tileset (isolados ou aninhados) são normalizados para `ISOT` v2 sem campo `image`.
- **Classificação e códigos de saída:** arquivos WebP já convertidos são pulados; PNGs sem metadados são pulados em `--recursive` e falham se nomeados explicitamente; PNGs com ambos `isomap` e `isomap.tileset` falham como ambíguos. Códigos de saída: `0` (todos convertidos ou pulados por design), `1` (ao menos um item falhou; os demais concluem), `2` (erro de uso).

---

## Fluxo do Editor de Mapas

### Fontes de importação

| Origem | Como abrir | Observações |
|---|---|---|
| Pacote `.isomap.webp` (ou `.zip` legado) v2 | **Arquivo → Abrir Mapa (.isomap.webp, .zip)…** ou arraste para o canvas. Teste a [Masmorra Sci-Fi](/pt-br/editor/?sample=scifi) ou a [Biblioteca Arcana](/pt-br/editor/?sample=library). | Executa reconciliação determinística (`.zip` v2 legados convertem uma vez para WebP e abrem alterados): limpa `studioId`s obsoletos, adota paredes livres coincidentes (`<= 1e-4` célula na mesma superfície e condição de feature) em `studio.owned` e preenche `studio.tileDefaults` na precedência `map.json` `studio.tileDefaults` > chunk `ISOT` / `isomap.tileset` embutido > inferência heurística. As duas amostras (`scifi-dungeon.isomap.webp` via `make scifi-studio` e `arcane-library.isomap.webp`) já trazem folhas `ISOT` v2 autodescritivas. |
| Tileset `.webp` (`ISOT`) ou `.png` legado (`isomap.tileset`) | Arraste a imagem ou clique em **Importar Tileset / Tiles Soltos…** | Preenche a paleta semântica (`Todos`, `Pisos`, `Paredes`, `Portas`, `Objetos`) sem diálogos extras, gravando padrões em `studio.tileDefaults`. Tilesets `.webp` entram verbatim sem recodificar; manifestos v1 convertem automaticamente na leitura. |
| Imagens soltas (`.webp` ou `.png`, + JSON opcional) | Arraste ou selecione vários arquivos (ou uma pasta no desktop) | Empacota uma vez em folhas WebP v2 (`prefix-%04d.webp`) com folga transparente de 2 px. Exporte qualquer folha com **Exportar Tileset Reutilizável (.webp)** (com seletor de folha em mapas multifolha) em `.webp` v2 sem recodificar pixels. |
| Folha compartilhada sem `ISOT` / `tEXt` | Arraste no fluxo de importação | Abre o corte assistido por grade (`frame`, `margin`, `gap`, pulando células vazias) para classificar e salvar como tileset `.webp` v2. |
| Folhas `.webp`/`.png` de token para teste | Arraste no modo **Testar Visão** | Posiciona tokens de sandbox (`1×1`–`3×3`) para validar rotas A*, portas, interruptores, recorte de paredes e linhas de visão sem gravar no pacote do mapa. |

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
- **Barra lateral direita — `Resumo do Mapa` (sem seleção):** sempre visível em telas largas (ou pelo botão `<` / `>` na barra de status). Permite editar o **Título** do mapa, alterar o **Tamanho** (`Colunas × Linhas`, `1..200`) com **Aplicar** (reduzir o mapa mostra contagem exata de tiles, paredes, portas, luzes, outros objetos e células caminháveis afetados antes de **Reduzir e remover**, desfazível com `Ctrl+Z`), consultar contagens e **Problemas** (incluindo o reparo desfazível **Normalizar ordem de desenho da camada** para `painter_order`) e disparar **Ações rápidas** (**Testar Visão**, **Decks e Camadas**, **Enquadrar mapa (F)**, **Exportar WebP**).
- **Barra lateral direita — Inspetor individual e pilha `Nesta célula`:** exibe o cartão de identidade do item (camada, deck, célula, origem da elevação — *própria*, *da camada* ou *segue o piso* — com **Voltar à camada** e **Mover para camada**), controles do tipo selecionado (terreno *Caminhável*, *Bloqueado*, *Água*, *Abismo / Vazio*, *Vazio*; `move`/`sight` em paredes e objetos; **Luz Acoplada** com *Emitir luz*, raio/cor/cintilação/`optics`, *Restaurar padrão do tileset*, *Desacoplar luz*; estado inicial de porta, *Recortar perto de tokens* e *Testar Porta*; ou controles Liga/Desliga) e a pilha **`Nesta célula`**. **`Nesta célula`** mostra a **Altura caminhável** com botões `−`/`+` para subir ou descer tudo na célula junto, lista de cima para baixo cada tile e objeto empilhado em `(x, y)` (incluindo pisos sobrepostos, decalques de escada, pisos encobertos, paredes e objetos) com seleção ou exclusão direta, e botões **`Ir`** para saltar para outros decks na mesma célula.
- **Barra lateral direita — Edição em lote (seleção múltipla):** selecionar vários itens ou arrastar um retângulo isométrico abre controles em lote: filtros removíveis por categoria (`células`, `paredes`, `objetos de cena`, `portas`, `luzes`, `outros itens`), **Terreno** em lote para as células selecionadas, **Elevação** em lote por passos (`−2×passo`, `−passo`, `+passo`, `+2×passo`) ou valor exato em **Definir** para células e objetos, **Mover objetos para o deck** (*Pisos permanecem no deck atual*), **Espelhar X** / **Duplicar** para objetos e **Excluir N itens selecionados**.
- **Modo `Testar Visão` em um clique:** clique em **Testar Visão** na barra superior (ou no Resumo do Mapa) para posicionar automaticamente um token observador na célula caminhável mais próxima e entrar direto na prévia ao vivo de visão e iluminação — sem precisar importar um token antes. (Se o mapa ainda não tiver piso caminhável, um aviso orienta a pintar um primeiro.) A barra de destino muda para **Superfície visível** (impedindo ocultar o deck do observador), e a barra lateral oferece **Adicionar Folha de Token…**, **Token observador**, **Deck do token**, **Luz Global**, **Escuridão**, **Recorte de Paredes**, **Aplicar como Estado Inicial** e **Reiniciar Sandbox**. Sair de **Testar Visão** restaura a visualização de edição anterior (**Todos os níveis** / **Focar deck** e **Decks inferiores**).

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
| Novo, Abrir, Salvar / Exportar `.isomap.webp` | `Ctrl+N`, `Ctrl+O`, `Ctrl+S` |
| Somente desktop: Abrir por caminho, Salvar em caminho, Sair | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancelar diálogo / traço, sair de Testar Visão, voltar a Selecionar ou limpar seleção | `Escape` |

---

## Fluxo e atalhos do Editor de Tokens

O [Editor de Tokens](/pt-br/tokens/) (e o nativo `isomap-token-editor`) alterna ao vivo entre layout **Desktop** (`>= 860 pt`) e **Compacto/Mobile** (`< 860 pt`, retrato ou paisagem) com:

- Botões de ícone para **Animação** e **Condição** + pílula localizada no palco (incluindo fallback procedural de `Teleporte` e `Derrotado · Splat` com `isomap.bloodsplat`);
- Bússola / faixa de **8 direções** + **Girar 360°**, pegada `1×1`/`2×2`/`3×3`, fantasma **Comparar** e régua `0.0`–`2.0×`;
- Slider ao vivo de **Escala** (`1.00×` absoluto = altura opaca igual à largura de 1 tile, presets `0.75×`/`1.00×`/`1.25×`/`1.50×`, **Restaurar do arquivo**);
- **Alça âmbar explícita dos pés (`>= 44 × 44 pt`)** com zona morta de `8 pt` (arrastes fora da alça nunca alteram `anchor` nem `revision`), além de **Detectar pés** e **Centralizar no tile**;
- Assistente de **3 passos** para folhas brutas, acordeão **Avançado** recolhido no desktop (omitido `< 860 pt`) e exportação `.webp` (`ISOS`) sem recodificar pixels.

| Ação (Editor de Tokens) | Atalho |
|---|---|
| Reproduzir / Pausar animação | `Space` |
| Girar direção anti-horário / horário | `Esquerda` / `Direita` ou `[` / `]` |
| Enquadrar palco / Aproximar / Afastar | `F`, `+` (`=`), `-` |
| Desfazer, Refazer | `Ctrl+Z`, `Ctrl+Shift+Z` ou `Ctrl+Y` |
| Abrir, Salvar / Exportar `.webp` | `Ctrl+O`, `Ctrl+S` |
| Somente desktop: Abrir por caminho, Salvar em caminho, Sair | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancelar arraste da alça dos pés | `Escape` |

Para os esquemas completos e o servidor headless para agentes, consulte [Mapas](/pt-br/docs/maps/), [Tilesets](/pt-br/docs/tilesets/), [Spritesheets](/pt-br/docs/spritesheets/) e [MCP](/pt-br/docs/mcp/).
