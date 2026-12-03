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
  };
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
    "",
    "Na chegada, faça o check-in no totem da recepção com este código e os 4 últimos dígitos deste telefone. Leve um documento com foto.",
  ];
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
