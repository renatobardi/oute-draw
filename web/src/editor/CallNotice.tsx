// O aviso antes da primeira chamada neste navegador (#298). É o que o código faz: voz e tela vão de um navegador
// ao outro (voice.ts), então cada participante recebe o endereço IP dos outros, e o servidor STUN ou TURN também.
import { ConfirmDialog } from "../ui/dialogs";

const SEEN = "oute-draw:aviso-chamada";

export const callNoticeSeen = (): boolean => {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false; // sem armazenamento, o aviso volta a cada chamada
  }
};

export const CallNotice = ({ onJoin, onClose }: { onJoin: () => void; onClose: () => void }) => (
  <ConfirmDialog
    title="Entrar na chamada de voz?"
    description="A voz e a tela vão direto do seu navegador para o dos outros participantes. Por isso, quem está na chamada pode ver o seu endereço IP. Ele também vai para o servidor que ajuda os navegadores a se conectar."
    confirm="Entrar na chamada"
    tone="primary"
    onConfirm={() => {
      try {
        localStorage.setItem(SEEN, "1");
      } catch {
        // o aviso volta na próxima chamada
      }
      onJoin();
    }}
    onClose={onClose}
  />
);
