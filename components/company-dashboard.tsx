"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  type ActionResult,
  createCompanyAgentAction,
  createTaskAction,
  createTeamFromTemplatesAction,
  decideApprovalAction,
  deleteCompanyAgentAction,
  deleteTaskAction,
  generateReportNowAction,
  runAgentNowAction,
  saveCompanySettingsAction,
  saveSharedNoteAction,
  setCompanyEnabledAction,
  updateCompanyAgentAction,
  updateTaskStatusAction,
} from "@/app/(chat)/bridge/empresa/actions";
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
import { AGENT_TEMPLATES, ROLE_LABELS } from "@/lib/company/templates";
import type {
  CompanyActivity,
  CompanyAgent,
  CompanyAgentRole,
  CompanyApproval,
  CompanyReport,
  CompanyRun,
  CompanySettings,
  CompanyTask,
} from "@/lib/db/schema";

type AgentRow = Omit<CompanyAgent, "lockedUntil"> & {
  working: boolean;
  weekTokens: number;
};

type ToolInfo = { name: string; label: string; kind: string };

type Data = {
  project: { id: string; name: string };
  settings: CompanySettings | null;
  agents: AgentRow[];
  tasks: CompanyTask[];
  approvals: CompanyApproval[];
  activity: CompanyActivity[];
  reports: CompanyReport[];
  runs: CompanyRun[];
  computers: { id: string; name: string; online: boolean }[];
  accounts: { id: string; name: string }[];
  weekTokens: number;
};

const WEEKDAYS = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
];

const STATUS_LABELS: Record<string, string> = {
  todo: "A fazer",
  doing: "Fazendo",
  review: "Revisão",
  blocked: "Bloqueada",
  done: "Concluída",
  cancelled: "Cancelada",
};

const KIND_LABELS: Record<string, string> = {
  read: "leitura",
  internal: "interna",
  act: "executa no computador",
  send: "envia para fora",
};

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";

