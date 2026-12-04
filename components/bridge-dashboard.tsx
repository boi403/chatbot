"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  type ActionResult,
  createAgentAction,
  createApiKeyAction,
  createAutomationAction,
  createProjectAction,
  createWebhookAction,
  createWhatsAppAccountAction,
  decideReservationAction,
  deleteAutomationAction,
  deleteWebhookAction,
  deleteWhatsAppAccountAction,
  revokeAgentAction,
  revokeApiKeyAction,
  setPmsReservationNumberAction,
  toggleAutomationAction,
  updateWhatsAppAccountAction,
} from "@/app/(chat)/bridge/actions";
import { SidebarToggle } from "@/components/sidebar-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  AgentCapabilities,
  Automation,
  BridgeAgentJob,
  BridgeEvent,
  BridgeProject,
  BridgeWebhook,
  HotelReservation,
  WhatsAppAccount,
} from "@/lib/db/schema";

const SCOPES = [
  "ai",
  "whatsapp:send",
  "whatsapp:read",
  "agents",
  "events",
  "reservations",
] as const;
const ONLINE_WINDOW_MS = 90_000;

type DashboardData = {
  project: BridgeProject;
  apiKeys: {
    id: string;
    name: string;
    keyPrefix: string;
    scopes: string[];
    lastUsedAt: Date | null;
    revokedAt: Date | null;
    createdAt: Date;
  }[];
  agents: {
    id: string;
    name: string;
    tokenPrefix: string;
    hostname: string | null;
    platform: string | null;
    capabilities: AgentCapabilities | null;
    lastSeenAt: Date | null;
    revokedAt: Date | null;
  }[];
  webhooks: Omit<BridgeWebhook, "secret">[];
  accounts: Omit<WhatsAppAccount, "encryptedSecrets">[];
  automations: Automation[];
  events: BridgeEvent[];
  reservations: HotelReservation[];
  jobs: Omit<BridgeAgentJob, "payload" | "result">[];
};

type Secret = { title: string; value: string; hint?: string };

const fmt = (d: Date | null | undefined) =>
  d ? new Date(d).toLocaleString("pt-BR") : "—";

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

