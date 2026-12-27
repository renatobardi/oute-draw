// A camada do fluxo por cima do canvas (#384): o `+` em cada lado da forma selecionada e o destaque da seta que a
// forma arrastada vai dividir. Só o botão recebe ponteiro; nada daqui entra na exportação.
import { Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";

import { Button, Icon } from "../ui/components";
import type { Direction } from "./flow";

export interface FlowView {
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface FlowScene {
  view: () => FlowView;
  /** A forma que mostra os `+`, ou `null`: sem edição, com janela aberta, em arrasto ou texto em edição, não há. */
  shape: () => { x: number; y: number; width: number; height: number; taken: readonly Direction[]; bottom?: number } | null;
  /** O traço da seta que a forma arrastada vai dividir, em coordenadas da cena. */
  hint: () => readonly (readonly [number, number])[] | null;
  subscribe: (listener: () => void) => () => void;
}

const SIDES: { dir: Direction; label: string; at: (b: { x: number; y: number; width: number; height: number; bottom?: number }) => [number, number] }[] = [
  { dir: "up", label: "acima", at: (b) => [b.x + b.width / 2, b.y] },
  { dir: "right", label: "à direita", at: (b) => [b.x + b.width, b.y + b.height / 2] },
  { dir: "down", label: "abaixo", at: (b) => [b.x + b.width / 2, b.bottom ?? b.y + b.height] },
  { dir: "left", label: "à esquerda", at: (b) => [b.x, b.y + b.height / 2] },
];

/** Distância entre a borda da forma e o centro do botão, em px de tela: o botão de toque é maior. */
const out = (dir: Direction): [number, number] => {
  const gap = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? 34 : 22;
  return { up: [0, -gap], right: [gap, 0], down: [0, gap], left: [-gap, 0] }[dir] as [number, number];
};

/** Onde estão os painéis e as folhas do app: muda quando um abre, fecha ou cresce. */
const panels = () =>
  [...document.querySelectorAll("aside, [data-fit-cover]")]
    .map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map(Math.round).join(",");
    })
    .join(";");

export const FlowLayer = ({ scene, onNext }: { scene: FlowScene; onNext: (dir: Direction) => void }) => {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => scene.subscribe(redraw), [scene]);
  useEffect(() => {
    window.addEventListener("resize", redraw);
    // Um painel que abre ou fecha com a forma selecionada não passa pela cena: o que muda no documento, fora desta camada, pede a conta de novo.
    // Entra e sai do documento (`childList`) e também o painel que só ganha uma classe, um estilo ou `hidden` (#417). Dentro do canvas o
    // atributo muda a cada gesto (o cursor, a seleção) e não move painel nenhum: ali só conta o que entra ou sai.
    let frame = 0;
    const inLayer = (c: MutationRecord) => !!(c.target as Element).closest?.("[data-flow-layer]");
    const inCanvas = (c: MutationRecord) => !!(c.target as Element).closest?.(".engine-canvas");
    const watch = new MutationObserver((changes) => {
      if (frame || changes.every((c) => inLayer(c) || (c.type === "attributes" && inCanvas(c)))) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        redraw();
      });
    });
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open"] });
    return () => {
      window.removeEventListener("resize", redraw);
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  const view = scene.view();
  const shape = scene.shape();
  const layer = useRef<HTMLDivElement>(null);
  const sig = [view.scrollX, view.scrollY, view.zoom, shape?.x, shape?.y, shape?.width, shape?.height, shape?.taken.join(), shape?.bottom, innerWidth, innerHeight, panels()].join("|");
  // Os lados cujo `+` ficaria sobre um controle do app (painel de propriedades, barra, dock): ali ele não aparece.
  const [covered, setCovered] = useState<readonly string[]>([]);
  useLayoutEffect(() => {
    const now = [...(layer.current?.querySelectorAll<HTMLElement>("[data-flow-next]") ?? [])]
      .filter((button) => {
        const box = button.getBoundingClientRect();
        // O centro e os quatro cantos: tocar a borda de um painel já é cobrir parte dele.
        const points = [[0.5, 0.5], [0.04, 0.04], [0.96, 0.04], [0.04, 0.96], [0.96, 0.96]].map(([u, v]) => [box.x + box.width * u, box.y + box.height * v]);
        return points.some(([x, y]) => {
          const under = document.elementsFromPoint(x, y).find((el) => !el.closest("[data-flow-layer]"));
          return !!under && !under.closest(".engine-canvas");
        });
      })
      .map((button) => button.dataset.flowNext as string);
    if (now.join() !== covered.join()) setCovered(now);
    // Só quando o que decide a posição dos botões muda: rolagem, zoom, a forma e a janela. Digitar ou arrastar outra coisa não refaz a conta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const hint = scene.hint();
  const place = ([x, y]: readonly [number, number]) => [(x + view.scrollX) * view.zoom, (y + view.scrollY) * view.zoom] as const;

  return (
    <div ref={layer} data-flow-layer className="flow-layer">
      {hint && (
        <svg aria-hidden="true" data-flow-split className="flow-split">
          <polyline points={hint.map((p) => place(p).join(",")).join(" ")} />
        </svg>
      )}
      {shape &&
        SIDES.filter(({ dir }) => !shape.taken.includes(dir)).map(({ dir, label, at }) => {
          const [x, y] = place(at(shape));
          return (
            <Button
              key={dir}
              type="button"
              variant="outline"
              size="icon-xs"
              data-flow-next={dir}
              className="flow-next"
              style={{ left: x + out(dir)[0], top: y + out(dir)[1], visibility: covered.includes(dir) ? "hidden" : undefined }}
              aria-label={`Próximo nó ${label}`}
              title={`Próximo nó ${label}`}
              // Sem tirar a seleção nem o foco do canvas: o clique age sobre a forma que está selecionada.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => onNext(dir)}
            >
              <Icon icon={Plus} />
            </Button>
          );
        })}
    </div>
  );
};
