import "server-only";

import { tool } from "ai";
import { and, asc, count, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db/queries";
import {
  type HotelReservation,
  type HotelReservationStatus,
  hotelReservation,
  type WhatsAppAccount,
  type WhatsAppConversation,
} from "@/lib/db/schema";
import { sendWhatsAppText } from "@/lib/whatsapp/service";
import { emitBridgeEvent } from "./events";
import { getWhatsAppAccountInProject } from "./queries";
import {
  cancelMessage,
  checkReservationDates,
  confirmationMessage,
  declineMessage,
  generateReservationCode,
  MAX_PENDING_PER_CONVERSATION,
  pmsNumberSchema,
  type ReservationRequest,
  reservationRequestSchema,
  toBridgeEventData,
} from "./reservation-rules";

export class ReservationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/* ------------------------------- Criação (IA) ------------------------------ */

/**
 * Registra um pedido de reserva vindo da conversa. Fica "pendente" até a recepção decidir.
 * O telefone é o da conversa (não confia no que o modelo digitou).
 */
export async function createPendingReservation(input: {
  account: WhatsAppAccount;
  conversation: WhatsAppConversation;
  request: ReservationRequest;
}) {
  const request = reservationRequestSchema.parse(input.request);
  const dateError = checkReservationDates(request);
  if (dateError) {
    throw new ReservationError("invalid_dates", dateError);
  }

  const [{ value: pending }] = await db
    .select({ value: count() })
    .from(hotelReservation)
    .where(
      and(
        eq(hotelReservation.conversationId, input.conversation.id),
        eq(hotelReservation.status, "pendente")
      )
    );
  if (pending >= MAX_PENDING_PER_CONVERSATION) {
    throw new ReservationError(
      "too_many_pending",
      "Já existem pedidos aguardando confirmação da recepção para este número."
    );
  }

  // Colisão de código é improvável (31^6); tenta de novo se o índice único reclamar.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const [row] = await db
        .insert(hotelReservation)
        .values({
          projectId: input.account.projectId,
          accountId: input.account.id,
          conversationId: input.conversation.id,
          code: generateReservationCode(),
          guestName: request.nome,
          guestPhone: input.conversation.contactPhone,
          guestEmail: request.email,
          checkIn: request.checkin,
          checkOut: request.checkout,
          adults: request.adultos,
          children: request.criancas,
          roomType: request.tipoQuarto,
          notes: request.observacoes,
        })
        .returning();
      await emitBridgeEvent(input.account.projectId, "custom.reserva.pedido", {
        id: row.id,
        ...toBridgeEventData(row),
      });
      return row;
    } catch (error) {
      if (!String(error).includes("HotelReservation_code_idx")) {
        throw error;
      }
    }
  }
  throw new ReservationError("code_collision", "Tente novamente.");
}

/* -------------------------------- Consultas -------------------------------- */

export function listReservations(
  projectId: string,
  statuses: HotelReservationStatus[] = ["pendente", "confirmada"],
  limit = 100,
  /** Só alteradas a partir desta data (sincronização incremental, ordem por updatedAt). */
  since?: Date
) {
  const filters = [
    eq(hotelReservation.projectId, projectId),
    inArray(hotelReservation.status, statuses),
  ];
  if (since) {
    filters.push(gte(hotelReservation.updatedAt, since));
  }
  return db
    .select()
    .from(hotelReservation)
    .where(and(...filters))
    .orderBy(
      ...(since
        ? [asc(hotelReservation.updatedAt), asc(hotelReservation.id)]
        : [asc(hotelReservation.checkIn), desc(hotelReservation.createdAt)])
    )
    .limit(limit);
}

export async function getReservationByCode(projectId: string, code: string) {
  const [row] = await db
    .select()
    .from(hotelReservation)
    .where(
      and(
        eq(hotelReservation.projectId, projectId),
        eq(hotelReservation.code, code.trim().toUpperCase())
      )
    );
  return row ?? null;
}

/* ------------------------------ Decisão humana ----------------------------- */

