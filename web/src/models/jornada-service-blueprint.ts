import type { Model } from "./types.ts";

// Modelo de raia (#442): a jornada do cliente e o que a sustenta, uma faixa por camada. Faixas em pé (`baixo`), lado a
// lado: deitadas, o desenho ficava mais de quatro vezes mais largo que alto.
const model: Model = {
  id: "jornada-service-blueprint",
  name: "Jornada com service blueprint",
  hint: "O que o cliente vê e o que sustenta",
  stage: "descobrir",
  keywords: ["raia", "swimlane", "jornada", "blueprint", "serviço", "cliente", "bastidores", "experiência"],
  code: `raia
estilo direcao: baixo
titulo: Abrir conta no app

grupo "Cliente" papel: pessoa {
  baixa "Baixa o app" [icone: celular]
  envia "Envia os documentos" [icone: documento]
  usa "Usa a conta" [forma: terminal]
}
grupo "Linha de frente" papel: servico {
  boas "Tela de boas-vindas"
  aviso "Avisa que a conta abriu" [icone: notificacao]
}
grupo "Bastidores" papel: ia {
  analisa "Lê os documentos" [icone: ia]
}
grupo "Sistemas de apoio" papel: dados {
  identidade "Confere a identidade" [icone: escudo]
  conta "Cria a conta" [icone: banco]
}

baixa > boas > envia > analisa
analisa > identidade : consulta
identidade > conta : aprovada
conta > aviso > usa
`,
};

export default model;
