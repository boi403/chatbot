import { put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { z } from "zod";

import { auth } from "@/app/(auth)/auth";
import {
  getWorkspaceRoot,
  isLocalMode,
  isTrustedLocalRequest,
} from "@/lib/local/mode";
import {
  attachmentUrl,
  MAX_PDF_BYTES,
  savePdfAttachment,
} from "@/lib/local/pdf";

async function uploadLocalPdf(file: File) {
  if (file.size > MAX_PDF_BYTES) {
    return NextResponse.json(
      { error: "PDF grande demais (limite de 50 MB)" },
      { status: 400 }
    );
  }
  try {
    const saved = await savePdfAttachment(
      getWorkspaceRoot(),
      file.name,
      new Uint8Array(await file.arrayBuffer())
    );
    return NextResponse.json({
      url: attachmentUrl(saved.path),
      pathname: saved.path,
      contentType: "application/pdf",
      warning: saved.warning,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Falha ao ler o PDF" },
      { status: 400 }
    );
  }
}

// Use Blob instead of File since File is not available in Node.js environment
const FileSchema = z.object({
  file: z
    .instanceof(Blob)
    .refine((file) => file.size <= 5 * 1024 * 1024, {
      message: "File size should be less than 5MB",
    })
    // Update the file type based on the kind of files you want to accept
    .refine((file) => ["image/jpeg", "image/png"].includes(file.type), {
      message: "File type should be JPEG or PNG",
    }),
});

export async function POST(request: Request) {
  const session = await auth();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const localMode = isLocalMode();
  if (localMode && !isTrustedLocalRequest(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (request.body === null) {
    return new Response("Request body is empty", { status: 400 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file") as Blob;

    if (!file) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    if (localMode && file instanceof File && file.type === "application/pdf") {
      return await uploadLocalPdf(file);
    }

    const validatedFile = FileSchema.safeParse({ file });

    if (!validatedFile.success) {
      const errorMessage = validatedFile.error.errors
        .map((error) => error.message)
        .join(", ");

      return NextResponse.json({ error: errorMessage }, { status: 400 });
    }

    // Get filename from formData since Blob doesn't have name property
    const filename = (formData.get("file") as File).name;
    const fileBuffer = await file.arrayBuffer();

    try {
      const data = await put(`${filename}`, fileBuffer, {
        access: "public",
      });

      return NextResponse.json(data);
    } catch (_error) {
      return NextResponse.json({ error: "Upload failed" }, { status: 500 });
    }
  } catch (_error) {
    return NextResponse.json(
      { error: "Failed to process request" },
      { status: 500 }
    );
  }
}