function Row({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      {children}
    </div>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return (
    <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
      {children}
    </code>
  );
}

const exampleActions = `[
  { "type": "whatsapp.reply", "text": "Olá {{contactName}}! Recebemos sua mensagem." },
  { "type": "conversation.handoff" }
]`;

export function BridgeDashboard({
  projects,
  data,
  baseUrl,
}: {
  projects: { id: string; name: string }[];
  data: DashboardData | null;
  baseUrl: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [secret, setSecret] = useState<Secret | null>(null);

  const call = <T,>(
    fn: () => Promise<ActionResult<T>>,
    onOk?: (data: T | undefined) => void,
    success?: string
  ) => {
    startTransition(async () => {
      const result = await fn();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (success) {
        toast.success(success);
      }
      onOk?.(result.data);
      router.refresh();
    });
  };

  const projectId = data?.project.id ?? "";

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background px-2 py-1.5">
        <SidebarToggle />
        <h1 className="font-semibold">Bridge</h1>
        {projects.length > 0 && (
          <select
            aria-label="Projeto"
            className="ml-2 h-8 rounded-md border bg-background px-2 text-sm"
            onChange={(e) => router.push(`/bridge?project=${e.target.value}`)}
            value={projectId}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4">
        {secret && (
          <div className="rounded-md border border-amber-500/50 bg-amber-50 p-4 text-sm dark:bg-amber-950/30">
            <div className="mb-2 font-semibold">
              {secret.title} — copie agora, não será exibido novamente.
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Mono>{secret.value}</Mono>
              <Button
                onClick={() =>
                  navigator.clipboard
                    .writeText(secret.value)
                    .then(() => toast.success("Copiado"))
                }
                size="sm"
                variant="outline"
              >
                Copiar
              </Button>
              <Button onClick={() => setSecret(null)} size="sm" variant="ghost">
                Fechar
              </Button>
            </div>
            {secret.hint && (
              <pre className="mt-3 overflow-x-auto whitespace-pre-wrap text-xs">
                {secret.hint}
              </pre>
            )}
          </div>
        )}

        <NewProjectForm
          onCreate={(name, description) =>
            call(
              () => createProjectAction({ name, description }),
              (d) => d && router.push(`/bridge?project=${d.id}`),
              "Projeto criado"
            )
          }
          pending={pending}
        />

        {data && (
          <>
            <Section
              description="Projetos externos usam estas chaves para chamar a API do Bridge (Authorization: Bearer brk_...)."
              title="Chaves de API"
            >
              {data.apiKeys.map((k) => (
                <Row key={k.id}>
                  <div className="flex flex-col gap-1">
                    <div className="font-medium">
                      {k.name}{" "}
                      {k.revokedAt && (
                        <Badge variant="destructive">revogada</Badge>
                      )}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      <Mono>{k.keyPrefix}…</Mono> · {k.scopes.join(", ")} ·
                      último uso {fmt(k.lastUsedAt)}
                    </div>
                  </div>
                  {!k.revokedAt && (
                    <Button
                      disabled={pending}
                      onClick={() =>
                        call(
                          () => revokeApiKeyAction(projectId, k.id),
                          undefined,
                          "Chave revogada"
                        )
                      }
                      size="sm"
                      variant="outline"
                    >
                      Revogar
                    </Button>
                  )}
                </Row>
              ))}
              <ApiKeyForm
                onCreate={(name, scopes) =>
                  call(
                    () => createApiKeyAction({ projectId, name, scopes }),
                    (d) =>
                      d &&
                      setSecret({
                        title: "API key",
                        value: d.token,
                        hint: `Teste:\ncurl -H "Authorization: Bearer ${d.token}" ${baseUrl}/api/bridge/v1/health`,
                      })
                  )
                }
                pending={pending}
              />
            </Section>

            <Section
              description="Computadores conectados. Rode o agente (packages/bridge-agent) em cada máquina; ele busca jobs via HTTPS, sem abrir portas."
              title="Agentes (computadores)"
            >
              {data.agents.map((a) => {
                const online =
                  a.lastSeenAt &&
                  Date.now() - new Date(a.lastSeenAt).getTime() <
                    ONLINE_WINDOW_MS;
                return (
                  <Row key={a.id}>
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2 font-medium">
                        {a.name}
                        {a.revokedAt ? (
                          <Badge variant="destructive">revogado</Badge>
                        ) : (
                          <Badge variant={online ? "default" : "secondary"}>
                            {online ? "online" : "offline"}
                          </Badge>
                        )}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        id <Mono>{a.id}</Mono> · {a.hostname ?? "?"} (
                        {a.platform ?? "?"}) · visto {fmt(a.lastSeenAt)}
                      </div>
                      {a.capabilities && (
                        <div className="text-muted-foreground text-xs">
                          jobs: {a.capabilities.jobTypes.join(", ")}
                          {a.capabilities.commands?.length
                            ? ` · comandos: ${a.capabilities.commands.join(", ")}`
                            : ""}
                          {a.capabilities.workspaces?.length
                            ? ` · workspaces: ${a.capabilities.workspaces.join(", ")}`
                            : ""}
                        </div>
                      )}
                    </div>
                    {!a.revokedAt && (
                      <Button
                        disabled={pending}
                        onClick={() =>
                          call(
                            () => revokeAgentAction(projectId, a.id),
                            undefined,
                            "Agente revogado"
                          )
                        }
                        size="sm"
                        variant="outline"
                      >
                        Revogar
                      </Button>
                    )}
                  </Row>
                );
              })}
              <SingleInputForm
                buttonLabel="Criar agente"
                label="Nome do computador"
                onSubmit={(name) =>
                  call(
                    () => createAgentAction({ projectId, name }),
                    (d) =>
                      d &&
                      setSecret({
                        title: "Token do agente",
                        value: d.token,
                        hint: `No computador (Node 18+):\n  cd packages/bridge-agent\n  copie agent.config.example.json para agent.config.json e ajuste\n\n[WINDOWS PowerShell]\n  $env:BRIDGE_URL="${baseUrl}"; $env:BRIDGE_AGENT_TOKEN="${d.token}"; node agent.mjs\n\n[LINUX]\n  BRIDGE_URL=${baseUrl} BRIDGE_AGENT_TOKEN=${d.token} node agent.mjs`,
                      })
                  )
                }
                pending={pending}
                placeholder="ex.: notebook-escritorio"
              />
              {data.jobs.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div className="font-medium text-sm">Últimos jobs</div>
                  {data.jobs.map((j) => (
                    <div className="text-muted-foreground text-xs" key={j.id}>
                      {fmt(j.createdAt)} · <Mono>{j.type}</Mono> ·{" "}
                      <Badge
                        variant={
                          j.status === "failed" ? "destructive" : "secondary"
                        }
                      >
                        {j.status}
                      </Badge>{" "}
                      · {j.requestedBy}
                      {j.error ? ` · ${j.error.slice(0, 120)}` : ""}
                    </div>
                  ))}
                </div>
              )}
            </Section>

            {(data.reservations.length > 0 ||
              data.accounts.some((a) => a.reservationsEnabled)) && (
              <Section
                description="Pedidos feitos pelo WhatsApp. Pagamento sempre antecipado por PIX: aprovar envia valor e chave; depois de conferir o PIX, confirmar envia o código e o evento reserva.criada vai para o Hotel Bridge (totem de check-in)."
                title="Reservas do hotel"
              >
                {data.reservations.length === 0 && (
                  <p className="text-muted-foreground text-sm">
                    Nenhum pedido pendente, aguardando PIX ou reserva
                    confirmada.
                  </p>
                )}
                {data.reservations.map((r) => (
                  <ReservationRow
                    key={r.id}
                    onDecide={(decision, input) =>
                      call(
                        () =>
                          decideReservationAction({
                            projectId,
                            code: r.code,
                            decision,
                            ...input,
                          }),
                        (d) => {
                          if (d && !d.notified) {
                            toast.warning(
                              `Hóspede não foi avisado no WhatsApp${d.notifyError ? `: ${d.notifyError}` : ""}`
                            );
                          }
                        },
                        decision === "approve"
                          ? "Aprovada: PIX enviado ao hóspede"
                          : decision === "confirm"
                            ? "Reserva confirmada"
                            : decision === "decline"
                              ? "Pedido recusado"
                              : "Reserva cancelada"
                      )
                    }
                    onSavePms={(pmsNumber) =>
                      call(
                        () =>
                          setPmsReservationNumberAction({
                            projectId,
                            code: r.code,
                            pmsNumber,
                          }),
                        undefined,
                        "Nº da reserva salvo"
                      )
                    }
                    pending={pending}
                    reservation={r}
                  />
                ))}
              </Section>
            )}

            <Section
              description="Conecte números via WhatsApp Cloud API (oficial Meta) ou Evolution API (self-hosted). Credenciais ficam criptografadas (AES-256-GCM)."
              title="WhatsApp"
            >
              {data.accounts.map((acc) => (
                <WhatsAppAccountRow
                  account={acc}
                  baseUrl={baseUrl}
                  key={acc.id}
                  onDelete={() =>
                    call(
                      () => deleteWhatsAppAccountAction(projectId, acc.id),
                      undefined,
                      "Conta removida"
                    )
                  }
                  onUpdate={(patch) =>
                    call(
                      () =>
                        updateWhatsAppAccountAction(projectId, acc.id, patch),
                      undefined,
                      "Conta atualizada"
                    )
                  }
                  pending={pending}
                />
              ))}
              <WhatsAppAccountForm
                onCreate={(input) =>
                  call(
                    () => createWhatsAppAccountAction(projectId, input),
                    undefined,
                    "Conta conectada"
                  )
                }
                pending={pending}
              />
            </Section>

            <Section
              description="Regras executadas quando chega mensagem no WhatsApp ou quando outro projeto envia um evento (POST /api/bridge/v1/events). Avaliadas por prioridade (menor primeiro)."
              title="Automações"
            >
              {data.automations.map((a) => (
                <Row key={a.id}>
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex items-center gap-2 font-medium">
                      {a.name}
                      <Badge variant={a.enabled ? "default" : "secondary"}>
                        {a.enabled ? "ativa" : "pausada"}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {a.trigger} · prioridade {a.priority} · condições{" "}
                      <Mono>{JSON.stringify(a.conditions)}</Mono>
                    </div>
                    <div className="text-muted-foreground text-xs">
                      ações: {a.actions.map((x) => x.type).join(" → ")}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      disabled={pending}
                      onClick={() =>
                        call(() =>
                          toggleAutomationAction(projectId, a.id, !a.enabled)
                        )
                      }
                      size="sm"
                      variant="outline"
                    >
                      {a.enabled ? "Pausar" : "Ativar"}
                    </Button>
                    <Button
                      disabled={pending}
                      onClick={() =>
                        call(
                          () => deleteAutomationAction(projectId, a.id),
                          undefined,
                          "Removida"
                        )
                      }
                      size="sm"
                      variant="ghost"
                    >
                      Excluir
                    </Button>
                  </div>
                </Row>
              ))}
              <AutomationForm
                onCreate={(input) =>
                  call(
                    () => createAutomationAction(projectId, input),
                    undefined,
                    "Automação criada"
                  )
                }
                pending={pending}
              />
              <p className="text-muted-foreground text-xs">
                Dica: você também pode pedir no chat, ex.: “crie uma automação
                que responde ‘horário’ com nosso horário de funcionamento”.
              </p>
            </Section>

            <Section
              description='O Bridge envia eventos para seus outros projetos (POST JSON assinado com HMAC no header X-Bridge-Signature: "t=...,v1=..."). Eventos: whatsapp.message.received, whatsapp.message.sent, whatsapp.message.status, whatsapp.handoff, agent.job.created, agent.job.finished, custom.<nome>. Use "*" ou "whatsapp.*".'
              title="Webhooks de saída"
            >
              {data.webhooks.map((w) => (
                <Row key={w.id}>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Mono>{w.url}</Mono>
                    <div className="text-muted-foreground text-xs">
                      eventos: {w.events.join(", ")}
                    </div>
                  </div>
                  <Button
                    disabled={pending}
                    onClick={() =>
                      call(
                        () => deleteWebhookAction(projectId, w.id),
                        undefined,
                        "Webhook removido"
                      )
                    }
                    size="sm"
                    variant="outline"
                  >
                    Remover
                  </Button>
                </Row>
              ))}
              <WebhookForm
                onCreate={(url, events) =>
                  call(
                    () => createWebhookAction({ projectId, url, events }),
                    (d) =>
                      d &&
                      setSecret({
                        title: "Segredo do webhook (para validar a assinatura)",
                        value: d.secret,
                      })
                  )
                }
                pending={pending}
              />
            </Section>

            <Section title="Eventos recentes">
              {data.events.length === 0 && (
                <p className="text-muted-foreground text-sm">
                  Nenhum evento ainda.
                </p>
              )}
              {data.events.map((e) => (
                <div className="text-xs" key={e.id}>
                  <span className="text-muted-foreground">
                    {fmt(e.createdAt)}
                  </span>{" "}
                  · <Mono>{e.type}</Mono>{" "}
                  <span className="break-all text-muted-foreground">
                    {JSON.stringify(e.payload).slice(0, 200)}
                  </span>
                </div>
              ))}
            </Section>
          </>
        )}
      </main>
    </div>
  );
}

function NewProjectForm({
  onCreate,
  pending,
}: {
  onCreate: (name: string, description?: string) => void;
  pending: boolean;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  return (
    <Section
      description="Cada projeto agrupa chaves de API, computadores, números de WhatsApp e automações (ex.: “Hotel”, “Restaurante”, “Loja”)."
      title="Novo projeto"
    >
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          onCreate(name, description || undefined);
          setName("");
          setDescription("");
        }}
      >
        <Input
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome"
          required
          value={name}
        />
        <Input
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descrição (opcional)"
          value={description}
        />
        <Button disabled={pending} type="submit">
          Criar
        </Button>
      </form>
    </Section>
  );
}

function SingleInputForm({
  label,
  placeholder,
  buttonLabel,
  onSubmit,
  pending,
}: {
  label: string;
  placeholder?: string;
  buttonLabel: string;
  onSubmit: (value: string) => void;
  pending: boolean;
}) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(value);
        setValue("");
      }}
    >
      <div className="flex flex-1 flex-col gap-1">
        <Label>{label}</Label>
        <Input
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          required
          value={value}
        />
      </div>
      <Button disabled={pending} type="submit">
        {buttonLabel}
      </Button>
    </form>
  );
}

