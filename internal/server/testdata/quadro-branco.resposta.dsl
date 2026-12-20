// tipo: arquitetura
estilo direcao: direita
navegador "Navegador" [icone: globo, papel: externo]
proxy "oauth2-proxy" [icone: escudo, papel: seguranca]
app "App Go" [icone: cubo]
db "Postgres" [icone: banco, papel: dados]
navegador > proxy
proxy > app
app > db
