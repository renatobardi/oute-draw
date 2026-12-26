# Esperas no caminho da requisição

Registro para o Bardi avaliar (item da #186, resto da #178). O PR #183 pôs duas esperas no tratamento de uma requisição HTTP. Este texto diz onde elas estão, quanto duram e quando acontecem. Os números vêm do código em `b512421`; nenhum foi medido em produção ("não medido").

## As duas esperas

| Onde | Quando espera | Quanto | Fonte |
|---|---|---|---|
| Gravar a menção de um comentário (`recordMentions`) | Só quando `AddMentions` falha | 3 tentativas, 300 ms entre elas: no máximo 2 pausas, **0,6 s** | `internal/server/mentions.go:21`, `:24`, `:64-78@b512421` |
| Conferir a resposta do modelo de IA (`checkAnswer`) | Só quando o motor da linguagem responde `ErrBusy` | 3 tentativas, 500 ms entre elas: no máximo 2 pausas, **1 s** por conferência | `internal/server/ai.go:58-60`, `:140-150@b512421` |

Sem falha e sem motor ocupado, nenhuma das duas espera: a primeira tentativa passa direto.

## O que vale saber

- **Menção:** a pausa roda dentro do tratador de "criar comentário" (`internal/server/scenes.go:463@b512421`) e do de "editar comentário" (`:523@b512421`). O comentário já está salvo; quem espera é a resposta ao autor. A espera acaba cedo se o cliente cancela a requisição (`ctx.Done()`, `mentions.go:74-77`).
- **IA:** a conferência roda depois da chamada ao modelo, que já dura bem mais que 1 s (tempo da chamada: não medido). O laço do tratador tenta o modelo até 2 vezes (`ai.go:90`). Se o motor estiver ocupado na 1ª conferência e livre na 2ª, e de novo na 2ª rodada, a requisição soma até **2 s** de espera (2 conferências × 1 s). Esse total é conta do código, não medição. Se o motor continua ocupado nas 3 tentativas de uma conferência, a resposta é 503 sem nova chamada ao modelo (teste `TestAnEngineThatStaysBusyAnswers503WithoutAskingTheModelAgain`).
- **Custo da espera:** cada requisição em espera segura uma conexão e uma goroutine. O servidor não tem `WriteTimeout`, de propósito (`NewHTTPServer`, em `internal/server/limits.go`), e o `ReadTimeout` de 5 min vale para o pedido chegar, não para a resposta: nada corta essas requisições além do cancelamento do cliente ([limites](limites.md)).
- **Por que existem:** sem a pausa, uma falha curta do banco perderia a menção de vez, e um motor ocupado jogaria fora uma resposta de IA já paga.

## Para decidir

Recomendação do autor: manter como está. O caso comum não espera, o pior caso é de 0,6 s (menção) e 2 s (IA, somando duas conferências) e só ocorre com o banco ou o motor em falha. Se o Bardi preferir, as saídas são: reduzir `mentionTries` e `checkTries`, ou devolver 503 sem esperar, o que volta ao comportamento de antes do #183. Decisão do Bardi: pendente; não há comentário dele sobre isso na #186 (`gh issue view 186`: a issue não tem comentários).
