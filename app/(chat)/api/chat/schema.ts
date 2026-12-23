import { z } from "zod";
import { isLocalMode } from "@/lib/local/mode";

// No modo local é comum colar arquivos e logs inteiros na conversa.
const MAX_TEXT_LENGTH = isLocalMode() ? 100_000 : 2000;

const textPartSchema = z.object({
  type: z.enum(["text"]),
  text: z.string().min(1).max(MAX_TEXT_LENGTH),
});

const filePartSchema = z.object({
  type: z.enum(["file"]),
  mediaType: z.enum(["image/jpeg", "image/png"]),
  name: z.string().min(1).max(100),
  url: z.string().url(),
});

// PDF anexado no modo local: já está salvo na pasta de trabalho.
const localPdfPartSchema = z.object({
  type: z.enum(["file"]),
  mediaType: z.enum(["application/pdf"]),
  name: z.string().min(1).max(200),
  url: z.string().startsWith("workspace:").max(1000),
});

const partSchema = isLocalMode()
  ? z.union([textPartSchema, filePartSchema, localPdfPartSchema])
  : z.union([textPartSchema, filePartSchema]);

const userMessageSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(["user"]),
  parts: z.array(partSchema),
});

// For tool approval flows, we accept all messages (more permissive schema)
const messageSchema = z.object({
  id: z.string(),
  role: z.string(),
  parts: z.array(z.any()),
});

export const postRequestBodySchema = z.object({
  id: z.string().uuid(),
  // Either a single new message or all messages (for tool approvals)
  message: userMessageSchema.optional(),
  messages: z.array(messageSchema).optional(),
  selectedChatModel: z.string(),
  selectedVisibilityType: z.enum(["public", "private"]),
});

export type PostRequestBody = z.infer<typeof postRequestBodySchema>;
