import { handler, requireApiKey } from "@/lib/bridge/http";

/** Valida a API key e retorna o projeto vinculado. Útil para testar a conexão. */
export const GET = handler(async (request: Request) => {
  const { key, project } = await requireApiKey(request, null);
  return Response.json({
    ok: true,
    project: { id: project.id, name: project.name },
    key: { id: key.id, name: key.name, scopes: key.scopes },
  });
});
