package inventario

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

const (
	arquivoEstado    = "estado.json"
	arquivoHistorico = "historico.jsonl"
)

// CarregarEstado lê o estado da coleta anterior. Pasta sem estado (primeira coleta)
// devolve nil, sem erro. Estado ilegível é erro: sem ele a próxima comparação seria falsa.
func CarregarEstado(dir string) (*Estado, error) {
	raw, err := os.ReadFile(filepath.Join(dir, arquivoEstado))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var e Estado
	if err := json.Unmarshal(raw, &e); err != nil {
		return nil, fmt.Errorf("%s: %w", arquivoEstado, err)
	}
	return &e, nil
}

// SalvarEstado grava o estado de forma atômica (arquivo temporário e troca de nome), para
// uma queda no meio não deixar estado pela metade.
func SalvarEstado(dir string, e Estado) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(e, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, arquivoEstado+".tmp-*")
	if err != nil {
		return err
	}
	nome := tmp.Name()
	if _, err := tmp.Write(append(raw, '\n')); err != nil {
		tmp.Close()
		os.Remove(nome)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(nome)
		return err
	}
	return os.Rename(nome, filepath.Join(dir, arquivoEstado))
}

// registro é uma linha do historico.jsonl.
type registro struct {
	Quando time.Time `json:"quando"`
	Mudanca
}

// AnexarHistorico acrescenta as mudanças ao historico.jsonl, uma por linha, com a hora
// da coleta. Lista vazia não escreve nada.
func AnexarHistorico(dir string, quando time.Time, mudancas []Mudanca) error {
	if len(mudancas) == 0 {
		return nil
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(dir, arquivoHistorico), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	for _, m := range mudancas {
		linha, err := json.Marshal(registro{Quando: quando.UTC(), Mudanca: m})
		if err != nil {
			return err
		}
		if _, err := f.Write(append(linha, '\n')); err != nil {
			return err
		}
	}
	return f.Close()
}
