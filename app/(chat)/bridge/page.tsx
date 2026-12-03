import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { auth } from "@/app/(auth)/auth";
import { BridgeDashboard } from "@/components/bridge-dashboard";
import {
  listAgentJobs,
  listAgents,
  listApiKeys,
  listAutomations,
  listBridgeEvents,
  listProjectsByUser,
  listWebhooks,
  listWhatsAppAccounts,
} from "@/lib/bridge/queries";
import { listReservations } from "@/lib/bridge/reservations";

type PageProps = { searchParams: Promise<{ project?: string }> };

export default function Page(props: PageProps) {
  return (
    <Suspense fallback={<div className="flex h-dvh" />}>
      <BridgePage {...props} />
    </Suspense>
  );
}

async function BridgePage({ searchParams }: PageProps) {
  const session = await auth();

  if (!session?.user || session.user.type !== "regular") {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <h1 className="font-semibold text-xl">Bridge</h1>
        <p className="text-muted-foreground">
          O Bridge conecta este chatbot a outros projetos, computadores e ao
          WhatsApp. Para usar, entre com uma conta registrada.
        </p>
        <Link className="text-primary underline" href="/login">
          Entrar
        </Link>
      </div>
    );
  }

  const { project: projectParam } = await searchParams;
  const projects = await listProjectsByUser(session.user.id);
  const project =
    projects.find((p) => p.id === projectParam) ?? projects[0] ?? null;

  const headerList = await headers();
  const host =
    headerList.get("x-forwarded-host") ??
    headerList.get("host") ??
    "localhost:3000";
  const proto =
    headerList.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  const baseUrl =
    process.env.BRIDGE_PUBLIC_URL?.replace(/\/+$/, "") || `${proto}://${host}`;

  if (!project) {
    return <BridgeDashboard baseUrl={baseUrl} data={null} projects={[]} />;
  }

  const [
    apiKeys,
    agents,
    webhooks,
    accounts,
    automations,
    events,
    reservations,
  ] = await Promise.all([
    listApiKeys(project.id),
    listAgents(project.id),
    listWebhooks(project.id),
    listWhatsAppAccounts(project.id),
    listAutomations(project.id),
    listBridgeEvents(project.id, 30),
    listReservations(project.id, ["pendente", "confirmada"], 100),
  ]);
  const jobs = await listAgentJobs(
    agents.map((a) => a.id),
    20
  );

  return (
    <BridgeDashboard
      baseUrl={baseUrl}
      data={{
        project,
        apiKeys,
        agents,
        webhooks: webhooks.map(({ secret: _secret, ...w }) => w),
        accounts: accounts.map(({ encryptedSecrets: _s, ...a }) => a),
        automations,
        events,
        reservations,
        jobs: jobs.map(({ payload: _p, result: _r, ...j }) => j),
      }}
      projects={projects.map((p) => ({ id: p.id, name: p.name }))}
    />
  );
}
