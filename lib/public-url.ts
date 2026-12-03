/**
 * URL pública da requisição.
 * Atrás de proxy reverso (Caddy/Nginx na VPS), o build standalone do Next
 * monta `request.url` com o endereço de bind (ex.: https://0.0.0.0:3000),
 * o que gera redirects quebrados. Usa X-Forwarded-Host/Proto ou Host.
 * Na Vercel o resultado é o mesmo de `request.url`.
 */
export function getPublicUrl(request: Request): URL {
  const url = new URL(request.url);
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0].trim() ||
    request.headers.get("host");
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0].trim() ||
    url.protocol.replace(":", "");
  if (!host) {
    return url;
  }
  return new URL(`${proto}://${host}${url.pathname}${url.search}`);
}

export function publicUrlFor(request: Request, path: string): URL {
  return new URL(path, getPublicUrl(request));
}
