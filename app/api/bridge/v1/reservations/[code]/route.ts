import { z } from "zod";
import {
  BridgeHttpError,
  handler,
  parseBody,
  requireApiKey,
} from "@/lib/bridge/http";
import {
  paymentRefSchema,
  pmsNumberSchema,
} from "@/lib/bridge/reservation-rules";
import {
  decideReservation,
  getReservationByCode,
  ReservationError,
  setPmsReservationNumber,
} from "@/lib/bridge/reservations";

type Params = { params: Promise<{ code: string }> };

export const GET = handler(async (request: Request, { params }: Params) => {
  const { project } = await requireApiKey(request, "reservations");
  const { code } = await params;
  const reservation = await getReservationByCode(project.id, code);
  if (!reservation) {
    throw new BridgeHttpError(404, "not_found", "Reserva não encontrada");
  }
  return Response.json({ reservation });
});

const schema = z.object({
  decision: z.enum(["approve", "confirm", "decline", "cancel"]),
  /** Texto extra enviado ao hóspede (ex.: instruções, motivo). */
  message: z.string().max(1000).optional(),
  notifyGuest: z.boolean().default(true),
  /** Nº da reserva no sistema do hotel (Newhotel), gravado ao aprovar/confirmar. */
  reservaPms: pmsNumberSchema.optional(),
  /** approve: valor do PIX antecipado em centavos. */
  valorCentavos: z.number().int().min(100).max(10_000_000).optional(),
  /** confirm: ID do PIX recebido (E2E/comprovante). */
  pixId: paymentRefSchema.optional(),
});

/**
 * approve (valorCentavos) → cobra o PIX do hóspede; confirm (pixId) → emite
 * custom.reserva.criada (Hotel Bridge) e manda o código; decline / cancel.
 */
export const POST = handler(async (request: Request, { params }: Params) => {
  const { project, key } = await requireApiKey(request, "reservations");
  const { code } = await params;
  const body = await parseBody(request, schema);
  try {
    const result = await decideReservation({
      projectId: project.id,
      code,
      decision: body.decision,
      actor: `api:${key.id}`,
      message: body.message,
      notifyGuest: body.notifyGuest,
      pmsNumber: body.reservaPms,
      amountCents: body.valorCentavos,
      paymentRef: body.pixId,
    });
    return Response.json(result);
  } catch (error) {
    throw toHttpError(error);
  }
});

const patchSchema = z.object({ reservaPms: pmsNumberSchema });

/** Grava/corrige o nº da reserva no sistema do hotel (pendente, aguardando pagamento ou confirmada). */
export const PATCH = handler(async (request: Request, { params }: Params) => {
  const { project } = await requireApiKey(request, "reservations");
  const { code } = await params;
  const body = await parseBody(request, patchSchema);
  try {
    const reservation = await setPmsReservationNumber({
      projectId: project.id,
      code,
      pmsNumber: body.reservaPms,
    });
    return Response.json({ reservation });
  } catch (error) {
    throw toHttpError(error);
  }
});

function toHttpError(error: unknown) {
  if (error instanceof ReservationError) {
    return new BridgeHttpError(
      error.code === "not_found"
        ? 404
        : error.code.endsWith("_required")
          ? 400
          : 409,
      error.code,
      error.message
    );
  }
  return error;
}
