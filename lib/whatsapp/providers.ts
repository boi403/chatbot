import "server-only";

import { decryptJson, hmacSha256Hex, safeEqual } from "@/lib/bridge/crypto";
import type { WhatsAppAccount } from "@/lib/db/schema";

export type InboundMessage = {
  kind: "message";
  providerMessageId: string;
  from: string;
  contactName?: string | null;
  type: string;
  text: string | null;
  timestamp: Date;
  raw: unknown;
};

export type InboundStatus = {
  kind: "status";
  providerMessageId: string;
  status: string;
};

export type InboundEvent = InboundMessage | InboundStatus;

export type SendResult = { providerMessageId: string | null; raw: unknown };

export type WhatsAppProvider = {
  sendText(to: string, text: string): Promise<SendResult>;
  parseWebhook(body: unknown): InboundEvent[];
  verifyWebhook(request: Request, rawBody: string): boolean;
};

export function normalizePhone(value: string) {
  return value.replace(/@.*$/, "").replace(/\D/g, "");
}

const SEND_TIMEOUT_MS = 15_000;

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown
) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  const text = await response.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // resposta não-JSON
  }
  if (!response.ok) {
    throw new Error(
      `WhatsApp provider HTTP ${response.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`.slice(
        0,
        500
      )
    );
  }
  return data;
}

/* ------------------------ WhatsApp Cloud API (Meta) ------------------------ */
/* config: { phoneNumberId, graphVersion? }  secrets: { accessToken, appSecret } */

type CloudSecrets = { accessToken: string; appSecret: string };

function cloudProvider(account: WhatsAppAccount): WhatsAppProvider {
  const secrets = decryptJson<CloudSecrets>(account.encryptedSecrets);
  const version =
    account.config.graphVersion ||
    process.env.WHATSAPP_GRAPH_VERSION ||
    "v23.0";

  return {
    async sendText(to, text) {
      const data = (await postJson(
        `https://graph.facebook.com/${version}/${account.config.phoneNumberId}/messages`,
        { Authorization: `Bearer ${secrets.accessToken}` },
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: normalizePhone(to),
          type: "text",
          text: { preview_url: false, body: text },
        }
      )) as { messages?: { id: string }[] };
      return { providerMessageId: data.messages?.[0]?.id ?? null, raw: data };
    },

    verifyWebhook(request, rawBody) {
      const header = request.headers.get("x-hub-signature-256") ?? "";
      if (!header.startsWith("sha256=") || !secrets.appSecret) {
        return false;
      }
      const expected = `sha256=${hmacSha256Hex(secrets.appSecret, rawBody)}`;
      return safeEqual(header, expected);
    },

    parseWebhook(body) {
      const events: InboundEvent[] = [];
      const entries = (body as { entry?: any[] })?.entry ?? [];
      for (const entry of entries) {
        for (const change of entry?.changes ?? []) {
          const value = change?.value ?? {};
          const contacts: any[] = value.contacts ?? [];
          for (const msg of value.messages ?? []) {
            const contact = contacts.find((c) => c.wa_id === msg.from);
            events.push({
              kind: "message",
              providerMessageId: msg.id,
              from: normalizePhone(msg.from),
              contactName: contact?.profile?.name ?? null,
              type: msg.type,
              text:
                msg.text?.body ??
                msg.button?.text ??
                msg.interactive?.button_reply?.title ??
                msg.interactive?.list_reply?.title ??
                msg.image?.caption ??
                null,
              timestamp: new Date(Number(msg.timestamp) * 1000),
              raw: msg,
            });
          }
          for (const st of value.statuses ?? []) {
            events.push({
              kind: "status",
              providerMessageId: st.id,
              status: st.status,
            });
          }
        }
      }
      return events;
    },
  };
}

/* ------------------------------ Evolution API ------------------------------ */
/* config: { baseUrl, instance }  secrets: { apiKey }
 * Webhook autenticado por ?token=<verifyToken> na URL configurada na Evolution. */

type EvolutionSecrets = { apiKey: string };

function evolutionText(message: any): string | null {
  return (
    message?.conversation ??
    message?.extendedTextMessage?.text ??
    message?.imageMessage?.caption ??
    message?.videoMessage?.caption ??
    message?.buttonsResponseMessage?.selectedDisplayText ??
    message?.listResponseMessage?.title ??
    null
  );
}

function evolutionProvider(account: WhatsAppAccount): WhatsAppProvider {
  const secrets = decryptJson<EvolutionSecrets>(account.encryptedSecrets);
  const baseUrl = account.config.baseUrl.replace(/\/+$/, "");

  return {
    async sendText(to, text) {
      const data = (await postJson(
        `${baseUrl}/message/sendText/${encodeURIComponent(account.config.instance)}`,
        { apikey: secrets.apiKey },
        { number: normalizePhone(to), text }
      )) as { key?: { id?: string } };
      return { providerMessageId: data.key?.id ?? null, raw: data };
    },

    verifyWebhook(request) {
      const token = new URL(request.url).searchParams.get("token") ?? "";
      return safeEqual(token, account.verifyToken);
    },

    parseWebhook(body) {
      const payload = body as { event?: string; data?: any };
      const event = (payload.event ?? "").toLowerCase().replace(/_/g, ".");
      const items: any[] = Array.isArray(payload.data)
        ? payload.data
        : payload.data
          ? [payload.data]
          : [];
      const events: InboundEvent[] = [];

      if (event === "messages.upsert") {
        for (const item of items) {
          const remoteJid: string = item?.key?.remoteJid ?? "";
          // Ignora grupos, status/broadcast e mensagens enviadas pela própria conta.
          if (
            item?.key?.fromMe ||
            remoteJid.endsWith("@g.us") ||
            remoteJid.endsWith("@broadcast") ||
            !item?.key?.id
          ) {
            continue;
          }
          events.push({
            kind: "message",
            providerMessageId: item.key.id,
            from: normalizePhone(remoteJid),
            contactName: item.pushName ?? null,
            type: item.messageType ?? "text",
            text: evolutionText(item.message),
            timestamp: item.messageTimestamp
              ? new Date(Number(item.messageTimestamp) * 1000)
              : new Date(),
            raw: item,
          });
        }
      } else if (event === "messages.update") {
        for (const item of items) {
          const id = item?.keyId ?? item?.key?.id;
          if (id && item?.status) {
            events.push({
              kind: "status",
              providerMessageId: id,
              status: String(item.status).toLowerCase(),
            });
          }
        }
      }
      return events;
    },
  };
}

export function getProvider(account: WhatsAppAccount): WhatsAppProvider {
  switch (account.provider) {
    case "cloud":
      return cloudProvider(account);
    case "evolution":
      return evolutionProvider(account);
    default:
      throw new Error(`Provider WhatsApp desconhecido: ${account.provider}`);
  }
}
