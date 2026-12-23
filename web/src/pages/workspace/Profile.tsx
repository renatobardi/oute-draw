// Perfil: como a pessoa aparece para as outras (apelido, cargo, time, avatar) e as preferências dela.
import { Bell, Clock, ImageUp, Palette, RefreshCw, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { ApiError, api, type AvatarColor, type AvatarKind, type Me, type NoticePrefs, type Profile as ProfileData, type ProfileText } from "../../api";
import { Avatar } from "../../ui/Avatar";
import { AVATAR_COLORS } from "../../ui/avatar";
import { cn } from "../../ui/cn";
import { Badge, Button, Card, Icon, Input, Label, OptionChip, Segmented, SegmentedItem, Select, Skeleton, Switch, Textarea } from "../../ui/components";
import { setTheme } from "../../ui/theme";
import { useTheme } from "../../ui/useTheme";
import { ROLE_LABEL } from "../../workspace";
import { MyData } from "./Data";
import { roleLabel } from "./model";

const KINDS: { kind: AvatarKind; label: string; hint: string }[] = [
  { kind: "initials", label: "Iniciais", hint: "As iniciais do seu nome sobre a cor escolhida." },
  { kind: "generated", label: "Desenho gerado", hint: "Um desenho geométrico só seu, feito a partir da sua conta." },
  { kind: "gravatar", label: "Gravatar", hint: "A foto registrada no Gravatar para o seu e-mail." },
  { kind: "github", label: "GitHub", hint: "A foto do seu usuário do GitHub." },
  { kind: "upload", label: "Enviar imagem", hint: "PNG, JPEG ou WebP de até 2 MB. A imagem é cortada num quadrado." },
];

const MAX_UPLOAD = 2 * 1024 * 1024;

/** O servidor responde em inglês; aqui fica o que a pessoa lê, por situação. */
const avatarError = (e: unknown, kind: AvatarKind): string => {
  const status = e instanceof ApiError ? e.status : -1;
  if (status === 0 || status === 401 || status === 403) return (e as ApiError).message;
  if (status === 404) return kind === "github" ? "Não achamos esse usuário no GitHub." : "Não há foto no Gravatar para o seu e-mail.";
  if (status === 400) return kind === "github" ? "Isso não é um nome de usuário do GitHub." : "Envie uma imagem PNG, JPEG ou WebP.";
  if (status === 413) return "A imagem passa de 2 MB.";
  if (status === 502) return kind === "github" ? "Não foi possível buscar a foto no GitHub agora." : "Não foi possível buscar a foto no Gravatar agora.";
  return "Não foi possível trocar o avatar. Tente de novo.";
};

const zones = (): string[] => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
};

/** A hora de agora no fuso da pessoa, ou vazio se o navegador não conhece o fuso. */
const localTime = (timezone: string): string => {
  if (!timezone) return "";
  try {
    return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: timezone }).format(new Date());
  } catch {
    return "";
  }
};

const textOf = (p: ProfileData): ProfileText => ({ alias: p.alias, title: p.title, team: p.team, bio: p.bio, timezone: p.timezone, avatarColor: p.avatarColor });

