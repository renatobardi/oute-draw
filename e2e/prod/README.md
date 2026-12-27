# Roteiro de ponta a ponta

Usa o Draw pela interface num workspace descartável e gera um relatório em HTML. O que ele percorre, o que deixa para
trás, como preparar a sessão e como rodar estão em [`docs/teste-e2e-producao.md`](../../docs/teste-e2e-producao.md).

- `run.mjs`: o executor. `lib/harness.mjs`: contextos, a guarda e o registro. `lib/app.mjs`: atalhos das telas.
  `lib/report.mjs`: o relatório.
- `suites/`: as jornadas, na ordem do nome do arquivo.
- `lib/zip.mjs`: lê o `.zip` exportado, para conferir o que está dentro.
- `test/`: os testes da guarda, do veredito do relatório e da leitura do zip (`npm test`).
