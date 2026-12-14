# Linguagem de diagrama

No painel **Código do diagrama** (botão `<>` do editor, ou "Colar código" em "Novo desenho") o
diagrama é escrito e o layout é automático. "Aplicar" (ou Ctrl+Enter) desenha.

```
// comentário
estilo direcao: direita

navegador "Navegador" [icone: globo, papel: externo]

grupo "oute-server · host" papel: externo {
  nginx [icone: servidor]
  grupo "LXC draw-prd" papel: servico {
    proxy "oauth2-proxy" [icone: escudo, papel: seguranca]
    app "oute-draw" [icone: cubo]
  }
}

navegador > nginx : HTTPS
nginx > proxy > app
app --> navegador : WebSocket
```

## Regras

Uma instrução por linha (ou separadas por `;`). Erros dizem a linha e a coluna.

| O quê | Como |
|---|---|
| Nó | `id "Rótulo" [icone: nome, legenda: "texto", papel: nome]`. Sem rótulo vale o id; sem ícone o nó é uma caixa; a legenda fica embaixo do nome |
| Grupo | `grupo "Nome" papel: nome { … }`; grupos aninham (até 8 níveis) |
| Conexão | `a > b : rótulo`; `-->` é assíncrona (tracejada); `a > b > c` encadeia. Os dois lados são nós declarados |
| Rótulo da conexão | Vai até o fim da linha; com aspas pode ter ` //` |
| Estilo | `estilo chave: valor, …` ou `estilo { … }` |
| Comentário | `//` |

Tetos: 20.000 caracteres, 300 nós, 600 conexões.

### Inglês

`group`, `style`, `icon`, `caption`, `role` e os valores em inglês valem do mesmo jeito. Acentos são opcionais
(`servico` ou `serviço`).

### Papéis

`externo` · `servico` · `seguranca` · `dados` · `mensageria` · `destaque`
(`external`, `service`, `security`, `data`, `messaging`, `highlight`). Sem papel, o nó usa o do
grupo; sem nenhum, `externo`.

### Ícones

| PT | EN | PT | EN |
|---|---|---|---|
| globo | globe | rede | network |
| servidor | server | celular | phone |
| escudo | shield | computador | monitor |
| cubo | box | codigo | code |
| banco | database | terminal | terminal |
| usuario | user | relogio | clock |
| usuarios | users | engrenagem | gear |
| nuvem | cloud | ia | ai |
| fila | queue | funcao | function |
| chave | key | disco | disk |
| cadeado | lock | conteiner | container |
| email | mail | arquivo | file |
| pasta | folder | | |

**Marcas e ícones do time.** Além dos genéricos da tabela, `icone` aceita:

| O quê | Como escrever |
|---|---|
| Marca de tecnologia ([Simple Icons](https://simpleicons.org)) | o nome ou o slug: `docker`, `PostgreSQL`, `"Google Cloud"` |
| SVG enviado pelo time (painel **Biblioteca**) | o nome do envio: `"Fila Interna"` ou `fila-interna` |

O servidor reescreve o SVG enviado e recusa o que passar destes tetos, contados depois de seguir
`use`, máscaras e recortes: 500 elementos, 20.000 números e comandos de caminho (cada letra de texto
vale 10) e 64 máscaras ou recortes aplicados; além de 256 paradas de gradiente, 8 KB de folha de
estilo e 64 KB de arquivo. Tracejado (`stroke-dasharray`) e propriedades CSS de efeito (sombra,
filtro) saem do desenho.

Quando o mesmo nome existe em mais de um lugar, o genérico vence a marca, que vence o ícone do
time. `marca-nome` (`brand-`) e `time-nome` (`team-`) escolhem o outro. Conjuntos oficiais da AWS,
do Azure e do Google Cloud não acompanham o Draw (os termos deles não permitem redistribuir ou não
dizem que permitem); quem tiver o arquivo pode enviá-lo como ícone do time.

### Chaves de `estilo`

| Chave | Valores (o primeiro é o padrão, fora `direcao`) | Efeito |
|---|---|---|
| `direcao` / `direction` | `direita`, `baixo`, `esquerda`, `cima` | Direção do layout |
| `cor` | `pastel`, `forte`, `contorno` | Como quadrados, ícones e grupos são pintados |
| `acabamento` | `limpo`, `esboco` | Traço reto ou à mão |
| `tipo` | `inter`, `mono`, `manuscrita` | Fonte do nome dos nós (a manuscrita ganha 4 px) |
| `conector` | `cotovelo`, `reto`, `arco` | Desenho das linhas; no `reto`, a que passaria por cima de um nó ou do nome dele continua em cotovelo. Seta feita à mão mantém o traçado |
| `texto` | `p`, `m`, `g` | Nome do nó em 13, 15 ou 17 px |

Fora `direcao`, as chaves só repintam: nós e grupos ficam onde estão. As mesmas escolhas estão no
painel **Estilo do diagrama**, que aparece sem nada selecionado; trocar ali atualiza o código.

O layout reserva a largura do maior nome (qualquer tipo e tamanho), então trocar o texto não faz um
nome alcançar o vizinho. Desenho aplicado antes disso ganha o espaço no próximo "Aplicar".

## PlantUML

O mesmo campo aceita PlantUML (`@startuml`) de componentes, classes, casos de uso e implantação, convertido para a
linguagem acima; o que entra e o que não entra está em [Outros formatos](formatos.md).

## Código e desenho em sincronia

- O código atualiza quando o desenho muda o que ele diz: renomear um nó, um grupo ou uma conexão;
  trocar o papel; tracejar uma conexão; religar uma seta; apagar; copiar um nó; ligar dois nós do
  diagrama com uma seta feita à mão.
- Mover ou redimensionar não muda o código, e "Aplicar" refaz o layout.
- Enquanto o desenho diz o mesmo que o texto escrito, o texto fica como está. Quando o desenho
  muda, o código é reescrito na forma canônica e **os comentários se perdem**.
- Texto escrito e não aplicado continua no campo ao fechar e reabrir o painel, enquanto o desenho
  estiver aberto; recarregar a página o descarta.
- O que foi feito à mão (formas, textos, setas soltas) não entra no código, e "Aplicar" não o toca. A
  chave `cor` repinta o que, feito à mão, tem papel.
- Há um diagrama por código em cada desenho.
- Trocar o papel no painel de propriedades repinta só o escolhido: num nó, o quadrado e o ícone; numa
  conexão, a linha. A cor da conexão não vai para o código: "Aplicar" a desfaz.

## Mermaid

O mesmo campo aceita `flowchart` e `graph`: o código é convertido para a linguagem acima e passa
pelo mesmo layout. Formas viram caixas (o cilindro `[(…)]` ganha o ícone de banco), `-.->` vira
`-->`, `subgraph` vira grupo (um nó citado dentro dele entra nele, mesmo que já tenha aparecido fora); `style`, `classDef`, `click` e afins são ignorados com aviso. Ligar a
um `subgraph` e outros tipos de diagrama não são lidos aqui.
