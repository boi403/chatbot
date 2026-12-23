"use client";

import type { UseChatHelpers } from "@ai-sdk/react";
import type { ToolUIPart } from "ai";
import type { ChatMessage } from "@/lib/types";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "./elements/tool";
import {
  isWorkspaceToolType,
  WorkspaceToolInput,
} from "./workspace-tool-input";

/** Mantido em sincronia com bridgeToolNames (lib/ai/tools/bridge.ts). */
const BRIDGE_TOOL_TYPES = new Set([
  "tool-bridgeOverview",
  "tool-whatsappListConversations",
  "tool-whatsappReadConversation",
  "tool-whatsappSendMessage",
  "tool-runAgentJob",
  "tool-createAutomation",
]);

const LABELS: Record<string, string> = {
  "tool-whatsappSendMessage": "Enviar mensagem no WhatsApp",
  "tool-runAgentJob": "Executar job no computador conectado",
  "tool-createAutomation": "Criar automação",
  "tool-workspaceWrite": "Gravar arquivos na sua máquina",
  "tool-workspaceEdit": "Alterar arquivo na sua máquina",
  "tool-workspaceClone": "Clonar repositório na sua máquina",
  "tool-workspaceRun": "Executar comando na sua máquina",
};

export function isBridgeToolPart(part: { type: string }): part is ToolUIPart {
  return BRIDGE_TOOL_TYPES.has(part.type) || isWorkspaceToolType(part.type);
}

export function BridgeToolPart({
  part,
  addToolApprovalResponse,
}: {
  part: ToolUIPart;
  addToolApprovalResponse: UseChatHelpers<ChatMessage>["addToolApprovalResponse"];
}) {
  const { toolCallId, state, type } = part;
  const approval = (part as { approval?: { id: string; approved?: boolean } })
    .approval;
  const denied =
    state === "output-denied" ||
    (state === "approval-responded" && approval?.approved === false);
  const output = part.output as Record<string, unknown> | undefined;
  const outputError =
    output && typeof output.error === "string" ? output.error : undefined;

  return (
    <div className="w-[min(100%,560px)]" key={toolCallId}>
      <Tool className="w-full" defaultOpen={state !== "output-available"}>
        <ToolHeader state={denied ? "output-denied" : state} type={type} />
        <ToolContent>
          {LABELS[type] && state === "approval-requested" && (
            <div className="px-4 pt-3 font-medium text-sm">{LABELS[type]}?</div>
          )}
          {isWorkspaceToolType(type) ? (
            <WorkspaceToolInput input={part.input} />
          ) : (
            state !== "output-available" && <ToolInput input={part.input} />
          )}
          {denied && (
            <div className="px-4 py-3 text-muted-foreground text-sm">
              Ação negada pelo usuário.
            </div>
          )}
          {state === "approval-requested" && approval?.id && (
            <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
              <button
                className="rounded-md px-3 py-1.5 text-muted-foreground text-sm transition-colors hover:bg-muted hover:text-foreground"
                onClick={() =>
                  addToolApprovalResponse({
                    id: approval.id,
                    approved: false,
                    reason: "Usuário negou a ação",
                  })
                }
                type="button"
              >
                Negar
              </button>
              <button
                className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground text-sm transition-colors hover:bg-primary/90"
                onClick={() =>
                  addToolApprovalResponse({ id: approval.id, approved: true })
                }
                type="button"
              >
                Aprovar
              </button>
            </div>
          )}
          {state === "output-available" && (
            <ToolOutput
              errorText={outputError}
              output={
                outputError ? undefined : (
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap p-3 text-xs">
                    {JSON.stringify(output, null, 2)}
                  </pre>
                )
              }
            />
          )}
          {state === "output-error" && (
            <ToolOutput errorText={part.errorText} output={undefined} />
          )}
        </ToolContent>
      </Tool>
    </div>
  );
}
