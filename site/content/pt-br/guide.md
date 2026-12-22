---
{"title":"Guia de Uso","description":"Referência completa de jogo do Isometric Maps no Foundry VTT V14: controles de ponteiro, atalhos, movimento diagonal, cancelamento de caminhada, iluminação, portas, interruptores, gabaritos de magia e limites."}
---

## Controles de ponteiro

Clique na arte de um token ou em qualquer célula de piso dentro da sua pegada. Passar o mouse contorna a pegada inteira mesmo durante a animação `idle`, e tokens vivos têm prioridade de clique sobre bloodsplats. Segure `Alt` em **Select** para mirar em uma porta ou interruptor do Mestre atrás de um token.

| Entrada | Ação |
|---|---|
| Clique esquerdo em um token | Seleciona o token e desenha um anel dourado de seleção sob ele |
| `Shift` + clique esquerdo em um token | Adiciona ou remove o token da seleção (jogadores não-Mestre mantêm ao menos um token próprio selecionado; nunca abre a ficha do Ator) |
| Clique esquerdo em piso vazio | Mestre limpa a seleção (jogadores mantêm o token selecionado para não apagar a visão do mapa) |
| Clique esquerdo na pílula de distância (`15 ft ×`) | Zera a distância acumulada de movimento daquele token |
| Clique esquerdo na pílula de gabarito (`15 ft ×`) | Remove o gabarito de área de magia (Mestre: qualquer um; jogador: apenas os próprios) |
| Duplo clique em um token | Abre a ficha do Ator (exige permissão *Limited* ou superior) |
| Clique direito em um token | Abre ou fecha o Token HUD simplificado (proprietários e Mestre) |
| Arraste esquerdo em um token | Pré-visualiza a rota A* e a distância medida; solte para caminhar e somar ao contador |
| `Ctrl` + arraste esquerdo em um token | Pré-visualiza um teleporte em linha reta violeta até qualquer célula válida (ou superfície empilhada v2 no plano ativo); solte para teleportar somando `0` ao contador |
| Clique direito durante arraste esquerdo | Cancela a prévia do arraste antes de soltar os botões |
| `Alt` + clique esquerdo em uma porta | Abre ou fecha porta destrancada; o Mestre também destranca portas trancadas e revela portas secretas (`secret → closed`). Jogadores não acionam portas com o jogo pausado |
| `Alt` + clique direito em uma porta | Tranca ou destranca uma porta (apenas Mestre) |
| `Alt` + clique esquerdo em um interruptor | Alterna uma `feature` do mapa v2 ou revela/reoculta sua porta secreta (apenas Mestre) |
| Segurar `X` + clique esquerdo | Posiciona ou move um anel marcador compartilhado sem selecionar tokens nem acionar portas |
| Arraste esquerdo em piso vazio | Seleção em caixa (*marquee*) de tokens visíveis (com `Shift`, adiciona à seleção; jogadores selecionam apenas tokens próprios) |
| Arraste com botão direito ou do meio | Faz pan da câmera em qualquer ponto — mesmo começando sobre um token ou porta — sem alterar seleção nem abrir o HUD |
| Roda do mouse | Zoom suave direcionado ao cursor |
| `Shift` + roda / `Ctrl` + roda | Gira tokens selecionados em `45°` (`Shift`) ou `15°` (`Ctrl`), persistido mesmo com `lockRotation` ativo |
| Ferramenta Régua: arraste esquerdo | Mede distância em linha reta nas unidades da Cena (clique direito, `Escape` ou trocar ferramenta limpa) |
| Ferramentas de Gabarito: arraste esquerdo | Posiciona gabarito de Círculo, Cone ou Linha (`Shift` trava a origem em interseções da grade; clique direito remove) |

---

## Atalhos de teclado

Todos os atalhos isométricos podem ser personalizados em **Configure Controls → Isometric Maps**. Com tokens selecionados, as teclas de direção movem os tokens pelos eixos da grade isométrica; sem seleção, movem a câmera. Pressionamentos cardinais simples aguardam **100 ms** para combinar uma segunda tecla ortogonal em um passo diagonal limpo sempre que a regra diagonal permitir. Em Cenas comuns não-isométricas, todas as teclas seguem para o Foundry sem interceptação.