const TRANSITIONS = {
  confirm: { from: ["pendente"], to: "confirmada" },
  decline: { from: ["pendente"], to: "recusada" },
  cancel: { from: ["pendente", "confirmada"], to: "cancelada" },
} as const satisfies Record<
  string,
  { from: HotelReservationStatus[]; to: HotelReservationStatus }
>;

export type ReservationDecision = keyof typeof TRANSITIONS;

/**
 * Confirma, recusa ou cancela. A troca de status é atômica (WHERE status IN ...),
 * então dois cliques simultâneos não emitem o evento duas vezes.
 * Confirmar emite `custom.reserva.criada` (Hotel Bridge) e envia o código ao hóspede.
 */
export async function decideReservation(input: {
  projectId: string;
  code: string;
  decision: ReservationDecision;
  actor: string;
  message?: string;
  notifyGuest?: boolean;
  /** Nº da reserva no sistema do hotel (só vale ao confirmar). */
  pmsNumber?: string;
}) {
  const rule = TRANSITIONS[input.decision];
  const pms =
    input.decision === "confirm" && input.pmsNumber
      ? pmsNumberSchema.parse(input.pmsNumber)
      : undefined;
  const [row] = await db
    .update(hotelReservation)
    .set({
      status: rule.to,
      decidedBy: input.actor,
      decidedAt: new Date(),
      updatedAt: new Date(),
      ...(pms ? { pmsReservationNumber: pms } : {}),
    })
    .where(
      and(
        eq(hotelReservation.projectId, input.projectId),
        eq(hotelReservation.code, input.code.trim().toUpperCase()),
        inArray(hotelReservation.status, [...rule.from])
      )
    )
    .returning();

  if (!row) {
    const current = await getReservationByCode(input.projectId, input.code);
    if (!current) {
      throw new ReservationError("not_found", "Reserva não encontrada");
    }
    throw new ReservationError(
      "invalid_state",
      `Reserva está "${current.status}" e não pode ser ${rule.to}.`
    );
  }

  return await afterDecision(row, input);
}

async function afterDecision(
  row: HotelReservation,
  input: {
    decision: ReservationDecision;
    message?: string;
    notifyGuest?: boolean;
  }
) {
  if (input.decision === "confirm") {
    await emitBridgeEvent(
      row.projectId,
      "custom.reserva.criada",
      toBridgeEventData(row)
    );
  } else if (input.decision === "cancel") {
    // O Hotel Bridge ignora cancelamento de reserva que ele não conhece: é seguro sempre emitir.
    await emitBridgeEvent(row.projectId, "custom.reserva.cancelada", {
      codigo: row.code,
      origem: "chatbot",
    });
  }

  let notified = false;
  let notifyError: string | null = null;
  if (input.notifyGuest !== false && row.accountId) {
    const account = await getWhatsAppAccountInProject(
      row.accountId,
      row.projectId
    );
    if (account) {
      const text =
        input.decision === "confirm"
          ? confirmationMessage(row, input.message)
          : input.decision === "decline"
            ? declineMessage(row, input.message)
            : cancelMessage(row, input.message);
      try {
        await sendWhatsAppText({
          account,
          to: row.guestPhone,
          text,
          source: "reservations",
        });
        notified = true;
      } catch (error) {
        // A decisão já valeu; falha de envio não desfaz (a recepção pode reenviar).
        notifyError = error instanceof Error ? error.message : String(error);
        console.error("[reservas] falha ao avisar hóspede", row.code, error);
      }
    }
  }
  return { reservation: row, notified, notifyError };
}

/**
 * Grava/corrige o nº da reserva no sistema do hotel. Se a reserva já estiver confirmada, emite
 * custom.reserva.atualizada para o Hotel Bridge (a sincronização também pega pelo updatedAt).
 */
