# Mapa vivo do host

O coletor `inventario` (issue #26) desenha o host como ele está: o que o catálogo declara e o que o
`pct list` e o `docker ps` mostram. A cada coleta, o código do mapa é trocado no desenho do Draw e as
mudanças desde a coleta anterior viram um comentário nele.

## Fontes

| O quê | De onde | Como |
|---|---|---|
| LXC declarado | `entities/lxc/*.yaml` do oute-catalog | `metadata.name` (IP, porta e URL não são lidos) |
| Vhost declarado | `entities/vhost/*.yaml` do oute-catalog | `spec.oute.server_name`, e `upstream` (`resource:<lxc>`) liga o vhost ao LXC |
| LXC no host | `pct list` | VMID, status e nome (última coluna) |
| Containers | `pct exec <vmid> -- docker ps -a --format '{{json .}}'` | só LXC em `running` |
| Vhosts no host | `server_name` das configs em `sites-enabled` do nginx | leitura de arquivos, sem `nginx -T` |

O formato do catálogo foi conferido em `renatobardi/oute-catalog`, o YAML de um LXC e
`entities/vhost/draw.oute.pro.yaml` (branch padrão, leitura pela API).

## Uso

```sh
inventario sincronizar -dry-run -catalogo <entities/> -nginx /etc/nginx/sites-enabled -estado <pasta>
inventario sincronizar -catalogo <entities/> -nginx /etc/nginx/sites-enabled -estado <pasta> -desenho <id>
```

- `-dry-run` mostra o código do mapa na saída padrão e as mudanças na saída de erro. Não publica nem grava estado.
- `-desenho` é o id do desenho do Draw (o trecho depois de `/scene/` na URL).
- `-estado` é a pasta do `estado.json` (a coleta anterior) e do `historico.jsonl` (todas as mudanças). Só uma coleta por vez usa a
  pasta (ver [Coletas simultâneas](#coletas-simultâneas)).
- `-url` é a origem do Draw; padrão `https://draw.oute.pro`.
- `-host` é o nome do host no mapa; padrão `host`.

Compilar e instalar (fora do `Dockerfile`, que só gera `oute-draw`):

```sh
go build -trimpath -o inventario ./cmd/inventario
```

A origem do Draw tem que ser `https`; só loopback aceita `http`. Redirecionamento não é seguido: um 3xx conta como erro.

O token da API vai na variável `DRAW_TOKEN`, de uma pessoa com os escopos `read`, `write` e `comment`
(ver [API](api.md)). O coletor não aceita o token por flag, não o grava em arquivo e não o põe em erro.
Nada do host vai para o Draw além do mapa e das mudanças, e nenhuma credencial do host é guardada no Draw.

## O que o mapa mostra

Hierarquia de drill-down, em grupos aninhados (ver [linguagem de diagrama](dsl.md)):

- host → LXC → containers e vhosts do LXC;
- vhost que não cai em nenhum LXC conhecido fica direto no host;
- LXC do catálogo que sumiu do host aparece como **ausente no host**;
- LXC que não está no catálogo aparece como **fora do catálogo**;
- LXC parado aparece com o status no título, sem consulta aos containers;
- LXC presente cujos containers não foram lidos nesta coleta (leitura falhou, ou LXC parado) mantém os
  containers da última leitura boa, e cada um sai com a marca **· última leitura** no próprio nome. Nenhuma
  mudança é registrada por falta de leitura. A marca não expira: ela fica enquanto a leitura falhar, e o aviso
  `containers não lidos` sai na saída de erro de cada coleta. Um LXC que nunca teve leitura boa não gera
  "container criado" quando a primeira leitura boa chega: ela é só a linha de base.

## Mudanças e histórico

Comparam-se o estado novo e o anterior, por nome: `lxc criado`, `lxc removido`, `lxc estado`,
`lxc recriado` (mesmo nome, VMID novo), `container criado/removido/estado/portas`, `vhost criado/removido`,
`vhost presença`, `vhost LXC`. A primeira coleta não compara nada. O código do mapa é comparado com o que o desenho tem agora (lido na
mesma chamada que pega a versão): só se troca quando é diferente. Assim um desenho trocado à mão ou um PUT que não chegou ao
comentário são refeitos na coleta seguinte. Um desenho apagado não é recriado: a leitura dele dá 404 e a coleta para, com erro.

A ordem de gravação é: publicar o código; comentar as mudanças; gravar o histórico; gravar o estado. Se
uma etapa falha, o estado da coleta anterior fica, e a próxima coleta refaz a comparação.

## Coletas simultâneas

A coleta que publica pega uma trava na pasta de estado (`flock` no arquivo `trava`) antes de ler o estado
anterior e a solta no fim. Uma segunda coleta na mesma pasta não espera: sai com código 1 e a mensagem
`outra coleta em andamento nesta pasta de estado`, sem ler o host, chamar o Draw nem gravar estado ou
histórico. A coleta seguinte roda normalmente.

- O kernel solta a trava quando o processo acaba, mesmo numa queda: não há trava velha para apagar à mão.
- Não apague o arquivo `trava` com uma coleta rodando: a coleta seguinte criaria outro arquivo e não veria a
  primeira.
- O `-dry-run` não pega a trava: ele não publica nem grava estado.
- A trava vale por pasta de estado. Duas coletas com `-estado` diferentes no mesmo desenho não se enxergam.
- Todas as coletas de uma pasta rodam com o mesmo usuário (a pasta e o arquivo são criados só para o dono).

## Falhas

- `pct list` ou a pasta do nginx falharem: a coleta para. Sem essas leituras o mapa sairia vazio e a
  próxima coleta mostraria o ambiente inteiro como removido.
- `docker ps` falhar num LXC: vira aviso (`aviso: LXC … containers não lidos`) e a coleta segue.
- Catálogo com pasta faltando, entidade num tipo que não casa com a pasta, LXC com nome duplicado ou YAML
  inválido: a coleta para.
- Estado anterior ilegível: a coleta para (comparar com estado ruim daria mudanças falsas).
- Desenho alterado entre a leitura da versão e a troca do código (409): nada é gravado.

## Limites

O código vai até 20.000 caracteres e 300 nós (limites do Draw; acima disso a API responde 422 e nada
é gravado). O comentário de mudanças é cortado em 9.000 caracteres, com a contagem do que ficou de fora.

## No editor

Um desenho é tratado como mapa vivo quando tem um grupo de topo com um grupo `LXC …` dentro. Para um membro, o
editor mostra então o botão **Mapa vivo** (no menu, em tela estreita), que abre um painel com duas abas:

- **Mapa**: o drill-down. Começa no host, com um item por LXC; abrir um LXC enquadra o grupo dele no canvas e
  lista os containers e vhosts. O caminho no alto volta ao host, e clicar num container ou vhost o seleciona
  no desenho. Nada no desenho é escondido nem alterado.
- **Mudanças**: o histórico, da coleta mais nova para a mais antiga. É lido dos comentários que o coletor
  publica (`Mudanças desde a coleta anterior (…)`), resolvidos ou não, e cada coleta mostra o autor do
  comentário. Comentário de convidado de link (sem login) não entra, nem o de uma conta que foi excluída.
  Comentário apagado sai do histórico; o `historico.jsonl` do host não entra aqui. O formato do
  texto é conferido dos dois lados por `internal/inventario/testdata/mudancas.txt`.

Por link compartilhado o painel não aparece.

## O que não está aqui

- O agendamento da coleta no host (timer ou cron) e o usuário que roda o `pct` com permissão.
