// O servidor responde os erros em inglês: é o contrato da API, que agentes e scripts também leem. A tela fala
// português, então a frase do servidor nunca vai crua para ela (docs/design/textos.md, "Mensagem de erro").
// Sem imports: o teste roda isto direto no Node.

/** Frase do servidor → o que a tela mostra. O que não está aqui cai na frase do status. */
const KNOWN: Record<string, string> = {
  "comment must have between 1 and 10000 characters": "O comentário precisa ter de 1 a 10.000 caracteres.",
  "mentions must be at most 20 member ids": "Dá para mencionar até 20 pessoas por comentário.",
  "prompt must have between 3 and 4000 characters": "A descrição precisa ter de 3 a 4.000 caracteres.",
  "the hint must have at most 4000 characters": "A dica pode ter até 4.000 caracteres.",
  "upload interrupted": "O envio foi interrompido. Tente de novo.",
  "unsupported file": "Esse tipo de arquivo não é aceito.",
  "empty file": "O arquivo está vazio.",
  "invalid title": "O título não é válido. Escreva outro e tente de novo.",
  "password too long": "A senha é longa demais. Use uma mais curta.",
  "password too short": "A senha precisa ter ao menos 8 caracteres.",
  "expiry is in the past": "A validade já passou. Escolha uma data futura.",
  "choose at least one scope": "Escolha ao menos uma permissão.",
  "a token lasts from 1 to 365 days": "Um token dura de 1 a 365 dias.",
  "you cannot change your own role": "Você não pode trocar o seu próprio papel.",
  "that does not look like an API key": "Isso não parece uma chave de API. Confira e cole de novo.",
  "the provider rejected this API key": "O provedor recusou esta chave. Confira a chave e tente de novo.",
  "there is already an icon with this name": "Já há um ícone do time com esse nome.",
  "the team library is full": "A biblioteca do time está cheia. Exclua um ícone antes.",
  "too many tokens: revoke one first": "Há tokens demais. Revogue um antes de criar outro.",
  "this drawing has too many embed tokens; revoke one": "Este desenho tem tokens de incorporação demais. Revogue um antes de criar outro.",
  "document changed meanwhile": "O documento mudou enquanto você editava. Recarregue a página e tente de novo.",
  "busy reading other diagrams: try again in a few seconds": "O servidor está ocupado lendo outros desenhos. Tente de novo em alguns segundos.",
  "AI is not configured on this server": "A IA não está configurada neste servidor.",
  "AI rate limit reached, try again shortly": "A IA atingiu o limite de pedidos. Tente de novo em instantes.",
  "the model declined this request": "A IA recusou este pedido. Reescreva a descrição e tente de novo.",
  "AI returned no diagram": "A IA não devolveu um diagrama. Reescreva a descrição e tente de novo.",
  "AI returned no operations": "A IA não devolveu uma edição. Reescreva o pedido e tente de novo.",
  "AI request failed": "Não foi possível falar com a IA. Tente de novo em instantes.",
  "AI is unreachable": "Não foi possível falar com a IA. Tente de novo em instantes.",
  "AI credentials were rejected": "A chave da IA foi recusada. Confira a chave em Configurações.",
  "AI answered with a model that has no price": "A IA respondeu com um modelo sem preço cadastrado. Avise quem administra o servidor.",
};

/** A frase de um status que não tem frase própria: o que aconteceu e o que fazer, sem o número. */
const byStatus = (status: number): string => {
  if (status === 409) return "Isso mudou enquanto você editava. Recarregue a página e tente de novo.";
  if (status === 429) return "Muitos pedidos em pouco tempo. Espere um instante e tente de novo.";
  if (status >= 500) return "O servidor não conseguiu responder. Tente de novo em instantes.";
  if (status >= 400) return "O pedido não foi aceito. Confira o que foi preenchido e tente de novo.";
  return "Não foi possível concluir. Tente de novo.";
};

/** O que a tela mostra para um erro do servidor. `detail` é a frase que ele mandou, se mandou. */
export const serverMessage = (status: number, detail = ""): string => {
  const key = detail.trim();
  // `Object.hasOwn`: "constructor" e "toString" existem em todo objeto e não são frases.
  return Object.hasOwn(KNOWN, key) ? KNOWN[key] : byStatus(status);
};