| Ação | Teclas padrão | Comportamento |
|---|---|---|
| Passo cima-direita (`-y`) | `ArrowUp`, `W`, `Numpad8` | Move em direção ao canto superior direito da tela |
| Passo baixo-esquerda (`+y`) | `ArrowDown`, `S`, `Numpad2` | Move em direção ao canto inferior esquerdo da tela |
| Passo cima-esquerda (`-x`) | `ArrowLeft`, `A`, `Numpad4` | Move em direção ao canto superior esquerdo da tela |
| Passo baixo-direita (`+x`) | `ArrowRight`, `D`, `Numpad6` | Move em direção ao canto inferior direito da tela |
| Passos diagonais | `Numpad7` / `9` / `1` / `3` | Move diretamente para cima, direita, esquerda ou baixo na tela |
| Girar direção anti-horário / horário | `Ctrl+ArrowLeft` / `Ctrl+ArrowRight` | Avança uma pose direcional (`90°` em sheets de 4 dir., `45°` em 8 dir. ou peões) e salva mesmo com `lockRotation` |
| Recortar tokens para teleporte | `Ctrl+X` | Captura tokens móveis selecionados no Nível atual para o buffer de teleporte (esmaece para 65% sem apagar; cede quando há texto selecionado) |
| Copiar tokens selecionados | `Ctrl+C` | Copia os tokens selecionados para a área de transferência do Foundry para duplicação em formação (exige permissão Criar Tokens; cede quando há texto selecionado) |
| Posicionar tokens recortados ou copiados | `Ctrl+V` | Cola o mais recente entre `Ctrl+X` e `Ctrl+C` em formação rígida no ponteiro, somando `0` aos contadores (recortes movem uma vez; cópias repetem e funcionam entre Cenas; cede quando há texto selecionado) |
| Apontar | Segurar `X` | Exibe mão apontadora compartilhada; clique segurando `X` para marcar um anel (`Ctrl+X` continua recortando) |
| Cancelar | `Escape` | Cancela gesto ativo, cancela caminhada em andamento, fecha o Token HUD, oculta a prévia de cópia (mantendo a área de transferência do Foundry) ou limpa régua, gabarito, buffer de recorte ou marcador |
| Enquadrar mapa inteiro | `0`, `Home` | Enquadra todo o mapa na viewport |
| Zerar contador de movimento | `M` | Limpa os contadores dos tokens controlados (ou de todos os tokens para o Mestre sem seleção) |

---

## Movimento, rotas e direção

### Regras diagonais do Foundry V14

Rotas, acordes de teclado e medições respeitam todas as sete regras de `CONST.GRID_DIAGONALS`:

| Regra | Roteamento e passos | Custo do passo diagonal |
|---|---|---|
| `EQUIDISTANT` | A* 8 direções + suavização segura de linha de visão | `1` célula |
| `EXACT` | A* 8 direções + suavização | `√2` células |
| `APPROXIMATE` | A* 8 direções + suavização | `1.5` células |
| `ALTERNATING_1` | A* 8 direções com 2 paridades + suavização | Alternando `1`, `2`, `1`, … células |
| `ALTERNATING_2` | A* 8 direções com 2 paridades + suavização | Alternando `2`, `1`, `2`, … células |
| `RECTILINEAR` | Apenas 4 direções ortogonais | Somente ortogonal |
| `ILLEGAL` | Apenas 4 direções ortogonais | Somente ortogonal |

Paredes, portas que bloqueiam movimento e cantos de vazio sempre bloqueiam cortes diagonais. A caminhada normal pode passar diagonalmente por um único objeto interno ocupado (`x`) quando a célula ortogonal oposta é caminhável (`#` ou `~`).

### Cancelar caminhada (`Escape`)

Pressione `Escape` enquanto tokens controlados ainda estão caminhando para desfazer a sequência ativa mais recente. Passos confirmados anteriores continuam contabilizados. Visão e luz carregada permanecem no passo confirmado anterior até a chegada. O cancelamento não desfaz teleportes, caminhadas já concluídas nem movimentos disparados por sistema.

### Direção na chegada e Combat Tracker

Os tokens viram na direção do trajeto enquanto se movem. Ao chegar:
- Se tanto visão quanto luz cobrirem `360°`, o token pousa voltado para baixo-direita (`se`, `270°`).
- Durante um Combate iniciado, um combatente ativo mira o centroide dos seus oponentes visíveis e não derrotados (tokens neutros consideram todos os combatentes elegíveis).
- Tokens com cone de visão ou luz mais estreito preservam a direção da viagem.
- Rotações manuais (`Ctrl+Setas` ou `Shift`/`Ctrl` + roda) prevalecem até o próximo movimento.

