// Arquitetura do Draw
estilo cor: pastel, conector: cotovelo

navegador "Navegador" [icone: globo, papel: externo]

grupo "oute-server · host" papel: externo {
  nginx "nginx" [icone: servidor]
  grupo "LXC draw-prd" papel: servico {
    proxy "oauth2-proxy" [icone: escudo, papel: seguranca]
    app "oute-draw" [icone: cubo]
  }
  grupo "LXC oute-supabase-db" papel: dados {
    db "Postgres" [icone: banco]
  }
}

navegador > nginx : HTTPS
nginx > proxy
proxy > app : X-Forwarded-Email
app > db : SQL
app --> navegador : WebSocket