function ApiKeyForm({
  onCreate,
  pending,
}: {
  onCreate: (name: string, scopes: string[]) => void;
  pending: boolean;
}) {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([...SCOPES]);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(name, scopes);
        setName("");
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome (ex.: sistema-hotel)"
          required
          value={name}
        />
        <Button disabled={pending} type="submit">
          Gerar chave
        </Button>
      </div>
      <div className="flex flex-wrap gap-3 text-sm">
        {SCOPES.map((s) => (
          <label className="flex items-center gap-1" key={s}>
            <input
              checked={scopes.includes(s)}
              onChange={(e) =>
                setScopes((prev) =>
                  e.target.checked ? [...prev, s] : prev.filter((x) => x !== s)
                )
              }
              type="checkbox"
            />
            {s}
          </label>
        ))}
      </div>
    </form>
  );
}

function WhatsAppAccountRow({
  account,
  baseUrl,
  onUpdate,
  onDelete,
  pending,
}: {
  account: Omit<WhatsAppAccount, "encryptedSecrets">;
  baseUrl: string;
  onUpdate: (patch: {
    aiAutoReply?: boolean;
    aiSystemPrompt?: string;
    active?: boolean;
    reservationsEnabled?: boolean;
    pixKey?: string;
    pixHolder?: string;
  }) => void;
  onDelete: () => void;
  pending: boolean;
}) {
  const [prompt, setPrompt] = useState(account.aiSystemPrompt ?? "");
  const [pixKey, setPixKey] = useState(account.pixKey ?? "");
  const [pixHolder, setPixHolder] = useState(account.pixHolder ?? "");
  const pixChanged =
    pixKey.trim() !== (account.pixKey ?? "") ||
    pixHolder.trim() !== (account.pixHolder ?? "");
  const webhookUrl = `${baseUrl}/api/whatsapp/webhook/${account.id}`;
  return (
    <div className="flex flex-col gap-3 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2 font-medium">
        {account.name}
        <Badge variant="secondary">
          {account.provider === "cloud" ? "Cloud API (Meta)" : "Evolution API"}
        </Badge>
        <Badge variant={account.active ? "default" : "secondary"}>
          {account.active ? "ativa" : "inativa"}
        </Badge>
      </div>
      <div className="flex flex-col gap-1 text-muted-foreground text-xs">
        <div>
          id: <Mono>{account.id}</Mono>
        </div>
        {account.provider === "cloud" ? (
          <>
            <div>
              Callback URL (Meta): <Mono>{webhookUrl}</Mono>
            </div>
            <div>
              Verify token: <Mono>{account.verifyToken}</Mono>
            </div>
          </>
        ) : (
          <div>
            Webhook (Evolution, eventos MESSAGES_UPSERT e MESSAGES_UPDATE):{" "}
            <Mono>{`${webhookUrl}?token=${account.verifyToken}`}</Mono>
          </div>
        )}
      </div>
      <label className="flex items-center gap-2">
        <input
          checked={account.aiAutoReply}
          disabled={pending}
          onChange={(e) => onUpdate({ aiAutoReply: e.target.checked })}
          type="checkbox"
        />
        Responder automaticamente com IA quando nenhuma automação responder
      </label>
      <label className="flex items-center gap-2">
        <input
          checked={account.reservationsEnabled}
          disabled={pending}
          onChange={(e) => onUpdate({ reservationsEnabled: e.target.checked })}
          type="checkbox"
        />
        IA registra pedidos de reserva de hotel (a recepção confirma em
        “Reservas do hotel”)
      </label>
      {account.reservationsEnabled && (
        <div className="flex flex-col gap-1">
          <Label>PIX para pagamento antecipado das reservas</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="w-64"
              maxLength={140}
              onChange={(e) => setPixKey(e.target.value)}
              placeholder="Chave PIX (CNPJ, e-mail, telefone ou aleatória)"
              value={pixKey}
            />
            <Input
              className="w-56"
              maxLength={100}
              onChange={(e) => setPixHolder(e.target.value)}
              placeholder="Nome do recebedor"
              value={pixHolder}
            />
            <Button
              disabled={pending || !pixChanged}
              onClick={() =>
                onUpdate({ pixKey: pixKey.trim(), pixHolder: pixHolder.trim() })
              }
              size="sm"
              variant="outline"
            >
              Salvar PIX
            </Button>
          </div>
          {!account.pixKey && (
            <span className="text-destructive text-xs">
              Sem chave PIX a recepção não consegue aprovar reservas.
            </span>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label>
          Instruções da IA (persona, horários, preços, regras do negócio)
        </Label>
        <Textarea
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ex.: Você é a recepção do Hotel X. Check-in 14h, check-out 12h. Não confirme reservas; encaminhe para humano."
          rows={3}
          value={prompt}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={pending}
          onClick={() => onUpdate({ aiSystemPrompt: prompt })}
          size="sm"
          variant="outline"
        >
          Salvar instruções
        </Button>
        <Button
          disabled={pending}
          onClick={() => onUpdate({ active: !account.active })}
          size="sm"
          variant="outline"
        >
          {account.active ? "Desativar" : "Ativar"}
        </Button>
        <Button disabled={pending} onClick={onDelete} size="sm" variant="ghost">
          Excluir
        </Button>
      </div>
    </div>
  );
}

function WhatsAppAccountForm({
  onCreate,
  pending,
}: {
  onCreate: (input: Record<string, string>) => void;
  pending: boolean;
}) {
  const [provider, setProvider] = useState<"cloud" | "evolution">("evolution");
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setFields((f) => ({ ...f, [k]: e.target.value }));
  const inputs =
    provider === "cloud"
      ? [
          ["phoneNumberId", "Phone Number ID", "text"],
          ["accessToken", "Access token (System User)", "password"],
          ["appSecret", "App secret (valida assinatura)", "password"],
        ]
      : [
          ["baseUrl", "URL da Evolution API", "url"],
          ["instance", "Nome da instância", "text"],
          ["apiKey", "API key da Evolution", "password"],
        ];

  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-dashed p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate({ ...fields, provider });
        setFields({});
      }}
    >
      <div className="font-medium text-sm">Conectar número</div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          aria-label="Provedor"
          className="h-9 rounded-md border bg-background px-2 text-sm"
          onChange={(e) => setProvider(e.target.value as "cloud" | "evolution")}
          value={provider}
        >
          <option value="evolution">Evolution API</option>
          <option value="cloud">WhatsApp Cloud API (Meta)</option>
        </select>
        <Input
          onChange={set("name")}
          placeholder="Nome (ex.: Recepção)"
          required
          value={fields.name ?? ""}
        />
      </div>
      {inputs.map(([key, label, type]) => (
        <Input
          autoComplete="off"
          key={key}
          onChange={set(key)}
          placeholder={label}
          required
          type={type}
          value={fields[key] ?? ""}
        />
      ))}
      <Button className="self-start" disabled={pending} type="submit">
        Conectar
      </Button>
    </form>
  );
}

function AutomationForm({
  onCreate,
  pending,
}: {
  onCreate: (input: {
    name: string;
    trigger: string;
    conditions: string;
    actions: string;
    priority: number;
  }) => void;
  pending: boolean;
}) {
  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("whatsapp.message.received");
  const [conditions, setConditions] = useState(
    '{ "containsAny": ["atendente", "humano"] }'
  );
  const [actions, setActions] = useState(exampleActions);
  const [priority, setPriority] = useState(100);
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-dashed p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate({ name, trigger, conditions, actions, priority });
        setName("");
      }}
    >
      <div className="font-medium text-sm">Nova automação</div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome"
          required
          value={name}
        />
        <select
          aria-label="Gatilho"
          className="h-9 rounded-md border bg-background px-2 text-sm"
          onChange={(e) => setTrigger(e.target.value)}
          value={trigger}
        >
          <option value="whatsapp.message.received">
            Mensagem recebida (WhatsApp)
          </option>
          <option value="bridge.event">Evento de outro projeto</option>
        </select>
        <Input
          aria-label="Prioridade"
          className="sm:w-28"
          min={0}
          onChange={(e) => setPriority(Number(e.target.value))}
          type="number"
          value={priority}
        />
      </div>
      <Label>
        Condições (JSON): containsAll, containsAny, regex, fromPhones,
        eventName, accountId
      </Label>
      <Textarea
        className="font-mono text-xs"
        onChange={(e) => setConditions(e.target.value)}
        rows={2}
        value={conditions}
      />
      <Label>
        Ações (JSON): whatsapp.reply, whatsapp.send, ai.reply, webhook.post,
        agent.job, conversation.handoff
      </Label>
      <Textarea
        className="font-mono text-xs"
        onChange={(e) => setActions(e.target.value)}
        rows={5}
        value={actions}
      />
      <Button className="self-start" disabled={pending} type="submit">
        Criar automação
      </Button>
    </form>
  );
}

