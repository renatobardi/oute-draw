import { Badge } from "../ui/components";

/** Quem escreveu sem conta, por um link: o servidor é quem diz, não o nome. */
export const GuestBadge = () => (
  <Badge variant="outline" className="shrink-0 align-middle">
    convidado
  </Badge>
);