function Section({
  id,
  title,
  description,
  action,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card id={id}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
        <div className="flex flex-col gap-1.5">
          <CardTitle className="text-base">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {action}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

/** Exclusão em dois cliques (sem window.confirm). */
function ConfirmButton({
  label,
  onConfirm,
  disabled,
}: {
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <Button
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
      size="sm"
      variant={armed ? "destructive" : "ghost"}
    >
      {armed ? "Confirmar?" : label}
    </Button>
  );
}

function fmt(date: Date | string | null | undefined) {
  if (!date) {
    return "—";
  }
  return new Date(date).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function num(n: number) {
  return n.toLocaleString("pt-BR");
}

export function CompanyDashboard({
  projects,
  data,
  env,
  models,
  toolCatalog,
  openReportId,
}: {
  projects: { id: string; name: string }[];
  data: Data;
  env: { cronConfigured: boolean; emailConfigured: boolean };
  models: { id: string; name: string }[];
  toolCatalog: ToolInfo[];
  openReportId: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const projectId = data.project.id;
  const enabled = data.settings?.enabled ?? false;
  const names = new Map(data.agents.map((a) => [a.id, a.name]));

  const call = <T,>(
    fn: () => Promise<ActionResult<T>>,
    success?: string | ((data: T | undefined) => string)
  ) => {
    startTransition(async () => {
      const result = await fn();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (success) {
        toast.success(
          typeof success === "function" ? success(result.data) : success
        );
      }
      router.refresh();
    });
  };

  const pendingApprovals = data.approvals.filter((a) => a.status === "pending");
  const decidedApprovals = data.approvals.filter((a) => a.status !== "pending");
  const budget = data.settings?.weeklyTokenBudget ?? 0;
  const warnings: string[] = [];
  if (!env.cronConfigured) {
    warnings.push(
      "Agendador desligado: defina CRON_SECRET e o serviço scheduler (veja docs/EMPRESA.md). Sem ele os agentes só rodam com “Rodar agora”."
    );
  }
  if (!data.settings?.reportWhatsappTo && !data.settings?.reportEmail) {
    warnings.push(
      "Configure WhatsApp e/ou e-mail para receber o relatório semanal."
    );
  }
  if (data.settings?.reportEmail && !env.emailConfigured) {
    warnings.push(
      "E-mail do relatório configurado, mas falta RESEND_API_KEY e REPORT_EMAIL_FROM no servidor."
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background px-2 py-1.5">
        <SidebarToggle />
        <h1 className="font-semibold">Empresa</h1>
        <select
          aria-label="Projeto"
          className="ml-2 h-8 rounded-md border bg-background px-2 text-sm"
          onChange={(e) =>
            router.push(`/bridge/empresa?project=${e.target.value}`)
          }
          value={projectId}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <Link
          className="ml-auto text-muted-foreground text-sm hover:underline"
          href={`/bridge?project=${projectId}`}
        >
          Bridge →
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4">
        <Card>
          <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{data.project.name}</span>
                <Badge variant={enabled ? "default" : "secondary"}>
                  {enabled ? "Operando" : "Desligada"}
                </Badge>
                {pendingApprovals.length > 0 && (
                  <a href="#aprovacoes">
                    <Badge variant="destructive">
                      {pendingApprovals.length} aprovação(ões)
                    </Badge>
                  </a>
                )}
              </div>
              <span className="text-muted-foreground text-sm">
                {data.agents.length} agentes · {num(data.weekTokens)} tokens nos
                últimos 7 dias
                {budget > 0 ? ` de ${num(budget)}` : ""}
              </span>
            </div>
            <Button
              disabled={pending || (!enabled && data.agents.length === 0)}
              onClick={() =>
                call(
                  () => setCompanyEnabledAction(projectId, !enabled),
                  enabled ? "Empresa desligada" : "Empresa ligada"
                )
              }
              variant={enabled ? "outline" : "default"}
            >
              {enabled ? "Desligar tudo" : "Ligar empresa"}
            </Button>
          </CardContent>
        </Card>

        {warnings.length > 0 && (
          <div className="flex flex-col gap-1 rounded-md border border-amber-500/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
            {warnings.map((w) => (
              <span key={w}>⚠️ {w}</span>
            ))}
          </div>
        )}

        {data.agents.length === 0 && (
          <TeamBuilder
            accounts={data.accounts}
            computers={data.computers}
            onCreate={(input) =>
              call(
                () => createTeamFromTemplatesAction(projectId, input),
                (d) =>
                  `${d?.created ?? 0} agentes criados. Configure o relatório e ligue a empresa.`
              )
            }
            pending={pending}
          />
        )}

        {data.agents.length > 0 && (
          <Section
            description="Cada agente trabalha sozinho no seu intervalo. Delegar uma tarefa acorda o responsável no próximo ciclo."
            title="Equipe"
          >
            {data.agents.map((agent) => (
              <AgentCard
                accounts={data.accounts}
                agent={agent}
                computers={data.computers}
                key={agent.id}
                models={models}
                onDelete={() =>
                  call(
                    () => deleteCompanyAgentAction(projectId, agent.id),
                    "Agente removido"
                  )
                }
                onRun={() =>
                  call(
                    () => runAgentNowAction(projectId, agent.id),
                    (summary) =>
                      `${agent.name}: ${summary?.slice(0, 200) || "ciclo concluído"}`
                  )
                }
                onSave={(input) =>
                  call(
                    () => updateCompanyAgentAction(projectId, agent.id, input),
                    "Agente salvo"
                  )
                }
                pending={pending}
                toolCatalog={toolCatalog}
              />
            ))}
            <AddAgentForm
              onCreate={(role, name) =>
                call(
                  () => createCompanyAgentAction(projectId, { role, name }),
                  "Agente criado"
                )
              }
              pending={pending}
            />
          </Section>
        )}

        <Section
          description="Fonte de verdade do trabalho. Tarefas sem responsável são distribuídas pelo Gerente."
          title="Quadro de tarefas"
        >
          <TaskForm
            agents={data.agents}
            onCreate={(input) =>
              call(() => createTaskAction(projectId, input), "Tarefa criada")
            }
            pending={pending}
          />
          <div className="grid gap-3 md:grid-cols-2">
            {(["doing", "review", "todo", "blocked", "done"] as const).map(
              (status) => {
                const tasks = data.tasks.filter((t) =>
                  status === "done"
                    ? t.status === "done" || t.status === "cancelled"
                    : t.status === status
                );
                return (
                  <div
                    className="flex flex-col gap-2 rounded-md border p-2"
                    key={status}
                  >
                    <div className="font-medium text-sm">
                      {STATUS_LABELS[status]} ({tasks.length})
                    </div>
                    {tasks.length === 0 && (
                      <span className="text-muted-foreground text-xs">
                        Vazio
                      </span>
                    )}
                    {tasks.slice(0, 15).map((task) => (
                      <details
                        className="rounded border bg-muted/30 p-2 text-sm"
                        key={task.id}
                      >
                        <summary className="cursor-pointer">
                          <span className="text-muted-foreground text-xs">
                            P{task.priority}{" "}
                          </span>
                          {task.title}
                          <span className="text-muted-foreground text-xs">
                            {" "}
                            ·{" "}
                            {task.assigneeId
                              ? (names.get(task.assigneeId) ?? "?")
                              : "sem responsável"}
                          </span>
                        </summary>
                        <div className="mt-2 flex flex-col gap-2">
                          {task.description && (
                            <p className="whitespace-pre-wrap text-xs">
                              {task.description}
                            </p>
                          )}
                          {task.result && (
                            <p className="whitespace-pre-wrap text-xs">
                              <strong>Resultado:</strong> {task.result}
                            </p>
                          )}
                          <div className="flex items-center gap-2">
                            <select
                              aria-label="Status"
                              className="h-8 rounded-md border bg-background px-2 text-xs"
                              disabled={pending}
                              onChange={(e) =>
                                call(() =>
                                  updateTaskStatusAction(
                                    projectId,
                                    task.id,
                                    e.target.value
                                  )
                                )
                              }
                              value={task.status}
                            >
                              {Object.entries(STATUS_LABELS).map(
                                ([value, label]) => (
                                  <option key={value} value={value}>
                                    {label}
                                  </option>
                                )
                              )}
                            </select>
                            <ConfirmButton
                              disabled={pending}
                              label="Excluir"
                              onConfirm={() =>
                                call(
                                  () => deleteTaskAction(projectId, task.id),
                                  "Tarefa excluída"
                                )
                              }
                            />
                            <span className="ml-auto text-muted-foreground text-xs">
                              {fmt(task.updatedAt)}
                            </span>
                          </div>
                        </div>
                      </details>
                    ))}
                  </div>
                );
              }
            )}
          </div>
        </Section>

        <Section
          description="Ações com efeito real que os agentes não podem fazer sozinhos. Aprovar executa uma única vez; pedidos expiram em 72h."
          id="aprovacoes"
          title={`Aprovações (${pendingApprovals.length})`}
        >
          {pendingApprovals.length === 0 && (
            <span className="text-muted-foreground text-sm">
              Nada esperando você.
            </span>
          )}
          {pendingApprovals.map((a) => (
            <div
              className="flex flex-col gap-2 rounded-md border p-3 text-sm"
              key={a.id}
            >
              <div className="flex flex-wrap items-center gap-2">
                <strong>{names.get(a.agentId) ?? "Agente"}</strong>
                <span>quer</span>
                <Badge variant="outline">{a.tool}</Badge>
                <span className="text-muted-foreground text-xs">
                  {fmt(a.createdAt)}
                </span>
              </div>
              {a.reason && (
                <span className="text-amber-600 text-xs">⚠️ {a.reason}</span>
              )}
              <pre className="max-h-60 overflow-auto rounded bg-muted p-2 text-xs">
                {JSON.stringify(a.args, null, 2)}
              </pre>
              <div className="flex gap-2">
                <Button
                  disabled={pending}
                  onClick={() =>
                    call(
                      () => decideApprovalAction(projectId, a.id, "approved"),
                      (s) =>
                        s === "executed"
                          ? "Aprovado e executado"
                          : `Aprovado (${s})`
                    )
                  }
                  size="sm"
                >
                  Aprovar e executar
                </Button>
                <Button
                  disabled={pending}
                  onClick={() =>
                    call(
                      () => decideApprovalAction(projectId, a.id, "rejected"),
                      "Recusado"
                    )
                  }
                  size="sm"
                  variant="outline"
                >
                  Recusar
                </Button>
              </div>
            </div>
          ))}
          {decidedApprovals.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Histórico ({decidedApprovals.length})
              </summary>
              <div className="mt-2 flex flex-col gap-1">
                {decidedApprovals.map((a) => (
                  <div className="text-xs" key={a.id}>
                    {fmt(a.decidedAt ?? a.createdAt)} ·{" "}
                    {names.get(a.agentId) ?? "?"} · {a.tool} ·{" "}
                    <strong>{a.status}</strong>
                  </div>
                ))}
              </div>
            </details>
          )}
        </Section>

        <Section
          action={
            <Button
              disabled={pending}
              onClick={() =>
                call(
                  () => generateReportNowAction(projectId),
                  (d) =>
                    `Relatório gerado (${Object.entries(d ?? {})
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(", ")})`
                )
              }
              size="sm"
              variant="outline"
            >
              Gerar agora
            </Button>
          }
          description={`Enviado toda ${WEEKDAYS[data.settings?.reportWeekday ?? 1].toLowerCase()} às ${data.settings?.reportHour ?? 8}h (${data.settings?.timezone ?? "America/Sao_Paulo"}). “Gerar agora” não altera o envio semanal.`}
          id="relatorios"
          title="Relatórios semanais"
        >
          {data.reports.length === 0 && (
            <span className="text-muted-foreground text-sm">
              Nenhum relatório ainda.
            </span>
          )}
          {data.reports.map((r) => (
            <details
              className="rounded-md border p-3 text-sm"
              key={r.id}
              open={r.id === openReportId || undefined}
            >
              <summary className="cursor-pointer">
                {fmt(r.createdAt)} ·{" "}
                {Object.entries(r.deliveries ?? {})
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(" · ")}
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                <p className="whitespace-pre-wrap rounded bg-muted p-2">
                  {r.summary}
                </p>
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {r.content}
                </div>
              </div>
            </details>
          ))}
        </Section>

        <SettingsForm
          accounts={data.accounts}
          onSave={(input) =>
            call(
              () => saveCompanySettingsAction(projectId, input),
              "Configurações salvas"
            )
          }
          onSaveNote={(input) =>
            call(() => saveSharedNoteAction(projectId, input), "Memória salva")
          }
          pending={pending}
          settings={data.settings}
        />

        <Section title="Atividade recente">
          {data.activity.length === 0 && (
            <span className="text-muted-foreground text-sm">
              Sem atividade ainda.
            </span>
          )}
          <div className="flex flex-col gap-1">
            {data.activity.map((a) => (
              <div className="flex gap-2 text-sm" key={a.id}>
                <span className="w-24 shrink-0 text-muted-foreground text-xs">
                  {fmt(a.createdAt)}
                </span>
                <Badge className="shrink-0" variant="outline">
                  {a.kind}
                </Badge>
                <span>
                  <strong>
                    {a.agentId ? (names.get(a.agentId) ?? "?") : "sistema"}:
                  </strong>{" "}
                  {a.title}
                </span>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Ciclos recentes">
          {data.runs.length === 0 && (
            <span className="text-muted-foreground text-sm">
              Nenhum ciclo executado.
            </span>
          )}
          {data.runs.map((r) => (
            <details className="rounded-md border p-2 text-sm" key={r.id}>
              <summary className="cursor-pointer">
                {fmt(r.startedAt)} · {names.get(r.agentId) ?? "?"} ·{" "}
                <Badge
                  variant={r.status === "failed" ? "destructive" : "outline"}
                >
                  {r.status}
                </Badge>{" "}
                · {r.steps} passos · {num(r.inputTokens + r.outputTokens)}{" "}
                tokens
                {typeof r.costUsd === "number"
                  ? ` · US$ ${r.costUsd.toFixed(4)}`
                  : ""}
              </summary>
              <p className="mt-2 whitespace-pre-wrap text-xs">
                {r.error ?? r.summary ?? "—"}
              </p>
            </details>
          ))}
        </Section>
      </main>
    </div>
  );
}

function TeamBuilder({
  computers,
  accounts,
  onCreate,
  pending,
}: {
  computers: Data["computers"];
  accounts: Data["accounts"];
  onCreate: (input: {
    roles: string[];
    computerId: string | null;
    whatsappAccountId: string | null;
  }) => void;
  pending: boolean;
}) {
  const [roles, setRoles] = useState<string[]>(
    AGENT_TEMPLATES.map((t) => t.role)
  );
  const [computerId, setComputerId] = useState(computers[0]?.id ?? "");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  return (
    <Section
      description="Cria o time padrão de uma software house. Tudo pode ser ajustado depois (instruções, ferramentas, intervalos, orçamento)."
      title="Montar a software house"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {AGENT_TEMPLATES.map((t) => (
          <label
            className="flex gap-2 rounded-md border p-3 text-sm"
            key={t.role}
          >
            <input
              checked={roles.includes(t.role)}
              onChange={(e) =>
                setRoles((current) =>
                  e.target.checked
                    ? [...current, t.role]
                    : current.filter((r) => r !== t.role)
                )
              }
              type="checkbox"
            />
            <span>
              <strong>{ROLE_LABELS[t.role]}</strong>
              <span className="block text-muted-foreground text-xs">
                {t.summary}
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 flex-col gap-1">
          <Label>Computador para Dev, QA e DevOps</Label>
          <select
            className={selectClass}
            onChange={(e) => setComputerId(e.target.value)}
            value={computerId}
          >
            <option value="">Nenhum (vincular depois)</option>
            {computers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.online ? "(online)" : "(offline)"}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-1 flex-col gap-1">
          <Label>WhatsApp do Atendimento</Label>
          <select
            className={selectClass}
            onChange={(e) => setAccountId(e.target.value)}
            value={accountId}
          >
            <option value="">Nenhum</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {computers.length === 0 && (
        <span className="text-muted-foreground text-xs">
          Sem computador conectado, Dev/QA/DevOps só planejam. Conecte um em
          Bridge → Computadores.
        </span>
      )}
      <Button
        className="self-start"
        disabled={pending || roles.length === 0}
        onClick={() =>
          onCreate({
            roles,
            computerId: computerId || null,
            whatsappAccountId: accountId || null,
          })
        }
      >
        Criar equipe
      </Button>
    </Section>
  );
}

function AgentCard({
  agent,
  computers,
  accounts,
  models,
  toolCatalog,
  onRun,
  onSave,
  onDelete,
  pending,
}: {
  agent: AgentRow;
  computers: Data["computers"];
  accounts: Data["accounts"];
  models: { id: string; name: string }[];
  toolCatalog: ToolInfo[];
  onRun: () => void;
  onSave: (input: Parameters<typeof updateCompanyAgentAction>[2]) => void;
  onDelete: () => void;
  pending: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    name: agent.name,
    instructions: agent.instructions,
    model: agent.model ?? "",
    tools: agent.tools,
    autoApprove: agent.autoApprove,
    computerId: agent.computerId ?? "",
    whatsappAccountId: agent.whatsappAccountId ?? "",
    intervalMinutes: agent.intervalMinutes,
    weeklyTokenBudget: agent.weeklyTokenBudget,
    maxSteps: agent.maxSteps,
  });
  const toggle = (list: "tools" | "autoApprove", name: string, on: boolean) =>
    setForm((f) => ({
      ...f,
      [list]: on ? [...f[list], name] : f[list].filter((t) => t !== name),
      ...(list === "tools" && !on
        ? { autoApprove: f.autoApprove.filter((t) => t !== name) }
        : {}),
    }));
  const save = (enabled: boolean) =>
    onSave({
      ...form,
      model: form.model || null,
      computerId: form.computerId || null,
      whatsappAccountId: form.whatsappAccountId || null,
      enabled,
    });
  const budgetPct =
    agent.weeklyTokenBudget > 0
      ? Math.min(
          100,
          Math.round((agent.weekTokens / agent.weeklyTokenBudget) * 100)
        )
      : null;

  return (
    <div className="flex flex-col gap-3 rounded-md border p-3 text-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{agent.name}</strong>
            <Badge variant="outline">
              {ROLE_LABELS[agent.role as CompanyAgentRole]}
            </Badge>
            {agent.working ? (
              <Badge>trabalhando</Badge>
            ) : agent.enabled ? (
              <Badge variant="secondary">ativo</Badge>
            ) : (
              <Badge variant="destructive">desligado</Badge>
            )}
          </div>
          <span className="text-muted-foreground text-xs">
            a cada {agent.intervalMinutes} min · próximo {fmt(agent.nextRunAt)}{" "}
            · último {fmt(agent.lastRunAt)} · {num(agent.weekTokens)} tokens/7d
            {budgetPct === null ? "" : ` (${budgetPct}% do orçamento)`}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending || agent.working} onClick={onRun} size="sm">
            Rodar agora
          </Button>
          <Button
            disabled={pending}
            onClick={() => save(!agent.enabled)}
            size="sm"
            variant="outline"
          >
            {agent.enabled ? "Desligar" : "Ligar"}
          </Button>
          <Button
            onClick={() => setEditing((v) => !v)}
            size="sm"
            variant="outline"
          >
            {editing ? "Fechar" : "Editar"}
          </Button>
          <ConfirmButton
            disabled={pending}
            label="Remover"
            onConfirm={onDelete}
          />
        </div>
      </div>

      {editing && (
        <form
          className="flex flex-col gap-3 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            save(agent.enabled);
          }}
        >
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label>Nome</Label>
              <Input
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                value={form.name}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Modelo</Label>
              <select
                className={selectClass}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                value={form.model}
              >
                <option value="">Padrão do servidor</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label>Intervalo (min)</Label>
              <Input
                min={5}
                onChange={(e) =>
                  setForm({ ...form, intervalMinutes: Number(e.target.value) })
                }
                type="number"
                value={form.intervalMinutes}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Orçamento semanal (tokens, 0 = sem teto)</Label>
              <Input
                min={0}
                onChange={(e) =>
                  setForm({
                    ...form,
                    weeklyTokenBudget: Number(e.target.value),
                  })
                }
                type="number"
                value={form.weeklyTokenBudget}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Passos máx. por ciclo</Label>
              <Input
                max={40}
                min={1}
                onChange={(e) =>
                  setForm({ ...form, maxSteps: Number(e.target.value) })
                }
                type="number"
                value={form.maxSteps}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Computador</Label>
              <select
                className={selectClass}
                onChange={(e) =>
                  setForm({ ...form, computerId: e.target.value })
                }
                value={form.computerId}
              >
                <option value="">Nenhum</option>
                {computers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label>WhatsApp</Label>
              <select
                className={selectClass}
                onChange={(e) =>
                  setForm({ ...form, whatsappAccountId: e.target.value })
                }
                value={form.whatsappAccountId}
              >
                <option value="">Nenhum</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label>Instruções</Label>
            <Textarea
              onChange={(e) =>
                setForm({ ...form, instructions: e.target.value })
              }
              rows={8}
              value={form.instructions}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label>
              Ferramentas (marque “sem aprovação” só para ações em que confia)
            </Label>
            <div className="grid gap-1 sm:grid-cols-2">
              {toolCatalog.map((t) => {
                const on = form.tools.includes(t.name);
                const external = t.kind === "act" || t.kind === "send";
                return (
                  <div className="flex items-center gap-2 text-xs" key={t.name}>
                    <label className="flex items-center gap-1">
                      <input
                        checked={on}
                        onChange={(e) =>
                          toggle("tools", t.name, e.target.checked)
                        }
                        type="checkbox"
                      />
                      {t.label}
                    </label>
                    <span className="text-muted-foreground">
                      ({KIND_LABELS[t.kind] ?? t.kind})
                    </span>
                    {external && on && (
                      <label className="ml-auto flex items-center gap-1">
                        <input
                          checked={form.autoApprove.includes(t.name)}
                          onChange={(e) =>
                            toggle("autoApprove", t.name, e.target.checked)
                          }
                          type="checkbox"
                        />
                        sem aprovação
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <Button className="self-start" disabled={pending} type="submit">
            Salvar agente
          </Button>
        </form>
      )}
    </div>
  );
}

function AddAgentForm({
  onCreate,
  pending,
}: {
  onCreate: (role: string, name: string) => void;
  pending: boolean;
}) {
  const [role, setRole] = useState("developer");
  const [name, setName] = useState("");
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-dashed p-3 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(role, name);
        setName("");
      }}
    >
      <select
        aria-label="Função"
        className={selectClass}
        onChange={(e) => setRole(e.target.value)}
        value={role}
      >
        {Object.entries(ROLE_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <Input
        onChange={(e) => setName(e.target.value)}
        placeholder="Nome (opcional), ex.: Dev 2"
        value={name}
      />
      <Button disabled={pending} type="submit" variant="outline">
        Adicionar agente
      </Button>
    </form>
  );
}

function TaskForm({
  agents,
  onCreate,
  pending,
}: {
  agents: AgentRow[];
  onCreate: (input: {
    title: string;
    description?: string;
    priority: number;
    assigneeId: string | null;
  }) => void;
  pending: boolean;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState(3);
  const [assigneeId, setAssigneeId] = useState("");
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-dashed p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate({
          title,
          description: description || undefined,
          priority,
          assigneeId: assigneeId || null,
        });
        setTitle("");
        setDescription("");
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Novo objetivo ou tarefa, ex.: Criar landing page do hotel"
          required
          value={title}
        />
        <select
          aria-label="Prioridade"
          className={selectClass}
          onChange={(e) => setPriority(Number(e.target.value))}
          value={priority}
        >
          {[1, 2, 3, 4, 5].map((p) => (
            <option key={p} value={p}>
              P{p}
              {p === 1 ? " urgente" : p === 5 ? " baixa" : ""}
            </option>
          ))}
        </select>
        <select
          aria-label="Responsável"
          className={selectClass}
          onChange={(e) => setAssigneeId(e.target.value)}
          value={assigneeId}
        >
          <option value="">Gerente distribui</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <Textarea
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Contexto, critério de pronto, links… (opcional)"
        rows={2}
        value={description}
      />
      <Button className="self-start" disabled={pending} type="submit">
        Criar tarefa
      </Button>
    </form>
  );
}

function SettingsForm({
  settings,
  accounts,
  onSave,
  onSaveNote,
  pending,
}: {
  settings: CompanySettings | null;
  accounts: Data["accounts"];
  onSave: (input: Parameters<typeof saveCompanySettingsAction>[1]) => void;
  onSaveNote: (input: { key: string; content: string }) => void;
  pending: boolean;
}) {
  const [form, setForm] = useState({
    mission: settings?.mission ?? "",
    weeklyTokenBudget: settings?.weeklyTokenBudget ?? 2_000_000,
    timezone: settings?.timezone ?? "America/Sao_Paulo",
    reportWeekday: settings?.reportWeekday ?? 1,
    reportHour: settings?.reportHour ?? 8,
    reportWhatsappAccountId:
      settings?.reportWhatsappAccountId ?? accounts[0]?.id ?? "",
    reportWhatsappTo: settings?.reportWhatsappTo ?? "",
    reportEmail: settings?.reportEmail ?? "",
    notifyApprovals: settings?.notifyApprovals ?? true,
  });
  const [noteKey, setNoteKey] = useState("monitoramento");
  const [noteContent, setNoteContent] = useState("");

  return (
    <Section
      description="A missão entra no contexto de todos os agentes. O WhatsApp do dono recebe o relatório, alertas urgentes e avisos de aprovação."
      title="Configurações da empresa"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            ...form,
            reportWhatsappAccountId: form.reportWhatsappAccountId || null,
            reportWhatsappTo: form.reportWhatsappTo || null,
            reportEmail: form.reportEmail || null,
          });
        }}
      >
        <div className="flex flex-col gap-1">
          <Label>Missão e prioridades</Label>
          <Textarea
            onChange={(e) => setForm({ ...form, mission: e.target.value })}
            placeholder="Ex.: Somos uma software house focada em sistemas para hotéis. Prioridade do trimestre: lançar o módulo de reservas. Stack: Next.js + Postgres. Nunca fazer deploy em produção sem testes passando."
            rows={4}
            value={form.mission}
          />
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <Label>WhatsApp de envio</Label>
            <select
              className={selectClass}
              onChange={(e) =>
                setForm({ ...form, reportWhatsappAccountId: e.target.value })
              }
              value={form.reportWhatsappAccountId}
            >
              <option value="">Nenhum</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label>Seu WhatsApp</Label>
            <Input
              onChange={(e) =>
                setForm({ ...form, reportWhatsappTo: e.target.value })
              }
              placeholder="5511999999999"
              value={form.reportWhatsappTo}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Seu e-mail</Label>
            <Input
              onChange={(e) =>
                setForm({ ...form, reportEmail: e.target.value })
              }
              placeholder="voce@empresa.com"
              type="email"
              value={form.reportEmail}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Dia do relatório</Label>
            <select
              className={selectClass}
              onChange={(e) =>
                setForm({ ...form, reportWeekday: Number(e.target.value) })
              }
              value={form.reportWeekday}
            >
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label>Hora</Label>
            <Input
              max={23}
              min={0}
              onChange={(e) =>
                setForm({ ...form, reportHour: Number(e.target.value) })
              }
              type="number"
              value={form.reportHour}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Fuso horário</Label>
            <Input
              onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              value={form.timezone}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Teto semanal da empresa (tokens)</Label>
            <Input
              min={0}
              onChange={(e) =>
                setForm({ ...form, weeklyTokenBudget: Number(e.target.value) })
              }
              type="number"
              value={form.weeklyTokenBudget}
            />
          </div>
          <label className="flex items-center gap-2 self-end text-sm">
            <input
              checked={form.notifyApprovals}
              onChange={(e) =>
                setForm({ ...form, notifyApprovals: e.target.checked })
              }
              type="checkbox"
            />
            Avisar no WhatsApp quando houver aprovação
          </label>
        </div>
        <Button className="self-start" disabled={pending} type="submit">
          Salvar configurações
        </Button>
      </form>

      <form
        className="flex flex-col gap-2 border-t pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSaveNote({ key: noteKey, content: noteContent });
        }}
      >
        <Label>Memória compartilhada (todos os agentes leem)</Label>
        <Input
          onChange={(e) => setNoteKey(e.target.value)}
          placeholder="Chave, ex.: monitoramento"
          value={noteKey}
        />
        <Textarea
          onChange={(e) => setNoteContent(e.target.value)}
          placeholder={
            "Ex. para o DevOps:\nURLs: https://hotel.com, https://api.hotel.com/health\nComandos de status: pm2-list, disk"
          }
          rows={4}
          value={noteContent}
        />
        <Button
          className="self-start"
          disabled={pending}
          type="submit"
          variant="outline"
        >
          Salvar memória
        </Button>
      </form>
    </Section>
  );
}
