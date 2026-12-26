# Textos da interface

Um termo por conceito, e mensagens de erro que dizem o que fazer. Vale para todo texto visível em `web/src` e para o que o servidor manda para a tela.

Origem: issue [#238](https://github.com/renatobardi/oute-draw/issues/238). A base é o vocabulário de [`draw-v1/README.md`](draw-v1/README.md), seção 1.

## Decidido

Por [decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/238#issuecomment-7949983178):

| Assunto | Regra |
| --- | --- |
| Marca | Só "Draw". Nada de "Oute" nem "oute draw" num texto de tela. A exceção é o rodapé da home pública, "Draw by Oute" ([#231](https://github.com/renatobardi/oute-draw/issues/231)) |
| Estilo de fábrica | "Padrão do Draw". O valor `oute` gravado no documento dos desenhos não muda |
| Arquivo do motor de canvas | Aparece só numa lista de formatos, como "Outros quadros (.excalidraw)". Nunca como item de menu próprio, nunca pelo nome do motor |

## Glossário

Confirmado por [decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/238#issuecomment-7956469655) e aplicado nas telas.

| Conceito | Usar | Não usar | Como era |
| --- | --- | --- | --- |
| O arquivo que a pessoa cria e abre | **desenho** | quadro, diagrama (para o arquivo) | "Quadro vazio.", "Quadro inteiro", "no mesmo quadro" |
| O fundo onde se desenha | **papel** | tela, canvas, quadro | "Limpar a tela", "Mover a tela", aba "Canvas", "Inserir no canvas" |
| O que o código gera | **diagrama** | — | — |
| A tela do aparelho | **tela** | — | "Compartilhar tela", "tela cheia" ficam |
| Área do papel que vira página da apresentação | **slide** | frame, quadro | — |
| Grupo de desenhos | **coleção** | pasta | — |
| Apagar sem volta | **Excluir** | Apagar, Deletar | "Apagar a chave?" |
| Apagar com volta | **Mover para a lixeira** | Excluir | — |
| Tirar de uma lista sem apagar o item | **Remover** | Excluir | — |
| Tirar o acesso de um link ou token | **Revogar** | Excluir, Apagar | — |
| O conjunto de pessoas e desenhos | **workspace** | — | — |
| O que é compartilhado por essas pessoas | **do time** ("Estilo do time", "Ícones do time") | do workspace | — |
| Papel da pessoa | **dono**, **admin**, **editor**, **leitor**, em minúsculas no meio da frase | Admin (no meio da frase) | — |

"Workspace" e "time" ficam os dois, com papéis diferentes: o workspace é o lugar, o time é quem está nele.

### Como ficou

| Antes | Agora |
| --- | --- |
| aba "Canvas" | aba "Desenho" (ao lado de "Documento") |
| "Limpar a tela" | "Limpar o desenho" |
| "Mover a tela" | "Mover o papel" |
| "Quadro inteiro" (exportar) | "Desenho inteiro" |
| "Quadro vazio." (Novo desenho) | "Papel vazio." |
| "Inserir no canvas" (IA) | "Inserir no desenho" |
| "Seleção do canvas", "Figura do canvas" (documento) | "Seleção do desenho", "Figura do desenho" |
| "Apagar a chave?" | "Excluir a chave de {provedor}?" |
| título da home, "…no mesmo quadro." | "…no mesmo lugar." ([decisão de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/238#issuecomment-7959486253)) |

### O que fica, e por quê

| Texto | Motivo |
| --- | --- |
| "Caber na tela", "tela cheia", "Compartilhar tela", "O desenho como está na tela" | É a tela do aparelho |
| "outros quadros" ("Outros quadros (.excalidraw)", "arquivos de outros quadros") | É o nome que `draw-v1/README.md` manda dar aos outros programas de quadro branco |
| "quadro" na linguagem de diagrama (`docs/dsl.md`, seção "Quadros") | É um termo da linguagem: o limite de nós e ligações por grupo. Não é o arquivo nem o slide |
| "Remover o anexo", "Remover o modelo", "Remover a referência" | Tiram de uma lista, sem apagar nada salvo |

## Mensagem de erro

Regra confirmada com o glossário e aplicada:

1. Duas partes: o que aconteceu e o que fazer. "Não foi possível salvar o comentário. Confira a conexão e tente de novo."
2. Sem código HTTP na tela. `Erro 500` vira uma frase.
3. Sem "Algo deu errado." sozinho: diga o que a pessoa estava fazendo.
4. Sem culpar a pessoa e sem ponto de exclamação.

## Rótulo de botão

1. Verbo no infinitivo e o objeto: "Criar link", "Exportar imagem".
2. Reticências (`…`, um caractere só) quando o botão abre uma janela que pede mais alguma coisa.
3. Botão só de ícone tem `aria-label` com a ação, não com o nome do ícone.
4. Na pergunta de confirmação, o botão repete o verbo do título: "Revogar este link?" → "Revogar".

## De onde vêm as mensagens de erro

O servidor responde os erros em inglês: é o contrato da API, que agentes e scripts também leem. A tela nunca mostra essa frase crua. `web/src/apiMessages.ts` traduz as frases que chegam a quem usa o app; a que não está na tabela vira a frase do status (pedido recusado, conflito, muitos pedidos, servidor fora). O teste `web/src/apiMessages.test.ts` falha se uma frase traduzida deixar de existir no servidor.

Frase nova no servidor que a pessoa pode ver: acrescente a tradução na tabela, no mesmo PR.
