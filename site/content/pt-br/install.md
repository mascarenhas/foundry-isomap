---
{"title":"Instalação e Início Rápido","description":"Instale o Isometric Maps no Foundry VTT V14, configure sua primeira Cena isométrica e spritesheet de token, e verifique a aceleração WebGL2 e JSPI no navegador."}
---

## Instalação no Foundry VTT V14

O **Isometric Maps** (`v0.7.0`) tem como alvo o **Foundry VTT V14** (`minimum: 14`, `verified: 14`). Cada versão já inclui o renderizador WebAssembly compilado, os editores de Mapas e Tokens embutidos carregados sob demanda (`0 B` transferidos durante a partida), o mapa de exemplo CC0 (`modules/foundry-isomap/maps/arcane-library.isomap.webp`) e a spritesheet de exemplo (`modules/foundry-isomap/tokens/kenney-adventurer.webp`).

1. Abra o Foundry VTT e acesse **Add-on Modules → Install Module**.
2. Cole a URL oficial do manifesto da [última versão](https://github.com/mascarenhas/foundry-isomap/releases):

```text
https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json
```

3. Clique em **Install**. Se preferir instalação manual, baixe `foundry-isomap.zip` na página de releases e extraia em `Data/modules/foundry-isomap/`.

> **Versão `v0.6.0` e compatibilidade retroativa:** a versão **v0.6.0** adota contêineres **WebP RFC 9649** (mapas `.isomap.webp` e tilesets/spritesheets `.webp`, ~70–79% menores com canal alpha sem perda e envio nativo no Foundry V14) e adiciona **editores de Mapas e Tokens embutidos** diretamente no Foundry VTT. Pacotes `.zip` legados (v1 e v2) e spritesheets/tilesets `.png` continuam legíveis em todo o stack. O Editor de Mapas (embutido ou independente) edita exclusivamente mapas `version: 2`; atualize mapas v1 antigos explicitamente com `isomap-editor --upgrade-v1`. O módulo **v0.4.0+** também suporta `lights[].optics` em v2 e `frameGrid` em spritesheets.

---

## Início rápido

1. Ative **Isometric Maps** em **Manage Modules** no seu mundo. Se for usar os editores embutidos de Mapas ou Tokens, você pode personalizar **Configure Settings → Isometric Maps → Editor asset folder** (padrão `worlds/<world-id>/isomap`; o Mestre ativo cria automaticamente as subpastas `maps/` e `tokens/`).
2. Crie uma Cena com grade **Quadrada** (*Square*) e configure tamanho de célula, distância e unidade (por exemplo, `100` px e `5 ft` ou `1,5 m`). A movimentação diagonal segue a configuração **Grid Diagonals** do mundo (`core.gridDiagonals`, que exige recarregar a página após alterar).
3. No campo **Background Image** da Cena (ou do Nível), clique no botão do cubo (**Browse for an isometric map bundle (.isomap.webp or legacy .zip)**) e escolha um pacote — por exemplo, `modules/foundry-isomap/maps/arcane-library.isomap.webp` — ou clique em **Create map** / **Edit map** como Mestre para abrir diretamente o Editor de Mapas em tela cheia. O módulo adiciona automaticamente o prefixo virtual `#` do Foundry (`#modules/foundry-isomap/maps/arcane-library.isomap.webp`) para distinguir pacotes isométricos de imagens planas.

![Campo de plano de fundo da Cena mostrando o caminho virtual # do pacote e o botão do cubo](/shots/13-scene-config-bundle.png)

4. Salve e visualize a Cena. O cliente do Mestre ajusta automaticamente as dimensões da Cena para corresponder à grade de células do mapa (uma célula de grade por célula isométrica). Mestres também podem reabrir o Editor de Mapas a qualquer momento pela ferramenta **Edit map** no grupo **Tokens**.
5. Arraste Atores da barra lateral para posicionar Tokens. Para vincular ou ajustar uma spritesheet isométrica ou ativar o movimento Semi-Fantasma (*Semi-Ghost*), abra a configuração do Token ou Prototype Token, vá na aba **Appearance** e preencha **Isometric Spritesheet** (por exemplo, `modules/foundry-isomap/tokens/kenney-adventurer.webp`, ou clique em **Edit spritesheet** para abrir o diálogo embutido do Editor de Tokens) ou marque **Semi-Ghost Movement**.

![Campo Isometric Spritesheet na aba Appearance da configuração de Token](/shots/03-token-config-field.png)

6. Para validar a visão de **Jogador**: ative **Token Vision** (e opcionalmente **Fog Exploration**) na Cena, dê permissão **Owner** a um jogador no Ator e ative **Vision** no Token. Ao entrar na Cena, o jogador seleciona automaticamente um token próprio e enxerga apenas pelas linhas de visão dele.

---

## Requisitos de navegador

Tanto o módulo do Foundry VTT quanto o **Editor de Mapas** e o **Editor de Tokens** no navegador exigem um navegador atualizado com **WebAssembly JavaScript Promise Integration (JSPI)** e **WebGL2**:

- **Navegadores compatíveis:** **Chrome**, **Edge** e outros navegadores baseados em Chromium, incluindo o cliente desktop Electron do Foundry VTT quando a aceleração 3D está ativada.
- **Ainda incompatíveis:** Firefox e Safari ainda não oferecem suporte completo ao runtime WebAssembly JSPI exigido.

### Ativando aceleração WebGL2 por hardware

Se o Chrome rodar sem aceleração gráfica, o módulo recai para renderização por CPU (SwiftShader) com um aviso único por página. Sem WebGL2, a Cena exibe um cartão de erro selecionável em vez de montar o canvas.

1. Abra `chrome://settings/system`.
2. Ative **Usar aceleração gráfica quando disponível** (*Use graphics acceleration when available*) e reinicie o navegador.
3. Abra `chrome://gpu` e confirme que **WebGL2** aparece como *Hardware accelerated* (em Linux e VMs, drivers Vulkan ou EGL também precisam estar funcionando).

---

## Configurações do cliente e desempenho

Abra **Configure Settings → Isometric Maps** para ajustar a qualidade gráfica em cada cliente:

| Configuração | Padrão | Comportamento |
|---|---|---|
| **Editor asset folder** *(mundo, Mestre)* | Em branco (`worlds/<world-id>/isomap`) | Pasta relativa ao diretório de dados do Foundry onde os editores embutidos enviam mapas `.isomap.webp` (`maps/`) e folhas de token `.webp` (`tokens/`) endereçados por hash. O Mestre ativo cria as subpastas automaticamente. |
| **Graphics quality** | **Medium** | Ajusta o teto de DPR da viewport 3D (`0.85` / `1.0` / `2.0`), resolução dos mapas de luz e visão no chão (`1.024` / `1.280` / `2.048` px), orçamento de sombras suaves v2 (`256` / `480` / `640` amostras) e amostras de visão (`6` / `8` / `12` em v2; `6` / `12` / `12` em v1). Pausa cintilação durante arraste/zoom em **Low** e **Medium**, mantendo textos e HUD nítidos em HiDPI. |
| **Performance metrics** | Desligado | Exibe FPS, tempo de quadro, resolução e contagem de quads (o Mestre também pode alternar direto na barra superior). Clique em **Copy** para copiar um resumo diagnóstico local, incluindo contadores de reaproveitamento de sprites (`spriteEmits`, `spriteUploads`, `spriteHits`). |
| **Flickering lights** | Ligado | Anima luzes de mapa e de token com efeitos de tocha, chama ou pulso. Tem efeito imediato. |
| **Wall cutaway** | Ligado | Esmaece paredes e objetos altos em primeiro plano perto de tokens selecionados quando cobrem o token ou o chão visível (restrito à superfície ativa em mapas v2 empilhados). |

### Cache persistente de atlas em OPFS

A renderização no Foundry mantém um cache local no Origin Private File System (OPFS) de `124 MiB` dividido em três partições LRU (`96 MiB` para até 256 spritesheets, `24 MiB` para até 32 atlas de mapa e `4 MiB` para bloodsplats). Os arquivos são revalidados com `no-cache` e indexados pelos bytes exatos baixados, reconstruindo automaticamente após qualquer edição em `.isomap.webp`/`.webp` (ou `.zip`/`.png` legados) sem limpeza manual. Spritesheets iniciais pré-aquecem em paralelo antes do primeiro quadro para evitar flashes de peões provisórios. Se o OPFS não estiver disponível ou estiver bloqueado, o módulo usa memória volátil de forma transparente.

---

## Solução de problemas

- **O mapa sumiu depois que cancelei um recarregamento do navegador:** clique uma vez ou pressione uma tecla para restaurar a visualização local e **recarregue a página antes de continuar jogando**. O Foundry V14 fecha o socket com o servidor assim que a navegação começa, mesmo ao clicar em **Stay**, portanto alterações feitas depois não chegam ao servidor até recarregar.
- **Tela preta para o jogador com Token Vision ativa:** verifique se o jogador possui ao menos um Token no Nível atual com **Vision** ativada (ou uma fonte de luz visível). Se o token estiver Cego (*Blinded*) ou escavando (*Burrowing*) com visão zero, seu próprio sprite e ícones de condição permanecem visíveis para que o jogador clique com o botão direito e remova a condição em **Status Effects**.
- **Aviso de grade não quadrada:** células isométricas são quadradas. Cenas hexagonais ou sem grade exibem um aviso porque as medições do Foundry não coincidem com as células do mapa.
- **Erro de pacote ausente ou corrompido:** um cartão selecionável substitui a viewport exibindo exatamente o erro de carregamento ou validação para facilitar a cópia.

Pronto para a mesa? Continue para o [Guia de Uso](/pt-br/guide/) com todos os gestos, atalhos, regras de movimento e ferramentas do Mestre, ou abra um exemplo ao vivo no [Editor de Mapas](/pt-br/editor/?sample=scifi).
