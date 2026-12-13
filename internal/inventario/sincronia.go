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
	if anterior != nil {
		repetirContainersNaoLidos(&e, *anterior)
	}
	p := Plano{Estado: e, Codigo: Codigo(e), Avisos: avisos}
	if anterior == nil {
		p.Primeira = true
	} else {
		p.Mudancas = Comparar(*anterior, e)
	}
	return p, nil
}

// repetirContainersNaoLidos mantém, num LXC presente cuja leitura de containers falhou
// ou que está parado, os containers da última leitura boa. A linha de base vem junto: um
// LXC que nunca teve leitura boa continua sem linha de base, e a primeira leitura boa dele
// não vira "container criado" para todos os containers que já existiam.
func repetirContainersNaoLidos(e *Estado, anterior Estado) {
	porNome := map[string]LXCEstado{}
	for _, l := range anterior.LXCs {
		porNome[l.Nome] = l
	}
	for i, l := range e.LXCs {
		if !l.Presente || l.ContainersLidos {
			continue
		}
		if a, ok := porNome[l.Nome]; ok && a.Conhecidos {
			e.LXCs[i].Containers = a.Containers
			e.LXCs[i].Conhecidos = true
		}
	}
}

// Aplicar troca o código do desenho, se ele ainda não o tem, e comenta as mudanças.
// Devolve se trocou o código. Só depois disso grava o histórico e o estado: se algo falhar
// antes, a próxima coleta refaz a comparação e nenhuma mudança se perde nem se registra
// duas vezes sem motivo.
func (p Plano) Aplicar(ctx context.Context, d Draw, desenho, estadoDir string, agora time.Time) (bool, error) {
	publicou, err := d.PublicarCodigo(ctx, desenho, p.Codigo)
	if err != nil {
		return false, err
	}
	if len(p.Mudancas) > 0 {
		if err := d.Comentar(ctx, desenho, TextoMudancas(agora, p.Mudancas)); err != nil {
			return publicou, err
		}
	}
	if err := AnexarHistorico(estadoDir, agora, p.Mudancas); err != nil {
		return publicou, err
	}
	return publicou, SalvarEstado(estadoDir, p.Estado)
}
