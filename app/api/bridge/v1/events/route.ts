import { after } from "next/server";
import { z } from "zod";
import { runAutomations } from "@/lib/bridge/automation";
import { emitBridgeEvent } from "@/lib/bridge/events";
import { handler, parseBody, requireApiKey } from "@/lib/bridge/http";

const schema = z.object({
  name: z
    .string()
    .min(1)
    .max(100)
    .regex(
      /^[a-z0-9_.-]+$/i,
      "Use letras, números, ponto, hífen ou underscore"
    ),
  data: z.record(z.unknown()).default({}),
  text: z.string().max(10_000).optional(),
});

/**
 * Outro projeto publica um evento (ex.: "pedido.criado").
 * O hub registra, repassa aos webhooks inscritos em custom.<name>
 * e executa automações com trigger "bridge.event".
 */
export const POST = handler(async (request: Request) => {
  const { project } = await requireApiKey(request, "events");
  const body = await parseBody(request, schema);

  after(async () => {
    await emitBridgeEvent(project.id, `custom.${body.name}`, body.data);
    await runAutomations({
      projectId: project.id,
      trigger: "bridge.event",
      eventName: body.name,
      text: body.text ?? null,
      data: body.data,
    });
  });

  return Response.json({ accepted: true }, { status: 202 });
});
