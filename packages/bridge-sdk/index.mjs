/**
 * Bridge SDK — cliente mínimo (sem dependências) para outros projetos
 * Node 18+ / Deno / Bun / navegador-servidor (NUNCA use a API key no frontend).
 *
 *   import { BridgeClient, verifyBridgeSignature } from "./bridge-sdk/index.mjs";
 *   const bridge = new BridgeClient({ baseUrl: process.env.BRIDGE_URL, apiKey: process.env.BRIDGE_API_KEY });
 *   await bridge.sendWhatsApp({ accountId, to: "5511999999999", text: "Olá!" });
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export class BridgeError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class BridgeClient {
  /** @param {{ baseUrl: string, apiKey: string, timeoutMs?: number }} options */
  constructor({ baseUrl, apiKey, timeoutMs = 60_000 }) {
    if (!baseUrl || !apiKey?.startsWith("brk_")) {
      throw new Error("BridgeClient: informe baseUrl e apiKey (brk_...)");
    }
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, body) {
    const response = await fetch(`${this.baseUrl}/api/bridge/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new BridgeError(
        response.status,
        data?.error?.code ?? "http_error",
        data?.error?.message ?? `HTTP ${response.status}`
      );
    }
    return data;
  }

  health() {
    return this.request("GET", "/health");
  }

  /** IA: mode "text" retorna { text }, mode "code" retorna { language, files[], instructions } */
  generate({ prompt, mode = "text", language, system, context }) {
    return this.request("POST", "/ai/generate", {
      prompt,
      mode,
      language,
      system,
      context,
    });
  }

  listWhatsAppAccounts() {
    return this.request("GET", "/whatsapp/accounts");
  }

  sendWhatsApp({ accountId, to, text }) {
    return this.request("POST", "/whatsapp/send", { accountId, to, text });
  }

  listConversations({ accountId, limit = 50 }) {
    return this.request(
      "GET",
      `/whatsapp/conversations?accountId=${encodeURIComponent(accountId)}&limit=${limit}`
    );
  }

  getConversation({ accountId, phone, limit = 50 }) {
    return this.request(
      "GET",
      `/whatsapp/conversations/${encodeURIComponent(phone)}?accountId=${encodeURIComponent(accountId)}&limit=${limit}`
    );
  }

  /** aiEnabled=false: humano assume a conversa (IA para de responder). */
  setConversationAi({ accountId, phone, aiEnabled }) {
    return this.request(
      "PATCH",
      `/whatsapp/conversations/${encodeURIComponent(phone)}?accountId=${encodeURIComponent(accountId)}`,
      { aiEnabled }
    );
  }

  listAgents() {
    return this.request("GET", "/agents");
  }

  createJob({ agentId, type, payload = {} }) {
    return this.request("POST", `/agents/${agentId}/jobs`, { type, payload });
  }

  getJob(jobId) {
    return this.request("GET", `/jobs/${jobId}`);
  }

  /** Cria o job e espera o resultado (polling). */
  async runJob({
    agentId,
    type,
    payload = {},
    timeoutMs = 120_000,
    intervalMs = 1500,
  }) {
    const { job } = await this.createJob({ agentId, type, payload });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const { job: current } = await this.getJob(job.id);
      if (!["pending", "running"].includes(current.status)) {
        return current;
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new BridgeError(
      408,
      "job_timeout",
      `Job ${job.id} não terminou em ${timeoutMs}ms`
    );
  }

  /** Publica evento (dispara automações "bridge.event" e webhooks custom.<name>). */
  emitEvent({ name, data = {}, text }) {
    return this.request("POST", "/events", { name, data, text });
  }
}

/**
 * Valida a assinatura dos webhooks enviados pelo Bridge.
 * header X-Bridge-Signature: "t=<unix>,v1=<hmac_sha256_hex(secret, `${t}.${rawBody}`)>"
 * @param {{ rawBody: string, signatureHeader: string, secret: string, toleranceSeconds?: number }} input
 */
export function verifyBridgeSignature({
  rawBody,
  signatureHeader,
  secret,
  toleranceSeconds = 300,
}) {
  const parts = Object.fromEntries(
    String(signatureHeader ?? "")
      .split(",")
      .map((p) => p.split("=").map((s) => s.trim()))
  );
  const timestamp = Number(parts.t);
  if (!timestamp || !parts.v1) {
    return false;
  }
  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) {
    return false;
  }
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(parts.v1));
  return a.length === b.length && timingSafeEqual(a, b);
}
