import { Users } from "lucide-react";

import { timeAgo, type Me, type Role, type User } from "../../api";
import { Badge, Card, Icon, Select, Skeleton } from "../../ui/components";
import { Avatar } from "../../ui/Avatar";
import { roleLabel } from "./model";

/** Só admin troca papel, e nunca o próprio. */
export const Members = ({ me, users, onRole }: { me: Me | null; users: User[] | null; onRole: (id: string, role: Role) => void }) => {
  if (!users) return <Skeleton className="h-40" />;
  const isAdmin = me?.user.role === "admin";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2.5 rounded-xl bg-muted px-3.5 py-2.5 text-muted-foreground">
        <Icon icon={Users} />
        <span>
          Quem pode entrar é decidido no login (lista de e-mails do oauth2-proxy). Aqui você define o que cada pessoa pode fazer depois de entrar.
        </span>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[600px] border-collapse text-left">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">Pessoa</th>
              <th className="px-4 py-2.5 font-medium">Papel</th>
              <th className="px-4 py-2.5 font-medium">Último acesso</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t border-border">
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Avatar user={u} className="size-7 text-xs" />
                    <span className="flex flex-col leading-tight">
                      <span>{u.name}</span>
                      <span className="text-xs text-muted-foreground">{[u.title, u.team].filter(Boolean).join(" · ") || u.email}</span>
                      {(u.title || u.team) && <span className="text-xs text-muted-foreground">{u.email}</span>}
                    </span>
                    {u.id === me?.user.id && <Badge variant="secondary">você</Badge>}
                  </div>
                </td>
                <td className="px-4 py-1.5">
                  {isAdmin && u.id !== me?.user.id ? (
                    <Select className="!w-36" value={u.role} aria-label={`Papel de ${u.email}`} onChange={(e) => onRole(u.id, e.target.value as Role)}>
                      <option value="admin">Admin</option>
                      <option value="editor">Editor</option>
                      <option value="viewer">Leitor</option>
                    </Select>
                  ) : (
                    roleLabel[u.role]
                  )}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">{timeAgo(u.lastSeenAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
};
