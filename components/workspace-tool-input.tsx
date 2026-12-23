/** Mostra o que será gravado/executado de forma legível antes da aprovação. */

const PREFIX = "tool-workspace";

export function isWorkspaceToolType(type: string) {
  return type.startsWith(PREFIX);
}

type WorkspaceInput = {
  path?: string;
  query?: string;
  command?: string;
  url?: string;
  folder?: string;
  oldText?: string;
  newText?: string;
  files?: { path?: string; content?: string }[];
};

function Block({ label, text }: { label: string; text?: string }) {
  if (text === undefined) {
    return null;
  }
  return (
    <div className="space-y-1">
      <div className="break-all font-medium text-muted-foreground text-xs">
        {label}
      </div>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 font-mono text-xs">
        {text}
      </pre>
    </div>
  );
}

export function WorkspaceToolInput({ input }: { input: unknown }) {
  // Durante o streaming o input chega incompleto: todos os campos são opcionais.
  const data = (input ?? {}) as WorkspaceInput;
  const isEdit = data.oldText !== undefined;
  return (
    <div className="space-y-3 p-4">
      <Block label="Comando" text={data.command} />
      <Block label="Repositório" text={data.url} />
      <Block label="Pasta de destino" text={data.folder} />
      <Block label="Busca" text={data.query} />
      <Block label={data.command ? "Pasta" : "Caminho"} text={data.path} />
      {isEdit && <Block label="Remover" text={data.oldText} />}
      {isEdit && <Block label="Inserir" text={data.newText} />}
      {data.files?.map((file, index) => (
        <Block
          key={file?.path ?? index}
          label={file?.path ?? "..."}
          text={file?.content ?? ""}
        />
      ))}
    </div>
  );
}
