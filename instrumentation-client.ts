import { initBotId } from "botid/client/core";

// BotID é um serviço da Vercel. No build para VPS/Docker (NEXT_PUBLIC_DISABLE_BOTID=true)
// fica desligado: lá a proteção é feita por rate limit (Redis) no servidor.
if (process.env.NEXT_PUBLIC_DISABLE_BOTID !== "true") {
  initBotId({
    protect: [
      {
        path: "/api/chat",
        method: "POST",
      },
    ],
  });
}
