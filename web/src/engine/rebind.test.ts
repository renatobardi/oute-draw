import assert from "node:assert/strict";
import { test } from "node:test";

import { containerSizes, fontSizeAction, fontSizeStep, grownWithArrows, rebindAction, rebindKey } from "./rebind.ts";

const arrow = [{ id: "seta", type: "arrow" }];
const shape = (id: string, height: number, bound: { id: string; type: string }[] | null = arrow) => ({ id, type: "rectangle", width: 160, height, boundElements: bound });

test("só a forma que mudou de tamanho e tem seta presa pede o recálculo", () => {
  const before = containerSizes([shape("a", 60), shape("b", 60), shape("c", 60, null), shape("d", 60)]);
  const after = [shape("a", 145), shape("b", 60), shape("c", 145, null), { ...shape("d", 60), width: 200 }, shape("nova", 90)];
  assert.deepEqual(grownWithArrows(before, after), ["a", "d"]);
});

test("forma apagada e seta rotulada não entram", () => {
  const before = containerSizes([shape("a", 60), { ...shape("s", 0), type: "arrow" }]);
  assert.deepEqual(grownWithArrows(before, [{ ...shape("a", 145), isDeleted: true }, { ...shape("s", 40), type: "arrow" }]), []);
});

const fakeApp = (scene: ReturnType<typeof shape>[]) => {
  const aligned: unknown[] = [];
  const app = {
    scene: { getElementsIncludingDeleted: () => scene },
    actionManager: {
      actions: {
        alignHorizontallyCentered: {
          perform: (_els: unknown, state: { selectedElementIds: object; selectedGroupIds: object }) => {
            aligned.push([state.selectedElementIds, state.selectedGroupIds]);
          },
        },
        increaseFontSize: {
          perform: () => {
            scene[0].height = 145;
            return { elements: scene, appState: { currentItemFontSize: 36 }, captureUpdate: "agora" };
          },
        },
        decreaseFontSize: { perform: () => ({ elements: scene, captureUpdate: "agora" }) },
      },
    },
  };
  return { app, aligned };
};

test("cada forma vai sozinha para a ação da biblioteca, sem levar a seleção nem o grupo", () => {
  const { app, aligned } = fakeApp([]);
  const action = rebindAction(() => ({ ids: ["a", "b"], capture: "depois" }));
  const out = action.perform([], { selectedElementIds: { x: true }, selectedGroupIds: { g: true } }, null, app as never);
  assert.deepEqual(aligned, [[{ a: true }, {}], [{ b: true }, {}]]);
  // Sem `appState` na resposta: a seleção de quem edita fica como está.
  assert.deepEqual(out, { elements: [], captureUpdate: "depois" });
  assert.equal(action.keyTest({ key: rebindKey }), true);
  assert.equal(action.keyTest({ key: "Enter" }), false);
});

test("o atalho de fonte recalcula a seta da forma que cresceu, no mesmo passo", () => {
  const { app, aligned } = fakeApp([shape("a", 60), shape("b", 60)]);
  const out = fontSizeAction("increaseFontSize").perform([], {}, null, app as never);
  assert.deepEqual(aligned, [[{ a: true }, {}]]);
  assert.equal(out.captureUpdate, "agora");
});

test("o atalho de fonte que não muda a forma não mexe em seta", () => {
  const { app, aligned } = fakeApp([shape("a", 60)]);
  fontSizeAction("decreaseFontSize").perform([], {}, null, app as never);
  assert.deepEqual(aligned, []);
});

test("quais teclas são o atalho de fonte", () => {
  const key = (k: string, mod = {}) => fontSizeStep({ key: k, ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, ...mod });
  assert.equal(key(">"), "increaseFontSize");
  assert.equal(key("."), "increaseFontSize");
  assert.equal(key("<"), "decreaseFontSize");
  assert.equal(key(","), "decreaseFontSize");
  assert.equal(key(">", { ctrlKey: false, metaKey: true }), "increaseFontSize");
  assert.equal(key(">", { ctrlKey: false }), null);
  assert.equal(key(">", { shiftKey: false }), null);
  assert.equal(key("a"), null);
});

test("o rótulo da seta recalculada anda com o meio da linha", () => {
  const seta = { id: "seta", type: "arrow", x: 565, y: 130, width: 230, height: 0, points: [[0, 0], [230, 0]] };
  const rotulo = { id: "rotulo", type: "text", containerId: "seta", x: 656, y: 120, width: 48, height: 20, version: 3 };
  const solto = { id: "solto", type: "text", containerId: null, x: 10, y: 10, width: 48, height: 20, version: 1 };
  const scene = [shape("a", 145), seta, rotulo, solto];
  const app = {
    scene: { getElementsIncludingDeleted: () => scene },
    actionManager: {
      actions: {
        alignHorizontallyCentered: {
          perform: () => {
            seta.y = 161;
            seta.points = [[0, 0], [230, -31]];
          },
        },
      },
    },
  };
  const out = rebindAction(() => ({ ids: ["a"], capture: "agora" })).perform([], {}, null, app as never);
  const moved = (out.elements as typeof scene).find((el) => el.id === "rotulo") as typeof rotulo;
  assert.equal(moved.y + moved.height / 2, 145.5);
  assert.equal(moved.x, 656);
  assert.equal(moved.version, 4);
  assert.equal((out.elements as typeof scene).find((el) => el.id === "solto"), solto);
});
