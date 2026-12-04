import { z } from "zod";
import { BridgeHttpError, handler, requireApiKey } from "@/lib/bridge/http";
import { toBridgeEventData } from "@/lib/bridge/reservation-rules";
import { listReservations } from "@/lib/bridge/reservations";
import { hotelReservationStatus } from "@/lib/db/schema";

const statusList = z
  .string()
  .default("pendente,aguardando_pagamento,confirmada")
  .transform((v) => v.split(",").map((s) => s.trim()))
  .pipe(z.array(z.enum(hotelReservationStatus)).min(1));

/**
 * Lista reservas do projeto. ?status=pendente,aguardando_pagamento,confirmada (padrão).
 * ?desde=<ISO> devolve só as alteradas desde então, em ordem de alteração:
 * é como o Hotel Bridge sincroniza sem depender do webhook (que não tem retentativa).
 */
export const GET = handler(async (request: Request) => {
  const { project } = await requireApiKey(request, "reservations");
  const params = new URL(request.url).searchParams;
  const parsed = statusList.safeParse(params.get("status") ?? undefined);
  const desdeRaw = params.get("desde");
  const desde = desdeRaw ? new Date(desdeRaw) : undefined;
  if (desde && Number.isNaN(desde.getTime())) {
    throw new BridgeHttpError(400, "invalid_since", "desde deve ser data ISO");
  }
  if (!parsed.success) {
    throw new BridgeHttpError(
      400,
      "invalid_status",
      `status deve ser: ${hotelReservationStatus.join(", ")}`
    );
  }
  const reservations = await listReservations(
    project.id,
    parsed.data,
    200,
    desde
  );
  return Response.json({
    reservations,
    // Envia o mesmo formato do evento reserva.criada, pronto para o Hotel Bridge.
    eventos: reservations.map((r) => ({
      status: r.status,
      atualizadoEm: r.updatedAt,
      data: toBridgeEventData(r),
    })),
  });
});
