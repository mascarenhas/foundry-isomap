---
{"title":"Guia de Ajuste de Tokens","description":"Como alinhar PNGs de personagens brutos ou desalinhados no Editor de Tokens Isomap: assistente em 3 passos, chips de animação e condição por ícones, alça âmbar dos pés, escala absoluta 1.00× e exportação sem perda."}
---

Este guia explica como transformar uma spritesheet PNG bruta ou desalinhada em um token isométrico pronto para o Foundry VTT usando o [Editor de Tokens](/pt-br/tokens/) no navegador ou o aplicativo nativo `isomap-token-editor` (desktop `>= 860 pt` e compacto/mobile `< 860 pt`) sem recodificar um único pixel da arte.

---

## 1. Abra um PNG bruto ou já configurado

Abra o [Editor de Tokens](/pt-br/tokens/) e clique em **Abrir PNG** — ou arraste o arquivo diretamente sobre a janela no desktop. Para praticar primeiro em exemplos prontos, abra [Aventureiro Kenney](/pt-br/tokens/?sample=kenney) ou [Duster (8 direções)](/pt-br/tokens/?sample=duster).

- **Folhas com metadados** (com chunk `tEXt` ou `iTXt` UTF-8 `isomap`) abrem direto no palco preservando `frame`, `frameGrid`, `anchor`, `tile_size`, `facings`, `animations` e chaves desconhecidas.
- **Folhas brutas** (sem chunk `isomap`) executam uma análise não destrutiva do canal alpha e exibem um **assistente guiado em 3 passos**:
  1. **Confirmar grade detectada:** compare até três candidatos ranqueados com pontuações de confiança sobrepostos ao vivo na folha (ou informe dimensões manuais no desktop).
  2. **Rotular direções e animações:** escolha um preset de linhas (`4 direções diagonais` ou `8 direções horárias`) e revise as faixas detectadas de `idle`, `run` e condições.
  3. **Confirmar e abrir palco:** destrava imediatamente o palco isométrico completo para escala, pés, prévia de condições e exportação PNG sem perda.

---

## 2. Teste animações, condições do Foundry e direções

- **Botões de ícone para Animação e Condição:** alterne animações de movimento (`Parado`, `Correr`, `Pular`, `Voar`, `Nadar`, `Teleporte`, etc.) e condições do Foundry (`Normal`, `Caído`, `Inconsciente`, `Atordoado`, status customizados e **`Derrotado · Splat`**) em um clique ou toque. A **pílula do palco** exibe o nome completo da animação e condição ativas — indicando claramente quando `Teleporte` mostra o efeito procedural de desaparecer/reaparecer do Foundry e renderizando o bloodsplat procedural real (`isomap.bloodsplat`) em `Derrotado · Splat`.
- **Bússola / faixa de 8 direções:** escolha qualquer uma das 8 direções (`NO` até `SE`), gire com `Esquerda`/`Direita` ou `[`/`]`, ou ative **Girar 360°** (*Turntable*) para inspeção contínua. Em folhas de 4 direções, as diagonais autorais ficam acesas enquanto os ângulos emprestados mostram qual linha o Foundry usará.
- **Reprodução e palco:** avance quadro a quadro, ajuste velocidade (`0.5×`–`2.0×`), ative **Comparar** (fantasma translúcido do antes/depois), alterne fundos de contraste (`Escuro`, `Claro`, `Quadriculado`) e teste losangos `1×1`, `2×2` ou `3×3` ao lado da régua rotulada `0.0`–`2.0×`.

---

## 3. Posicione os pés no chão (`anchor`) com segurança

A coordenada `anchor: [ax, ay]` define o pixel exato dentro de cada quadro que pousa sobre o centro do losango isométrico `(x, y)` — normalmente o ponto médio entre os pés do personagem.

- **Alça âmbar explícita dos pés (`>= 44 × 44 pt`):** arraste a alça âmbar sobre o losango para deslizar o personagem em tempo real (mover a arte para direita/baixo em `(dx, dy)` subtrai `(dx, dy)` de `anchor`). Uma zona morta de `8 pt` evita edições acidentais ao tocar, `Escape` cancela o arraste em andamento e arrastar ou deslizar o dedo fora da alça nunca altera `anchor` nem `revision`.
- **Alinhamento em 1 clique:** use **Detectar pés** (analisando o alpha real dos quadros) ou **Centralizar no tile**, e avance pelos quadros de `idle` e `run` para conferir a estabilidade da pisada.

---

## 4. Calibre a escala visual (`tile_size`)

O controle deslizante **Escala** ao vivo ajusta `tile_size` com referência física estável entre sessões de abrir, salvar e reabrir: **`1.00×`** significa que a altura opaca medida do personagem (`H` pixels no quadro `idle` padrão) equivale a `1.00` largura de tile (`tile_size = H / scale`).

| Controle / Fórmula | Comportamento |
|---|---|
| Slider de **Escala** e presets (`0.75×`, `1.00×`, `1.25×`, `1.50×`) | Atualiza `tile_size = H / scale` em tempo real. Um `tile_size` maior torna o token menor no mapa; um `tile_size` menor torna o token maior. |
| **Restaurar do arquivo** | Restaura a linha de base original dos metadados do PNG aberto em um único passo desfazível. |
| Criaturas multicélula (`2 × 2`, `3 × 3`) | Defina `tile_size` para a base `1 × 1`; o Foundry multiplica automaticamente tokens maiores por `max(width, height) * draw_scale`. |

---

## 5. Acordeão `Avançado` no desktop (recolhido por padrão)

No desktop (`>= 860 pt`), expanda **Avançado** na base do painel direito (omitido em telas compactas/mobile `< 860 pt`) quando precisar de ajustes finos:

1. **Âncora e Escala:** campos numéricos exatos `Anchor X`/`Y`, botões de ajuste de `1 px` e `tile_size` exato.
2. **Grade de Quadros:** dimensões do quadro (`frame`), `cols × rows`, `margin` e `gap` explícitos (`frameGrid`, módulo Foundry `0.4.0+`) para folhas com margens ou espaçamentos — folhas compactas omitem `frameGrid` automaticamente.
3. **Linhas e Clipes:** ordenação de `facings[]` por linha e faixas `start`, `count`, `fps` e `loop` em `animations.*`.
4. **JSON de Metadados:** diagnósticos de validação (limites de `4.096` quadros e `8.192` px, avisos de clamp do `sheetfit`) e visualização somente leitura do JSON.

---

## 6. Exporte sem perdas e teste em um mapa

1. Clique em **Exportar PNG** para reescrever **apenas** o chunk `tEXt` `isomap` (`image.png_writer.replace_text` com escape ASCII `\uXXXX`), copiando `IHDR`, `PLTE`, `tRNS`, `IDAT`, perfil de cor e demais chunks byte a byte.
2. Preserve o PNG exportado intacto — otimizadores que removem chunks de texto apagam os metadados de alinhamento.
3. Para testar caminhada, sombras e recorte de paredes em uma masmorra real, arraste o PNG exportado direto sobre o canvas do [Editor de Mapas](/pt-br/editor/?sample=scifi) no modo **Testar Visão**.

Para a tabela completa do esquema e a ordem de prioridade de reprodução no Foundry, consulte a [Referência de Formato de Spritesheets](/pt-br/docs/spritesheets/).
