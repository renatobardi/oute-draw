# oute-draw

Quadro branco do oute: desenhos, colaboração ao vivo, links de compartilhamento, histórico,
comentários, apresentações, chamadas, diagrama como código e API para agentes, num binário Go com o app web embutido.

- **O que é e como desenvolver**: o `README.md` na raiz do repositório.
- **Como colocar no ar**: [deploy](deploy.md).
- **Vulnerabilidades em dependências** (o que o CI procura e a triagem): [segurança das dependências](seguranca-dependencias.md).
- **Como um agente usa**: [API e MCP](api.md); [como conectar cada cliente](agentes.md); a [linguagem de diagrama](dsl.md).
- **Arquivos**: o formato [`.draw`](formato-draw.md), os [outros formatos](formatos.md) e o [documento](documento.md) do desenho.
- **Operação e segurança**: [limites](limites.md), [cabeçalhos](cabecalhos.md), [auditoria](auditoria.md),
  [retenção e exclusão](retencao.md), [privacidade e termos](privacidade-e-termos.md) e [esperas na requisição](esperas-na-requisicao.md).
- **Diagramas gerados**: o [diagrama do repo](diagrama-repo.md) e o [mapa vivo do host](mapa-vivo.md).
- **Teste pela interface, na produção**: [teste de ponta a ponta](teste-e2e-producao.md).