No **Combat Tracker** do Foundry, passar o mouse sobre uma linha contorna a pegada isométrica do token; clicar na linha ou em **Pan To** centraliza a câmera no zoom atual; e **Ping** marca brevemente o token para quem puder vê-lo na superfície ativa sem mover câmeras. Os contadores de movimento são zerados automaticamente quando o Combate avança turno/rodada ou termina.

### Modos de movimento, Semi-Fantasma e elevações v2

- **Movimento Semi-Fantasma (`flags.foundry-isomap.semiGhost`, na aba Appearance do Token):** roteia tokens grandes usando uma única célula âncora para que passem por móveis internos (`x`) e portas estreitas de 1 célula, mantendo bloqueio em paredes, portas fechadas e vazio. Prevalece sobre `fly` e `jump`.
- **Voar (`movementAction: "fly"`):** atravessa móveis internos (`x`), água (`~`), abismos (`_`) e muretas baixas v2 (`"move": "walk"`), preservando a pegada completa contra paredes e portas.
- **Saltar (`movementAction: "jump"`):** salta sobre `x`, `_` e muretas `"walk"` até `#` ou `~` em linha de visão desobstruída.
- **Nadar (`movementAction: "swim"`):** elimina a penalidade de água em células `~` (caminhar aplica preferência interna `+8` por piso seco sem inflar distâncias medidas) e prefere a água inferior em células empilhadas.
- **Decks empilhados v2 e ligações verticais:** tokens caminhando sobem desníveis até `maxStep` (padrão `0.5` célula) automaticamente e cruzam desníveis maiores ou decks `passUnder` por `links[]` (escadas, elevadores). As rotas medem distância 3D XYZ real via `BaseGrid#measurePath`. Use a barra superior **Surface** para alternar localmente entre **Top**, **Base** e decks nomeados; sobre uma ligação vertical na mesma célula aparecem botões **Go: `<destino>`**.
- **Teleporte e área de transferência de tokens (`Ctrl+Arraste`, `Ctrl+C`/`Ctrl+X`/`Ctrl+V` ou `blink` no HUD):** teleportes XY usam `TokenDocument#move` (ou uma única chamada `Scene#moveTokens` para grupos recortados) com `"blink"` e reproduzem a animação em duas fases (usando `"teleport"` da spritesheet ou o fallback procedural de `0,22 s`). Transferências verticais no mesmo XY usam `TokenDocument#update` / `updateEmbeddedDocuments` (`isomapMove: "transfer"`) com transição suave de altura.
  - **Duplicação com `Ctrl+C` / `Ctrl+V`:** copia os tokens controlados para a área de transferência nativa do Foundry (exige a permissão **Criar Tokens** / `TOKEN_CREATE` do Foundry — Mestre Assistente ou superior por padrão) e cola as cópias em formação repetidamente e entre Cenas, com contador de movimento zerado (`moved` limpo), preservando dados de Ator vinculados ou desvinculados, arte, direção, estado oculto, luz e visão.
  - **Prevalece o último, contornos de pouso e recorte em grupo seguro:** `Ctrl+V` posiciona o que tiver sido recortado ou copiado por último (um recorte move uma vez; uma cópia persiste entre colagens e trocas de Cena). Ao passar o cursor, contornos de pouso aparecem em **verde** (cópia), **roxo** (recorte) ou **vermelho** com `"blocked"` quando bloqueado, sem revelar piso não explorado aos jogadores. `Escape` oculta a prévia de cópia (mantendo a área de transferência do Foundry) ou cancela o recorte. Tokens de outros Níveis são ignorados no recorte; se algum token recortado ainda estiver concluindo um passo, nada se move e o recorte permanece ativo com aviso para tentar novamente, e qualquer token retido por outro módulo ou Região é informado.
- **Tokens travados (`document.locked`):** jogadores não-Mestre não podem mover, teleportar, girar, trocar de deck, recortar, copiar nem colar um token travado, mas ainda podem selecioná-lo e abrir o Token HUD. Mestres permanecem sem restrição.

---

## Token HUD, condições e bloodsplats

Clicar com o botão direito em um token próprio (ou qualquer token como Mestre) abre o **Token HUD** compacto ao lado do token, mantendo folga da barra lateral, controles e barra de atalhos do Foundry:

- **Token Configuration** e **Actor Sheet** (com permissão *Limited* ou superior).
- **Status Effects** (clique esquerdo alterna a condição; clique direito alterna como overlay).
- **Movement Mode** (**Default** do Foundry V14 mais todas as ações registradas em `CONFIG.Token.movement.actions`).
- **Toggle Combat** (espadas cruzadas: adiciona/remove todos os tokens controlados no encontro atual; Mestres podem criar um encontro novo).
- **Toggle Visibility** (apenas Mestre: olho riscado destacado quando oculto).

![Token HUD simplificado ao lado do Herói com a paleta de Status Effects aberta e Prone e Stunned ativos](/shots/29-token-hud-conditions.png)

Até 16 efeitos ativos compatíveis com `Token#_drawEffects` do Foundry V14 aparecem como distintivos tingidos no canto superior esquerdo do token (`4` por linha, até `8` espaços; acima de 8, o oitavo exibe `+N` até `+9`). Tokens marcados como derrotados/mortos se transformam em bloodsplats animados no chão (3 tamanhos, 3 variantes, 7 quadros) abaixo de tokens vivos e restauram a spritesheet imediatamente ao reviver.

---

## Iluminação, visão e ferramentas do Mestre

- **Visão de Jogador:** com **Token Vision** ativo, jogadores enxergam apenas pelas linhas de visão dos tokens controlados, com áreas não vistas totalmente pretas e zero vazamento de silhueta ou contorno de mapa.

![Visão do Jogador através do Herói selecionado com salas não vistas completamente pretas](/shots/09-player-hero-selected.png)

### Luzes de token e recorte de paredes

Raios de luz brilhante e penumbra do token acompanham o personagem em tempo real, projetam sombras suaves em paredes e portas fechadas e giram com a direção do token em cones direcionais. Cor, alpha, luminosidade, atenuação e limites de escuridão são respeitados.

Paredes e móveis altos em primeiro plano perto de tokens selecionados esmaecem suavemente quando **Wall cutaway** está ativo; tokens atrás de paredes sólidas permanecem visíveis como silhuetas de estêncil exatas na cor da disposição.

### Portas, interruptores no mapa e Map Features (v2)

- **Interruptores do Mestre no mapa:** em **Select**, segure `Alt` para destacar células de interruptor ativas e use `Alt+Clique` para alternar a `feature` ou porta secreta vinculada.
- **Diálogo Map Features & Secret Doors:** disponível na barra **Tokens** em mapas v2 com `features` ou portas `secret`, listando cada alternador (**Default** vs. **Override** + **Reset all to defaults**) e cada porta secreta (**Reveal** / **Re-conceal**).
- **Macros / API (Mestre):** alterne programaticamente via `game.modules.get("foundry-isomap").api.setFeature(id, active)` e `api.revealDoor(id, conceal)`.
- **Puxar Jogadores para a Visão (Mestre):** enquadre a câmera e clique no botão de mira em **Tokens** para enviar seu centro e zoom aos jogadores na mesma Cena e Nível (sem alterar a barra Surface, tokens ou visão deles).
- **Editar Mapa no Foundry (Mestre):** clique em **Edit map** na barra **Tokens** (ou **Edit map** / **Create map** na configuração de Cena ou Nível) para abrir o Editor de Mapas em tela cheia sobre o Nível visualizado. Ao salvar, um pacote `.isomap.webp` endereçado por hash é enviado, tokens fora da grade são ajustados, flags `surface` de faixas removidas são limpas e o palco isométrico ao vivo recarrega automaticamente (veja [Editores e CLI](/pt-br/docs/studio/)).

![Diálogo de Map Features e Secret Doors com override de ponte marcado e Re-conceal disponível para o duto](/shots/55-scifi-features.png)

---

## Gabaritos de área de magia

Selecione **Spell template: Circle**, **Cone** ou **Line** na barra **Tokens** e arraste a partir da origem (incrementos de `0.5` célula; mínimo `0.5` para Círculo, `1.0` para Cone/Linha; máximo `100` células). Segure `Shift` para alinhar a origem às interseções da grade. Uma pílula flutuante escolhe **Cone angle** (`53°`, `60°`, `90°`) ou **Line width** (`1` ou `2` células).

