import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Prefixos dos tokens. O prefixo permite identificar o tipo de credencial
 * em logs sem expor o segredo.
 *  - brk_ : API key de projeto (projetos externos -> hub)
 *  - bra_ : token de agente (computadores -> hub)
 *  - whs_ : segredo de webhook de saída (hub -> projetos)
 */
export type TokenKind = "brk" | "bra" | "whs";

export function generateToken(kind: TokenKind) {
  const secret = randomBytes(32).toString("base64url");
  const token = `${kind}_${secret}`;
  return { token, prefix: token.slice(0, 12), hash: sha256(token) };
}

export function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function hmacSha256Hex(secret: string, payload: string) {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** Assinatura enviada nos webhooks de saída: `t=<unix>,v1=<hmac>` */
export function signWebhookPayload(
  secret: string,
  body: string,
  now = Date.now()
) {
  const timestamp = Math.floor(now / 1000);
  const signature = hmacSha256Hex(secret, `${timestamp}.${body}`);
  return `t=${timestamp},v1=${signature}`;
}

function getEncryptionKey() {
  const raw = process.env.BRIDGE_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "BRIDGE_ENCRYPTION_KEY não definido. Gere com: openssl rand -base64 32"
    );
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("BRIDGE_ENCRYPTION_KEY precisa ter 32 bytes em base64.");
  }
  return key;
}

/** AES-256-GCM. Formato: base64(iv).base64(tag).base64(ciphertext) */
export function encryptJson(value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((b) => b.toString("base64")).join(".");
}

export function decryptJson<T>(payload: string): T {
  const [iv, tag, data] = payload
    .split(".")
    .map((p) => Buffer.from(p, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(decrypted.toString("utf8")) as T;
}

export function randomId(bytes = 16) {
  return randomBytes(bytes).toString("hex");
}
