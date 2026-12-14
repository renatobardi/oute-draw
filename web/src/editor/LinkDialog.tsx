// Janela do link de um elemento, no DS. Só grava endereços que `linkFrom` aceita.
import { useState, type FormEvent } from "react";

import { Button, Dialog, Input } from "../ui/components";
import { useEscape } from "./Chrome";
import { linkFrom } from "./link";

export const LinkDialog = ({ link, onSave, onClose }: { link: string | null; onSave: (link: string | null) => void; onClose: () => void }) => {
  const [value, setValue] = useState(link ?? "");
  const [refused, setRefused] = useState(false);
  useEscape(true, onClose);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = value.trim() ? linkFrom(value) : null;
    if (value.trim() && !next) return setRefused(true);
    onSave(next);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title="Link do elemento" description="Endereço que abre a partir do elemento." closeOnBackdrop>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Input
          autoFocus
          type="url"
          inputMode="url"
          aria-label="Endereço"
          aria-invalid={refused}
          placeholder="https://exemplo.com"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setRefused(false);
          }}
        />
        {refused && (
          <p role="alert" className="text-sm text-destructive">
            Use um endereço que comece com https, http ou mailto.
          </p>
        )}
        <div className="flex justify-end gap-2">
          {link && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onSave(null)}>
              Remover link
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" size="sm">
            Salvar
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
