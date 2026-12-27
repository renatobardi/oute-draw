# Prova de tela: webkit, 1280 px

| Área | Ação | O que se viu |
|---|---|---|
| preparo | dado de teste | 2 estilos além do Padrão do Draw (Cliente Alfa, Cliente Beta); 2 desenhos; Alfa usa o estilo Cliente Alfa |
| Configurações | inventário dos controles visíveis ao abrir | 54 controles (lista no arquivo de inventário) |
| Configurações | Barra lateral: Todos os desenhos | abre "Todos os desenhos" (/w/oute) |
| Configurações | Barra lateral: Sem coleção | abre "Sem coleção" (/w/oute/sem-colecao) |
| Configurações | Barra lateral: Lixeira | abre "Lixeira" (/w/oute/lixeira) |
| Configurações | Barra lateral: Membros | abre "Membros" (/w/oute/membros) |
| Configurações | Barra lateral: Auditoria | abre "Auditoria" (/w/oute/auditoria) |
| Configurações | Barra lateral: Integrações | abre "Integrações" (/w/oute/integracoes) |
| Configurações | Barra lateral: Configurações (a tela atual) | continua em /w/oute/configuracoes |
| Configurações | Barra lateral: Workspace: Oute. Trocar de workspace | abre a lista (Oute, Criar workspace); Esc fecha |
| Configurações | Barra lateral: Trocar de workspace → Criar workspace | abre a tela de criação em /w/new (sem janela) |
| Configurações | Barra lateral: Nova coleção (+) | abre a janela "Nova coleção"; Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha |
| Configurações | Barra lateral: tema (Tema escuro / Tema claro) | liga a classe dark: true; clicar de novo volta ao claro: true |
| Configurações | Rodapé da barra: Perfil de dev | abre "/w/oute/perfil"; depois do Esc: fechado |
| Configurações | Rodapé da barra: Sair (link) | link para /oauth2/sign_out?rd=%2F; a resposta de GET sem seguir o redirecionamento: 200 (em produção quem responde é o oauth2-proxy; aqui, modo dev, não há proxy). Não foi clicado, para não encerrar a sessão de teste |
| Configurações | Cabeçalho: Menções (sino) | abre o painel Menções (vazio: Nenhuma menção ainda); novos controles: Marcar todas como lidas; Marcar todas como lidas está desligado (nenhuma menção); Esc fecha: true |
| Configurações | Cabeçalho: Novo desenho | abre "Novo desenho"; Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha |
| Configurações | Nome do workspace: Salvar nome desligado enquanto o nome é o mesmo | desligado |
| Configurações | Nome do workspace: campo Nome + Salvar nome | mostra "Nome salvo."; depois de salvar o campo volta a "Oute" e o botão desliga: true |
| Configurações | Nome do workspace: nome só com espaços | Salvar nome desligado |
| Configurações | Uso e limites | cartão só de leitura: sem botão nem link (conferido no inventário) |
| Configurações | IA: Desligar a IA no workspace → janela → X, Cancelar, Esc, clique fora | Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha |
| Configurações | IA: Desligar (confirmar) e Ligar a IA no workspace | desligada: selo "Desligada" aparece, servidor workspaceEnabled=false; ligada de volta: workspaceEnabled=true |
| Configurações | Estilos: lista de estilos (cada linha é um botão) | 3 linhas (Padrão do DrawPadrãonenhum desenho ; Cliente Alfa1 desenho ; Cliente Betanenhum desenho). Padrão do Draw: aria-pressed=true, título "Editar: Padrão do Draw"; Cliente Alfa: aria-pressed=true, título "Editar: Cliente Alfa"; Cliente Beta: aria-pressed=true, título "Editar: Cliente Beta" |
| Configurações | Estilos: campos do estilo (nome, 6 papéis × nome/traço/suave, 5 listas) | os 23 campos aceitam a edição; nada vai ao servidor antes de Salvar (servidor ainda tem "Cliente Alfa", traço Serviço #7a3db8); clicar na linha de novo descarta: campo volta a "Cliente Alfa" |
| Configurações | Estilos: Salvar estilo | mostra "Estilo salvo."; servidor: acabamento sketch |
| Configurações | Estilos: Voltar ao Padrão do Draw | a tela volta a cor=pastel e mantém o nome "Cliente Alfa"; só vale depois de Salvar (servidor ainda com cor strong) |
| Configurações | Estilos: Novo estilo → Criar estilo | título "Novo estilo", Novo estilo desligado durante a criação: true; depois: "Estilo criado. Escolha-o no painel Estilo do diagrama de cada desenho."; servidor com 4 estilos |
| Configurações | Estilos: nome repetido (409) e nome vazio (400) | nome repetido: "Já existe um estilo com esse nome."; nome vazio: "Não foi salvo: O pedido não foi aceito. Confira o que foi preenchido e tente de novo."; servidor segue com 4 estilos |
| Configurações | Estilos: Tornar padrão | mostra "Este é o estilo padrão. Os desenhos que não escolheram um estilo passam a segui-lo."; servidor: padrão = Cliente Beta; selo "Padrão" na linha: 1; para o estilo padrão o botão Tornar padrão e o Excluir somem (conferido na linha do padrão) |
| Configurações | Estilos: o padrão não mostra Excluir estilo nem Tornar padrão | Excluir estilo: 0; Tornar padrão: 0 |
| Configurações | Estilos: nome hostil (<img onerror>) fica texto | script executou: não; <img> na lista: 0; o nome aparece como texto: true |
| Configurações | Estilos: Excluir estilo → janela (X, Cancelar, Esc, clique fora) | texto da janela: "Excluir o estilo “Cliente Alfa”?1 desenho usa este estilo e vai voltar a seguir o estilo padrão. As cores já pintadas nos desenhos não mudam. Não se desfaz.CancelarExcluir estilo". Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha |
| Configurações | Estilos: Excluir estilo → confirmar | mostra "Estilo excluído. 1 desenho que o usava voltou a seguir o padrão; o conteúdo não mudou."; servidor: desenho Alfa com styleId=null (segue o padrão); estilos restantes: Padrão do Draw, Cliente Beta, Cliente Gama |
| Configurações | Estilos: lista cheia (20) desliga Novo estilo | Novo estilo desligado: true; aviso "A lista tem o máximo de 20 estilos." |
| Configurações | Presets de IA: Regras do time, Adicionar modelo, Adicionar referência, Remover, Salvar presets | mostra "Presets salvos. Valem na próxima chamada da IA."; servidor: 1 modelo, 1 referência, regras "Use sempre o papel Dados para bancos." |
| Configurações | Presets de IA: Remover o modelo 1 / a referência 1 e salvar | servidor: 0 modelos, 0 referências |
| Configurações | Exportar o workspace | baixa "draw-oute-2026-12-27.zip"; aviso "Presets salvos. Valem na próxima chamada da IA. \| A exportação começou: acompanhe nos downloads do navegador. Se ela for interrompida, comece de novo." |
| Configurações | Sair do workspace → janela (X, Cancelar, Esc, clique fora) e confirmar (único dono) | Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha. Texto: "Sair do workspace “Oute”?Você deixa de ver os desenhos dele. Para voltar, alguém precisa convidar você de novo.CancelarSair do workspace"; botões: Cancelar / Sair do workspace / . Não foi confirmado: sair apagaria o acesso do usuário de teste |
| Configurações | Excluir o workspace… → janela (X, Cancelar, Esc, clique fora) | Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha. Texto: "Excluir o workspace “Oute”?Todos os membros perdem o acesso agora, e os links e tokens param. Você tem 7 dias para voltar atrás.Digite o endereço do workspace p"; botão de confirmar desligado sem digitar o nome: true. Não foi confirmado |
| Teclado (Configurações) | Janela Excluir estilo aberta: Delete, setas, Tab, Backspace, Ctrl+A, Esc | 14 teclas com a janela aberta: o que está atrás (lista, campos, servidor, título e endereço) mudou em 0 delas; rolagem da página atrás: 1406 px antes, 1406/1492 px ao longo das teclas (as setas rolam a página, que não é conteúdo); janela ainda aberta antes do Esc: true; depois do Esc: janela fechada, atrás igual ao início: true. Foco por tecla: Delete→dentro, Backspace→dentro, ArrowDown→dentro, ArrowUp→dentro, ArrowLeft→dentro, ArrowRight→dentro, Control+a→dentro, Tab→dentro, Tab→dentro, Tab→dentro, Tab→dentro, Shift+Tab→dentro, Shift+Tab→dentro, Shift+Tab→dentro (o foco ficou dentro da janela em todas as teclas, até o Esc). Rastro completo no arquivo teclado-excluir-estilo-webkit-1280.json |
| Editor | inventário dos controles visíveis ao abrir (com o painel de estilo aberto) | 58 controles (lista no arquivo de inventário) |
| Editor | Painel: Estilo do time → cada estilo da lista, pela interface | Cliente Beta: marcado antes=false, depois=true, desenho repintado=true, guardado no servidor=true; Cliente Gama: marcado antes=false, depois=true, desenho repintado=true, guardado no servidor=true; Padrão do Draw: marcado antes=false, depois=true, desenho repintado=true, guardado no servidor=true; Cliente Beta: marcado antes=false, depois=true, desenho repintado=true, guardado no servidor=true |
| Editor | Painel: o estilo escolhido persiste ao recarregar | servidor tem "Cliente Beta"; depois de recarregar o painel marca "Cliente Beta" |
| Editor | Painel: Estilos prontos (5) e as 5 linhas de chaves | Estilos prontos/Apresentação: marcado=true, repintou=true; Estilos prontos/Quadro branco: marcado=true, repintou=true; Estilos prontos/Anotação: marcado=true, repintou=true; Estilos prontos/Documento: marcado=true, repintou=true; Estilos prontos/Padrão: marcado=true, repintou=true; Cor/Forte: marcado=true, repintou=true; Cor/Contorno: marcado=true, repintou=true; Cor/Pastel: marcado=true, repintou=true; Acabamento/Esboço: marcado=true, repintou=true; Acabamento/Limpo: marcado=true, repintou=true; Tipo/Mono: marcado=true, repintou=true; Tipo/Manuscrita: marcado=true, repintou=true; Tipo/Inter: marcado=true, repintou=true; Conector/Reto: marcado=true, repintou=true; Conector/Arco: marcado=true, repintou=true; Conector/Cotovelo: marcado=true, repintou=true; Texto/G: marcado=true, repintou=true; Texto/M: marcado=true, repintou=true; Texto/P: marcado=true, repintou=true |
| Editor | Painel: Desfazer e Refazer depois de escolher o estilo do time | escolhe "Padrão do Draw"; Desfazer repinta o desenho: true; Refazer volta ao escolhido: true |
| Editor | Cabeçalho: Voltar aos desenhos | vai para /w/oute |
| Editor | Cabeçalho: campo Título do desenho | renomeia: servidor guardou "Arquitetura Alfa prova"; restaurado para "Arquitetura Alfa" |
| Editor | Cabeçalho: Chamada | dlg: "" → "Entrar na chamada de voz?"; novos controles: Cancelar, Entrar na chamada, Fechar; como a janela fecha: Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha; Esc: dlg: "Entrar na chamada de voz?" → "" |
| Editor | Cabeçalho: Comentários | pressed: "Desenho,Desenho,Seleção" → "Desenho,Comentários,Desenho,Seleção,Abertos · 0"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; novos controles: Fechar painel, Abertos · 0, Resolvidos · 0, Novo comentário; Esc não muda nada |
| Editor | Cabeçalho: Código do diagrama | pressed: "Desenho,Desenho,Seleção" → "Desenho,Código do diagrama,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; novos controles: Fechar painel, DireçãoPara a direitaPara baixoPara a esquerdaPara cima, Código do diagrama, Aplicar, Pedir à IA; Esc não muda nada |
| Editor | Cabeçalho: Histórico | pressed: "Desenho,Desenho,Seleção" → "Desenho,Histórico,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; novos controles: Fechar painel, Nomear versão atual, Prévia, Restaurar, Excluir versão; Esc não muda nada |
| Editor | Cabeçalho: Apresentar | pressed: "Desenho,Desenho,Seleção" → "Desenho,Slides,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; novos controles: Fechar aviso, Fechar painel; Esc não muda nada |
| Editor | Cabeçalho: Slides | pressed: "Desenho,Desenho,Seleção" → "Desenho,Slides,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; novos controles: Fechar painel; Esc não muda nada |
| Editor | Cabeçalho: Compartilhar | dlg: "" → "Compartilhar “Arquitetura Alfa”"; novos controles: PermissãoPode verPode editar e comentar, ValidadeNunca expiraExpira em 1 diaExpira em 7 diasExpira em, Senha (opcional), Criar link, Criar token de incorporação, Fechar; como a janela fecha: Fechar (X): fecha; Cancelar: a janela não tem esse botão; Esc: fecha; clique fora: fecha; Esc: dlg: "Compartilhar “Arquitetura Alfa”" → "" |
| Editor | Cabeçalho: Desenho | nada visível mudou; Esc não muda nada |
| Editor | Cabeçalho: Documento | pressed: "Desenho,Desenho,Seleção" → "Documento,Documento,Seleção"; novos controles: Estilo do bloco, Negrito, Itálico, Riscado, Código na linha, Link, Lista, Lista numerada, Citação, Bloco de código… (+4); Esc não muda nada |
| Editor | Cabeçalho: Tema escuro | nada visível mudou; novos controles: Tema claro; Esc não muda nada |
| Editor | Barra de ferramentas: Manter ferramenta ativa | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Desbloquear ferramenta,Seleção"; novos controles: Desbloquear ferramenta; Esc não muda nada |
| Editor | Barra de ferramentas: Seleção | nada visível mudou; Esc não muda nada |
| Editor | Barra de ferramentas: Mover o papel | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Mover o papel"; Esc: pressed: "Desenho,Desenho,Mover o papel" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Retângulo | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Retângulo"; Esc: pressed: "Desenho,Desenho,Retângulo" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Losango | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Losango"; Esc: pressed: "Desenho,Desenho,Losango" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Elipse | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Elipse"; Esc: pressed: "Desenho,Desenho,Elipse" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Seta | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Seta"; Esc: pressed: "Desenho,Desenho,Seta" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Linha | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Linha"; Esc: pressed: "Desenho,Desenho,Linha" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Traço livre | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Traço livre"; Esc: pressed: "Desenho,Desenho,Traço livre" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Texto | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Texto"; Esc: pressed: "Desenho,Desenho,Texto" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Imagem | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Imagem"; abre o seletor de arquivos (cancelado); Esc: pressed: "Desenho,Desenho,Imagem" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Borracha | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Borracha"; Esc: pressed: "Desenho,Desenho,Borracha" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Slide | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Slide"; Esc: pressed: "Desenho,Desenho,Slide" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Laser | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Laser"; Esc: pressed: "Desenho,Desenho,Laser" → "Desenho,Desenho,Seleção" |
| Editor | Barra de ferramentas: Texto para diagrama (IA) | dlg: "" → "Gerar diagrama"; novos controles: Texto para diagrama, Mermaid, Editar o desenho, Descrição do diagrama, Arquivo para a IA ler, Anexar foto, print ou PDF, Cancelar, Inserir no desenho, Fechar; como a janela fecha: Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha; Esc: dlg: "Gerar diagrama" → "" |
| Editor | Barra de ferramentas: Biblioteca | pressed: "Desenho,Desenho,Seleção" → "Desenho,Desenho,Seleção,Biblioteca"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; novos controles: Fechar painel, Buscar formas e ícones, Legenda, Enviar SVG, Inserir globo, Inserir servidor, Inserir escudo, Inserir cubo, Inserir banco, Inserir usuario… (+19); Esc não muda nada |
| Editor | Barra inferior: Afastar | zoom: "100%" → "80%"; Esc não muda nada |
| Editor | Barra inferior: Aproximar | zoom: "100%" → "125%"; Esc não muda nada |
| Editor | Barra inferior: Caber na tela | nada visível mudou; Esc não muda nada |
| Editor | Barra inferior: Desfazer | nada visível mudou; Esc não muda nada |
| Editor | Barra inferior: Refazer | nada visível mudou; Esc não muda nada |
| Editor | Barra inferior: Atalhos de teclado | dlg: "" → "Atalhos"; novos controles: Fechar, Fechar; como a janela fecha: Fechar (X): fecha; Cancelar: a janela não tem esse botão; Esc: fecha; clique fora: NÃO fecha; Esc: dlg: "Atalhos" → "" |
| Editor | Menu: Voltar aos desenhos | pressed: "Desenho,Desenho,Seleção" → "Grade"; asides: "Estilo do diagrama" → "Navegação"; url: "/w/oute/scene/0affe8d1-f357-4d2d-b017-c6e1f9d0873a" → "/w/oute"; zoom: "100%" → ""; Esc não muda nada |
| Editor | Menu: Apresentar | pressed: "Desenho,Desenho,Seleção" → "Desenho,Slides,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; Esc não muda nada |
| Editor | Menu: Entrar na chamada | dlg: "" → "Entrar na chamada de voz?" (janela "Entrar na chamada de voz?"; como fecha: Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha); Esc: dlg: "Entrar na chamada de voz?" → "" |
| Editor | Menu: Comentários | pressed: "Desenho,Desenho,Seleção" → "Desenho,Comentários,Desenho,Seleção,Abertos · 0"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; Esc não muda nada |
| Editor | Menu: Histórico de versões | pressed: "Desenho,Desenho,Seleção" → "Desenho,Histórico,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; Esc não muda nada |
| Editor | Menu: Slides | pressed: "Desenho,Desenho,Seleção" → "Desenho,Slides,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; Esc não muda nada |
| Editor | Menu: Código do diagrama | pressed: "Desenho,Desenho,Seleção" → "Desenho,Código do diagrama,Desenho,Seleção"; asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; Esc não muda nada |
| Editor | Menu: Abrir arquivo… | nada visível mudou; abre o seletor de arquivos (cancelado); Esc não muda nada |
| Editor | Menu: Salvar em arquivo | nada visível mudou; baixa "Arquitetura_Alfa.draw"; Esc não muda nada |
| Editor | Menu: Buscar no desenho | asides: "Estilo do diagrama" → "Estilo do diagrama,aside"; Esc não muda nada |
| Editor | Menu: Texto para diagrama (IA) | dlg: "" → "Gerar diagrama" (janela "Gerar diagrama"; como fecha: Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha); Esc: dlg: "Gerar diagrama" → "" |
| Editor | Menu: Revisar arquitetura e segurança | nada visível mudou; Esc não muda nada |
| Editor | Menu: Exportar imagem… | dlg: "" → "Exportar imagem" (janela "Exportar imagem"; como fecha: Fechar (X): fecha; Cancelar: a janela não tem esse botão; Esc: fecha; clique fora: NÃO fecha); Esc: dlg: "Exportar imagem" → "" |
| Editor | Menu: Outros formatos… | dlg: "" → "Exportar para outro formato" (janela "Exportar para outro formato"; como fecha: Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha); Esc: dlg: "Exportar para outro formato" → "" |
| Editor | Menu: Destravar tudo | nada visível mudou; Esc não muda nada |
| Editor | Menu: Limpar o desenho | dlg: "" → "Limpar o desenho?" (janela "Limpar o desenho?"; como fecha: Fechar (X): fecha; Cancelar: fecha; Esc: fecha; clique fora: NÃO fecha); Esc: dlg: "Limpar o desenho?" → "" |
| Editor | Menu: Atalhos de teclado | dlg: "" → "Atalhos" (janela "Atalhos"; como fecha: Fechar (X): fecha; Cancelar: a janela não tem esse botão; Esc: fecha; clique fora: NÃO fecha); Esc: dlg: "Atalhos" → "" |
| Editor | Menu: Tema escuro | o item aparece como Tema claro quando o tema é escuro |
| Teclado (editor) | Janela Limpar o desenho aberta: Delete, Backspace, setas, Tab, Esc — o desenho não é apagado nem movido | janela: "Limpar o desenho?Todos os elementos saem do desenho. Dá para desfazer com Ctrl+Z.CancelarLimpar o desenho"; teclas: Delete→dentro, Backspace→dentro, ArrowLeft→dentro, ArrowRight→dentro, ArrowUp→dentro, ArrowDown→dentro, Control+a→dentro, Tab→dentro, Tab→dentro, Tab→dentro, Shift+Tab→dentro; elementos guardados no servidor iguais (posição e exclusão) antes × depois: true (23 elementos); desenho pintado igual: true; janela aberta antes do Esc: true |
| geral | erros de script na página (pageerror) | **FALHA** Can't find variable: document [durante: Editor: Menu: Exportar imagem…]  \| Can't find variable: document [durante: Editor: Menu: Exportar imagem…]  |
