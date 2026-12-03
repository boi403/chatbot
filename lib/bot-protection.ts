import "server-only";

import { checkBotId } from "botid/server";

/**
 * O BotID é um serviço da Vercel: fora dela (VPS/Docker) `checkBotId()`
 * lança erro em produção por falta de VERCEL_OIDC_TOKEN, o que quebraria o chat.
 * Fora da Vercel a proteção fica a cargo do rate limit por IP (Redis) e
 * do limite de mensagens por usuário.
 */
export async function isBotRequest() {
  if (!process.env.VERCEL) {
    return false;
  }
  const result = await checkBotId();
  return result.isBot;
}
