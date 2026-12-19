/**
 * Teste de integração da "Empresa de agentes" contra um Postgres real, com um
 * modelo simulado (não chama IA nem gasta tokens). Cria dados próprios:
 * use um banco de TESTE.
 *
 * [PROJETO]
 *   POSTGRES_URL=postgres://... pnpm db:migrate
 *   COMPANY_SMOKE=1 POSTGRES_URL=postgres://... \
 *     npx tsx --require ./tests/company/server-only-stub.cjs --test --test-force-exit \
 *     tests/company/company.smoke.mts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import { eq } from "drizzle-orm";

if (process.env.COMPANY_SMOKE !== "1" || !process.env.POSTGRES_URL) {
  console.error("Defina COMPANY_SMOKE=1 e POSTGRES_URL (banco de teste).");
  process.exit(1);
}

const { db } = await import("@/lib/db/queries");
const schema = await import("@/lib/db/schema");
const bridge = await import("@/lib/bridge/queries");
const q = await import("@/lib/company/queries");
const { runCompanyAgent } = await import("@/lib/company/runner");
const { decideAndExecute } = await import("@/lib/company/approvals");
const { needsApproval } = await import("@/lib/company/tools");
const { generateWeeklyReport, isReportDue } = await import(
  "@/lib/company/report"
);
const { templateForRole } = await import("@/lib/company/templates");

type Step = { tool: string; input: unknown } | { text: string };

/** Modelo falso: devolve uma chamada de ferramenta por passo, depois texto. */
function scriptedModel(steps: Step[]) {
  let i = 0;
  const prompts: LanguageModelV3CallOptions[] = [];
  const model = new MockLanguageModelV3({
    doGenerate: (options) => {
      prompts.push(options);
      const step = steps[Math.min(i, steps.length - 1)];
      i += 1;
      const usage = {
        inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 50, text: 50, reasoning: 0 },
      };
      if ("tool" in step) {
        return Promise.resolve({
          content: [
            {
              type: "tool-call" as const,
              toolCallId: `call-${i}`,
              toolName: step.tool,
              input: JSON.stringify(step.input),
            },
          ],
          finishReason: { unified: "tool-calls" as const, raw: "tool_use" },
          usage,
          warnings: [],
        });
      }
      return Promise.resolve({
        content: [{ type: "text" as const, text: step.text }],
        finishReason: { unified: "stop" as const, raw: "end_turn" },
        usage,
        warnings: [],
      });
    },
  });
  return { model, prompts };
}

