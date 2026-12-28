// A camada do fluxo animado (#385): um canvas próprio por cima do papel, onde os pontos andam pelas setas. Só lê a cena:
// não grava elemento, não entra no histórico, não fala com o servidor nem com quem está junto, e não recebe ponteiro.
import { useEffect, useRef } from "react";

import { EXPORT_LOOK, PAPER, ROLE_COLORS } from "../dsl/colors";
import { flowOrder, pulseOrder, tooMuch, type FlowElement } from "./order";
import { lengthMs, momentAt, onSlide, PAUSE_MS, planOf, pointAt, type Plan, type Slide } from "./path";
import "./motion.css";

/** O que a camada pede ao motor: só leitura. */
export interface MotionSource {
  elements: () => readonly FlowElement[];
  appState: () => { scrollX: number; scrollY: number; zoom: { value: number } };
}

export interface Pulse {
  from: string;
  /** Muda a cada pulso: dois seguidos do mesmo nó são dois pulsos. */
  run: number;
}

interface Props {
  engine: MotionSource;
  subscribe: (listener: () => void) => () => void;
  flow: boolean;
  /** Vale sobre o fluxo enquanto corre. */
  pulse: Pulse | null;
  /** O slide em apresentação: só as setas dele correm. */
  slideId: string | null;
  dark: boolean;
  onPulseEnd: () => void;
}

/** Muda quando algo que decide a ordem ou o caminho muda: setas, slides, e os nós (que podem ser apagados). */
const stamp = (elements: readonly FlowElement[]) => {
  let sum = elements.length;
  for (const el of elements) if (!el.isDeleted) sum = (sum + (Number(el.versionNonce) || 0) + 1) % 2147483647;
  return sum;
};

const NOTHING: Plan = { steps: [], stepMs: 0 };

const planFor = (elements: readonly FlowElement[], pulse: Pulse | null, slideId: string | null): Plan => {
  const slide = slideId === null ? undefined : elements.find((el) => el.id === slideId && !el.isDeleted);
  const shown = slide ? onSlide(elements, slide as Slide) : elements;
  if (tooMuch(shown)) return NOTHING;
  return planOf(pulse ? pulseOrder(shown, pulse.from) : flowOrder(shown), shown);
};

export const MotionLayer = ({ engine, subscribe, flow, pulse, slideId, dark, onPulseEnd }: Props) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const ended = useRef(onPulseEnd);
  ended.current = onPulseEnd;
  const ring = useRef("");
  ring.current = dark ? EXPORT_LOOK.dark.paper : PAPER;

  useEffect(() => {
    const canvas = ref.current;
    const paint = canvas?.getContext("2d");
    if (!canvas || !paint || (!flow && !pulse)) return;
    let plan = NOTHING;
    let seen: number | null = null;
    let frame = 0;
    let start: number | null = null;
    let last = 0;
    let painted = false;

    const refresh = () => {
      const elements = engine.elements();
      const now = stamp(elements);
      if (now === seen) return;
      seen = now;
      plan = planFor(elements, pulse, slideId);
    };
    const clear = () => {
      if (painted) paint.clearRect(0, 0, canvas.width, canvas.height);
      painted = false;
    };
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      const [width, height] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    };

    const draw = (now: number) => {
      frame = 0;
      start ??= now;
      last = now;
      const length = lengthMs(plan);
      if (!length || (pulse && now - start >= length)) {
        clear();
        // Sem setas, a camada dorme até a cena mudar, e recomeça do início; o pulso acaba aqui.
        start = null;
        if (pulse) ended.current();
        return;
      }
      const moment = momentAt(plan, pulse ? now - start : (now - start) % (length + PAUSE_MS));
      clear();
      if (moment) {
        const { scrollX, scrollY, zoom } = engine.appState();
        const scale = (canvas.width / (canvas.clientWidth || canvas.width || 1)) * zoom.value;
        const size = scale / zoom.value;
        paint.fillStyle = ROLE_COLORS.destaque.stroke;
        paint.strokeStyle = ring.current;
        paint.lineWidth = 1.5 * size;
        const radius = Math.min(11, Math.max(4.5, 6 * zoom.value)) * size;
        paint.beginPath();
        for (const track of plan.steps[moment.step]) {
          const at = pointAt(track, moment.t);
          if (!at) continue;
          const x = (at[0] + scrollX) * scale;
          const y = (at[1] + scrollY) * scale;
          if (x < -radius || y < -radius || x > canvas.width + radius || y > canvas.height + radius) continue;
          paint.moveTo(x + radius, y);
          paint.arc(x, y, radius, 0, Math.PI * 2);
          painted = true;
        }
        if (painted) {
          paint.fill();
          paint.stroke();
        }
      }
      frame = requestAnimationFrame(draw);
    };
    const wake = () => {
      if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
    };
    const sleep = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    // Com a aba oculta nada corre; ao voltar, continua de onde parou.
    const onVisibility = () => {
      if (document.hidden) return sleep();
      if (start !== null) start += performance.now() - last;
      wake();
    };

    refresh();
    fit();
    wake();
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    sizes?.observe(canvas);
    const unsubscribe = subscribe(() => {
      refresh();
      wake();
    });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      sleep();
      clear();
      sizes?.disconnect();
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [engine, subscribe, flow, pulse, slideId]);

  return <canvas ref={ref} aria-hidden="true" data-motion className="motion-layer" />;
};
