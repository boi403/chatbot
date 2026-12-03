import { after } from "next/server";
import { getWhatsAppAccount } from "@/lib/bridge/queries";
import { processInboundEvents } from "@/lib/whatsapp/inbound";
import { getProvider } from "@/lib/whatsapp/providers";

type Params = { params: Promise<{ accountId: string }> };

const UUID = /^[0-9a-f-]{36}$/i;

async function loadAccount(params: Params["params"]) {
  const { accountId } = await params;
  if (!UUID.test(accountId)) {
    return null;
  }
  const account = await getWhatsAppAccount(accountId);
  return account?.active ? account : null;
}

/** Verificação do webhook da Meta (hub.challenge). */
export async function GET(request: Request, { params }: Params) {
  const account = await loadAccount(params);
  const { searchParams } = new URL(request.url);
  if (
    account &&
    searchParams.get("hub.mode") === "subscribe" &&
    searchParams.get("hub.verify_token") === account.verifyToken
  ) {
    return new Response(searchParams.get("hub.challenge") ?? "", {
      status: 200,
    });
  }
  return new Response("Forbidden", { status: 403 });
}

/** Recebe mensagens/status. Responde 200 rápido e processa depois. */
export async function POST(request: Request, { params }: Params) {
  const account = await loadAccount(params);
  if (!account) {
    return new Response("Not found", { status: 404 });
  }
  const rawBody = await request.text();
  const provider = getProvider(account);

  if (!provider.verifyWebhook(request, rawBody)) {
    console.warn(`[whatsapp] assinatura inválida para conta ${account.id}`);
    return new Response("Invalid signature", { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const events = provider.parseWebhook(body);
  if (events.length > 0) {
    after(() => processInboundEvents(account, events));
  }
  return new Response("OK", { status: 200 });
}