/** Simula o computador (bridge-agent): responde o próximo job pendente. */
async function fakeComputer(computerId: string, output = "ok") {
  for (let t = 0; t < 40; t++) {
    const job = await bridge.claimNextAgentJob(computerId);
    if (job) {
      await bridge.finishAgentJob({
        jobId: job.id,
        agentId: computerId,
        status: "succeeded",
        result: { stdout: output, type: job.type, payload: job.payload },
      });
      return job;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("nenhum job chegou ao computador simulado");
}

async function freshAgent(id: string) {
  const [row] = await db
    .select()
    .from(schema.companyAgent)
    .where(eq(schema.companyAgent.id, id));
  return row;
}

/* --------------------------------- setup ---------------------------------- */
const [owner] = await db
  .insert(schema.user)
  .values({ email: `smoke-${Date.now()}@test.local` })
  .returning();
const project = await bridge.createProject({
  userId: owner.id,
  name: "Software House Teste",
});
await q.upsertCompanySettings(project.id, {
  enabled: true,
  mission: "Entregar o site do hotel.",
});
const computer = await bridge.createAgent({
  projectId: project.id,
  name: "vps",
});
await db
  .update(schema.bridgeAgent)
  .set({
    capabilities: {
      jobTypes: [
        "ping",
        "run_command",
        "write_files",
        "read_file",
        "list_files",
      ],
      commands: ["build"],
      workspaces: ["site"],
    },
  })
  .where(eq(schema.bridgeAgent.id, computer.id));

const managerT = templateForRole("manager");
const devT = templateForRole("developer");
if (!(managerT && devT)) {
  throw new Error("templates de gerente/dev ausentes");
}
const manager = await q.createCompanyAgent({
  projectId: project.id,
  name: "Gerente",
  role: "manager",
  instructions: managerT.instructions,
  tools: managerT.tools,
  autoApprove: managerT.autoApprove,
  intervalMinutes: 120,
  weeklyTokenBudget: 100_000,
});
const dev = await q.createCompanyAgent({
  projectId: project.id,
  name: "Dev",
  role: "developer",
  instructions: devT.instructions,
  tools: devT.tools,
  autoApprove: ["runComputerCommand"], // writeComputerFiles exige aprovação
  computerId: computer.id,
  intervalMinutes: 60,
  weeklyTokenBudget: 100_000,
});
// O dev só roda quando for acordado.
await q.updateCompanyAgent(dev.id, project.id, {
  nextRunAt: new Date(Date.now() + 60 * 60 * 1000),
});

/* --------------------------------- testes --------------------------------- */
let taskId = "";

test("lease: dois agendadores não pegam o mesmo agente", async () => {
  const [a, b] = await Promise.all([
    q.claimDueAgents(50),
    q.claimDueAgents(50),
  ]);
  const ids = [...a, ...b]
    .filter((x) => x.projectId === project.id)
    .map((x) => x.id);
  assert.deepEqual(ids, [manager.id], "só o gerente estava vencido, uma vez");
  await q.releaseCompanyAgent(manager.id, new Date());
});

test("gerente cria e delega tarefa; dev é acordado", async () => {
  const locked = await q.lockCompanyAgent(manager.id, project.id);
  assert.ok(locked);
  assert.equal(
    await q.lockCompanyAgent(manager.id, project.id),
    null,
    "trava impede execução dupla"
  );
  const { model, prompts } = scriptedModel([
    { tool: "listTeam", input: {} },
    {
      tool: "createTask",
      input: {
        title: "Criar página inicial",
        description: "Pronto quando o build passar.",
        priority: 2,
        assigneeId: dev.id,
      },
    },
    { text: "Criei a tarefa da página inicial e deleguei ao Dev." },
  ]);
  const outcome = await runCompanyAgent(locked, "manual", { model });
  assert.equal(outcome.status, "succeeded", outcome.error);
  assert.match(outcome.summary ?? "", /deleguei/);
  const system = JSON.stringify(prompts[0].prompt);
  assert.match(system, /Entregar o site do hotel/, "missão no prompt");
  const tasks = await q.listTasks(project.id, {
    assigneeId: dev.id,
    openOnly: true,
  });
  assert.equal(tasks.length, 1);
  taskId = tasks[0].id;
  const devRow = await freshAgent(dev.id);
  assert.ok(devRow.nextRunAt.getTime() <= Date.now(), "dev acordado");
  const mgrRow = await freshAgent(manager.id);
  assert.equal(mgrRow.lockedUntil, null, "trava liberada");
  assert.ok(
    mgrRow.nextRunAt.getTime() > Date.now() + 100 * 60 * 1000,
    "próximo ciclo em ~2h"
  );
  const runs = await q.listRuns(project.id);
  assert.equal(runs[0].inputTokens, 300);
  assert.equal(runs[0].outputTokens, 150);
});

test("dev executa comando (auto) e grava arquivo (vai para aprovação)", async () => {
  const claimed = (await q.claimDueAgents(50)).find(
    (x) => x.projectId === project.id
  );
  assert.equal(claimed?.id, dev.id);
  const { model, prompts } = scriptedModel([
    { tool: "updateTask", input: { taskId, status: "doing" } },
    { tool: "runComputerCommand", input: { command: "build" } },
    {
      tool: "writeComputerFiles",
      input: {
        workspace: "site",
        files: [{ path: "index.html", content: "<h1>Hotel</h1>" }],
      },
    },
    { tool: "reportProgress", input: { title: "Build do site rodou" } },
    { text: "Build ok; gravação do index.html aguardando aprovação." },
  ]);
  const computerJob = fakeComputer(computer.id, "build ok");
  const outcome = await runCompanyAgent(claimed, "schedule", { model });
  const job = await computerJob;
  assert.equal(outcome.status, "succeeded", outcome.error);
  assert.equal(job.type, "run_command");
  assert.match(
    JSON.stringify(prompts[0].prompt),
    /Criar página inicial/,
    "tarefa no contexto do dev"
  );
  const approvals = await q.listApprovals(project.id, { status: "pending" });
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].tool, "writeComputerFiles");
  const task = await q.getTaskInProject(taskId, project.id);
  assert.equal(task?.status, "doing");
  const progress = await q.listActivity(project.id, { kinds: ["progress"] });
  assert.equal(progress[0]?.title, "Build do site rodou");
});

