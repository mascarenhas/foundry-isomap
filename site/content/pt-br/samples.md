---
{"title":"Amostras e Recursos CC0","description":"Baixe pacotes de mapas isométricos e spritesheets de tokens em domínio público (CC0 1.0) para Foundry VTT V14 ou abra tudo direto no Editor de Mapas e no Editor de Tokens no navegador."}
---

Todos os pacotes de mapa e spritesheets de token desta página estão dedicados ao domínio público sob **CC0 1.0 Universal**. Abra qualquer amostra diretamente no navegador sem instalar nada, ou baixe os arquivos RFC 9649 **`.isomap.webp`** e **`.webp`** (~70–79% menores que PNG/ZIP com canal alpha sem perda, prontos para envio direto pelo `FilePicker` do Foundry VTT V14) para o seu mundo.

---

## Pacotes de mapas (`.isomap.webp`)

| Pacote de mapa | Esquema | Grade e projeção | Destaques | Ações |
|---|---|---|---|---|
| **Masmorra Sci-Fi** | `version: 2` | `76 × 54` (`256 × 128` 2× HiDPI, `sheets/terrain.webp` e `sheets/props.webp` autodescritivos embutidos, ~1,0 MB) | Lago subterrâneo alagado (`-1.5`) sob passarelas `catwalk` (`0.0`, 1,5 célula acima do lago), cisterna rebaixada (`-2.5`), 8 ligações verticais de escada/guincho, 29 luzes, 13 interruptores do Mestre no mapa, 10 features alternáveis (pontes, barreiras de laser, balsa de cabo, blecaute), 12 portas dupla-face incluindo 3 dutos secretos e padrões `ISOT` v2 curados para todos os 110 tiles | [Abrir no Editor de Mapas](/pt-br/editor/?sample=scifi) · [Baixar `scifi-dungeon.isomap.webp`](/samples/scifi-dungeon.isomap.webp) |
| **Biblioteca Arcana** | `version: 2` | `24 × 24` (`128 × 64` padrão, `sheets/kenney.webp` embutido, ~205 KB) | Biblioteca de pedra com várias salas, tileset autodescritivo `ISOT` v2 embutido, estantes, pilares, portas pareadas e luzes quentes de velas criadas com os pacotes CC0 do Kenney | [Abrir no Editor de Mapas](/pt-br/editor/?sample=library) · [Baixar `arcane-library.isomap.webp`](/samples/arcane-library.isomap.webp) |

![Mapa completo 76 por 54 da Masmorra Sci-Fi com salas, passarelas, lasers verdes e marcadores dourados de portas secretas](/shots/55-scifi-overview.png)

---

## Spritesheets de tokens (`.webp`)

Todos os WebPs de token usam cor lossy q90 com **canal alpha sem perda** (~69% menores no conjunto que PNG) e embutem metadados **`ISOS`** em um chunk RIFF RFC 9649. As sete folhas da Masmorra Sci-Fi definem `tile_size` explícito para reamostragem linear automática, enquanto **Aventureiro Kenney** omite `tile_size` e escala pelo valor nominal legado `128` (`map.tileWidth / 128`).

