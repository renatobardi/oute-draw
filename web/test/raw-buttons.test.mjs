// `<button>` escrito à mão só nos casos listados em docs/design/ds-draw.md ("Botões fora do `Button`").
// Um novo, fora da lista, tem de usar `Button`, `SegmentedItem`, `OptionChip` ou `MenuItem`, ou entrar na lista com o motivo.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const src = new URL("../src/", import.meta.url);
const ALLOWED = {
  "document/DocumentPane.tsx": 1,
  "editor/Chrome.tsx": 1,
  "editor/CodePanel.tsx": 1,
  "editor/Comments.tsx": 2,
  "editor/DiagramStylePanel.tsx": 1,
  "editor/IconLibrary.tsx": 2,
  "editor/LiveMap.tsx": 3,
  "editor/Panels.tsx": 1,
  "editor/Presentation.tsx": 1,
  "editor/Properties.tsx": 1,
  "editor/StartCard.tsx": 2,
  "gallery/Gallery.tsx": 1,
  "pages/workspace/Bell.tsx": 1,
  "pages/workspace/NewDrawing.tsx": 1,
  "pages/workspace/Profile.tsx": 1,
  "pages/workspace/Sidebar.tsx": 2,
  "pages/workspace/dialogs.tsx": 1,
};

test("`<button>` escrito à mão só onde a lista do DS admite", () => {
  const found = {};
  for (const path of readdirSync(src, { recursive: true })) {
    if (!path.endsWith(".tsx") || path === "ui/components.tsx") continue;
    const n = (readFileSync(new URL(path, src), "utf8").match(/<button[\s>]/g) ?? []).length;
    if (n > 0) found[path] = n;
  }
  assert.deepEqual(found, ALLOWED);
});
