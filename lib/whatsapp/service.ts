import "server-only";

import { emitBridgeEvent } from "@/lib/bridge/events";
import {
  insertWhatsAppMessage,
  upsertConversation,
} from "@/lib/bridge/queries";
import type { WhatsAppAccount } from "@/lib/db/schema";
import { getProvider, normalizePhone } from "./providers";

const MAX_TEXT_LENGTH = 4096;

/**
 * Envia texto, persiste a mensagem de saída e emite `whatsapp.message.sent`.
 * `source` identifica quem originou o envio (ai, automation, api:<id>, user:<id>).
 */
export async function sendWhatsAppText(input: {
  account: WhatsAppAccount;
  to: string;
  text: string;
  source: string;
}) {
  const { account, source } = input;
  if (!account.active) {
    throw new Error("Conta WhatsApp inativa");
  }
  const to = normalizePhone(input.to);
  if (to.length < 8 || to.length > 15) {
    throw new Error(
      "Número inválido. Use formato internacional, ex.: 5511999999999"
    );
  }
  const text = input.text.trim().slice(0, MAX_TEXT_LENGTH);
  if (!text) {
    throw new Error("Mensagem vazia");
  }

  const result = await getProvider(account).sendText(to, text);
  const conversation = await upsertConversation({
    accountId: account.id,
    contactPhone: to,
  });
  const message = await insertWhatsAppMessage({
    conversationId: conversation.id,
    direction: "out",
    type: "text",
    text,
    providerMessageId: result.providerMessageId,
    status: "sent",
    source,
    raw: result.raw,
  });

  await emitBridgeEvent(account.projectId, "whatsapp.message.sent", {
    accountId: account.id,
    conversationId: conversation.id,
    to,
    text,
    source,
    providerMessageId: result.providerMessageId,
  });

  return {
    conversationId: conversation.id,
    messageId: message?.id ?? null,
    ...result,
  };
}