function WebhookForm({
  onCreate,
  pending,
}: {
  onCreate: (url: string, events: string) => void;
  pending: boolean;
}) {
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState("*");
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(url, events);
        setUrl("");
      }}
    >
      <Input
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://meu-sistema.com/webhooks/bridge"
        required
        type="url"
        value={url}
      />
      <Input
        className="sm:w-56"
        onChange={(e) => setEvents(e.target.value)}
        placeholder="eventos separados por vírgula"
        value={events}
      />
      <Button disabled={pending} type="submit">
        Adicionar
      </Button>
    </form>
  );
}

const brDate = (iso: string) => iso.split("-").reverse().join("/");

type ReservationDecisionInput = {
  message?: string;
  pmsNumber?: string;
  amount?: string;
  paymentRef?: string;
};

const BRL = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function ReservationRow({
  reservation: r,
  onDecide,
  onSavePms,
  pending,
}: {
  reservation: HotelReservation;
  onDecide: (
    decision: "approve" | "confirm" | "decline" | "cancel",
    input: ReservationDecisionInput
  ) => void;
  onSavePms: (pmsNumber: string) => void;
  pending: boolean;
}) {
  const [message, setMessage] = useState("");
  const [pms, setPms] = useState(r.pmsReservationNumber ?? "");
  const [amount, setAmount] = useState("");
  const [pixId, setPixId] = useState("");
  const pmsValid = /^[A-Za-z0-9-]{1,20}$/.test(pms.trim());
  const amountValid = /^\d{1,3}(\.?\d{3})*(,\d{1,2})?$/.test(amount.trim());
  const pixIdValid = /^[A-Za-z0-9-]{4,64}$/.test(pixId.trim());
  const isPending = r.status === "pendente";
  const awaitingPix = r.status === "aguardando_pagamento";
  const isConfirmed = r.status === "confirmada";
  const overdue =
    awaitingPix && r.paymentDueAt && new Date(r.paymentDueAt) < new Date();
  // Duplo clique em vez de window.confirm: o segundo clique confirma a ação destrutiva.
  const [armed, setArmed] = useState<"decline" | "cancel" | null>(null);
  const ask = (decision: "decline" | "cancel") => {
    if (armed === decision) {
      setArmed(null);
      onDecide(decision, { message: message || undefined });
    } else {
      setArmed(decision);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2 font-medium">
        {r.guestName}
        <Badge variant={isConfirmed ? "default" : "secondary"}>
          {awaitingPix ? "aguardando PIX" : r.status}
        </Badge>
        {isConfirmed && <Mono>{r.code}</Mono>}
        {overdue && <Badge variant="destructive">prazo do PIX vencido</Badge>}
      </div>
      <div className="text-muted-foreground text-xs">
        {brDate(r.checkIn)} → {brDate(r.checkOut)} · {r.adults} adulto(s)
        {r.children ? `, ${r.children} criança(s)` : ""}
        {r.roomType ? ` · ${r.roomType}` : ""} · tel. {r.guestPhone}
        {r.guestEmail ? ` · ${r.guestEmail}` : ""}
      </div>
      {r.notes && <div className="text-xs">Obs.: {r.notes}</div>}
      {r.amountCents != null && (
        <div className="text-xs">
          PIX: {BRL(r.amountCents)}
          {awaitingPix && r.paymentDueAt
            ? ` · prazo ${new Date(r.paymentDueAt).toLocaleString("pt-BR")}`
            : ""}
          {r.paidAt
            ? ` · recebido em ${new Date(r.paidAt).toLocaleString("pt-BR")} (ID ${r.paymentRef})`
            : ""}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {isPending && (
          <Input
            className="w-36"
            inputMode="decimal"
            maxLength={13}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Valor R$ (ex.: 350,00)"
            value={amount}
          />
        )}
        {awaitingPix && (
          <Input
            className="w-72"
            maxLength={64}
            onChange={(e) => setPixId(e.target.value)}
            placeholder="ID do PIX recebido (extrato/comprovante)"
            value={pixId}
          />
        )}
        <Input
          className="w-56"
          inputMode="numeric"
          maxLength={20}
          onChange={(e) => setPms(e.target.value)}
          placeholder="Nº da reserva no Newhotel"
          value={pms}
        />
        {isConfirmed && pms.trim() !== (r.pmsReservationNumber ?? "") && (
          <Button
            disabled={pending || !pmsValid}
            onClick={() => onSavePms(pms.trim())}
            size="sm"
            variant="outline"
          >
            Salvar nº
          </Button>
        )}
        {isConfirmed && !r.pmsReservationNumber && (
          <span className="text-destructive text-xs">
            Sem nº do Newhotel: o totem vai mandar o hóspede para a recepção.
          </span>
        )}
      </div>
      {isPending && (
        <div className="text-muted-foreground text-xs">
          Confira a disponibilidade, informe o valor e aprove: o hóspede recebe
          a chave PIX e o prazo.
        </div>
      )}
      {awaitingPix && (
        <div className="text-muted-foreground text-xs">
          Só confirme depois de ver o PIX no extrato do banco (comprovante
          sozinho pode ser falso). Lance a reserva no Newhotel com o pagamento
          antecipado (cód. 88) e digite o nº acima.
        </div>
      )}
      <Input
        maxLength={1000}
        onChange={(e) => setMessage(e.target.value)}
        placeholder={
          isConfirmed
            ? "Motivo do cancelamento (opcional)"
            : "Mensagem extra ao hóspede (opcional)"
        }
        value={message}
      />
      <div className="flex flex-wrap gap-2">
        {isPending && (
          <Button
            disabled={pending || !amountValid}
            onClick={() =>
              onDecide("approve", {
                message: message || undefined,
                amount: amount.trim(),
                pmsNumber: pmsValid ? pms.trim() : undefined,
              })
            }
            size="sm"
          >
            Aprovar e enviar PIX
          </Button>
        )}
        {awaitingPix && (
          <Button
            disabled={pending || !pixIdValid || !pmsValid}
            onClick={() =>
              onDecide("confirm", {
                message: message || undefined,
                paymentRef: pixId.trim(),
                pmsNumber: pms.trim(),
              })
            }
            size="sm"
          >
            PIX recebido: confirmar e enviar código
          </Button>
        )}
        {isPending && (
          <Button
            disabled={pending}
            onClick={() => ask("decline")}
            size="sm"
            variant="outline"
          >
            {armed === "decline" ? "Clique de novo para recusar" : "Recusar"}
          </Button>
        )}
        <Button
          disabled={pending}
          onClick={() => ask("cancel")}
          size="sm"
          variant="ghost"
        >
          {armed === "cancel"
            ? "Clique de novo para cancelar"
            : "Cancelar reserva"}
        </Button>
      </div>
    </div>
  );
}
