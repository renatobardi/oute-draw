// O fluxo animado no editor e na apresentação (#385): o estado, que é só desta tela, e o que o editor mostra dele.
import { Waypoints, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import type { CanvasEngine, EngineElement } from "../engine";
import { viewportToScene } from "../engine/geometry";
import { IconButton } from "../editor/Chrome";
import { Icon } from "../ui/components";
import { useCalm } from "./calm";
import { MotionLayer, type MotionSource, type Pulse } from "./MotionLayer";
import { onSlide } from "./path";
import { flowRefusal, nodesAt, pulseStart } from "./start";

const CALM = "O seu sistema pede menos movimento, então o fluxo animado fica parado.";

interface Options {
  engine: CanvasEngine | null;
  subscribe: (listener: () => void) => () => void;
  selected: readonly EngineElement[];
  /** O slide em apresentação, ou `null` no editor. */
  slideId: string | null;
  /** Outra vista cobre o papel. */
  covered: boolean;
  dark: boolean;
  onNotice: (message: string) => void;
}

export const useMotion = ({ engine, subscribe, selected, slideId, covered, dark, onNotice }: Options) => {
  const calm = useCalm();
  const [flow, setFlow] = useState(false);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [aiming, setAiming] = useState(false);
  const runs = useRef(0);
  const presenting = slideId !== null;
  const aim = aiming && presenting && !calm;

  /** As setas que podem correr: na apresentação, só as do slide. */
  const shown = useCallback(() => {
    const elements = engine?.elements() ?? [];
    const slide = elements.find((el) => el.id === slideId && !el.isDeleted);
    return slide ? onSlide(elements, slide) : elements;
  }, [engine, slideId]);

  const pulseFrom = useCallback(
    (ids: readonly string[]) => {
      if (!engine) return;
      if (calm) return onNotice(CALM);
      const elements = shown();
      const from = pulseStart(elements, ids);
      if (from === null) return onNotice(flowRefusal(elements) || "Nenhuma seta sai daqui. Escolha um nó de onde saia uma seta.");
      setPulse({ from, run: ++runs.current });
    },
    [engine, calm, onNotice, shown],
  );
  const pulseAt = useCallback(
    (at: { x: number; y: number }) => {
      if (!engine) return [];
      const { x, y } = viewportToScene(at.x, at.y, engine.appState());
      return nodesAt(engine.elements(), [x, y]);
    },
    [engine],
  );

  const toggle = () => {
    if (!engine) return;
    if (flow) return setFlow(false);
    // Apresentando, um slide sem setas não impede: o fluxo fica ligado para os próximos.
    const refusal = calm ? CALM : presenting ? "" : flowRefusal(shown());
    if (refusal) return onNotice(refusal);
    setFlow(true);
  };

  useEffect(() => {
    if (!presenting) setAiming(false);
  }, [presenting]);
  // Um pulso interrompido não recomeça quando a pessoa volta ao papel ou muda de slide.
  useEffect(() => setPulse(null), [covered, slideId]);

  // Na apresentação, com o pulso armado, o clique num nó o dispara. Arrastar continua movendo o papel.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const paper = box.current?.parentElement;
    if (!aim || !paper) return;
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      down = paper.contains(e.target as Node) ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      const from = down;
      down = null;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) pulseFrom(pulseAt({ x: e.clientX, y: e.clientY }));
    };
    paper.dataset.pulseAim = "";
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      delete paper.dataset.pulseAim;
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, [aim, pulseAt, pulseFrom]);

  const label = flow ? "Desligar o fluxo animado" : "Ligar o fluxo animado";
  const layer: ReactNode = engine && (
    <div ref={box} className="contents">
      {(flow || pulse) && !calm && !covered && (
        <MotionLayer engine={engine as unknown as MotionSource} subscribe={subscribe} flow={flow} pulse={pulse} slideId={slideId} dark={dark} onPulseEnd={() => setPulse(null)} />
      )}
    </div>
  );
  return {
    layer,
    menuItems: [
      { label, onSelect: toggle, disabled: !engine },
      // Só com algo selecionado: o menu já é comprido, e o botão direito num nó dá o mesmo.
      ...(selected.length ? [{ label: "Pulso a partir da seleção", onSelect: () => pulseFrom(selected.map((el) => el.id)), disabled: !engine }] : []),
    ],
    contextItems: (at: { x: number; y: number } | null) => [
      { label: "Pulso a partir daqui", disabled: !engine, separatorBefore: true, onSelect: () => pulseFrom([...(at ? pulseAt(at) : []), ...selected.map((el) => el.id)]) },
      { label, disabled: !engine, onSelect: toggle },
    ],
    /** Os dois botões da barra da apresentação. */
    presentButtons: (
      <>
        <IconButton label="Fluxo animado" title={calm ? CALM : "Fluxo animado"} pressed={flow && !calm} disabled={calm} onClick={toggle} className="size-8 rounded-full">
          <Icon icon={Waypoints} />
        </IconButton>
        <IconButton label="Pulso" title={calm ? CALM : "Pulso: clique num nó para ver por onde ele segue"} pressed={aim} disabled={calm} onClick={() => setAiming(!aiming)} className="size-8 rounded-full">
          <Icon icon={Zap} />
        </IconButton>
      </>
    ),
  };
};
