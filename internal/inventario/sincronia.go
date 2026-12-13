package inventario

import (
	"context"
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
	p := Plano{Estado: e, Codigo: Codigo(e), Avisos: avisos}
	if anterior == nil {
		p.Primeira = true
	} else {
		p.Mudancas = Comparar(*anterior, e)
	}
	return p, nil
}

// Aplicar troca o código do desenho e, havendo mudanças, comenta-as. Só depois disso
// grava o histórico e o estado: se algo falhar antes, a próxima coleta refaz a comparação
// e nenhuma mudança se perde nem se registra duas vezes sem motivo.
func (p Plano) Aplicar(ctx context.Context, d Draw, desenho, estadoDir string, agora time.Time) error {
	if err := d.PublicarCodigo(ctx, desenho, p.Codigo); err != nil {
		return err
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
