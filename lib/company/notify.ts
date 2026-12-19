import "server-only";

import { getWhatsAppAccountInProject } from "@/lib/bridge/queries";
import type { CompanySettings } from "@/lib/db/schema";
import { sendWhatsAppText } from "@/lib/whatsapp/service";

const EMAIL_TIMEOUT_MS = 15_000;

export function publicBaseUrl() {
  return (process.env.BRIDGE_PUBLIC_URL || "").replace(/\/+$/, "");
}

export function companyPanelUrl(projectId: string, extra = "") {
  const base = publicBaseUrl();
  const path = `/bridge/empresa?project=${projectId}${extra}`;
  return base ? `${base}${path}` : path;
}

/**
 * Envia uma mensagem para o WhatsApp do dono (configurado na empresa).
 * Retorna "sent", "not_configured" ou "erro: ...". Nunca lança.
 */
export async function notifyOwnerWhatsApp(
  settings: Pick<
    CompanySettings,
    "projectId" | "reportWhatsappAccountId" | "reportWhatsappTo"
  > | null,
  text: string
): Promise<string> {
  if (!settings?.reportWhatsappAccountId || !settings.reportWhatsappTo) {
    return "not_configured";
  }
  try {
    const account = await getWhatsAppAccountInProject(
      settings.reportWhatsappAccountId,
      settings.projectId
    );
    if (!account) {
      return "erro: conta WhatsApp não encontrada";
    }
    await sendWhatsAppText({
      account,
      to: settings.reportWhatsappTo,
      text,
      source: "company",
    });
    return "sent";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[company] falha ao avisar o dono no WhatsApp", message);
    return `erro: ${message.slice(0, 200)}`;
  }
}

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.REPORT_EMAIL_FROM);
}

/** E-mail via API HTTP do Resend (sem dependência extra). Nunca lança. */
export async function sendEmail(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<string> {
  if (!emailConfigured()) {
    return "not_configured";
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.REPORT_EMAIL_FROM,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      return `erro: HTTP ${response.status} ${body.slice(0, 200)}`;
    }
    return "sent";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[company] falha ao enviar e-mail", message);
    return `erro: ${message.slice(0, 200)}`;
  }
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Markdown mínimo (títulos, listas, negrito) → HTML seguro para e-mail. */
export function markdownToEmailHtml(markdown: string) {
  const lines = escapeHtml(markdown).split("\n");
  const out: string[] = [];
  let inList = false;
  const inline = (s: string) =>
    s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*] (.*)$/.exec(line);
    if (bullet) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length + 1;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (line.trim()) {
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  if (inList) {
    out.push("</ul>");
  }
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;line-height:1.5;color:#111;max-width:720px">${out.join("\n")}</div>`;
}
