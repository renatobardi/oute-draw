// Arquitetura do Draw, como está em AGENTS.md e docs/deploy.md: o que a revisão (#27) lê.
estilo direcao: direita

pessoa "Pessoa" [icone: usuario, papel: externo]
visitante "Visitante com link" [icone: globo, papel: externo]
grupo "LXC draw-prd" papel: servico {
  proxy "oauth2-proxy" [icone: escudo, papel: seguranca, legenda: "login Google"]
  app "oute-draw" [icone: servidor, legenda: "Go + editor"]
}
db "oute-supabase-db" [icone: banco, papel: dados, legenda: "Postgres"]
ia "OpenRouter" [icone: ia, papel: externo]

pessoa > proxy : HTTPS
proxy > app
visitante > app : /api/public/s
app > db : SQL
app > ia : chat
