// Teclas que o canvas trata como edição do desenho: apagar e mover o que está selecionado.
// Com o foco num botão do painel lateral (por exemplo "Aplicar" ou "Fechar painel") o canvas as recebia
// do documento: Delete apagava o desenho e as setas o moviam (#414, critério 4). O painel as retém.
// A folha "Propriedades" usa esta lista (#512) e, além dela, segura o Esc e o Tab (`Properties.tsx`).
// Campos de texto e listas (`select`) já não chegavam ao canvas; Tab e Esc seguem livres.
export const editsDrawing = (key: string): boolean => key === "Delete" || key === "Backspace" || key.startsWith("Arrow");
