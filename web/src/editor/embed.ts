// O que se copia para incorporar o desenho em outra página: a imagem, em Markdown ou em HTML.
// Sem imports: o teste roda isto direto no Node.

export const embedUrl = (origin: string, token: string) => `${origin}/api/public/s/${token}/embed.svg`;

export const embedMarkdown = (title: string, url: string) => `![${title.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&")}](${url})`;

export const embedHtml = (title: string, url: string) => {
  const alt = title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<img src="${url}" alt="${alt}" style="max-width:100%">`;
};
