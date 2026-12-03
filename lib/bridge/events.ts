import "server-only";

import { isProductionEnvironment } from "@/lib/constants";
import { signWebhookPayload } from "./crypto";
import { insertBridgeEvent, listActiveWebhooks } from "./queries";

export type BridgeEventType =
  | "whatsapp.message.received"
  | "whatsapp.message.sent"
  | "whatsapp.message.status"
  | "whatsapp.handoff"
  | "agent.job.created"
  | "agent.job.finished"
  | `custom.${string}`;

const WEBHOOK_TIMEOUT_MS = 10_000;

const PRIVATE_HOST =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\[?::1\]?$)/i;

/**
 * Proteção básica contra SSRF: em produção só aceita https e hosts públicos,
 * a menos que BRIDGE_ALLOW_PRIVATE_WEBHOOKS=true (ex.: rede interna da VPS).
 */
export function assertSafeOutboundUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("URL inválida");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Apenas http/https são permitidos");
  }
  const allowPrivate =
    !isProductionEnvironment ||
    process.env.BRIDGE_ALLOW_PRIVATE_WEBHOOKS === "true";
  if (!allowPrivate) {
    if (url.protocol !== "https:") {
      throw new Error("Em produção use https");
    }
    if (PRIVATE_HOST.test(url.hostname)) {
      throw new Error("Host privado não permitido");
    }
  }
  return url;
}

function webhookMatches(patterns: string[], type: string) {
  return patterns.some(
    (p) =>
      p === "*" ||
      p === type ||
      (p.endsWith(".*") && type.startsWith(p.slice(0, -1)))
  );
}

export async function deliverWebhook(input: {
  url: string;
  secret: string;
  eventId: string;
  type: string;
  payload: unknown;
}) {
  const body = JSON.stringify({
    id: input.eventId,
    type: input.type,
    createdAt: new Date().toISOString(),
    data: input.payload,
  });
  try {
    assertSafeOutboundUrl(input.url);
    const response = await fetch(input.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "chatbot-bridge/1.0",
        "X-Bridge-Event": input.type,
        "X-Bridge-Event-Id": input.eventId,
        "X-Bridge-Signature": signWebhookPayload(input.secret, body),
      },
      body,
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(
        `[bridge] webhook ${input.url} respondeu ${response.status}`
      );
    }
    return response.ok;
  } catch (error) {
    console.warn(`[bridge] falha ao entregar webhook ${input.url}:`, error);
    return false;
  }
}

/**
 * Registra o evento (auditoria) e entrega para os webhooks inscritos do projeto.
 * Nunca lança erro: falhas de entrega não podem derrubar o fluxo principal.
 */
export async function emitBridgeEvent(
  projectId: string,
  type: BridgeEventType,
  payload: Record<string, unknown>
) {
  try {
    const event = await insertBridgeEvent({ projectId, type, payload });
    const hooks = await listActiveWebhooks(projectId);
    await Promise.allSettled(
      hooks
        .filter((h) => webhookMatches(h.events, type))
        .map((h) =>
          deliverWebhook({
            url: h.url,
            secret: h.secret,
            eventId: event.id,
            type,
            payload,
          })
        )
    );
    return event;
  } catch (error) {
    console.error("[bridge] erro ao emitir evento", type, error);
    return null;
  }
}
