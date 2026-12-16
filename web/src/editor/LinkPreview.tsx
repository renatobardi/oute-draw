// Endereço de um link antes de abrir, para quem toca no link e não tem como passar o mouse por cima.
import { Button, Dialog } from "../ui/components";
import { useEscape } from "./Chrome";
import { openableLink } from "./link";

export const LinkPreview = ({ link, onClose }: { link: string; onClose: () => void }) => {
  useEscape(true, onClose);
  const href = openableLink(link, location.href);
  const open = () => {
    if (href) window.open(href, "_blank", "noopener,noreferrer");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Abrir link?" description={href ? "O link leva a este endereço, em outra aba." : "Este endereço não pode ser aberto por aqui."} closeOnBackdrop>
      <div className="space-y-4">
        <p className="max-h-40 overflow-y-auto rounded-xl bg-muted px-3 py-2 font-mono text-xs break-all select-text">{href ?? link}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            {href ? "Cancelar" : "Fechar"}
          </Button>
          {href && (
            <Button type="button" size="sm" onClick={open}>
              <span className="text-primary-foreground">Abrir</span>
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
};
