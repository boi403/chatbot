import "server-only";

import { replyWithAi, runAutomations } from "@/lib/bridge/automation";
import { emitBridgeEvent } from "@/lib/bridge/events";
import {
  insertWhatsAppMessage,
  updateWhatsAppMessageStatus,
  upsertConversation,
} from "@/lib/bridge/queries";
import type { WhatsAppAccount } from "@/lib/db/schema";
import type { InboundEvent } from "./providers";

/**
 * Processa eventos recebidos do provedor:
 * 1. persiste (idempotente pelo providerMessageId — a Meta reenvia webhooks);
 * 2. emite evento para projetos inscritos;
 * 3. executa automações;
 * 4. se nada respondeu e a conta tem IA ligada, responde com IA.
 */
export async function processInboundEvents(
  account: WhatsAppAccount,
  events: InboundEvent[]
) {
  for (const event of events) {
    try {
      if (event.kind === "status") {
        await updateWhatsAppMessageStatus(
          event.providerMessageId,
          event.status
        );
        await emitBridgeEvent(account.projectId, "whatsapp.message.status", {
          accountId: account.id,
          providerMessageId: event.providerMessageId,
          status: event.status,
        });
        continue;
      }

      const conversation = await upsertConversation({
        accountId: account.id,
        contactPhone: event.from,
        contactName: event.contactName,
      });

      const saved = await insertWhatsAppMessage({
        conversationId: conversation.id,
        direction: "in",
        type: event.type,
        text: event.text,
        providerMessageId: event.providerMessageId,
        status: "received",
        source: "contact",
        raw: event.raw,
      });

      if (!saved) {
        continue; // duplicado
      }

      await emitBridgeEvent(account.projectId, "whatsapp.message.received", {
        accountId: account.id,
        conversationId: conversation.id,
        messageId: saved.id,
        from: event.from,
        contactName: event.contactName,
        type: event.type,
        text: event.text,
      });

      const { replied } = await runAutomations({
        projectId: account.projectId,
        trigger: "whatsapp.message.received",
        text: event.text,
        from: event.from,
        contactName: event.contactName,
        account,
        conversation,
      });

      if (
        !replied &&
        account.aiAutoReply &&
        conversation.aiEnabled &&
        event.text
      ) {
        await replyWithAi({ account, conversation });
      }
    } catch (error) {
      console.error("[whatsapp] erro ao processar evento", error);
    }
  }
}
