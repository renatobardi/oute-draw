// Uma figura viva dentro do documento: desenhada do canvas e refeita quando o que ela mostra muda.
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";

import { renderArea, svgDataURL } from "../editor/renderArea";
import { cn } from "../ui/cn";
import { areaOf, figureKey } from "./figures";
import { FigureContext } from "./figureContext";
import { figureAttrs } from "./schema";

/** Quem arrasta no canvas muda o desenho a cada quadro: a figura se refaz no máximo a cada intervalo. */
const REDRAW_EVERY = 250;

type Picture = { state: "loading" | "gone" | "failed" } | { state: "ready"; url: string; width: number };

const MESSAGE = {
  loading: "Desenhando a figura…",
  gone: "O slide ou a seleção desta figura não existe mais no desenho.",
  failed: "Não foi possível desenhar esta figura.",
};

/** O texto em edição fica aqui: se viesse do documento a cada tecla, o cursor pularia para o fim. */
const CaptionInput = ({ caption, onChange }: { caption: string; onChange: (caption: string) => void }) => {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? caption}
      aria-label="Legenda da figura"
      placeholder="Legenda"
      maxLength={300}
      onFocus={() => setDraft(caption)}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(e.target.value);
      }}
    />
  );
};

export const FigureView = ({ node, selected, editor, updateAttributes }: NodeViewProps) => {
  const host = useContext(FigureContext);
  const { source, ids, caption } = figureAttrs(node.attrs);
  const idList = ids.join(" ");
  const ref = useMemo(() => ({ source, ids: idList.split(" ").filter(Boolean) }), [source, idList]);
  const [picture, setPicture] = useState<Picture>({ state: "loading" });
  const drawn = useRef<string | null>(null);
  const turn = useRef(0);

  useEffect(() => {
    if (!host?.active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const redraw = () => {
      const scene = host.source();
      const key = figureKey(scene.elements, scene.files, ref);
      const look = `${host.dark}|${idList}|${key}`;
      if (look === drawn.current) return;
      drawn.current = look;
      const mine = ++turn.current;
      if (!key) return setPicture({ state: "gone" });
      renderArea(scene, areaOf(ref), { margin: false, background: host.dark ? "dark" : "paper", footer: null })
        .then((image) => mine === turn.current && setPicture({ state: "ready", url: svgDataURL(image.svg), width: image.width }))
        .catch(() => {
          if (mine !== turn.current) return;
          drawn.current = null; // a próxima mudança tenta de novo
          setPicture({ state: "failed" });
        });
    };
    redraw();
    const stop = host.subscribe(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        redraw();
      }, REDRAW_EVERY);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [host, ref, idList]);

  return (
    <NodeViewWrapper as="figure" data-drag-handle className={cn("doc-figure", selected && editor.isEditable && "is-selected")}>
      {picture.state === "ready" ? (
        <img src={picture.url} width={picture.width} alt={caption || "Figura do desenho"} draggable={false} />
      ) : (
        <p className="doc-figure-empty" role="status">
          {MESSAGE[picture.state]}
        </p>
      )}
      {editor.isEditable ? (
        <CaptionInput caption={caption} onChange={(next) => updateAttributes({ caption: next })} />
      ) : (
        caption && <figcaption>{caption}</figcaption>
      )}
    </NodeViewWrapper>
  );
};
