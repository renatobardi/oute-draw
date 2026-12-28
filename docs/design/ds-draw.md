# O DS do Kubo no Draw

O Draw usa o design system do Kubo como modelo. O Kubo é outra aplicação, separada: foi a primeira a ter um DS, e os produtos seguintes partem dele. Este documento lista o que o Draw mudou ou acrescentou em relação ao modelo, o motivo e a situação de cada item.

Nada aqui volta para o Kubo. Um desvio do Draw é uma decisão do Draw.

- **Referência do Kubo:** [`renatobardi/kubo`, `docs/design/v3/`](https://github.com/renatobardi/kubo/tree/main/docs/design/v3). A pasta `mvp/` de lá virou histórico em 2026-07-15.
- **Referência do Draw:** [`draw-v1/`](draw-v1/README.md), aprovada em 12/12/2026.
- **Última comparação:** 22/12/2026, Kubo no commit `2a05a08`.

## Situações

| Situação | Significado |
| --- | --- |
| **Extensão do Draw** | O Kubo não tem; o Draw precisa por causa do produto. Não é desvio. |
| **Desvio decidido** | O Kubo tem de um jeito e o Draw faz de outro, com decisão registrada. |
| **A alinhar** | O Draw diverge sem motivo registrado. A issue citada alinha ou transforma em desvio decidido. |

## Tokens

Os três arquivos de `web/src/ui/tokens/` (e a cópia sem escopo em `docs/design/draw-v1/tokens/`) vêm de `docs/design/v3/tokens/` do Kubo. As diferenças são duas, as duas em `typography.css`:

| Item | Kubo v3 | Draw | Motivo | Situação |
| --- | --- | --- | --- | --- |
| Escopo da tipografia de base | regras em `body`, `h1`–`h4`, `button` e `*` | as mesmas regras, só dentro de `.ui-theme` | O motor de canvas traz o próprio CSS. Regra global no `body` e no `*` mudava as telas dele | Extensão do Draw |
| `--font-jp` | declarada (resíduo do logo antigo; o Kubo já marcou para remover) | removida | Nenhuma tela usa | Desvio decidido ([#233](https://github.com/renatobardi/oute-draw/issues/233)) |

`colors.css` e `radius.css` são idênticos aos do Kubo.

Para conferir de novo, com o Kubo clonado ao lado:

```bash
for f in colors radius typography; do diff ../kubo/docs/design/v3/tokens/$f.css web/src/ui/tokens/$f.css; done
```

A saída esperada é só o bloco de `typography.css` descrito acima.

## Acrescentado pelo Draw

Tudo em `web/src/ui/theme.css`, fora dos arquivos de token do Kubo.

| Item | O que é | Motivo | Situação |
| --- | --- | --- | --- |
| Reset mínimo em `.ui-theme` | `box-sizing`, margens e fontes de formulário, com `:where()` em `@layer base` | O preflight do Tailwind não pode entrar: quebraria o CSS do motor de canvas. Com especificidade zero, qualquer utilitário vence | Extensão do Draw |
| Papéis semânticos | 18 tokens `--role-<papel>`, `--role-<papel>-soft` e `--role-<papel>-group`, claro e escuro | O conteúdo do diagrama tem cor com significado (Externo, Serviço, Segurança, Dados, Mensageria, Destaque). No Kubo a cor de interface é só stone | Extensão do Draw |
| Papel do canvas | `--canvas-background`, `--canvas-dot` | O fundo do desenho não é o `--background` da interface | Extensão do Draw |
| Presença e laser | `--presence-blue`, `--presence-sakura`, `--laser` | Cursores de outras pessoas e o laser da apresentação | Extensão do Draw |
| Apelidos de raio | `rounded-card` (= `--radius-2xl`) e `rounded-control` (= `--radius-4xl`) | Nome pelo uso, não pelo tamanho | Extensão do Draw |
| Texto sobre o tom destrutivo | `--destructive-ink`: o texto do botão tingido e do aviso de erro | Com `--destructive` o texto dava 4,39:1 no claro e 3,15:1 no escuro sobre o próprio tom; o mínimo é 4,5:1 ([decisão de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/240#issuecomment-7958726973)) | Extensão do Draw |
| Anel de foco | `--focus-ring`: um tom mais escuro que `--ring` no claro; o próprio `--ring` no escuro | `--ring` a 50%, como na receita, ficava abaixo de 2,6:1 no claro; o mínimo é 3:1 (mesma decisão) | Extensão do Draw |
| Texto secundário sobre `muted` | `--muted-foreground-on-muted`: dentro de uma superfície `bg-muted`, no tema claro, o texto `muted-foreground` fica um tom mais escuro | O par do modelo dá 4,41:1; o mínimo é 4,5:1 ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/240#issuecomment-7967127731)). Sobre o branco nada muda | Extensão do Draw |
| Borda de controle | `--control-border`: a borda de campo de texto, área de texto, seletor e botão contornado | `--input` e `--border` davam 1,26:1 no claro e 1,25:1 a 1,48:1 no escuro; o mínimo é 3:1 ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/240#issuecomment-7961375634)). Os dois tokens do modelo continuam nas divisórias e superfícies | Extensão do Draw |
| Seletor em pílula | `Segmented` e `SegmentedItem`: duas ou mais opções lado a lado, uma marcada (Abertos/Resolvidos, Desenho/Documento, Grade/Lista, abas de "Gerar diagrama") | O padrão se repetia em cinco telas, cada uma com as classes escritas à mão e alturas diferentes. O item cresce quando o rótulo quebra em duas linhas | Extensão do Draw |
| Opção de painel | `OptionChip`: opção de um grupo que quebra em linhas (estilo, espessura, papel); só a marcada tem fundo, borda e `shadow-sm` | O padrão estava escrito à mão em quatro lugares do editor, com alturas e recuos diferentes | Extensão do Draw |
| Menu | `MENU_SURFACE` e `MenuItem`: superfície de canto 14,4 px com borda e sombra; item de 36 px, canto 12 px, com ícone e atalho opcionais; item destrutivo com fundo vermelho claro no hover | O modelo não define menu. Os três menus do app (cartão do desenho, menu do editor, menu de contexto) tinham duas aparências; valem as do editor ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/236#issuecomment-7965233957)) | Extensão do Draw |
| Barra de rolagem no escuro | `scrollbar-color` explícito em `.dark` | O Firefox desenha a barra clara mesmo com `color-scheme: dark` | Extensão do Draw |

## Cor fora da stone

No Kubo, o rosa da sakura (`#f4c9d4`) é a única cor fora da paleta stone e vale só para o logo.

No Draw, o rosa também aparece em **conteúdo**: o papel Destaque, a nota do diagrama e os chips da home que mostram os papéis. Ele **não** entra em botão, navegação, estado nem anel de foco; ali vale a regra do Kubo.

Situação: **Extensão do Draw**, por [decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/233#issuecomment-7949982481).

## Marca

| Item | Kubo v3 | Draw | Situação |
| --- | --- | --- | --- |
| Desenho da sakura | 5 pétalas, estames e ponto central | o mesmo desenho (`Sakura` em `web/src/ui/components.tsx`) | Igual |
| Palavra | "Kubo" | "Draw" | Desvio decidido (`draw-v1`, seção 1) |
| Frase | "The art of getting things done" | "Pense junto. Mostre pronto." | Desvio decidido (`draw-v1`, seção 1) |
| Variantes do logo | `full`, `mark` e `glyph` | só a completa; a `mark` existe como favicon | Fora de escopo: nenhuma tela do Draw usa as outras |
| Favicon | sakura rosa em quadrado quase preto | o mesmo | Igual ([#232](https://github.com/renatobardi/oute-draw/issues/232)) |

## Componentes

`web/src/ui/components.tsx` contra `docs/design/v3/components/` do Kubo.

| Componente | Kubo v3 | Draw | Motivo | Situação |
| --- | --- | --- | --- | --- |
| Dialog, elemento | `div` com véu | `<dialog>` nativo aberto com `showModal()` | Foco preso e Esc sem código próprio | Desvio decidido (`draw-v1`, seção 2) |
| Dialog, véu | preto a 50% | preto a 35% | O desenho atrás continua legível | Desvio decidido (`draw-v1`, seção 2) |
| Dialog, título | 18 px, peso 600 | 16 px, peso 500 | Mesmo tamanho do título de card | Desvio decidido (`draw-v1`, seção 2) |
| Dialog, teclado | não trata | `keys.ts` e `backdrop.ts` barram tecla, recorte e colagem que iriam para o canvas | O motor de canvas escuta o teclado no documento inteiro | Extensão do Draw |
| Dialog, X e rodapé | X no canto e `footer` | os mesmos. O X vem depois do conteúdo no DOM, para o foco inicial cair no primeiro controle da janela | — | Igual |
| Select | lista própria em popover | `<select>` nativo, com a altura, o raio, a borda e o fundo da receita | Já traz teclado e leitor de tela, e no celular abre o seletor do sistema | Desvio decidido ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/234#issuecomment-7958078537)) |
| Button | 4 tamanhos, 4 de ícone, 6 variantes | os mesmos | — | Igual |
| Badge, Switch, Skeleton, Tooltip | receitas da `v3` | as mesmas medidas | — | Igual |
| Card, cabeçalho | título, descrição em 12 px e `CardAction` à direita | os mesmos | — | Igual |
| Card, raiz | coluna com `gap` e `py` de 24 px; o conteúdo só traz o recuo lateral | só a superfície (anel, raio, fundo); cada tela põe o próprio recuo | As telas que usam `Card` passam `p-5`, `p-6`, `overflow-hidden` ou, nas tabelas, `overflow-x-auto` direto na raiz | Desvio decidido: tabelas e miniaturas precisam do conteúdo encostado na borda ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/236#issuecomment-7965720912)) |
| Textarea, medidas | mínimo de 64 px, recuo de 12 px, raio `--radius-xl` | os mesmos | — | Igual |
| Textarea, alça de redimensionar | não tem | alça vertical | No Kubo o campo é de conversa; no Draw ele recebe código e descrições longas, e a alça deixa ver mais linhas | Desvio decidido ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/234#issuecomment-7958666592)) |

## Navegação

| Item | Kubo v3 | Draw | Situação |
| --- | --- | --- | --- |
| Tokens `--sidebar-*` | usados pela barra lateral | os mesmos, com utilitário do Tailwind (`bg-sidebar`, `border-sidebar-border`…) | Igual |
| Item ativo e fundo da barra | `--sidebar-accent` no ativo, `--sidebar` no fundo, `--sidebar-border` na borda | os mesmos | Igual, por [decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/235#issuecomment-7949982839) |
| Marcação do item ativo | só o fundo e o peso do texto | os mesmos, mais uma barra de 2 px em `--sidebar-primary` à esquerda | Desvio decidido ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/235#issuecomment-7958787642)): o fundo sozinho tem 1,04:1 de contraste |
| Botão primário | um por tela, no cabeçalho da página | "Novo desenho" só no cabeçalho, em todas as telas do workspace | Igual (mesma decisão) |
| Altura do item, ícone em todo item, rodapé da barra, gatilho no cabeçalho | 32 px, ícone de 16 px sempre, linha clicável com avatar quadrado, gatilho e divisor | 36 px, ícone só nas coleções, avatar redondo com tema e "Sair", sem gatilho no desktop (a barra não recolhe) | Desvio decidido ([decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/235#issuecomment-7960792735)) |
| Navegação a 390 px | barra de abas embaixo | gaveta lateral | Desvio decidido ([mesma decisão](https://github.com/renatobardi/oute-draw/issues/235#issuecomment-7949982839)): as coleções têm tamanho variável e não cabem em abas fixas |
| Tokens `--chart-*` | gráficos monocromáticos | copiados, sem uso | Fora de escopo: o Draw não tem gráfico. Ficam para o arquivo continuar igual ao do Kubo |

## Tamanhos de fonte

Por [decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/236#issuecomment-7962626599), a interface usa só a escala abaixo. Não se escreve tamanho à mão (`text-[13px]`).

| Classe | Tamanho | Uso |
| --- | --- | --- |
| `text-2xs` | 10 px | Só etiquetas em caixa-alta (mono, 0,08em) e contadores |
| `text-xs` | 12 px | Texto de apoio, meta, iniciais de avatar |
| `text-sm` | 14 px | Corpo e rótulos: o tamanho padrão |
| `text-base` | 16 px | Título de card e de janela |
| `text-xl` | 20 px | Título de página |

Três lugares ficam fora da escala, de propósito:

- **Dentro do diagrama:** nome do nó em 13, 15 ou 17 px, legenda em 11 px e etiquetas em 10 px. São do desenho, não da interface ([`draw-v1/README.md`](draw-v1/README.md), seção 5).
- **Home pública:** o título principal (44 px, 64 px em tela larga) e os títulos de seção (32 e 40 px). É a escala da página de entrada.
- **Marca, cartão de início e cabeçalho do Perfil:** `text-lg` (18 px) na palavra "Draw" e no nome da pessoa; `text-2xl` (24 px) no título do cartão de início e nas iniciais do avatar grande.

## Classes em conflito

`cn` (`web/src/ui/cn.ts`) só junta as classes; não resolve conflito. Se um componente do DS já define uma propriedade (cor do texto, fundo, borda, raio, altura, recuo, peso da fonte) e quem usa passa outra classe da mesma propriedade, vence a que o CSS gerado declarar por último, o que não dá para prever lendo o código.

A regra:

- Para trocar uma propriedade que o componente já define, use a variante ou a propriedade do componente (`variant`, `size`, `selected`, `destructive`).
- Se não houver, marque a classe como importante (`!text-muted-foreground`). É o único uso admitido de `!`.
- Classes de propriedades que o componente não define (largura, margem, `flex-1`, `truncate`) passam direto em `className`.

Uma biblioteca de resolução de conflito não foi adotada: os nomes próprios do Draw (`rounded-control`, `text-2xs`, `ring-focus-ring`) teriam de ser ensinados a ela, e um erro nessa configuração apaga classe em silêncio.

## Campo e botão desabilitados

Controle desabilitado fica com 50% de opacidade (40% nas opções dos painéis), e a borda e o texto caem abaixo dos mínimos de contraste. É o esperado: a WCAG dispensa de contraste o componente inativo (critérios 1.4.3 e 1.4.11). Não há token próprio para o estado.

## Botões fora do `Button`

A regra é usar `Button`, `SegmentedItem`, `OptionChip` e `MenuItem`. Ficam como `<button>` escrito à mão só os casos abaixo, em que o elemento clicável não é um botão do DS. O teste `web/test/raw-buttons.test.mjs` fixa a lista: um `<button>` novo fora dela falha.

| Padrão | Onde | Por que fica |
| --- | --- | --- |
| Botão de ferramenta do editor | `editor/Chrome.tsx` (`IconButton`), `editor/DiagramStylePanel.tsx` | Componente próprio da barra de ferramentas: quadrado, com estado pressionado e dica com atalho |
| Amostra de cor | `editor/Properties.tsx`, `pages/workspace/Profile.tsx` (cor do avatar) | Círculo pintado com a cor, com anel quando marcado |
| Linha de lista | `editor/Panels.tsx`, `editor/LiveMap.tsx` (três), `editor/Comments.tsx` (conversa), `document/DocumentPane.tsx`, `pages/workspace/Bell.tsx` | Linha inteira clicável, com mais de um texto dentro |
| Cartão clicável | `pages/workspace/NewDrawing.tsx` (um: "Em branco", "Descrever para a IA" e "Colar código"), `gallery/Gallery.tsx` (um: o cartão de cada modelo), `editor/StartCard.tsx` (dois), `pages/workspace/dialogs.tsx` | Cartão com título, descrição ou miniatura |
| Item da grade de ícones | `editor/IconLibrary.tsx` (dois: inserir e remover) | Ícone com o nome embaixo; o remover é um ponto no canto |
| Item da barra lateral | `pages/workspace/Sidebar.tsx` | Item de navegação com barra e contador ([decisão de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/235#issuecomment-7960792735)) |
| Bloco da pessoa na barra lateral | `pages/workspace/Sidebar.tsx` | Avatar, nome e cargo numa linha clicável que abre o Perfil |
| Marcador de comentário | `editor/Comments.tsx` | Balão numerado sobre o desenho |
| Miniatura de slide | `editor/Presentation.tsx` | Imagem clicável |
| Link em linha | `editor/CodePanel.tsx` | Texto de erro que leva à linha do código |

## Sombra

O modelo quase não usa sombra: card e painel se definem pelo anel de 1 px. O Draw segue isso e admite sombra só no que flutua sobre outro conteúdo. Um teste (`web/test/surface-scale.test.mjs`) falha se aparecer sombra fora desta lista.

| Classe | Onde | Exemplos |
| --- | --- | --- |
| nenhuma | Card, painel ancorado, tabela, prévia de imagem: anel de 1 px (`ring-1 ring-foreground/10`) ou borda | Cards do workspace, painel de comentários, prévia da exportação |
| `shadow-sm` | Opção marcada de um seletor, e barra fixa que flutua sobre o desenho | `SegmentedItem`, opções dos painéis, barra de ferramentas, zoom, propriedades |
| `shadow-md` | Só o marcador de comentário sobre o desenho | Balão numerado |
| `shadow-lg` | Superfície que abre por cima do conteúdo e fecha depois | Menus, popovers, aviso do canto, barra da chamada, gaveta e painel a 390 px, cartão de início |

Três sombras escritas à mão ficam, cada uma com o motivo: o polegar do `Switch` (receita do modelo), o halo do laser na apresentação (efeito, não elevação) e a sombra longa da prévia na home pública (página de entrada).

## Raio

Os tokens são os do modelo (`web/src/ui/tokens/radius.css`). A regra é por tipo de superfície:

| Raio | Onde |
| --- | --- |
| `rounded-control` / `rounded-4xl` (20,8 px) | Botões, campos, seletores, janelas, barras flutuantes do editor, cartão de início |
| `rounded-card` / `rounded-2xl` (14,4 px) | Cards, painéis, menus, popovers |
| `rounded-xl` (12 px) | Item dentro de uma superfície: item de menu, linha de lista, área de texto |
| `rounded-lg` (8 px) | Bloco dentro de uma superfície: aviso, alerta, caixa de informação, prévia, item da barra lateral |
| `rounded-md` (6 px) | Miniatura e tecla |
| `rounded-full` | Avatar, ponto, etiqueta |

Raio escrito à mão só no marcador de comentário, que tem forma de balão (três cantos redondos e um reto). O mesmo teste cobre isso.

## E-mails

O Draw envia dois e-mails: o convite para um workspace e o aviso de menção. Os textos ficam em `internal/server/email.go` e as páginas em `internal/server/email/`. Cada um vai como texto puro e como página; o leitor mostra a que souber.

| Item | Regra |
| --- | --- |
| Estrutura | Marca, um card de até 560 px, um botão primário, rodapé com a frase da marca. As peças comuns estão em `base.html` |
| Cor | Os tokens do DS em hexadecimal, porque há leitor de e-mail que não entende `oklch` nem `var()`: `foreground` `#0c0a09`, `primary` `#1c1917`, `muted-foreground` `#79716b`, `border` `#e7e5e4`, `muted` `#f5f5f4`, fundo `#fafaf9`. O tema escuro entra por `prefers-color-scheme`, no leitor que o respeita |
| Fonte | Inter, se a pessoa a tiver; senão, a do sistema. A fonte não vai no e-mail |
| Tamanho | A escala da interface: título 20 px, corpo 14 px, apoio 12 px |
| Marca | A do favicon (sakura rosa no quadrado escuro): aparece em fundo claro e escuro |
| Imagem | PNG dentro da própria mensagem (`cid:`). Abrir o e-mail não pede nada a servidor nenhum, e a imagem não depende do proxy |
| Ilustração | Só no convite, que chega uma vez. O aviso de menção se repete, e nele o destaque é o comentário |
| Texto de pessoa | Nome, título e comentário passam por `mailText` e pelo escape do `html/template`. Um teste confere com entrada hostil |

A fonte da ilustração é `email/convite.html`, nesta pasta, com nomes inventados. Para gerar os PNGs de novo: `node docs/design/email/render.cjs`. Para ver os e-mails no navegador:

```bash
DRAW_EMAIL_PREVIEW=/tmp go test ./internal/server -run TestEmailPreview
```

Situação: **Extensão do Draw**.

## Uso nas telas

Botão cru, tamanho de fonte fora da escala, sombra e raio arbitrários não são desvio do DS: são telas que não usam o DS ([#236](https://github.com/renatobardi/oute-draw/issues/236)). As regras estão nas seções acima, e três testes falham quando uma tela sai delas: `raw-buttons.test.mjs`, `font-scale.test.mjs` e `surface-scale.test.mjs`, em `web/test/`.
