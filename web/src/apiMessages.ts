// O servidor responde os erros em inglês: é o contrato da API, que agentes e scripts também leem. A tela fala
// português, então a frase do servidor nunca vai crua para ela (docs/design/textos.md, "Mensagem de erro").
// Sem imports: o teste roda isto direto no Node.

/** Frase do servidor → o que a tela mostra. O que não está aqui cai na frase do status. */
const KNOWN: Record<string, string> = {
  "comment must have between 1 and 10000 characters": "O comentário precisa ter de 1 a 10.000 caracteres.",
  "mentions must be at most 20 member ids": "Dá para mencionar até 20 pessoas por comentário.",
  "prompt must have between 3 and 4000 characters": "A descrição precisa ter de 3 a 4.000 caracteres.",
  "message must have between 1 and 2000 characters": "A fala precisa ter de 1 a 2.000 caracteres.",
  "drawing not found": "Este desenho não aceita mais mudanças: ele foi para a lixeira ou excluído.",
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
  "creating workspaces is not open on this server": "Esta instalação não permite criar workspaces. Peça um convite a quem administra um workspace.",
  "too many workspaces created in a short time": "Muitos workspaces criados em pouco tempo. Espere um minuto e tente de novo.",
  "name must have between 1 and 80 characters": "O nome precisa ter de 1 a 80 caracteres.",
  "the address must have 3 to 40 lower-case letters, digits or hyphens, and not be a reserved name":
    "O endereço precisa ter de 3 a 40 letras minúsculas, números ou hifens, e não pode ser um nome reservado.",
  "that address is taken": "Esse endereço já está em uso. Escolha outro.",
  "this account already owns as many workspaces as it may": "Esta conta já é dona do número máximo de workspaces.",
  "email must be one e-mail address": "Escreva um endereço de e-mail, só um.",
  "role must be viewer, editor or admin": "Escolha o papel do convite: leitor, editor ou admin.",
  "this person is already in the workspace": "Essa pessoa já está no workspace.",
  "too many invitations waiting; cancel some first": "Há convites demais à espera. Cancele algum antes de convidar.",
  "too many invitations in a short time": "Muitos convites em pouco tempo. Espere um minuto e tente de novo.",
  "too many attempts": "Muitas tentativas em pouco tempo. Espere um minuto e tente de novo.",
  "only an owner changes who owns the workspace": "Só um dono muda quem é dono do workspace.",
  "only an owner removes an owner": "Só um dono remove outro dono.",
  "a workspace keeps at least one owner": "O workspace precisa de ao menos um dono. Torne outra pessoa dona antes.",
  "a workspace keeps at least one owner: hand it over first": "O workspace precisa de ao menos um dono. Torne outra pessoa dona antes de sair.",
  "to go yourself, leave the workspace": "Para sair, use “Sair do workspace”.",
  "confirm must be the address of the workspace": "O endereço digitado não é o deste workspace.",
  "confirm must be your e-mail address": "O e-mail digitado não é o da sua conta.",
  "you are the only owner of a workspace that has other people: hand it over, or delete it, first":
    "Você é a única pessoa dona de um workspace que tem outras pessoas. Torne outra pessoa dona dele, ou exclua o workspace, e tente de novo.",
  "an export is already running": "Já há uma exportação em andamento. Espere ela terminar para começar outra.",
  "too many icons sent in a short time": "Muitos ícones enviados em pouco tempo. Espere um minuto e tente de novo.",
  "too many exports in a short time": "Muitas exportações em pouco tempo. Espere uns 10 minutos e tente de novo.",
  "busy with other exports": "O servidor está ocupado com outras exportações. Tente de novo em alguns minutos.",
  "sign in to the app and accept the current terms and privacy policy first": "É preciso aceitar os termos e a política de privacidade antes de continuar.",
  "the documents have another version now: read it and accept again": "Os documentos mudaram enquanto você lia. Leia a versão nova e aceite de novo.",
  "this workspace is suspended": "Este workspace está suspenso: dá para ver e exportar, mas não para alterar.",
  "the first workspace is not deleted from here": "O workspace inicial da instalação não é excluído por aqui.",
  "the workspace is no longer in the state this starts from": "O estado deste workspace mudou. Recarregue a lista e confira antes de tentar de novo.",
  "your role does not allow this": "O seu papel neste workspace não permite isso.",
  "AI is not configured on this server": "A IA não está configurada neste servidor.",
  "the AI is turned off in this workspace": "A IA está desligada neste workspace. Quem administra pode ligá-la nas Configurações.",
  "AI rate limit reached, try again shortly": "A IA atingiu o limite de pedidos. Tente de novo em instantes.",
  "the AI of this server reached its spending limit for today: try again tomorrow, or add your own API key in Settings":
    "A IA desta instalação atingiu o limite de gasto de hoje. Tente de novo amanhã, ou salve uma chave própria em Configurações.",
  "this diagram is too large to send to the AI": "Este diagrama é grande demais para a IA. Divida em desenhos menores e tente de novo.",
  "the model declined this request": "A IA recusou este pedido. Reescreva a descrição e tente de novo.",
  "AI returned no diagram": "A IA não devolveu um diagrama. Reescreva a descrição e tente de novo.",
  "AI returned no operations": "A IA não devolveu uma edição. Reescreva o pedido e tente de novo.",
  "AI request failed": "Não foi possível falar com a IA. Tente de novo em instantes.",
  "this file is not a picture": "Este arquivo não é uma imagem que o Draw abre. Use PNG, JPEG, GIF, WebP, AVIF ou SVG.",
  "only members can resolve or move a comment": "Só membros do workspace encerram ou movem um comentário.",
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

/** A frase em português de uma frase conhecida do servidor; `undefined` para as outras. */
export const knownMessage = (detail = ""): string | undefined => {
  const key = detail.trim();
  // `Object.hasOwn`: "constructor" e "toString" existem em todo objeto e não são frases.
  return Object.hasOwn(KNOWN, key) ? KNOWN[key] : undefined;
};

/** O que a tela mostra para um erro do servidor. `detail` é a frase que ele mandou, se mandou. */
export const serverMessage = (status: number, detail = ""): string => {
  return knownMessage(detail) ?? byStatus(status);
};
