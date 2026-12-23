// O tema, antes da primeira pintura: roda no <head>, como script comum (não módulo), para a página
// não piscar clara antes de escurecer. Fica num arquivo, e não dentro do index.html, porque a política
// de conteúdo do app não aceita script escrito na página (vite.config.ts o põe em /assets/).
try {
  const savedTheme = localStorage.getItem("oute-draw-theme");
  const theme = savedTheme === "light" || savedTheme === "dark"
    ? savedTheme
    : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.classList.toggle("dark", theme === "dark");
  // A cor da barra do navegador segue o tema do app, não o do sistema (os valores de --background).
  if (theme === "dark") document.querySelector('meta[name="theme-color"]').content = "#0c0a09";
} catch { /* Keep the default light theme when storage is unavailable. */ }
