import "server-only";

import { unstable_rethrow } from "next/navigation";
import { createClient } from "redis";
import type { ZodTypeAny, z } from "zod";
import type { BridgeAgent } from "@/lib/db/schema";
import { type ApiKeyScope, findActiveAgent, findActiveApiKey } from "./queries";

export class BridgeHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function jsonError(error: unknown) {
  if (error instanceof BridgeHttpError) {
    return Response.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status }
    );
  }
  console.error("[bridge] erro inesperado", error);
  return Response.json(
    { error: { code: "internal_error", message: "Erro interno" } },
    { status: 500 }
  );
}

/** Envolve o handler com tratamento padronizado de erros. */
export function handler<Args extends unknown[]>(
  fn: (...args: Args) => Promise<Response>
) {
  return async (...args: Args) => {
    try {
      return await fn(...args);
    } catch (error) {
      // Repassa sinais internos do Next (pré-renderização dinâmica, redirect, notFound).
      unstable_rethrow(error);
      return jsonError(error);
    }
  };
}

const MAX_BODY_BYTES = 1_000_000;

export async function parseBody<S extends ZodTypeAny>(
  request: Request,
  schema: S
): Promise<z.infer<S>> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) {
    throw new BridgeHttpError(413, "payload_too_large", "Corpo excede 1MB");
  }
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    throw new BridgeHttpError(400, "invalid_json", "JSON inválido");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new BridgeHttpError(
      400,
      "validation_error",
      parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")
    );
  }
  return parsed.data;
}

function bearer(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token.trim() : null;
}

/* ------------------------------- Rate limit -------------------------------- */
/* Janela fixa de 60s via Redis. Sem REDIS_URL, não limita (dev/local). */

let redis: ReturnType<typeof createClient> | null = null;

function getRedis() {
  if (!redis && process.env.REDIS_URL) {
    redis = createClient({ url: process.env.REDIS_URL });
    redis.on("error", () => undefined);
    redis.connect().catch(() => {
      redis = null;
    });
  }
  return redis;
}

async function rateLimit(key: string, limitPerMinute: number) {
  const client = getRedis();
  if (!client?.isReady) {
    return;
  }
  try {
    const redisKey = `bridge-rl:${key}:${Math.floor(Date.now() / 60_000)}`;
    const [count] = await client
      .multi()
      .incr(redisKey)
      .expire(redisKey, 120)
      .exec();
    if (typeof count === "number" && count > limitPerMinute) {
      throw new BridgeHttpError(
        429,
        "rate_limited",
        "Muitas requisições, tente novamente em instantes"
      );
    }
  } catch (error) {
    if (error instanceof BridgeHttpError) {
      throw error;
    }
  }
}

const API_RATE_LIMIT = Number(process.env.BRIDGE_API_RATE_LIMIT ?? 120);
const AGENT_RATE_LIMIT = Number(process.env.BRIDGE_AGENT_RATE_LIMIT ?? 240);

/* ---------------------------------- Auth ----------------------------------- */

/** scope = null aceita qualquer API key válida (ex.: health check). */
export async function requireApiKey(
  request: Request,
  scope: ApiKeyScope | null
) {
  const token = bearer(request);
  if (!token?.startsWith("brk_")) {
    throw new BridgeHttpError(
      401,
      "unauthorized",
      "API key ausente ou inválida"
    );
  }
  const found = await findActiveApiKey(token);
  if (!found) {
    throw new BridgeHttpError(
      401,
      "unauthorized",
      "API key ausente ou inválida"
    );
  }
  if (scope && !found.key.scopes.includes(scope)) {
    throw new BridgeHttpError(
      403,
      "forbidden",
      `API key sem o escopo "${scope}"`
    );
  }
  await rateLimit(`key:${found.key.id}`, API_RATE_LIMIT);
  return found;
}

export async function requireAgent(request: Request): Promise<BridgeAgent> {
  const token = bearer(request);
  if (!token?.startsWith("bra_")) {
    throw new BridgeHttpError(401, "unauthorized", "Token de agente inválido");
  }
  const agent = await findActiveAgent(token);
  if (!agent) {
    throw new BridgeHttpError(401, "unauthorized", "Token de agente inválido");
  }
  await rateLimit(`agent:${agent.id}`, AGENT_RATE_LIMIT);
  return agent;
}

export function notFound(what: string) {
  return new BridgeHttpError(404, "not_found", `${what} não encontrado`);
}
