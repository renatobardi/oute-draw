# Roteiro de ponta a ponta

Usa o Draw pela interface num workspace descartável e gera um relatório em HTML. O que ele percorre, o que deixa para
trás, como preparar a sessão e como rodar estão em [`docs/teste-e2e-producao.md`](../../docs/teste-e2e-producao.md).

- `run.mjs`: o executor. `lib/harness.mjs`: contextos, a guarda e o registro. `lib/app.mjs`: atalhos das telas.
  `lib/report.mjs`: o relatório.
- `suites/`: as jornadas, na ordem do nome do arquivo.
- `lib/zip.mjs`: lê o `.zip` exportado, para conferir o que está dentro.
- `test/`: os testes da guarda, do veredito do relatório e da leitura do zip (`npm test`).
- `ci-puladas.json`: as jornadas que podem pular no CI, com o motivo. `lib/proxy.mjs`, `lib/smtp.mjs`, `lib/partes.mjs` e
  `lib/resumo.mjs` são do CI (o proxy de login e o servidor de e-mail do teste, a divisão em partes e o veredito); quem os
  chama é [`e2e/ci.sh`](../ci.sh). Como o CI usa o roteiro está em
  [`docs/teste-e2e-producao.md`](../../docs/teste-e2e-producao.md#no-ci-de-cada-pr).
