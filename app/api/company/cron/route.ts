import { safeEqual } from "@/lib/bridge/crypto";
import { runSchedulerTick } from "@/lib/company/scheduler";

/*
 * Agendador dos agentes da empresa. Chamado a cada ~5 min por:
 *  - VPS: serviço "scheduler" do docker-compose (ou cron/systemd timer);
 *  - Vercel: Cron Jobs (envia Authorization: Bearer $CRON_SECRET).
 */
export const maxDuration = 800;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return null;
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  return token.length > 0 && safeEqual(token, secret);
}

async function handle(request: Request) {
  const ok = authorized(request);
  if (ok === null) {
    return Response.json(
      {
        error: {
          code: "not_configured",
          message:
            "Defina CRON_SECRET (mínimo 16 caracteres) para ligar o agendador.",
        },
      },
      { status: 503 }
    );
  }
  if (!ok) {
    return Response.json(
      { error: { code: "unauthorized", message: "Token inválido" } },
      { status: 401 }
    );
  }
  try {
    const result = await runSchedulerTick();
    return Response.json(result);
  } catch (error) {
    console.error("[company] falha no agendador", error);
    return Response.json(
      { error: { code: "internal_error", message: "Falha no agendador" } },
      { status: 500 }
    );
  }
}

export const GET = handle;
export const POST = handle;
