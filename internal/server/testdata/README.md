# Dados de teste da leitura de foto e PDF (#149)

- `quadro-branco.png`: foto de referência do quadro branco. **Origem:** desenho sintético, gerado por
  `gerar_quadro.go` neste diretório (`go run gerar_quadro.go`), com degradê e ruído de luz. Não é uma
  foto real. **Licença:** obra deste repositório, sem restrição de uso.
- `quadro-branco.resposta.dsl`: a resposta que o teste serve no lugar do modelo. **Escrita à mão** a
  partir do desenho, não gravada de uma chamada real: ainda não há chave do OpenRouter (#6).

# Documento lido por agente (#516)

`agent-document.json`: gerado por `web/test/agent-document-fixture.mjs`, com texto de teste.
