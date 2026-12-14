/**
 * Um envio por vez: enquanto `run` não termina, novas chamadas são ignoradas (o segundo clique
 * criaria um segundo desenho). `changed` diz à tela quando começa e quando acaba.
 */
export const singleFlight = () => {
  let running = false;
  return async (run: () => Promise<void>, changed: (running: boolean) => void) => {
    if (running) return;
    running = true;
    changed(true);
    try {
      await run();
    } finally {
      running = false;
      changed(false);
    }
  };
};
