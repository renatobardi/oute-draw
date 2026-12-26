# Privacidade, termos e security.txt

O app tem uma política de privacidade (`/privacidade`), termos de uso (`/termos`), o aceite gravado por pessoa e o
`/.well-known/security.txt` (#298). **Tudo nasce desligado.** Sem as variáveis abaixo os três endereços respondem 404,
não há link nem aceite, e nada muda para ninguém.

> **Os textos não passaram por revisão jurídica.** Eles dizem o que o código faz e o básico da LGPD. Quem liga responde
> por eles: leia as duas páginas e cumpra antes [O que o dono decide antes](#o-que-o-dono-decide-antes).

## Variáveis

| Variável | O que é | Obrigatória |
|---|---|---|
| `DRAW_LEGAL_VERSION` | A data da versão dos textos, `AAAA-MM-DD`. Mudar a data pede o aceite de todos de novo | sim |
| `DRAW_LEGAL_CONTROLLER` | Quem responde pelos dados, como vai aparecer na página, numa linha | sim |
| `DRAW_PRIVACY_CONTACT` | O e-mail do canal de privacidade, só o endereço ou `Nome <endereço>` | sim |
| `DRAW_LEGAL_PROVIDERS` | As empresas que o código não tem como saber: `hospedagem=Empresa, país; backup=Empresa, país` | sim |
| `DRAW_LEGAL_BACKUP` | De quantos em quantos dias o banco é copiado, e por quantos dias uma cópia existe: `7/396`. Sai nos termos (o que um acidente pode perder) e na política (quanto o que foi excluído ainda dura nas cópias). Tem de bater com a rotina de cópia do servidor | sim |
| `DRAW_LEGAL_FORUM` | O texto da seção "Foro" dos termos. Sem ela a seção não aparece | não |
| `DRAW_SECURITY_CONTACT` | Um e-mail ou um endereço `https://` para relatos de falha. Liga só o `security.txt` | não, e não depende das outras |

- **Configuração pela metade impede o app de subir**, e a mensagem diz a variável que falta. O deploy por pull troca a
  imagem só se ela ficar saudável; mudar o `.env` e recriar o container à mão derruba o app até corrigir.
- `DRAW_LEGAL_PROVIDERS` também exige `email=` quando o SMTP está ligado, e `chamada=` quando `DRAW_ICE_SERVERS` usa um
  servidor que não é o padrão.
- O resto do texto vem da configuração que já existe: IA ligada, `DRAW_AI_DATA_POLICY`, prazos de `DRAW_RETENTION_*`,
  SMTP e servidores da chamada. **Mudou uma delas, mudou a política:** mude também `DRAW_LEGAL_VERSION`.

## O que muda ao ligar

- **Links** para os dois documentos no rodapé da home, no login, em "Criar workspace" e na página do convite.
- **Aceite obrigatório.** Quem tem conta vê "Termos e privacidade" antes do workspace. Até aceitar, toda rota da API com
  login responde `403` com `"code":"legal_acceptance_required"`, inclusive a conexão ao vivo. As exceções são
  `GET /api/me`, `POST /api/legal/accept`, `GET /api/account/export` e `DELETE /api/account`. Quem decide é uma função
  só (`mayProceed`, em `internal/server/legal.go`), e o teste percorre todas as rotas registradas.
- **Tokens de API param** (REST e MCP) até o dono da conta aceitar, também a cada versão nova. O token age em nome da
  conta; se ele passasse, daria para usar o app sem aceitar. Avise quem tem integração, inclusive o
  [diagrama do repo](diagrama-repo.md) e o [mapa vivo](mapa-vivo.md): o dono do token entra no app, aceita, e a
  integração volta sem outro passo.
- **Links compartilhados e incorporações continuam** sem aceite: quem os abre não tem conta.
- **Quem está com o app aberto** vê o pedido por cima da tela. O que não foi salvo continua na tela.
- **Quem não aceita** pode exportar os próprios dados e excluir a conta na mesma tela. A única pessoa dona de um workspace
  com outras pessoas não consegue excluir a conta sem antes passar a posse, o que pede o aceite: a tela a manda ao canal
  de privacidade.

## O aceite

A tabela `legal_acceptances` guarda a pessoa, a versão, a data e o SHA-256 do texto das duas páginas como estava
publicado. Só recebe linhas: o banco recusa `UPDATE`, `DELETE` e `TRUNCATE`. Vai no arquivo de "Exportar meus dados".

**Ao excluir a conta, os aceites saem com ela.** A linha só serve para dizer o que aquela pessoa aceitou, e ficar com ela
exigiria um prazo e um motivo que ninguém definiu. Se for preciso guardar a prova por mais tempo, a mudança precisa entrar
**antes** da primeira exclusão: o que saiu não volta.

## Mudar o texto

Os textos são `internal/legal/privacidade.html` e `internal/legal/termos.html`; a lista de quem recebe dados é
`internal/legal/parties.go`. O teste `TestTheTextChangesWithTheVersion` falha quando algum deles muda, para lembrar que
o merge publica o texto novo em minutos: **mude `DRAW_LEGAL_VERSION` no `.env` junto com o deploy**, ou quem aceitou o
texto antigo passa como se tivesse aceitado o novo. O SHA-256 gravado mostra a diferença.

`TestEveryHostTheCodeContactsIsOnThePrivacyPage` compara a lista com os hosts que o código Go cita. Um host novo falha
o teste até entrar na lista, ou até alguém dizer por que ele não é contatado. O navegador só fala com o próprio Draw (a
[política de conteúdo](cabecalhos.md) não admite outro host, e um teste confere) e com o servidor da chamada.

## O que o dono decide antes

1. **Ler e aprovar os dois textos.** Eles prometem resposta em até 15 dias, pedem 18 anos ou mais, limitam a
   responsabilidade no que a lei permite e dizem que vale a lei do Brasil. O que não trazem: a base legal de cada
   tratamento em separado, os papéis de controlador e de operador, e o mecanismo da transferência internacional. Um
   cliente empresa costuma pedir isso num contrato.
2. **Quem responde:** o nome da pessoa ou da empresa, em `DRAW_LEGAL_CONTROLLER`.
3. **O encarregado:** se vai nomear um, e o nome e o e-mail dele. A caixa precisa existir e ser lida.
4. **As empresas:** hospedagem, destino do backup e e-mail, com o país de cada uma. Conferir também as da lista do código,
   que diz a sede e não onde os dados são processados.
5. **O foro**, ou nenhum.
6. **A IA:** com `DRAW_AI_DATA_POLICY` vazia ou `allow`, a política diz que o provedor do modelo pode guardar o conteúdo
   e treinar com ele. Decida antes se é isso que quer publicar.
7. **O prazo dos aceites** depois da exclusão da conta (acima) e o das linhas de `ai_grant_accounts`, que hoje não têm
   prazo ([retenção](retencao.md)). A política diz isso.
8. **Os logs do nginx e do oauth2-proxy:** a política diz que eles guardam o IP, sem prazo. O prazo é da máquina.

## Ligar

1. Confira que a imagem no ar é a da #298: com as variáveis ausentes, `/termos` responde 404 sem login (e não 200).
2. Ponha as variáveis no `/opt/app/.env` e suba o app: `./ops/provision_lxc.sh --up`. Se o app não subir, **pare**: o
   log diz a variável errada, numa linha com `fatal`. Tirar todas as variáveis volta ao estado anterior.
3. De fora e sem cookie:

    ```sh
    curl -s -o /dev/null -w '%{http_code}\n' https://draw.oute.pro/privacidade   # 200
    curl -s -o /dev/null -w '%{http_code}\n' https://draw.oute.pro/termos        # 200
    curl -s https://draw.oute.pro/.well-known/security.txt                       # Contact:, Expires:…
    curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: application/json' https://draw.oute.pro/api/me  # 401
    ```

4. Entre no app, leia as páginas como ficaram, aceite, e confira que o workspace abre.

**Desligar:** tire as variáveis e suba de novo. Os aceites gravados ficam.

## Proxy e volta atrás

O `deploy/compose.yaml` libera sem login `GET /privacidade`, `GET /termos` e `GET /.well-known/security.txt`: só esses
endereços exatos e só `GET`. O proxy pode mudar antes do app. O binário anterior responde:

Isto fica como registro: desde a migração `0032`, uma imagem de antes da `0028`, e portanto de antes das páginas, não
funciona mais com este banco ([até onde dá para voltar](deploy.md)).

| Rota | Binário anterior | Expõe algo? |
|---|---|---|
| `/privacidade`, `/termos` | `200` com a casca do app, a mesma de `/`, que sem sessão mostra a home | Não: é o arquivo que `/` já entrega sem login |
| `/.well-known/security.txt` | `404 page not found` | Não |

A migração `0027_legal_acceptances.sql` só cria uma tabela. O binário anterior a ignora, e excluir a conta com ele leva os
aceites junto. Enquanto ele roda não há páginas nem aceite obrigatório, mesmo com as variáveis no `.env`.

## security.txt

Segue a RFC 9116. `Expires` é calculado a cada pedido, 180 dias à frente. `Policy` aponta para o
[`SECURITY.md`](https://github.com/renatobardi/oute-draw/blob/main/SECURITY.md) deste repositório, e `Canonical` sai de
`DRAW_PUBLIC_URL`. Para usar o relato privado do GitHub como contato, o valor é
`https://github.com/renatobardi/oute-draw/security/advisories/new`.

## Aviso na chamada

Antes da primeira chamada em cada navegador, o app avisa que os outros participantes podem ver o endereço IP. Não depende
das variáveis. É como a chamada funciona: a mídia vai de um navegador ao outro (`web/src/editor/voice.ts`), e o servidor
de descoberta de rede (o do Google, por padrão) também recebe o endereço.
