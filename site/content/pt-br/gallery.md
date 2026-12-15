---
{"title":"Galeria Visual","description":"Capturas sem edição em WebGL2 por hardware do Isometric Maps no Foundry VTT V14: Masmorra Sci-Fi v2, Biblioteca Arcana, sombras suaves, recorte de paredes, visão, gabaritos e escala 200×200."}
---

Todas as capturas abaixo foram gravadas ao vivo no Foundry VTT V14 usando WebGL2 por hardware. Clique ou pressione `Enter` em qualquer imagem para ampliar e navegar pelo teclado.

## Masmorra Sci-Fi (Formato de Mapa v2)

Projeto completo de referência em CC0 1.0: mapa HiDPI `76 × 54` com passarelas empilhadas sobre lago subterrâneo, 29 luzes, 13 interruptores do Mestre no mapa, 10 features alternáveis, barreiras de laser aditivas, 12 portas dupla-face (incluindo 3 dutos secretos) e 7 spritesheets multidirecionais. [Abrir Masmorra Sci-Fi no Editor de Mapas](/pt-br/editor/?sample=scifi).

![Mapa completo 76 por 54 da Masmorra Sci-Fi com passarelas centrais sobre o lago alagado, lasers verdes brilhantes e marcadores dourados de portas secretas](/shots/55-scifi-overview.png)

![Três aventureiros sobre uma passarela metálica elevada acima de um lago subterrâneo iluminado pela luz de um token 2 por 2](/shots/55-scifi-catwalk.png)

![Cortinas verdes aditivas de laser ao redor de uma rocha central, cápsulas criogênicas e dois personagens na baía de cápsulas](/shots/55-scifi-pod-bay.png)

![Diálogo de Map Features e Secret Doors do Mestre implantando uma ponte modular e alternando um duto secreto revelado](/shots/55-scifi-features.png)

## Biblioteca Arcana e renderização base

O mapa de exemplo CC0 v2 `.isomap.webp` embutido no módulo, criado com os pacotes *Isometric Dungeon* e *Isometric Library* do [Kenney](https://www.kenney.nl) e tileset autodescritivo `sheets/kenney.webp`. [Abrir Biblioteca Arcana no Editor de Mapas](/pt-br/editor/?sample=library).

![Visão geral do Mestre no mapa isométrico completo da Biblioteca Arcana com luz quente de velas e paredes de pedra](/shots/01-gm-full-map.png)

![Token do Herói usando spritesheet isométrica ao lado de um peão direcional vermelho hostil](/shots/03-placeholder-and-sprite.png)

![Token do Goblin atualizado ao vivo após atribuir uma spritesheet isométrica](/shots/03-goblin-with-spritesheet.png)

![Ferramenta Régua medindo 15 pés em três células quadradas com apenas o grupo de controles Tokens ativo](/shots/05-measure-15ft.png)

## Iluminação linear e sombras suaves com penumbra

Luzes de mapa e luzes de token calculam sombras em luz linear com amostragem em disco e visibilidade sincronizada.

![Pilar de pedra sob iluminação global uniforme servindo de referência de albedo](/shots/12-soft-shadow-albedo.png)

![Sombra suave de vela projetada por um pilar de pedra com umbra nítida abrindo em penumbra](/shots/12-soft-shadow.png)

![Sombra suave da linha de visão de um token projetada atrás de um pilar de pedra](/shots/12-soft-sightline.png)

![Cena com iluminação global desligada exibindo corredores escuros fora do alcance das luzes do mapa](/shots/04-global-light-off.png)

## Recorte de paredes e silhuetas exatas por pixel

Paredes e pilares em primeiro plano próximos a tokens selecionados esmaecem com a distância; tokens atrás de paredes sólidas continuam visíveis como silhuetas de estêncil na cor da disposição.

![Paredes sólidas em primeiro plano sem nenhum token selecionado](/shots/10-wall-solid.png)

![Parede em primeiro plano recortada com transparência quando o Herói atrás dela é selecionado](/shots/10-wall-cut-away.png)

![Recorte de paredes por distância atenuando pilares perto do Herói enquanto paredes a seis células continuam sólidas](/shots/10-cutaway-falloff.png)

![Goblin selecionado atrás de uma parede sólida exibido como silhueta vermelha exata por estêncil com o recorte desativado](/shots/17-selected-silhouette-cutaway-off.png)

## Visão de token, perspectivas e névoa explorada

Jogadores enxergam exclusivamente pelas linhas de visão dos seus tokens sem vazamento de contornos em salas não vistas; o terreno explorado persiste no `FogExploration` do Foundry.

![Visão do Mestre com o Herói selecionado escurecendo salas fora da visão e mantendo brilho total dentro da linha de visão](/shots/09-gm-hero-selected.png)

![Visão do Jogador pelo Herói selecionado com áreas não vistas totalmente pretas e zero vazamento de contorno](/shots/09-player-hero-selected.png)

![Token do Goblin restrito a um cone direcional de visão de 15 pés e 120 graus](/shots/04-goblin-cone-15ft.png)

![Santuário já explorado lembrado em baixa luminosidade enquanto o Goblin em seu interior permanece oculto](/shots/14-explored-remembered.png)

## Movimento, HUD, condições, bloodsplats e gabaritos

Ferramentas táteis de jogo integradas diretamente ao palco isométrico mantendo os documentos do Foundry como fonte de verdade.

![Prévia de caminhada A* desviando automaticamente de obstáculos internos e paredes](/shots/06-routed-drag.png)

![Token HUD simplificado no botão direito com a paleta de Status Effects aberta e Prone e Stunned ativos](/shots/29-token-hud-conditions.png)

![Token do Herói exibindo distintivos tingidos de Burning e Shielded no canto superior esquerdo](/shots/28-condition-icons.png)

![Token vivo do Batedor posicionado sobre o bloodsplat assentado de nível 1 do Herói derrotado na mesma célula](/shots/30-living-over-bloodsplat.png)

![Gabaritos de magia Círculo, Cone de 90 graus e Linha de 2 células de largura com pílulas de medida na visão do Mestre](/shots/35-templates-full.png)

![Gabaritos circulares verdes recortados célula a célula estritamente ao corredor visível diante de uma porta fechada](/shots/35-templates-fog-clipped.png)

## Escala máxima (`200 × 200`)

![Mapa isométrico completo de 200 por 200 renderizando 40.000 pisos de ponta a ponta com loteamento dinâmico de vértices](/shots/22-huge-map.png)
