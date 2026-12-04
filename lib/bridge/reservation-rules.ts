/**
 * Regras puras das reservas de hotel feitas pelo WhatsApp (sem banco, testáveis).
 * O contrato do evento é o que o Hotel Bridge (boi403/kiosk-bridge, pasta hotel/) espera.
 */
import { randomInt } from "node:crypto";
import { z } from "zod";
import type { HotelReservation } from "@/lib/db/schema";

export const HOTEL_TIMEZONE = process.env.HOTEL_TIMEZONE || "America/Sao_Paulo";
export const MAX_PENDING_PER_CONVERSATION = 3;
export const MAX_NIGHTS = 60;
export const MAX_DAYS_AHEAD = 540;
/** Prazo para o hóspede pagar o PIX depois que a recepção aprova (horas). */
export const PIX_DEADLINE_HOURS = (() => {
  const n = Number(process.env.HOTEL_PIX_PRAZO_HORAS ?? 24);
  return Number.isFinite(n) && n >= 1 && n <= 168 ? n : 24;
})();

/** Sem 0/O/1/I/L para o hóspede não confundir ao digitar no totem. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export function generateReservationCode(length = 6) {
  let out = "RES-";
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

/** "Hoje" no fuso do hotel, em YYYY-MM-DD. */
export function hotelToday(now = new Date(), timeZone = HOTEL_TIMEZONE) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T12:00:00Z`)), "Data inválida")
  .refine(
    (v) => new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v,
    "Data inválida"
  );

/** Dados que a IA coleta na conversa. Telefone NÃO entra: vem da conversa. */
export const reservationRequestSchema = z
  .object({
    nome: z
      .string()
      .trim()
      .min(5, "Nome completo do titular")
      .max(120)
      .refine((v) => v.split(/\s+/).length >= 2, "Nome e sobrenome"),
    checkin: isoDate,
    checkout: isoDate,
    adultos: z.number().int().min(1).max(10),
    criancas: z.number().int().min(0).max(10).default(0),
    email: z.string().trim().email().max(160).optional(),
    tipoQuarto: z.string().trim().max(60).optional(),
    observacoes: z.string().trim().max(500).optional(),
  })
  .strict();

export type ReservationRequest = z.infer<typeof reservationRequestSchema>;

/** Validações que dependem da data de hoje. Retorna mensagem para a IA repassar ao cliente. */
export function checkReservationDates(
  req: Pick<ReservationRequest, "checkin" | "checkout">,
  today = hotelToday()
): string | null {
  if (req.checkin < today) {
    return "A data de entrada já passou.";
  }
  if (req.checkout <= req.checkin) {
    return "A saída precisa ser depois da entrada.";
  }
  if (req.checkout > addDays(req.checkin, MAX_NIGHTS)) {
    return `Para mais de ${MAX_NIGHTS} noites, fale com a recepção.`;
  }
  if (req.checkin > addDays(today, MAX_DAYS_AHEAD)) {
    return "Ainda não abrimos reservas para essa data.";
  }
  return null;
}

/** Payload de `reserva.criada` / `reserva.atualizada` consumido pelo Hotel Bridge. */
export function toBridgeEventData(r: HotelReservation) {
  return {
    codigo: r.code,
    origem: "chatbot" as const,
    nome: r.guestName,
    telefone: r.guestPhone,
    email: r.guestEmail,
    checkin: r.checkIn,
    checkout: r.checkOut,
    adultos: r.adults,
    criancas: r.children,
    tipoQuarto: r.roomType,
    observacoes: r.notes,
    /** Nº da reserva no sistema do hotel (Newhotel); o robô do totem procura por ele. */
    reservaPms: r.pmsReservationNumber,
    /** PIX antecipado conferido pela recepção. O robô lança no Newhotel (cód. 88). */
    pagamento: r.paidAt
      ? {
          forma: "pix" as const,
          valorCentavos: r.amountCents,
          pagoEm: r.paidAt.toISOString(),
          referencia: r.paymentRef,
        }
      : null,
  };
}

/** Valor em reais digitado na recepção ("350", "350,00", "1.250,50") → centavos. */
export const amountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.?\d{3})*(,\d{1,2})?$/, "Valor em reais, ex.: 350,00")
  .transform((v) => {
    const [int, dec = ""] = v.replace(/\./g, "").split(",");
    return Number(int) * 100 + Number(dec.padEnd(2, "0"));
  })
  .pipe(z.number().int().min(100, "Mínimo R$ 1,00").max(10_000_000));

/** Identificador do PIX (E2E ou ID do comprovante) para conferência. */
export const paymentRefSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{4,64}$/, "Use o ID do PIX (letras/números, 4 a 64)");

export function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatDateTimeBR(d: Date, timeZone = HOTEL_TIMEZONE) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

/** Mensagem de cobrança: disponibilidade aprovada, falta o PIX. */
export function paymentRequestMessage(
  r: HotelReservation,
  pix: { key: string; holder?: string | null },
  extra?: string
) {
  const pessoas = r.adults + r.children;
  const lines = [
    "Temos disponibilidade! 🎉",
    `Entrada: ${formatDateBR(r.checkIn)} · Saída: ${formatDateBR(r.checkOut)} · ${pessoas} pessoa(s)`,
    "",
    `Para garantir a reserva, faça o pagamento antecipado por PIX de *${formatBRL(r.amountCents ?? 0)}*.`,
    `Chave PIX: *${pix.key}*`,
  ];
  if (pix.holder) {
    lines.push(`Recebedor: ${pix.holder}`);
  }
  if (r.paymentDueAt) {
    lines.push(`Prazo: até ${formatDateTimeBR(r.paymentDueAt)}`);
  }
  lines.push(
    "",
    "Depois de pagar, envie o comprovante aqui. A recepção confere e manda o código da reserva."
  );
  if (extra?.trim()) {
    lines.push("", extra.trim());
  }
  return lines.join("\n");
}

/** Nº da reserva no sistema do hotel, digitado pela recepção. */
export const pmsNumberSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,20}$/, "Use só números/letras (até 20)");

export function formatDateBR(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export function confirmationMessage(r: HotelReservation, extra?: string) {
  const pessoas = r.adults + r.children;
  const lines = [
    "Reserva confirmada! ✅",
    `Código: *${r.code}*`,
    `Entrada: ${formatDateBR(r.checkIn)} · Saída: ${formatDateBR(r.checkOut)} · ${pessoas} pessoa(s)`,
  ];
  if (r.paidAt && r.amountCents) {
    lines.push(`Pagamento recebido: ${formatBRL(r.amountCents)} (PIX)`);
  }
  lines.push(
    "",
    "Na chegada, faça o check-in no totem da recepção com este código e os 4 últimos dígitos deste telefone. Leve um documento com foto."
  );
  if (extra?.trim()) {
    lines.push("", extra.trim());
  }
  return lines.join("\n");
}

export function declineMessage(r: HotelReservation, reason?: string) {
  return [
    `Não conseguimos confirmar o pedido de reserva para ${formatDateBR(r.checkIn)} a ${formatDateBR(r.checkOut)}.`,
    reason?.trim() ? `Motivo: ${reason.trim()}` : "",
    "Se quiser, podemos ver outras datas por aqui.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function cancelMessage(r: HotelReservation, reason?: string) {
  return [
    `Sua reserva *${r.code}* (${formatDateBR(r.checkIn)} a ${formatDateBR(r.checkOut)}) foi cancelada.`,
    reason?.trim() ? `Motivo: ${reason.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