export async function setPmsReservationNumber(input: {
  projectId: string;
  code: string;
  pmsNumber: string;
}) {
  const pms = pmsNumberSchema.parse(input.pmsNumber);
  const [row] = await db
    .update(hotelReservation)
    .set({ pmsReservationNumber: pms, updatedAt: new Date() })
    .where(
      and(
        eq(hotelReservation.projectId, input.projectId),
        eq(hotelReservation.code, input.code.trim().toUpperCase()),
        inArray(hotelReservation.status, ["pendente", "confirmada"])
      )
    )
    .returning();
  if (!row) {
    const current = await getReservationByCode(input.projectId, input.code);
    if (!current) {
      throw new ReservationError("not_found", "Reserva não encontrada");
    }
    throw new ReservationError(
      "invalid_state",
      `Reserva está "${current.status}"; o número não pode mais ser alterado.`
    );
  }
  if (row.status === "confirmada") {
    await emitBridgeEvent(
      row.projectId,
      "custom.reserva.atualizada",
      toBridgeEventData(row)
    );
  }
  return row;
}

/* ---------------------------- Ferramentas da IA ---------------------------- */

export function listReservationsForPhone(projectId: string, phone: string) {
  return db
    .select()
    .from(hotelReservation)
    .where(
      and(
        eq(hotelReservation.projectId, projectId),
        eq(hotelReservation.guestPhone, phone)
      )
    )
    .orderBy(desc(hotelReservation.createdAt))
    .limit(5);
}

export function reservationSystemPrompt(today: string) {
  return `
RESERVAS DE HOSPEDAGEM (hoje é ${today}):
- Você pode registrar PEDIDOS de reserva com a ferramenta registrarPedidoReserva.
- Antes de registrar, colete: nome completo do titular, data de entrada, data de saída, número de adultos e de crianças. Tipo de quarto, e-mail e observações são opcionais.
- Converta datas para AAAA-MM-DD considerando a data de hoje. Se faltar algo ou estiver ambíguo, pergunte.
- Repita o resumo e peça confirmação do cliente ANTES de chamar a ferramenta.
- O pedido NÃO é a reserva confirmada: diga que a recepção vai confirmar a disponibilidade e enviar o código da reserva por aqui. Nunca invente código, preço ou disponibilidade.
- Para "qual é meu código / minha reserva", use consultarMinhasReservas.`;
}

/** Ferramentas entregues ao modelo só quando a conta tem reservas habilitadas. */
export function reservationTools(input: {
  account: WhatsAppAccount;
  conversation: WhatsAppConversation;
}) {
  return {
    registrarPedidoReserva: tool({
      description:
        "Registra um pedido de reserva de hospedagem para este cliente (fica pendente até a recepção confirmar). Só chame depois que o cliente confirmar o resumo.",
      inputSchema: reservationRequestSchema,
      execute: async (request) => {
        try {
          const row = await createPendingReservation({ ...input, request });
          return {
            ok: true,
            status: "pendente",
            mensagem:
              "Pedido registrado. A recepção vai confirmar a disponibilidade e enviar o código da reserva nesta conversa.",
            entrada: row.checkIn,
            saida: row.checkOut,
          };
        } catch (error) {
          if (error instanceof ReservationError) {
            return { ok: false, erro: error.message };
          }
          if (error instanceof z.ZodError) {
            return {
              ok: false,
              erro: error.issues
                .map((i) => `${i.path.join(".")}: ${i.message}`)
                .join("; "),
            };
          }
          console.error("[reservas] erro ao registrar pedido", error);
          return {
            ok: false,
            erro: "Falha interna; diga que a equipe vai retornar.",
          };
        }
      },
    }),
    consultarMinhasReservas: tool({
      description:
        "Lista as reservas deste cliente (pelo telefone da conversa), com código e situação.",
      inputSchema: z.object({}),
      execute: async () => {
        const rows = await listReservationsForPhone(
          input.account.projectId,
          input.conversation.contactPhone
        );
        return rows.map((r) => ({
          // Código só é mostrado depois de confirmado pela recepção.
          codigo: r.status === "confirmada" ? r.code : null,
          situacao: r.status,
          entrada: r.checkIn,
          saida: r.checkOut,
          pessoas: r.adults + r.children,
        }));
      },
    }),
  };
}
