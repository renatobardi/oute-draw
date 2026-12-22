# Textos da interface

Um termo por conceito, e mensagens de erro que dizem o que fazer. Vale para todo texto visível em `web/src` e para o que o servidor manda para a tela.

Origem: issue [#238](https://github.com/renatobardi/oute-draw/issues/238). A base é o vocabulário de [`draw-v1/README.md`](draw-v1/README.md), seção 1.

## Decidido

Por [decisão do Bardi de 22/12/2026](https://github.com/renatobardi/oute-draw/issues/238#issuecomment-7949983178):

| Assunto | Regra |
| --- | --- |
| Marca | Só "Draw". Nada de "Oute" nem "oute draw" num texto de tela |
| Estilo de fábrica | "Padrão do Draw". O valor `oute` gravado no documento dos desenhos não muda |
| Arquivo do motor de canvas | Aparece só numa lista de formatos, como "Outros quadros (.excalidraw)". Nunca como item de menu próprio, nunca pelo nome do motor |

## Glossário proposto

Ainda **não decidido** e **não aplicado** nas telas. É a proposta de partida da #238; cada linha vira regra quando o Bardi confirmar.

| Conceito | Usar | Não usar | Onde aparece hoje de outro jeito |
| --- | --- | --- | --- |
| O arquivo que a pessoa cria e abre | **desenho** | quadro, diagrama (para o arquivo) | "Quadro vazio.", "Quadro inteiro", "no mesmo quadro" |
| O fundo onde se desenha | **papel** | tela, canvas, quadro | "Limpar a tela", "Mover a tela", "Caber na tela", aba "Canvas" |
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
| Papel da pessoa | **admin**, **editor**, **leitor**, em minúsculas no meio da frase | Admin (no meio da frase) | — |

"Workspace" e "time" ficam os dois, com papéis diferentes: o workspace é o lugar, o time é quem está nele.

## Mensagem de erro

Proposta, também **não aplicada**:

1. Duas partes: o que aconteceu e o que fazer. "Não foi possível salvar o comentário. Confira a conexão e tente de novo."
2. Sem código HTTP na tela. `Erro 500` vira uma frase.
3. Sem "Algo deu errado." sozinho: diga o que a pessoa estava fazendo.
4. Sem culpar a pessoa e sem ponto de exclamação.

## Rótulo de botão

1. Verbo no infinitivo e o objeto: "Criar link", "Exportar imagem".
2. Reticências (`…`, um caractere só) quando o botão abre uma janela que pede mais alguma coisa.
3. Botão só de ícone tem `aria-label` com a ação, não com o nome do ícone.
4. Na pergunta de confirmação, o botão repete o verbo do título: "Revogar este link?" → "Revogar".
