package inventario

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

const arquivoTrava = "trava"

// ErrColetaEmAndamento diz que outra coleta está com a trava da pasta de estado.
var ErrColetaEmAndamento = errors.New("outra coleta em andamento nesta pasta de estado")

// Travar reserva a pasta de estado para uma coleta: da leitura do estado anterior até a
// gravação do histórico e do estado novo. Não espera: se outra coleta tem a trava, devolve
// ErrColetaEmAndamento. Quem consegue chama liberar no fim.
//
// A trava é um flock no arquivo `trava` da pasta. O kernel a solta quando o processo acaba,
// então uma coleta que caiu não impede a próxima. O arquivo fica na pasta e não é apagado:
// apagá-lo deixaria duas coletas travarem arquivos diferentes com o mesmo nome.
func Travar(dir string) (liberar func(), err error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(filepath.Join(dir, arquivoTrava), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, ErrColetaEmAndamento
		}
		return nil, fmt.Errorf("%s: %w", arquivoTrava, err)
	}
	return func() { f.Close() }, nil
}
