// O documento em PDF, pela impressão do navegador: texto e figuras saem em vetor, nítidos em
// qualquer zoom. Quem imprime é uma cópia clara do documento, fora da tela.
import { svgDataURL } from "../editor/renderArea";

const PRINTING = "doc-printing";

/** A cópia que vai para o papel. `figures` na ordem do documento; `null` é a que não existe mais. */
export const printSheet = (html: string, figures: readonly (string | null)[]): HTMLElement => {
  // Lido num documento à parte, que não carrega nada nem roda código.
  const body = new DOMParser().parseFromString(html, "text/html").body;
  body.querySelectorAll("figure[data-figure]").forEach((figure, i) => {
    const svg = figures[i];
    const caption = figure.getAttribute("data-caption") ?? "";
    figure.className = "doc-figure";
    figure.replaceChildren();
    if (svg) {
      const img = document.createElement("img");
      img.alt = caption;
      img.src = svgDataURL(svg);
      figure.append(img);
    } else {
      const missing = document.createElement("p");
      missing.className = "doc-figure-empty";
      missing.textContent = "Figura indisponível";
      figure.append(missing);
    }
    if (caption) {
      const text = document.createElement("figcaption");
      text.textContent = caption;
      figure.append(text);
    }
  });
  const sheet = document.createElement("div");
  sheet.className = "doc-print doc-content";
  sheet.lang = "pt-BR";
  sheet.append(...body.childNodes);
  return sheet;
};

/** Abre a janela de impressão; o título vira o nome sugerido para o arquivo. */
export const printDocument = async (sheet: HTMLElement, title: string) => {
  document.querySelectorAll(".doc-print").forEach((old) => old.remove());
  document.body.append(sheet);
  await Promise.all([document.fonts.ready, ...[...sheet.querySelectorAll("img")].map((img) => img.decode())]);
  const before = document.title;
  const done = () => {
    document.title = before;
    document.body.classList.remove(PRINTING);
    sheet.remove();
  };
  // No iPhone e no iPad `print()` volta antes da janela fechar: a limpeza espera o aviso dela.
  window.addEventListener("afterprint", done, { once: true });
  document.title = title;
  document.body.classList.add(PRINTING);
  window.print();
};
