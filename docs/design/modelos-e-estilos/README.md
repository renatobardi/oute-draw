# Modelos e estilos: protótipos

Referência visual do épico [#405](https://github.com/renatobardi/oute-draw/issues/405). São protótipos feitos em 27/12/2026 para decidir a
direção, não telas prontas: as posições das cenas foram postas à mão e os textos são de exemplo. Quando a imagem e a issue
discordam, vale a issue.

## Regra que organiza tudo

- **Modelo** guarda código com papéis e nunca uma cor.
- **Estilo** guarda aparência e nunca move um nó.
- **Vista** (plana ou isométrica) muda a projeção e nunca o conteúdo.

## Imagens

| Imagem | O que mostra | Issues |
|---|---|---|
| [`seis-estilos.png`](prints/seis-estilos.png) | Anotação, Padrão, Quadro branco, Editorial, Retrô e Blocos, com o mesmo fluxo | [#423](https://github.com/renatobardi/oute-draw/issues/423), [#431](https://github.com/renatobardi/oute-draw/issues/431), [#432](https://github.com/renatobardi/oute-draw/issues/432), [#450](https://github.com/renatobardi/oute-draw/issues/450) |
| [`giz-de-cera.png`](prints/giz-de-cera.png) | O rascunho sujo, como desenho de criança | [#433](https://github.com/renatobardi/oute-draw/issues/433), [#434](https://github.com/renatobardi/oute-draw/issues/434), [#435](https://github.com/renatobardi/oute-draw/issues/435) |
| [`isometrico.png`](prints/isometrico.png) | A vista isométrica de um diagrama | [#446](https://github.com/renatobardi/oute-draw/issues/446) a [#449](https://github.com/renatobardi/oute-draw/issues/449) |
| [`cena-salas.png`](prints/cena-salas.png) | Ciclo em salas, com o kit de escritório e pessoas | [#452](https://github.com/renatobardi/oute-draw/issues/452), [#458](https://github.com/renatobardi/oute-draw/issues/458) |
| [`cena-objeto-central.png`](prints/cena-objeto-central.png) | Objeto central com chamadas, no acabamento Vivo | [#455](https://github.com/renatobardi/oute-draw/issues/455), [#457](https://github.com/renatobardi/oute-draw/issues/457) |
| [`cena-cidade.png`](prints/cena-cidade.png) | Sistema como cidade | [#454](https://github.com/renatobardi/oute-draw/issues/454), [#459](https://github.com/renatobardi/oute-draw/issues/459) |
| [`acabamento-pixel.png`](prints/acabamento-pixel.png) | A mesma cidade no acabamento Pixel | [#456](https://github.com/renatobardi/oute-draw/issues/456) |

`seis-estilos.png` é ilustração, não saiu do canvas. A folha é interpretação própria a partir de nomes de estilos; não é imagem de
outro produto. O "Padrão" continua a ser o "Padrão do Draw" que já existe, e os ajustes de cada estilo estão na #423. As outras saíram de elementos nativos do canvas. O pixel é a cidade pintada em baixa resolução e ampliada sem
suavizar.

## Fontes

`fontes/*.json` traz a lista de elementos de cinco protótipos, no formato que o canvas lê, com coordenadas arredondadas. Serve para
medir proporção, cor e ordem de pintura. Não é código de produção nem modelo do catálogo.

| Fonte | Elementos |
|---|---|
| `isometrico.json` | 70 |
| `giz-de-cera.json` | 57 |
| `cena-objeto-central.json` | 127 |
| `cena-salas.json` | 353 |
| `cena-cidade.json` | 510 |

## O que os protótipos ensinaram

- **Projeção:** `X = (x − y) · 0,866` e `Y = (x + y) · 0,5 − z`, com o nó quadrado. O topo do bloco é um losango nativo, que aceita o
  nome dentro. Os blocos são pintados por `x + y` crescente. A ponta de seta que chega por trás de um bloco recua a altura dele,
  senão some.
- **Peso:** uma cena com formas soltas passa de 500 elementos. Por isso cada peça deve entrar como uma figura só (#451).
- **Giz de cera:** no SVG do servidor, o traço livre sai bem mais fino que no editor (#433). A imagem é a do editor, com a fonte Gochi
  Hand, que ainda não está no projeto.
- **Não testado:** arrastar um bloco isométrico no editor com setas presas. É o objeto da #446.

O código dos 17 primeiros modelos está nas issues [#419](https://github.com/renatobardi/oute-draw/issues/419) e
[#420](https://github.com/renatobardi/oute-draw/issues/420).
