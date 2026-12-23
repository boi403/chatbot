import path from "node:path";

/**
 * Modo local: o chat lê/grava arquivos e executa comandos NESTA máquina.
 * Só é ligado por `pnpm local` (scripts/local.mjs), que escuta apenas em
 * 127.0.0.1. Nunca funciona em build de produção (VPS/Vercel).
 */
export function isLocalMode() {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.CHATBOT_LOCAL_MODE === "true" &&
    Boolean(process.env.LOCAL_WORKSPACE_DIR)
  );
}

export function getWorkspaceRoot() {
  return path.resolve(
    /* turbopackIgnore: true */ process.env.LOCAL_WORKSPACE_DIR ?? "."
  );
}

const LOOPBACK_HOST_REGEX = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Bloqueia sites de terceiros abertos no mesmo navegador:
 * - Host precisa ser loopback (DNS rebinding);
 * - Origin, quando presente, precisa ser este mesmo host e porta (CSRF vindo
 *   de outro projeto rodando em outra porta do localhost).
 */
export function isTrustedLocalRequest(request: Request) {
  const host = request.headers.get("host") ?? "";
  if (!LOOPBACK_HOST_REGEX.test(host)) {
    return false;
  }
  const origin = request.headers.get("origin");
  if (!origin) {
    return true;
  }
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
