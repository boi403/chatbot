import "server-only";

import type {
  Automation,
  AutomationAction,
  AutomationConditions,
  AutomationTrigger,
  WhatsAppAccount,
  WhatsAppConversation,
} from "@/lib/db/schema";
import { sendWhatsAppText } from "@/lib/whatsapp/service";
import { generateWhatsAppReply } from "./ai";
import {
  assertSafeOutboundUrl,
  deliverWebhook,
  emitBridgeEvent,
} from "./events";
import { createValidatedJob, JOB_TYPES } from "./jobs";
import {
  getAgentInProject,
  getWhatsAppAccountInProject,
  listEnabledAutomations,
  listRecentMessages,
  setConversationAi,
} from "./queries";
import { hotelToday } from "./reservation-rules";
import { reservationSystemPrompt, reservationTools } from "./reservations";

export type AutomationContext = {
  projectId: string;
  trigger: AutomationTrigger;
  text?: string | null;
  from?: string;
  contactName?: string | null;
  eventName?: string;
  data?: Record<string, unknown>;
  account?: WhatsAppAccount;
  conversation?: WhatsAppConversation;
};

const MAX_REGEX_LENGTH = 200;

export function matchesConditions(
  c: AutomationConditions,
  ctx: AutomationContext
) {
  const text = (ctx.text ?? "").toLowerCase();

  if (c.accountId && c.accountId !== ctx.account?.id) {
    return false;
  }
  if (c.eventName && c.eventName !== ctx.eventName) {
    return false;
  }
  if (c.fromPhones?.length && !c.fromPhones.includes(ctx.from ?? "")) {
    return false;
  }
  if (
    c.containsAll?.length &&
    !c.containsAll.every((w) => text.includes(w.toLowerCase()))
  ) {
    return false;
  }
  if (
    c.containsAny?.length &&
    !c.containsAny.some((w) => text.includes(w.toLowerCase()))
  ) {
    return false;
  }
  if (c.regex) {
    if (c.regex.length > MAX_REGEX_LENGTH) {
      return false;
    }
    try {
      if (!new RegExp(c.regex, "i").test(ctx.text ?? "")) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/** Substitui {{text}}, {{from}}, {{contactName}}, {{data.campo}}. */
export function renderTemplate(template: string, ctx: AutomationContext) {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    if (key.startsWith("data.")) {
      const value = ctx.data?.[key.slice(5)];
      return value === undefined ? "" : String(value);
    }
    const value = (ctx as Record<string, unknown>)[key];
    return value === undefined || value === null ? "" : String(value);
  });
}

async function runAction(
  action: AutomationAction,
  ctx: AutomationContext,
  automation: Automation
) {
  const source = `automation:${automation.id}`;

  switch (action.type) {
    case "whatsapp.reply": {
      if (!ctx.account || !ctx.from) {
        return { replied: false };
      }
      await sendWhatsAppText({
        account: ctx.account,
        to: ctx.from,
        text: renderTemplate(action.text, ctx),
        source,
      });
      return { replied: true };
    }
    case "whatsapp.send": {
      const account = await getWhatsAppAccountInProject(
        action.accountId,
        ctx.projectId
      );
      if (!account) {
        throw new Error("Conta WhatsApp não encontrada no projeto");
      }
      await sendWhatsAppText({
        account,
        to: renderTemplate(action.to, ctx),
        text: renderTemplate(action.text, ctx),
        source,
      });
      return { replied: false };
    }
    case "ai.reply": {
      if (!ctx.account || !ctx.conversation || !ctx.from) {
        return { replied: false };
      }
      const replied = await replyWithAi({
        account: ctx.account,
        conversation: ctx.conversation,
        systemPrompt: action.systemPrompt,
      });
      return { replied };
    }
    case "webhook.post": {
      assertSafeOutboundUrl(action.url);
      await deliverWebhook({
        url: action.url,
        secret: automation.id,
        eventId: crypto.randomUUID(),
        type: `automation.${automation.name}`,
        payload: {
          trigger: ctx.trigger,
          text: ctx.text,
          from: ctx.from,
          data: ctx.data,
        },
      });
      return { replied: false };
    }
    case "agent.job": {
      const agent = await getAgentInProject(action.agentId, ctx.projectId);
      if (!agent) {
        throw new Error("Agente não encontrado no projeto");
      }
      if (!(JOB_TYPES as readonly string[]).includes(action.jobType)) {
        throw new Error(`Tipo de job inválido: ${action.jobType}`);
      }
      // Valores do contato são escapados como JSON para não quebrar o payload.
      const payload = JSON.parse(
        JSON.stringify(action.payload).replace(
          /\{\{\s*([\w.]+)\s*\}\}/g,
          (match) => JSON.stringify(renderTemplate(match, ctx)).slice(1, -1)
        )
      );
      await createValidatedJob({
        agent,
        type: action.jobType as (typeof JOB_TYPES)[number],
        payload,
        requestedBy: source,
      });
      return { replied: false };
    }
    case "conversation.handoff": {
      if (ctx.conversation) {
        await setConversationAi(ctx.conversation.id, false);
        await emitBridgeEvent(ctx.projectId, "whatsapp.handoff", {
          accountId: ctx.account?.id,
          conversationId: ctx.conversation.id,
          from: ctx.from,
          reason: `automation:${automation.name}`,
        });
      }
      return { replied: true };
    }
    default:
      return { replied: false };
  }
}

/** Avalia automações por prioridade. Retorna se alguma ação já respondeu o contato. */
export async function runAutomations(ctx: AutomationContext) {
  const automations = await listEnabledAutomations(ctx.projectId, ctx.trigger);
  let replied = false;
  const matched: string[] = [];

  for (const automation of automations) {
    if (!matchesConditions(automation.conditions, ctx)) {
      continue;
    }
    matched.push(automation.id);
    for (const action of automation.actions) {
      try {
        const result = await runAction(action, ctx, automation);
        replied = replied || result.replied;
      } catch (error) {
        console.error(
          `[automation] ${automation.name} / ${action.type} falhou:`,
          error
        );
      }
    }
    if (automation.stopOnMatch) {
      break;
    }
  }
  return { replied, matched };
}

export async function replyWithAi(input: {
  account: WhatsAppAccount;
  conversation: WhatsAppConversation;
  systemPrompt?: string | null;
}) {
  const { account, conversation } = input;
  if (!conversation.aiEnabled) {
    return false;
  }
  const history = await listRecentMessages(conversation.id, 20);
  const reply = await generateWhatsAppReply({
    systemPrompt: input.systemPrompt ?? account.aiSystemPrompt,
    history,
    ...(account.reservationsEnabled
      ? {
          tools: reservationTools({ account, conversation }),
          extraSystem: reservationSystemPrompt(hotelToday()),
        }
      : {}),
  });
  if (!reply?.text) {
    return false;
  }
  await sendWhatsAppText({
    account,
    to: conversation.contactPhone,
    text: reply.text,
    source: "ai",
  });
  if (reply.handoff) {
    await setConversationAi(conversation.id, false);
    await emitBridgeEvent(account.projectId, "whatsapp.handoff", {
      accountId: account.id,
      conversationId: conversation.id,
      from: conversation.contactPhone,
      reason: "ai",
    });
  }
  return true;
}