| Token | Papel e categoria | Grade | Quadro e âncora | `tile_size` | Animações | Ações |
|---|---|---|---|---|---|---|
| **Aventureiro Kenney** | Herói clássico de masmorra (8 dir.) | `11 × 8` | `62 × 79`, `[31, 72]` | omitido (nominal `128`) | `idle`, `run` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=kenney) · [Baixar WebP](/samples/kenney-adventurer.webp) |
| **Duster** | Vanguarda de sobretudo (`pc_full`, 8 dir.) | `22 × 8` (`4224 × 1792`) | `192 × 224`, `[96, 184]` | `246` | `idle`, `run`, `jump`, `prone`, `unconscious` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=duster) · [Baixar WebP](/samples/duster.webp) |
| **Wraith** | Lâmina furtiva encapuzada (`pc_full`, 8 dir.) | `22 × 8` (`4224 × 1792`) | `192 × 224`, `[96, 184]` | `259` | `idle`, `run`, `jump`, `prone`, `unconscious` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=wraith) · [Baixar WebP](/samples/wraith.webp) |
| **Doc** | Médico tático com rifle (`pc_full`, 8 dir.) | `22 × 8` (`4224 × 1792`) | `192 × 224`, `[96, 184]` | `249` | `idle`, `run`, `jump`, `prone`, `unconscious` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=doc) · [Baixar WebP](/samples/doc.webp) |
| **Preserved** | Minerador encharcado (`npc_simple`, 4 dir.) | `16 × 4` (`3072 × 896`) | `192 × 224`, `[96, 184]` | `278` | `idle`, `run` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=preserved) · [Baixar WebP](/samples/preserved.webp) |
| **Preserved Mercenary** | Soldado blindado com malho (`npc_simple`, 4 dir.) | `16 × 4` (`3072 × 896`) | `192 × 224`, `[96, 184]` | `237` | `idle`, `run` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=preserved_mercenary) · [Baixar WebP](/samples/preserved_mercenary.webp) |
| **Smoca** | Androide de manutenção retrô (`npc_simple`, 4 dir.) | `16 × 4` (`3072 × 896`) | `192 × 224`, `[96, 184]` | `267` | `idle`, `run` | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=smoca) · [Baixar WebP](/samples/smoca.webp) |
| **Sparky** | Quadrúpede gigante de 3 olhos (`2 × 2`, 4 dir.) | `14 × 4` (`3136 × 672`) | `224 × 168`, `[112, 128]` | `256` | `idle`, `run` (escala `×2` em Token `2 × 2`) | [Abrir no Editor de Tokens](/pt-br/tokens/?sample=sparky) · [Baixar WebP](/samples/sparky.webp) |

> **Dica:** clique em **Testar Visão** no [Editor de Mapas](/pt-br/editor/?sample=scifi) para posicionar automaticamente um token observador na hora, ou arraste qualquer `.webp` (ou `.png` legado) de token sobre o canvas para experimentar pegadas `1 × 1` ou `2 × 2`, recorte de paredes, sombras e linhas de visão ao vivo.

---

## Como carregar as amostras no Foundry VTT V14

`arcane-library.isomap.webp` e `kenney-adventurer.webp` já vêm embutidos em toda instalação do módulo (`modules/foundry-isomap/maps/arcane-library.isomap.webp` e `modules/foundry-isomap/tokens/kenney-adventurer.webp`).

Para carregar a **Masmorra Sci-Fi** e seus sete tokens no Foundry VTT V14:

1. Envie `scifi-dungeon.isomap.webp` diretamente pelo `FilePicker` do Foundry (ou copie para a pasta de dados do Foundry, por exemplo `Data/maps/scifi-dungeon.isomap.webp`).
2. Envie ou copie os arquivos `.webp` dos tokens para `Data/tokens/isomap/`.
3. Crie uma Cena de grade **Quadrada** (por exemplo, `2 m` por célula), clique no botão do cubo em **Background Image** e escolha `maps/scifi-dungeon.isomap.webp` (salvo como `#maps/scifi-dungeon.isomap.webp`).
4. Na aba **Appearance** do Prototype Token de cada Ator, defina **Isometric Spritesheet** como `tokens/isomap/<nome>.webp` (ou clique em **Edit spritesheet** para ajustar ao vivo no Foundry). Para **Sparky**, defina as dimensões do Token como `2 × 2`.

---

## Créditos e licenças

- **Biblioteca Arcana e Aventureiro Kenney:** criados com os pacotes *Isometric Dungeon* e *Isometric Library* de [Kenney](https://www.kenney.nl), sob [CC0 1.0 Universal (Domínio Público)](https://creativecommons.org/publicdomain/zero/1.0/).
- **Masmorra Sci-Fi e 7 Spritesheets (`duster`, `wraith`, `doc`, `preserved`, `preserved_mercenary`, `smoca`, `sparky`):** criados para o projeto de exemplo do `foundry-isomap` e dedicados ao domínio público sob [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/).
- **Runtime e avisos de terceiros:** as licenças do runtime no navegador e dos componentes embutidos (incluindo `libwebp v1.6.0` integrado) estão em [Avisos de Terceiros](/THIRD_PARTY_NOTICES.md) ([titan-cui](/licenses/titan-cui.txt), [titan-gpu](/licenses/titan-gpu.txt), [fonte Inter](/licenses/LICENSE-Inter.txt)).
- **Privacidade:** abrir ou baixar amostras busca apenas arquivos estáticos. Arquivos locais abertos ou exportados nunca saem do navegador.
