package inventario

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"time"
)

// Plano é o resultado de uma coleta antes de qualquer escrita: o estado do host, o código
// do mapa, as mudanças desde a coleta anterior e os avisos de leitura.
type Plano struct {
	Estado   Estado
	Codigo   string
	Mudancas []Mudanca
	Avisos   []string
	// Primeira é verdadeiro quando não havia estado anterior: nada é comparado.
	Primeira bool
	// Publicar é falso quando o código é igual ao já publicado: não se troca o desenho à toa.
	Publicar bool
}

// Planejar lê o catálogo e o host e monta o plano. Não escreve nada: falha de leitura
// devolve erro e o plano não sai.
func Planejar(l Leitor, catalogo, nginx, host, estadoDir string) (Plano, error) {
	cat, err := CarregarCatalogo(catalogo)
	if err != nil {
		return Plano{}, err
	}
	obs, avisos, err := LerObservado(l, nginx)
	if err != nil {
		return Plano{}, err
	}
	anterior, err := CarregarEstado(estadoDir)
	if err != nil {
		return Plano{}, err
	}
	e := Montar(host, cat, obs)
	if anterior != nil {
		repetirContainersNaoLidos(&e, *anterior)
	}
	codigo := Codigo(e)
	e.CodigoHash = hashCodigo(codigo)

	p := Plano{Estado: e, Codigo: codigo, Avisos: avisos, Publicar: true}
	if anterior == nil {
		p.Primeira = true
	} else {
		p.Mudancas = Comparar(*anterior, e)
		p.Publicar = anterior.CodigoHash != e.CodigoHash
	}
	return p, nil
}

// repetirContainersNaoLidos mantém, num LXC presente cuja leitura de containers falhou
// ou que está parado, os containers da coleta anterior. Assim o mapa não os tira por
// falta de leitura, e a comparação da coleta seguinte continua contra a última leitura boa.
func repetirContainersNaoLidos(e *Estado, anterior Estado) {
	porNome := map[string]LXCEstado{}
	for _, l := range anterior.LXCs {
		porNome[l.Nome] = l
	}
	for i, l := range e.LXCs {
		if !l.Presente || l.ContainersLidos {
			continue
		}
		if a, ok := porNome[l.Nome]; ok {
			e.LXCs[i].Containers = a.Containers
		}
	}
}

func hashCodigo(codigo string) string {
	soma := sha256.Sum256([]byte(codigo))
	return hex.EncodeToString(soma[:])
}

// Aplicar troca o código do desenho, se mudou, e comenta as mudanças. Só depois disso
// grava o histórico e o estado: se algo falhar antes, a próxima coleta refaz a comparação
// e nenhuma mudança se perde nem se registra duas vezes sem motivo.
func (p Plano) Aplicar(ctx context.Context, d Draw, desenho, estadoDir string, agora time.Time) error {
	if p.Publicar {
		if err := d.PublicarCodigo(ctx, desenho, p.Codigo); err != nil {
			return err
		}
	}
	if len(p.Mudancas) > 0 {
		if err := d.Comentar(ctx, desenho, TextoMudancas(agora, p.Mudancas)); err != nil {
			return err
		}
	}
	if err := AnexarHistorico(estadoDir, agora, p.Mudancas); err != nil {
		return err
	}
	return SalvarEstado(estadoDir, p.Estado)
}