- **Cotas e permissões:** até **32** gabaritos por Nível (**8** por jogador não-Mestre). Ações de jogadores passam pelo manipulador autenticado `User#query` do Mestre ativo (bloqueado enquanto pausado).
- **Regiões V14 somente leitura:** formas simples de `RegionDocument` (círculos, cones arredondados e linhas sem restrições ou furos) projetam-se em modo somente leitura no piso.
- **Recorte estrito na névoa:** sob Token Vision, gabaritos e Regiões recortam célula a célula apenas ao piso visto ou explorado, sem vazar pixels para a névoa não vista.

![Gabaritos circulares verdes recortados estritamente às células vistas do corredor diante de uma porta fechada](/shots/35-templates-fog-clipped.png)

---

## Ponteiros compartilhados e prévias de arraste

No Foundry **14.371+**, jogadores e Mestres na mesma Cena e Nível veem cursores coloridos ao vivo, mãos apontadoras (`X`), anéis marcados, linhas de régua e prévias de arraste respeitando as permissões de cursor, régua e ping do Foundry.

- Sob Token Vision, cursores, pings e trajetos de arraste exigem visibilidade atual (se qualquer célula do trajeto não for vista, todo o trajeto é omitido); mãos, anéis e réguas também aparecem sobre terreno explorado.
- **Nota de privacidade:** arrastes de tokens ocultos ou secretos (incluindo seleções mistas) são suprimidos antes da transmissão. Os demais ponteiros trafegam pelo canal transitório `userActivity` do Foundry — a filtragem oculta visualmente no cliente, mas não na rede; evite apontar diretamente para segredos estritos.

---

## Visualização e captura remota (`foundry-relay`)

O Isometric Maps registra manipuladores exclusivos de Mestre (`isomap-view` e `isomap-image`) no gerenciador WebSocket do módulo `foundry-rest-api` sem modificá-lo (testado com `3.4.1`), permitindo que uma compilação do `foundry-relay` com as rotas `/isomap/*` consulte ou enquadre a câmera isométrica e capture imagens de navegadores de Mestre ao vivo ou headless:

- **`GET /isomap/view`** lê a câmera isométrica atual, a superfície ativa e a seleção.
- **`POST /isomap/view`** ajusta a visão usando `cellX`+`cellY`, `fit` ou `tokens` (mais `zoom`, `select` e `surface` opcionais) e responde assim que o quadro estiver na tela.
- **`GET /isomap/image`** retorna o mapa sem a interface do Foundry (`format`: `png`, `jpeg` ou `base64`, além de `quality` e `width` opcionais). Veja `docs/api.md` no repositório `foundry-relay` para a referência completa das rotas.
- **Privacidade e limites:** apenas um navegador de Mestre conectado responde. `POST /isomap/view` move a visão e a seleção reais desse Mestre, e `GET /isomap/image` captura tudo o que o Mestre enxerga (incluindo tokens ocultos — não seguro para jogadores). Abas em segundo plano retornam HTTP `400`, e imagens acima do limite de `16 MiB` do relay são recusadas. **Puxar Jogadores para a Visão** permanece inalterado.

---

## Permissões, Níveis, visão e limites

- **Controles de Cena:** Cenas isométricas mantêm ativo apenas o grupo **Tokens**. Criar documentos `Wall`, `AmbientLight` ou `Region` do Foundry em uma Cena isométrica é bloqueado porque o pacote do mapa define a geometria e a iluminação fixa.
- **Níveis:** apenas o Nível visualizado atualmente renderiza em modo isométrico. Decks empilhados v2 (`passUnder`) compartilham visão e névoa XY no plano do Nível; use Níveis separados do Foundry quando precisar de visão e névoa completamente independentes entre andares.
- **Exploração de névoa:** persiste por usuário em `FogExploration`; o modo *Shared* comporta-se como exploração *Individual*.
- **Orçamentos de mapa e ativos:** grades quadradas de até **200 × 200** células (`40.000` pisos); projeção de até `4.096` px por lado (`tileWidth × tileHeight <= 4.194.304` px); até **4** superfícies por Nível v2; imagens WebP e PNGs 8-bit não entrelaçados legados de até `8.192 × 8.192` px (`16.777.216` px); até **4.096** quadros por spritesheet; pacotes `.isomap.webp` de até `64 MiB` totais (`16 MiB` de manifesto `ISOM`, `64 MiB` por entrada `ISOF`, `256 MiB` descomprimidos no total, `4.096` entradas; pacotes `.zip` legados compartilham os mesmos limites descomprimidos).
