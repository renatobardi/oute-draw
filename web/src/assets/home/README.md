# Capturas da home

Imagens de `web/src/pages/Home.tsx`, tiradas do próprio app, rodando local com pessoas de teste (`Ana`, `Lucas`,
`Rita`). Nunca use dado real: o repositório é público.

| Arquivo | Tela | Janela |
|---|---|---|
| `editor-claro.webp`, `editor-escuro.webp` | editor visto por quem só lê, com `Ana` e `Lucas` no desenho | 1072 × 640, escala 2 |
| `editor-*-estreito.webp` | o mesmo, com `direcao: baixo` (largura abaixo de 640 px) | 390 × 780, escala 2 |
| `exemplo-*.webp` | recorte do canvas em 1000 × 700, ponto (80, 125), 840 × 510 | reduzido a 840 px de largura |

O enquadramento é "Caber na tela" seguido de um "Afastar" (dois na janela estreita), para a barra de ferramentas não
cobrir o diagrama.

## Código do diagrama

Cole em "Novo desenho" → "Colar código". O título usado foi "Arquitetura oute-server".

```
estilo direcao: direita

navegador "Navegador" [icone: globo, papel: externo]
agente "Agente · MCP" [icone: ia, papel: mensageria]

grupo "oute-server · host" papel: externo {
  nginx [icone: servidor]
  grupo "LXC draw-prd" papel: servico {
    proxy "oauth2-proxy" [icone: escudo, papel: seguranca]
    app "oute-draw" [icone: cubo, papel: servico]
  }
  grupo "LXC oute-supabase-db" papel: dados {
    db "Postgres" [icone: banco, papel: dados]
  }
}

navegador > nginx : HTTPS
agente > nginx : API
nginx > proxy
proxy > app : X-Forwarded-Email
app > db : SQL
app --> navegador : WebSocket
```

Os exemplos trocam só a primeira linha:

- cor forte (tema escuro): `estilo direcao: direita, cor: forte, conector: cotovelo`
- contorno: `estilo direcao: direita, cor: contorno, tipo: mono, conector: arco`
- esboço: `estilo direcao: direita, cor: pastel, acabamento: esboco, tipo: manuscrita`