const MentionPrefs = ({ emailOn }: { emailOn: boolean }) => {
  const [prefs, setPrefs] = useState<NoticePrefs | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.noticePrefs().then(setPrefs).catch(() => setError("Não foi possível carregar as notificações."));
  }, []);
  const save = async (next: NoticePrefs) => {
    const before = prefs;
    setPrefs(next);
    setError("");
    try {
      setPrefs(await api.saveNoticePrefs(next));
    } catch {
      setPrefs(before);
      setError("Não foi possível salvar. Tente de novo.");
    }
  };
  return (
    <>
      <div className="flex items-center gap-2 pt-2">
        <Icon icon={Bell} />
        <h3 className="font-medium">Notificações de menção</h3>
      </div>
      <p className="text-muted-foreground">Quando alguém escreve @ com o seu nome num comentário, você é avisado uma vez por comentário. Editar o comentário não repete o aviso.</p>
      {prefs ? (
        <>
          <div className="flex items-center gap-3">
            <span className="grow">Aviso no app (o sino)</span>
            <Switch label="Aviso no app" checked={prefs.inApp} onCheckedChange={(v) => void save({ ...prefs, inApp: v })} />
          </div>
          <div className="flex items-center gap-3">
            <span className="grow">E-mail</span>
            <Switch label="E-mail" checked={prefs.email} onCheckedChange={(v) => void save({ ...prefs, email: v })} />
          </div>
          {!emailOn && <p className="text-muted-foreground">O envio de e-mail está desligado neste servidor. Por enquanto vale só o aviso no app.</p>}
        </>
      ) : (
        !error && <Skeleton className="h-16" />
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </>
  );
};

export const Profile = ({ me, onChanged }: { me: Me | null; onChanged: () => void }) => {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState<ProfileText | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const [kind, setKind] = useState<AvatarKind>("initials");
  const [github, setGithub] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarMsg, setAvatarMsg] = useState<{ error: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const theme = useTheme();

  const apply = (p: ProfileData) => {
    setProfile(p);
    setForm(textOf(p));
    setKind(p.avatarKind);
    setGithub(p.avatarGithub);
  };
  const load = () => {
    setLoadFailed(false);
    api.profile().then(apply).catch(() => setLoadFailed(true));
  };
  useEffect(load, []);

  if (loadFailed)
    return (
      <div role="alert" className="flex items-center gap-3 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-destructive-ink">
        Não foi possível carregar o perfil.
        <Button variant="outline" size="sm" onClick={load}>
          Tentar de novo
        </Button>
      </div>
    );
  if (!profile || !form || !me) return <Skeleton className="h-64 max-w-2xl" />;

  const dirty = JSON.stringify(form) !== JSON.stringify(textOf(profile));
  const set = (patch: Partial<ProfileText>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
  };
  // A prévia mostra o que está na tela agora, antes de salvar: nome e cor do formulário, avatar do servidor.
  const preview = { id: me.user.id, email: profile.email, name: form.alias.trim() || profile.loginName || profile.email, avatarKind: profile.avatarKind, avatarColor: form.avatarColor, avatarVersion: profile.avatarVersion };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !dirty) return;
    setBusy(true);
    setError("");
    try {
      apply(await api.saveProfile(form));
      setSaved(true);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError && err.code === "name_taken" ? "Este nome já é de outra pessoa do workspace. Escolha outro apelido." : err instanceof ApiError && [0, 401, 403].includes(err.status) ? err.message : "Não foi possível salvar o perfil. Tente de novo.");
    }
    setBusy(false);
  };

  const changeAvatar = async (next: AvatarKind, run: () => Promise<ProfileData>, done: string) => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarMsg(null);
    try {
      const p = await run();
      // Só o avatar muda: o que a pessoa já digitou nos campos fica como está.
      setProfile(p);
      setKind(p.avatarKind);
      setGithub(p.avatarGithub);
      setAvatarMsg({ error: false, text: done });
      onChanged();
    } catch (err) {
      setAvatarMsg({ error: true, text: avatarError(err, next) });
    }
    setAvatarBusy(false);
  };

  const pick = (next: AvatarKind) => {
    setKind(next);
    setAvatarMsg(null);
    if (next === "initials") void changeAvatar(next, () => api.setAvatar("initials"), "Avatar trocado para as iniciais.");
    if (next === "generated") void changeAvatar(next, () => api.setAvatar("generated"), "Avatar trocado para o desenho gerado.");
    if (next === "gravatar") void changeAvatar(next, () => api.setAvatar("gravatar"), "Foto do Gravatar buscada e guardada.");
  };

  const upload = (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_UPLOAD) {
      setAvatarMsg({ error: true, text: "A imagem passa de 2 MB." });
      return;
    }
    void changeAvatar("upload", () => api.uploadAvatar(f), "Imagem enviada.");
  };

  const time = localTime(form.timezone);
  const current = KINDS.find((k) => k.kind === kind)!;
  const usesColor = kind === "initials" || kind === "generated";

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <Avatar user={preview} className="size-20 text-2xl" />
        <div className="flex min-w-0 grow basis-52 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-lg font-semibold">{preview.name}</span>
            <Badge variant="secondary">{me.workspace ? ROLE_LABEL[me.workspace.role] : roleLabel[me.user.role]}</Badge>
          </div>
          {(form.title.trim() || form.team.trim()) && <span className="truncate">{[form.title.trim(), form.team.trim()].filter(Boolean).join(" · ")}</span>}
          <span className="truncate text-muted-foreground">{profile.email}</span>
          {time && (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Icon icon={Clock} size={14} />
              {time} agora
            </span>
          )}
          {form.bio.trim() && <p className="pt-1 [overflow-wrap:anywhere]">{form.bio.trim()}</p>}
        </div>
      </Card>

      <Card className="p-5">
        <form className="flex flex-col gap-3" onSubmit={(e) => void save(e)}>
          <div className="flex items-center gap-2">
            <Icon icon={UserRound} />
            <h2 className="text-base font-semibold">Sobre você</h2>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="profile-alias">Apelido</Label>
            <Input id="profile-alias" maxLength={40} autoComplete="nickname" placeholder={profile.loginName} value={form.alias} onChange={(e) => set({ alias: e.target.value })} aria-describedby="profile-alias-hint" />
            <p id="profile-alias-hint" className="text-muted-foreground">
              É o nome que as outras pessoas veem nos desenhos, comentários e menções. Vazio, vale o nome do login: {profile.loginName || profile.email}.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="profile-title">Cargo</Label>
              <Input id="profile-title" maxLength={60} autoComplete="organization-title" value={form.title} onChange={(e) => set({ title: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="profile-team">Time</Label>
              <Input id="profile-team" maxLength={60} value={form.team} onChange={(e) => set({ team: e.target.value })} />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="profile-bio">Sobre</Label>
            <Textarea id="profile-bio" maxLength={280} rows={3} value={form.bio} onChange={(e) => set({ bio: e.target.value })} aria-describedby="profile-bio-count" />
            <p id="profile-bio-count" className="text-xs text-muted-foreground">
              {Array.from(form.bio).length} de 280
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="profile-zone">Fuso horário</Label>
            <Select id="profile-zone" className="max-w-sm" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })}>
              <option value="">Não informar</option>
              {form.timezone && !zones().includes(form.timezone) && <option value={form.timezone}>{form.timezone}</option>}
              {zones().map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || !dirty}>
              {busy ? "Salvando…" : "Salvar perfil"}
            </Button>
            <p role={error ? "alert" : "status"} className={error ? "text-destructive" : "text-muted-foreground"}>
              {error || (saved && !dirty ? "Perfil salvo." : dirty ? "Há mudanças não salvas." : "")}
            </p>
          </div>
        </form>
      </Card>

      <Card className="flex flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <Icon icon={ImageUp} />
          <h2 className="text-base font-semibold">Avatar</h2>
        </div>
        <div role="radiogroup" aria-label="De onde vem o avatar" className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <OptionChip key={k.kind} role="radio" aria-checked={kind === k.kind} selected={kind === k.kind} disabled={avatarBusy} onClick={() => pick(k.kind)}>
              {k.label}
            </OptionChip>
          ))}
        </div>
        <p className="text-muted-foreground">{current.hint}</p>

        {kind === "gravatar" && profile.avatarKind === "gravatar" && (
          <div>
            <Button variant="outline" size="sm" disabled={avatarBusy} onClick={() => void changeAvatar("gravatar", () => api.setAvatar("gravatar"), "Foto do Gravatar buscada de novo.")}>
              <Icon icon={RefreshCw} />
              Buscar de novo
            </Button>
          </div>
        )}
        {kind === "github" && (
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (github.trim()) void changeAvatar("github", () => api.setAvatar("github", github.trim()), "Foto do GitHub buscada e guardada.");
            }}
          >
            <Label htmlFor="profile-github">Usuário do GitHub</Label>
            <div className="flex flex-wrap gap-2">
              <Input id="profile-github" className="min-w-0 max-w-xs grow" maxLength={40} autoComplete="off" spellCheck={false} placeholder="octocat" value={github} onChange={(e) => setGithub(e.target.value)} />
              <Button type="submit" disabled={avatarBusy || !github.trim()}>
                {avatarBusy ? "Buscando…" : "Buscar foto"}
              </Button>
            </div>
          </form>
        )}
        {kind === "upload" && (
          <div>
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
            <Button variant="outline" disabled={avatarBusy} onClick={() => file.current?.click()}>
              <Icon icon={ImageUp} />
              {avatarBusy ? "Enviando…" : profile.avatarKind === "upload" ? "Trocar imagem" : "Escolher imagem"}
            </Button>
          </div>
        )}
        {(kind === "gravatar" || kind === "github") && (
          <p className="text-muted-foreground">A foto é buscada pelo servidor uma vez e a cópia fica guardada aqui. O seu navegador e o das outras pessoas não chamam esse site.</p>
        )}

        {usesColor && (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2 font-medium">
              <Icon icon={Palette} size={14} />
              Cor
            </span>
            <div role="radiogroup" aria-label="Cor do avatar" className="flex flex-wrap gap-2">
              {[{ key: "" as AvatarColor, label: kind === "generated" ? "Automática" : "Neutra", css: "" }, ...AVATAR_COLORS].map((c) => (
                <button
                  key={c.key || "neutra"}
                  type="button"
                  role="radio"
                  aria-checked={form.avatarColor === c.key}
                  aria-label={c.label}
                  title={c.label}
                  onClick={() => set({ avatarColor: c.key })}
                  className={cn(
                    "size-8 rounded-full border outline-none transition-shadow focus-visible:ring-3 focus-visible:ring-focus-ring",
                    c.key ? "border-transparent" : "border-control-border bg-muted",
                    form.avatarColor === c.key && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
                  )}
                  style={c.css ? { backgroundColor: c.css } : undefined}
                />
              ))}
            </div>
            <p className="text-muted-foreground">A cor entra com "Salvar perfil".</p>
          </div>
        )}
        {avatarMsg && (
          <p role={avatarMsg.error ? "alert" : "status"} className={avatarMsg.error ? "text-destructive" : "text-muted-foreground"}>
            {avatarMsg.text}
          </p>
        )}
      </Card>

      <Card className="flex flex-col gap-3 p-5">
        <h2 className="text-base font-semibold">Preferências</h2>
        <div className="flex items-center gap-3">
          <span className="grow">Tema</span>
          <Segmented aria-label="Tema">
            {(["light", "dark"] as const).map((t) => (
              <SegmentedItem
                key={t}
                selected={theme === t}
                aria-pressed={theme === t}
                onClick={() => {
                  setTheme(t);
                }}
              >
                {t === "light" ? "Claro" : "Escuro"}
              </SegmentedItem>
            ))}
          </Segmented>
        </div>
        <MentionPrefs emailOn={me.features.email} />
      </Card>

      <MyData email={profile.email} />
    </div>
  );
};