test("aprovar executa uma única vez", async () => {
  const [approval] = await q.listApprovals(project.id, { status: "pending" });
  const computerJob = fakeComputer(computer.id);
  const result = await decideAndExecute({
    approvalId: approval.id,
    projectId: project.id,
    userId: owner.id,
    decision: "approved",
  });
  const job = await computerJob;
  assert.equal(result.status, "executed");
  assert.equal(job.type, "write_files");
  await assert.rejects(
    decideAndExecute({
      approvalId: approval.id,
      projectId: project.id,
      userId: owner.id,
      decision: "approved",
    }),
    /não está mais pendente/
  );
});

test("aprovação de outro projeto é recusada", async () => {
  const other = await bridge.createProject({ userId: owner.id, name: "Outro" });
  const approval = await q.createApproval({
    projectId: project.id,
    agentId: dev.id,
    runId: null,
    tool: "writeComputerFiles",
    args: {},
  });
  await assert.rejects(
    decideAndExecute({
      approvalId: approval.id,
      projectId: other.id,
      userId: owner.id,
      decision: "approved",
    }),
    /não está mais pendente/
  );
});

test("taint: depois de ler conteúdo externo, ação auto-aprovada pede aprovação", () => {
  assert.equal(
    needsApproval(
      "runComputerCommand",
      { autoApprove: ["runComputerCommand"] },
      false
    ),
    false
  );
  assert.equal(
    needsApproval(
      "runComputerCommand",
      { autoApprove: ["runComputerCommand"] },
      true
    ),
    true
  );
  assert.equal(needsApproval("sendWhatsApp", { autoApprove: [] }, false), true);
  assert.equal(needsApproval("createTask", { autoApprove: [] }, true), false);
});

test("orçamento esgotado pula o ciclo sem chamar o modelo", async () => {
  await q.updateCompanyAgent(dev.id, project.id, { weeklyTokenBudget: 100 });
  const locked = await q.lockCompanyAgent(dev.id, project.id);
  assert.ok(locked);
  const { model, prompts } = scriptedModel([{ text: "não deveria rodar" }]);
  const outcome = await runCompanyAgent(locked, "manual", { model });
  assert.equal(outcome.status, "skipped");
  assert.equal(prompts.length, 0);
  const row = await freshAgent(dev.id);
  assert.ok(
    row.nextRunAt.getTime() > Date.now() + 5 * 60 * 60 * 1000,
    "tenta de novo em ~6h"
  );
});

test("chave geral desligada: agente não roda", async () => {
  await q.upsertCompanySettings(project.id, { enabled: false });
  const due = (await q.claimDueAgents(50)).filter(
    (x) => x.projectId === project.id
  );
  assert.equal(due.length, 0);
  const locked = await q.lockCompanyAgent(manager.id, project.id);
  assert.ok(locked);
  const { model, prompts } = scriptedModel([{ text: "x" }]);
  const outcome = await runCompanyAgent(locked, "manual", { model });
  assert.equal(outcome.status, "skipped");
  assert.equal(prompts.length, 0);
  await q.upsertCompanySettings(project.id, { enabled: true });
});

test("relatório semanal: agenda, dados e trava de envio", async () => {
  const settings = await q.getCompanySettings(project.id);
  assert.ok(settings);
  // Segunda 08:00 em São Paulo = 11:00 UTC.
  const monday = new Date("2026-12-21T11:30:00Z");
  assert.equal(isReportDue({ ...settings, lastReportAt: null }, monday), true);
  assert.equal(
    isReportDue(
      { ...settings, lastReportAt: null },
      new Date("2026-12-21T10:30:00Z")
    ),
    false
  );
  assert.equal(
    isReportDue(
      { ...settings, lastReportAt: null },
      new Date("2026-12-22T11:30:00Z")
    ),
    false
  );

  // Sem chave do AI Gateway aqui: o texto da IA falha e entra o resumo padrão.
  const report = await generateWeeklyReport(settings);
  assert.ok(report);
  assert.match(report.content, /Números da semana/);
  assert.match(report.content, /Criar página inicial|Build do site rodou/);
  assert.equal(report.deliveries.whatsapp, "not_configured");
  const after = await q.getCompanySettings(project.id);
  assert.ok(after);
  assert.equal(
    await generateWeeklyReport(after),
    null,
    "não envia duas vezes na semana"
  );
  const forced = await generateWeeklyReport(settings, {
    force: true,
    deliver: false,
  });
  assert.ok(forced, "gerar agora funciona mesmo assim");
});
