# Capturas da home

Imagens de `web/src/pages/Home.tsx`, tiradas do próprio app, rodando local com a pessoa de teste `Ana`. Nunca use
dado real: o repositório é público.

A home é sempre clara (#268), então só há a captura clara do editor. As duas escuras saíram do repositório.

| Arquivo | Tela | Janela |
|---|---|---|
| `editor-claro.webp` | editor visto por quem edita, sem mais ninguém no desenho | 1280 × 800, escala 2, reduzido a 2144 px de largura |
| `editor-claro-estreito.webp` | o mesmo, com `direcao: baixo` (largura abaixo de 640 px) | 390 × 800, escala 2 |
| `exemplo-*.webp` | recorte do canvas visto por quem só lê, em 1000 × 700, ponto (80, 125), 840 × 510 | reduzido a 840 px de largura |

Enquadramento, depois de "Caber na tela":

- editor largo: dois "Afastar" e rolagem de 190 px na horizontal, que leva o diagrama para a direita (roda do mouse
  com deltaX -190), para o painel "Estilo do diagrama" não cobrir o diagrama;
- editor estreito: dois "Afastar";
- exemplos: um "Afastar".

Sem outra pessoa no desenho: os cursores remotos ainda saem com as cores padrão, fora do design.

## Código do diagrama

Cole em "Novo desenho" → "Colar código". O título usado foi "Arquitetura oute-server"; na captura estreita, "Arquitetura", porque o título longo passa
por baixo do botão "Compartilhar" a 390 px.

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
