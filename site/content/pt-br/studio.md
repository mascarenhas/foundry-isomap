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
| Pacote `.zip` v2 | **Arquivo → Abrir Mapa (.zip)** ou arraste para o canvas. Teste a [Masmorra Sci-Fi](/pt-br/editor/?sample=scifi) ou a [Biblioteca Arcana](/pt-br/editor/?sample=library). | Executa reconciliação determinística sem sujar o documento, adotando paredes livres coincidentes (`<= 1e-4` célula) em `studio.owned`. |
| PNG de tileset autodescritivo (`isomap.tileset` v2) | Arraste o PNG ou clique em **Importar Tileset / Tiles Soltos…** | Preenche a paleta semântica (`Todos`, `Pisos`, `Paredes`, `Portas`, `Objetos`) sem diálogos extras, gravando padrões em `studio.tileDefaults` (tiles luminosos aparecem em `Objetos` com distintivos de luz). Manifestos v1 são convertidos automaticamente na leitura. |
| PNGs soltos (+ JSON opcional) | Arraste ou selecione vários PNGs (ou uma pasta no desktop) | Empacota em folhas v2 compartilhadas com folga transparente de 2 px. Exporte uma folha única em **Exportar Tileset PNG Reutilizável** para embutir `isomap.tileset` v2 sem perda. |
| PNG compartilhado sem `tEXt` | Arraste no fluxo de importação | Abre o corte assistido por grade (`frame`, `margin`, `gap`, pulando células vazias) para classificar e salvar como tileset v2. |
| PNGs de token para teste | Arraste no modo **Testar Visão** | Posiciona tokens de sandbox (`1×1`–`3×3`) para validar rotas A*, portas, interruptores, recorte de paredes e linhas de visão sem gravar no `.zip`. |

Lotes aceitam até `256` arquivos, `64 MiB` por arquivo e `128 MiB` no total.

### Navegação não-modal e 4 ferramentas universais

Uma barra superior única de `48 pt` reúne apenas quatro ferramentas (câmera e apagar não são modos):

1. **`Selecionar` (`V` / `S`):** clique seleciona a entidade sob o cursor (cliques repetidos alternam itens empilhados); arraste faz seleção em caixa (*marquee*); `Shift+Clique` alterna itens; arrastar move o elemento junto com suas paredes, luzes e pares ON/OFF; **`Delete` / `Backspace`** remove seleção e filhos derivados em um único passo desfazível.
2. **`Pintar` (`B`):** pinta com prévia fantasma, gerando automaticamente paredes, janelas, cortinas, portas, luzes acopladas ou objetos Liga/Desliga e substituindo paredes coincidentes na mesma aresta sem duplicatas.
3. **`Preencher` (`G`):** preenche regiões contíguas de células equivalentes (com diálogo de confirmação se o traço adicionar mais de `8` luzes).
4. **`Retângulo` (`R`):** arrasta um retângulo isométrico (com a mesma proteção de `> 8` luzes).

- **Câmera em qualquer ferramenta:** arraste com **botão direito (`>= 5 px`)** ou **botão do meio** (`Space + arraste`) move a câmera; **clique direito (`< 5 px`)** cancela o pincel ou abre o menu contextual em `Selecionar`; roda do mouse aplica zoom no cursor; **`F`** enquadra o mapa; **`Alt+Clique`** funciona como conta-gotas na edição (e aciona portas/interruptores em **Testar Visão**); **`[` / `]`** alternam orientações da paleta e **`X`** espelha itens selecionados horizontalmente (`flipX`).

### Paleta semântica, sobreposições acessíveis e inspetor contextual

- **Paleta em 6 categorias (`2×3`):** **Todos**, **Pisos**, **Paredes**, **Portas**, **Objetos** e **Especiais** (*Parede Invisível*, *Bloqueio de Visão*, *Mureta Baixa*, *Zona de Água*, *Abismo / Vazio*, *Escada / Ligação de Deck*, *Interruptor do Mestre*, *Fonte de Luz Livre*). Tiles emissores de luz (incluindo tilesets com `category: "light"`) ficam agrupados em **Objetos** com distintivos de luz, enquanto a **Fonte de Luz Livre** fica em **Especiais**.
- **Sobreposições acessíveis a daltonismo:** 6 padrões de traço + ícones vetoriais distinguem Parede Sólida, Janela/Grade, Mureta Baixa, Cortina/Folhagem, Parede Invisível e Bloqueio de Visão, além de anéis sólidos vs. tracejados para luzes acopladas vs. livres. O botão **Sobreposições** no canto do canvas alterna camadas visuais e abre a legenda de 6 linhas.
- **Inspetor contextual:** mostra somente as propriedades da seleção ativa — terreno em linguagem humana (*Caminhável*, *Bloqueado*, *Água*, *Abismo / Vazio*, *Vazio*), elevação/superfície, `move`/`sight`/`cutaway`, seção *Luz Acoplada* (*Emitir luz*, raio/cor/cintilação/`optics`, *Restaurar padrão do tileset*, *Desacoplar luz*), estado inicial de portas ou controles de objetos Liga/Desliga (*Feature Vinculada*, *Padrão da Feature: Desligado | Ligado* com contador `Afeta N objetos`, *Inverter este objeto* e *Também atuar como Interruptor do Mestre* validado). Sem seleção, exibe o resumo do mapa e diagnósticos (incluindo o aviso `painter_order` com o reparo desfazível **Normalizar ordem de desenho da camada**).
- **Camadas e Features:** gerencie camadas, decks `passUnder` e CRUD completo de `features` (criar, renomear, alternar padrão e excluir).

### Atalhos do Editor de Mapas

| Ação | Atalho |
|---|---|
| Selecionar, Pintar, Preencher, Retângulo | `V` (ou `S`), `B`, `G`, `R` |
| Alternar orientação do tile / Espelhar X | `[` / `]`, `X` |
| Conta-gotas (edição) / Testar porta ou interruptor (Testar Visão) | `Alt` + clique |
| Excluir seleção e filhos derivados | `Delete` ou `Backspace` |
| Duplicar seleção | `Ctrl+D` |
| Desfazer, Refazer | `Ctrl+Z`, `Ctrl+Shift+Z` ou `Ctrl+Y` |
| Enquadrar mapa, Zoom, Pan | `F`, roda do mouse, arraste direito/meio ou `Space` + arraste |
| Novo, Abrir, Exportar ZIP | `Ctrl+N`, `Ctrl+O`, `Ctrl+S` |
| Somente desktop: Abrir por caminho, Salvar em caminho, Sair | `Ctrl+Shift+O`, `Ctrl+Shift+S`, `Ctrl+Q` |
| Cancelar traço ou limpar seleção | `Escape` |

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
