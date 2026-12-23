import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { makePdf } from "../make-pdf";

// Rode com: CHATBOT_LOCAL_MODE=true LOCAL_WORKSPACE_DIR=<pasta temporária>
const root = process.env.LOCAL_WORKSPACE_DIR ?? "";
const APPROVE_REGEX = /^Aprovar$/;
const DENY_REGEX = /^Negar$/;

async function send(page: Page, text: string) {
  await page.getByTestId("multimodal-input").fill(text);
  await page.getByTestId("send-button").click();
}

test.describe("Pasta de trabalho", () => {
  test.skip(process.env.CHATBOT_LOCAL_MODE !== "true", "exige modo local");
  test.setTimeout(60_000);

  test("só grava o arquivo depois da aprovação", async ({ page }) => {
    const target = path.join(root, "e2e", "aprovado.txt");
    rmSync(target, { force: true });
    await page.goto("/");
    await send(
      page,
      '/tool workspaceWrite {"files":[{"path":"e2e/aprovado.txt","content":"linha 1\\nlinha 2"}]}'
    );
    const approve = page.getByRole("button", { name: APPROVE_REGEX });
    await expect(approve).toBeVisible({ timeout: 30_000 });
    expect(existsSync(target)).toBe(false);
    await approve.click();
    await expect(page.getByText("Resultado:")).toBeVisible({ timeout: 30_000 });
    expect(readFileSync(target, "utf8")).toBe("linha 1\nlinha 2");
  });

  test("ação negada não executa e a conversa continua salva", async ({
    page,
  }) => {
    const target = path.join(root, "e2e-negado.txt");
    await page.goto("/");
    await send(
      page,
      '/tool workspaceWrite {"files":[{"path":"e2e-negado.txt","content":"x"}]}'
    );
    await page
      .getByRole("button", { name: DENY_REGEX })
      .click({ timeout: 30_000 });
    await expect(page.getByText("Ação negada pelo usuário.")).toBeVisible();
    await send(page, "mensagem depois da negação");
    await expect(page.getByText("Hello! How can I help")).toBeVisible({
      timeout: 30_000,
    });
    expect(existsSync(target)).toBe(false);
    await expect(page.getByTestId("send-button")).toBeVisible();
    await page.waitForTimeout(1000);
    await page.reload();
    await expect(
      page
        .getByTestId("message-content")
        .getByText("mensagem depois da negação")
    ).toBeVisible({ timeout: 30_000 });
  });

  test("recusa chamadas vindas de outra origem", async ({ page }) => {
    await page.goto("/");
    const response = await page.request.post("/api/chat", {
      headers: { origin: "http://localhost:5173" },
      data: {
        id: crypto.randomUUID(),
        messages: [],
        selectedChatModel: "openai/gpt-4.1-mini",
        selectedVisibilityType: "private",
      },
    });
    expect(response.status()).toBe(403);
  });

  test("anexa um PDF pelo clipe e lê o conteúdo", async ({ page }) => {
    await page.goto("/");
    await page.locator('input[type="file"]').setInputFiles({
      name: "contrato e2e.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(makePdf(["Clausula 1", "Multa de dez por cento"])),
    });
    await expect(page.getByTestId("input-attachment-preview")).toContainText(
      "contrato e2e.pdf"
    );
    await expect(page.getByTestId("input-attachment-loader")).toBeHidden();
    await send(
      page,
      '/tool workspaceReadPdf {"path":"documentos/contrato e2e.pdf","query":"multa de dez"}'
    );
    await expect(page.getByText("Resultado:")).toContainText('"page":2', {
      timeout: 30_000,
    });
    await page.reload();
    await expect(page.getByTestId("message-attachments")).toContainText(
      "contrato e2e.pdf",
      { timeout: 30_000 }
    );
  });
});
