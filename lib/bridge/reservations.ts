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
  formatBRL,
  generateReservationCode,
  MAX_PENDING_PER_CONVERSATION,
  PIX_DEADLINE_HOURS,
  paymentRefSchema,
  paymentRequestMessage,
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
  statuses: HotelReservationStatus[] = [
    "pendente",
    "aguardando_pagamento",
    "confirmada",
  ],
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
  /** Disponibilidade ok: define o valor e cobra o PIX antecipado do hóspede. */
  approve: { from: ["pendente"], to: "aguardando_pagamento" },
  /** PIX conferido no banco: confirma, manda o código e avisa o Hotel Bridge. */
  confirm: { from: ["aguardando_pagamento"], to: "confirmada" },
  decline: { from: ["pendente"], to: "recusada" },
  cancel: {
    from: ["pendente", "aguardando_pagamento", "confirmada"],
    to: "cancelada",
  },
} as const satisfies Record<
  string,
  { from: HotelReservationStatus[]; to: HotelReservationStatus }
>;

export type ReservationDecision = keyof typeof TRANSITIONS;

/**
 * Regra do hotel: toda reserva do WhatsApp é paga antes por PIX.
 *   pendente --approve(valor)--> aguardando_pagamento --confirm(ID do PIX)--> confirmada
 * A troca de status é atômica (WHERE status IN ...), então dois cliques simultâneos não
 * emitem o evento duas vezes. Só `confirm` emite custom.reserva.criada (Hotel Bridge):
 * o totem nunca recebe reserva sem pagamento.
 */
export async function decideReservation(input: {
  projectId: string;
  code: string;
  decision: ReservationDecision;
  actor: string;
  message?: string;
  notifyGuest?: boolean;
  /** Nº da reserva no sistema do hotel (vale ao aprovar ou confirmar). */
  pmsNumber?: string;
  /** Valor do PIX antecipado, em centavos (obrigatório ao aprovar). */
  amountCents?: number;
  /** ID do PIX recebido (obrigatório ao confirmar). */
  paymentRef?: string;
}) {
  const rule = TRANSITIONS[input.decision];
  const pms =
    (input.decision === "confirm" || input.decision === "approve") &&
    input.pmsNumber
      ? pmsNumberSchema.parse(input.pmsNumber)
      : undefined;
  const now = new Date();
  const extra: Partial<HotelReservation> = pms
    ? { pmsReservationNumber: pms }
    : {};

  if (input.decision === "approve") {
    if (
      !Number.isInteger(input.amountCents) ||
      (input.amountCents ?? 0) < 100
    ) {
      throw new ReservationError(
        "amount_required",
        "Informe o valor do PIX antecipado."
      );
    }
    const current = await getReservationByCode(input.projectId, input.code);
    const account =
      current?.accountId &&
      (await getWhatsAppAccountInProject(current.accountId, input.projectId));
    if (current && !account?.pixKey) {
      throw new ReservationError(
        "pix_not_configured",
        "Cadastre a chave PIX na conta do WhatsApp antes de aprovar."
      );
    }
    extra.amountCents = input.amountCents;
    extra.paymentDueAt = new Date(
      now.getTime() + PIX_DEADLINE_HOURS * 3_600_000
    );
  } else if (input.decision === "confirm") {
    if (!input.paymentRef) {
      throw new ReservationError(
        "payment_required",
        "Informe o ID do PIX recebido para confirmar."
      );
    }
    extra.paymentRef = paymentRefSchema.parse(input.paymentRef);
    extra.paidAt = now;
  }

  const [row] = await db
    .update(hotelReservation)
    .set({
      ...extra,
      status: rule.to,
      decidedBy: input.actor,
      decidedAt: now,
      updatedAt: now,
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
  // A cobrança do PIX sempre vai ao hóspede: sem ela a reserva não anda.
  const notify = input.decision === "approve" || input.notifyGuest !== false;
  if (notify && row.accountId) {
    const account = await getWhatsAppAccountInProject(
      row.accountId,
      row.projectId
    );
    if (account) {
      let text: string;
      if (input.decision === "approve") {
        text = paymentRequestMessage(
          row,
          { key: account.pixKey ?? "", holder: account.pixHolder },
          input.message
        );
      } else if (input.decision === "confirm") {
        text = confirmationMessage(row, input.message);
      } else if (input.decision === "decline") {
        text = declineMessage(row, input.message);
      } else {
        text = cancelMessage(row, input.message);
      }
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
        inArray(hotelReservation.status, [
          "pendente",
          "aguardando_pagamento",
          "confirmada",
        ])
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
- O pedido NÃO é a reserva confirmada: diga que a recepção vai conferir a disponibilidade e enviar o valor e a chave PIX por aqui.
- Toda reserva é paga ANTES, por PIX. A reserva só vale depois que a recepção confere o PIX e envia o código.
- Se o cliente mandar comprovante, agradeça e diga que a recepção vai conferir e enviar o código. Você NUNCA confirma pagamento.
- Nunca invente código, preço, chave PIX ou disponibilidade.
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
              "Pedido registrado. A recepção vai conferir a disponibilidade e enviar o valor e a chave PIX nesta conversa. A reserva é confirmada depois do pagamento.",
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
          // Código só é mostrado depois de confirmado (pago) pela recepção.
          codigo: r.status === "confirmada" ? r.code : null,
          situacao: r.status,
          ...(r.status === "aguardando_pagamento"
            ? {
                valorPix: r.amountCents ? formatBRL(r.amountCents) : null,
                chavePix: input.account.pixKey,
                recebedorPix: input.account.pixHolder,
                prazoPagamento: r.paymentDueAt?.toISOString() ?? null,
              }
            : {}),
          entrada: r.checkIn,
          saida: r.checkOut,
          pessoas: r.adults + r.children,
        }));
      },
    }),
  };
}
