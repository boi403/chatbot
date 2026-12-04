# Bridge — WhatsApp, automações, geração de código e integração entre projetos

O Bridge transforma o chatbot em um **hub central**:

```
                    ┌────────────────────── HUB (este projeto, Next.js) ──────────────────────┐
 WhatsApp ──webhook──▶ /api/whatsapp/webhook/:id ─▶ salva ─▶ automações ─▶ IA (auto-resposta) │
 (Meta / Evolution) ◀──── envio ─────────────────────────────────────────────────────────────── │
                    │                                                                          │
 Outros projetos ───▶ /api/bridge/v1/*  (API key brk_, escopos)                                │
 (hotel, loja, n8n) ◀── webhooks de saída assinados (HMAC) ──── eventos ◀──────────────────────│
                    │                                                                          │
 Computadores ──────▶ /api/bridge/agent/* (token bra_, long-polling, sem abrir portas)          │
 (agent.mjs)        │                                                                          │
 Chat (navegador) ──▶ tools: bridgeOverview, whatsappSendMessage, runAgentJob, createAutomation │
                    └──────────────────────────────────────────────────────────────────────────┘
```

## 1. Conceitos

| Entidade | Para que serve |
| --- | --- |
| **Projeto** | Agrupa tudo de um negócio/sistema (ex.: “Hotel”, “Restaurante”). Isolamento entre projetos. |
| **API key (`brk_`)** | Outro sistema chama o hub. Escopos: `ai`, `whatsapp:send`, `whatsapp:read`, `agents`, `events`, `reservations`. Só o hash SHA-256 é salvo. |
| **Agente (`bra_`)** | Um computador (Windows/Linux/VPS) que executa jobs permitidos no `agent.config.json` local. |
| **Conta WhatsApp** | Número conectado via Cloud API (Meta) ou Evolution API. Credenciais criptografadas (AES-256-GCM). |
| **Automação** | Regra *gatilho → condições → ações*. |
| **Reserva de hotel** | Pedido registrado pela IA no WhatsApp; a recepção confirma e o hóspede recebe o código do totem. |
| **Webhook de saída** | URL de outro projeto que recebe eventos do hub, assinados com HMAC. |

## 2. Instalação

[PROJETO]
```bash
cp .env.example .env.local     # preencha AUTH_SECRET, POSTGRES_URL, AI_GATEWAY_API_KEY, BRIDGE_ENCRYPTION_KEY
openssl rand -base64 32        # use para BRIDGE_ENCRYPTION_KEY
pnpm install
pnpm db:migrate                # cria as tabelas do Bridge (migrações 0009 e 0010)
pnpm dev
```

Acesse `/bridge` (precisa de conta registrada; convidados não têm acesso).

## 3. WhatsApp

### Opção A — Evolution API (self-hosted, mais simples de começar)
1. No painel: *WhatsApp → Conectar número → Evolution API* (URL, instância, API key).
2. Na Evolution, configure o webhook da instância com a URL exibida no painel
   (`.../api/whatsapp/webhook/<id>?token=<token>`), eventos `MESSAGES_UPSERT` e `MESSAGES_UPDATE`.

> ⚠️ A Evolution usa o protocolo do WhatsApp Web (não oficial). Há risco de banimento do número,
> principalmente com envios em massa. Para operação comercial séria, prefira a Cloud API.

### Opção B — WhatsApp Cloud API (oficial Meta)
1. Crie um app em developers.facebook.com, produto WhatsApp; gere um token de *System User*.
2. No painel: *Conectar número → Cloud API* (Phone Number ID, access token, app secret).
3. Em *WhatsApp → Configuration → Webhook*: Callback URL e Verify token exibidos no painel;
   assine o campo `messages`.
4. A assinatura `X-Hub-Signature-256` é validada com o app secret.

> Regra da Meta: fora da janela de 24h após a última mensagem do cliente, só é possível enviar
> *templates* aprovados. O envio de templates ainda não está implementado (próximo passo).

### Fluxo de uma mensagem recebida
1. Valida assinatura/token → responde 200 imediatamente.
2. Salva (idempotente pelo ID do provedor — a Meta reenvia webhooks).
3. Emite `whatsapp.message.received` para os webhooks do projeto.
4. Executa automações por prioridade.
5. Se nenhuma respondeu e a conta tem **“Responder com IA”** ligado, a IA responde usando as
   últimas 20 mensagens e as instruções da conta. Se a IA detectar necessidade de humano,
   desliga a IA daquela conversa (`aiEnabled=false`) e emite `whatsapp.handoff`.

## 4. Automações

Gatilhos: `whatsapp.message.received` e `bridge.event` (evento enviado por outro projeto).

Condições (todas opcionais): `containsAll`, `containsAny`, `regex`, `fromPhones`, `eventName`, `accountId`.

Ações:
```json
[
  { "type": "whatsapp.reply", "text": "Olá {{contactName}}!" },
  { "type": "whatsapp.send", "accountId": "<uuid>", "to": "{{data.telefone}}", "text": "Pedido {{data.numero}} confirmado" },
  { "type": "ai.reply", "systemPrompt": "opcional" },
  { "type": "webhook.post", "url": "https://..." },
  { "type": "agent.job", "agentId": "<uuid>", "jobType": "write_files", "payload": { "workspace": "sandbox", "files": [{ "path": "pedidos/{{data.numero}}.txt", "content": "..." }] } },
  { "type": "conversation.handoff" }
]
```
Variáveis: `{{text}}`, `{{from}}`, `{{contactName}}`, `{{data.<campo>}}`.

Também dá para criar pelo chat: *“crie uma automação no projeto Hotel que responde ‘horário’ com check-in 14h”*.

> ⚠️ Cuidado ao usar `{{text}}` (texto do cliente) dentro de `agent.job` → `run_command.args`:
> o agente não usa shell (sem injeção), mas o argumento chega ao programa como foi digitado.

## 5. Conectar outros projetos (API)

Header: `Authorization: Bearer brk_...`

| Método | Rota | Escopo |
| --- | --- | --- |
| GET | `/api/bridge/v1/health` | qualquer |
| POST | `/api/bridge/v1/ai/generate` `{prompt, mode:"text"|"code", language?, system?, context?}` | `ai` |
| GET | `/api/bridge/v1/whatsapp/accounts` | `whatsapp:read` |
| POST | `/api/bridge/v1/whatsapp/send` `{accountId, to, text}` | `whatsapp:send` |
| GET | `/api/bridge/v1/whatsapp/conversations?accountId=` | `whatsapp:read` |
| GET | `/api/bridge/v1/whatsapp/conversations/:phone?accountId=` | `whatsapp:read` |
| PATCH | `/api/bridge/v1/whatsapp/conversations/:phone?accountId=` `{aiEnabled}` | `whatsapp:send` |
| GET | `/api/bridge/v1/agents` | `agents` |
| POST | `/api/bridge/v1/agents/:agentId/jobs` `{type, payload}` | `agents` |
| GET | `/api/bridge/v1/jobs/:jobId` | `agents` |
| POST | `/api/bridge/v1/events` `{name, data, text?}` → 202 | `events` |

Erros: `{ "error": { "code": "...", "message": "..." } }` (400 validação, 401, 403 escopo, 404, 413, 429, 502 provedor/IA).

### SDK (Node 18+, sem dependências) — `packages/bridge-sdk`
```js
import { BridgeClient, verifyBridgeSignature } from "./bridge-sdk/index.mjs";

const bridge = new BridgeClient({ baseUrl: process.env.BRIDGE_URL, apiKey: process.env.BRIDGE_API_KEY });
await bridge.sendWhatsApp({ accountId, to: "5511999999999", text: "Sua reserva foi confirmada" });
await bridge.emitEvent({ name: "pedido.criado", data: { numero: 123, telefone: "5511..." } });
const code = await bridge.generate({ prompt: "CRUD de clientes em FastAPI", mode: "code", language: "python" });
const job = await bridge.runJob({ agentId, type: "run_command", payload: { command: "git-pull" } });
```

### Python (requests)
```python
import os, requests
r = requests.post(f"{os.environ['BRIDGE_URL']}/api/bridge/v1/whatsapp/send",
    headers={"Authorization": f"Bearer {os.environ['BRIDGE_API_KEY']}"},
    json={"accountId": "...", "to": "5511999999999", "text": "Olá"}, timeout=30)
r.raise_for_status()
```

### Receber eventos (webhooks de saída)
Headers: `X-Bridge-Event`, `X-Bridge-Event-Id`, `X-Bridge-Signature: t=<unix>,v1=<hex>`
onde `v1 = HMAC_SHA256(secret, "<t>.<corpo bruto>")`. Use `verifyBridgeSignature` do SDK e
rejeite timestamps com mais de 5 minutos. Eventos: `whatsapp.message.received`,
`whatsapp.message.sent`, `whatsapp.message.status`, `whatsapp.handoff`, `agent.job.created`,
`agent.job.finished`, `custom.<nome>`. Filtros: `*`, `whatsapp.*`, nome exato.

n8n: use um nó *Webhook* como destino e um nó *HTTP Request* com o header Bearer para chamar a API.

## 6. Computadores conectados (agente)

O agente faz long-polling HTTPS para o hub: **não precisa abrir portas, IP fixo ou VPN**.
O hub nunca envia shell arbitrário: só jobs habilitados e comandos **nomeados** no config local.

[WINDOWS PowerShell]
```powershell
cd packages\bridge-agent
copy agent.config.example.json agent.config.json   # edite workspaces e comandos
$env:BRIDGE_URL="https://bot.seudominio.com"; $env:BRIDGE_AGENT_TOKEN="bra_..."; node agent.mjs
```

[VPS/LINUX] (com PM2 para manter rodando)
```bash
cd packages/bridge-agent && cp agent.config.example.json agent.config.json
BRIDGE_URL=https://bot.seudominio.com BRIDGE_AGENT_TOKEN=bra_... pm2 start agent.mjs --name bridge-agent
pm2 save
```

Jobs: `ping`, `run_command {command, args?}`, `write_files {workspace, files[]}`,
`read_file {workspace, path}`, `list_files {workspace, path?}`.

Proteções: caminhos relativos sem `..`, verificação de symlink para fora do workspace,
`execFile` sem shell, timeout por comando, limite de saída e de tamanho de arquivo,
`allowExtraArgs` desligado por padrão. No Windows, `npm`/`.cmd` exigem `cmd.exe /d /c ...`
(veja o exemplo `build-windows`).

## 7. Geração de código

- **No chat**: peça o código (qualquer linguagem; Python continua executável no navegador) e depois
  *“salve isso no workspace site-hotel do computador servidor-vps”* → a IA usa `runAgentJob/write_files`
  (você aprova antes). Em seguida pode pedir *“rode o build”* (`run_command` → `build`).
- **Via API**: `POST /api/bridge/v1/ai/generate` com `mode:"code"` retorna `{ language, files[], instructions }`,
  pronto para mandar a um agente com `write_files`.

## 8. Reservas de hotel pelo WhatsApp (totem de check-in)

Liga o atendimento do WhatsApp ao **Hotel Bridge** (`boi403/kiosk-bridge`, pasta `hotel/`), que faz
check-in/check-out no totem e cadastra o hóspede no sistema do hotel por automação.

Regra: **toda reserva é paga antes, por PIX**. O totem só recebe reserva paga.

```
cliente ──WhatsApp──▶ IA coleta dados ─▶ "pendente" ─▶ painel /bridge (recepção)
                                                          │ Aprovar (valor)
                 valor + chave PIX + prazo ◀── WhatsApp ◀─┤ "aguardando_pagamento"
                 PIX ──▶ conta do hotel ──▶ recepção confere no extrato
                                                          │ PIX recebido (ID do PIX + nº Newhotel)
                 código RES-XXXXXX ◀── WhatsApp ◀─────────┤ "confirmada"
                 Hotel Bridge ◀── custom.reserva.criada ──┘ (webhook + sincronização)
```

1. Em **WhatsApp → conta**, marque “IA registra pedidos de reserva de hotel” (precisa da resposta
   automática com IA ligada) e cadastre a **chave PIX** e o **nome do recebedor** (sem chave a
   recepção não consegue aprovar).
2. A IA coleta nome completo, entrada, saída, adultos e crianças (tipo de quarto, e-mail e observações
   opcionais), repete o resumo, pede confirmação e registra o pedido. O telefone é o da conversa
   (o modelo não consegue trocá-lo). Limite de 3 pedidos pendentes por número.
3. A IA **não aprova, não confirma pagamento e não inventa preço ou chave**. A recepção decide em
   **Reservas do hotel** no painel, ou pela API:
   - **Aprovar e enviar PIX** (pendente): digita o valor. Status `aguardando_pagamento`; o hóspede
     recebe valor, chave, recebedor e prazo (`HOTEL_PIX_PRAZO_HORAS`, padrão 24). Prazo vencido
     aparece em vermelho; a recepção cancela.
   - **PIX recebido: confirmar e enviar código** (aguardando pagamento): só depois de ver o PIX no
     **extrato do banco** (comprovante pode ser falso). A recepção lança a reserva no Newhotel com o
     pagamento antecipado (cód. 88) e digita o **ID do PIX** e o **nº da reserva**. Status
     `confirmada`, emite `custom.reserva.criada` e manda o código com as instruções do totem.
   - **Salvar nº** (reserva já confirmada): corrige o nº do sistema do hotel e emite
     `custom.reserva.atualizada`. Sem esse nº, o totem manda o hóspede para a recepção.
   - **Recusar** (pendente): avisa o hóspede (sem código).
   - **Cancelar** (qualquer status ativo): emite `custom.reserva.cancelada` e avisa o hóspede.
     Estorno de PIX já pago é feito pela recepção no banco.
   A troca de status é atômica: dois cliques simultâneos não geram dois eventos.

Eventos: `custom.reserva.pedido` (pedido novo, para avisar a equipe via n8n),
`custom.reserva.criada`, `custom.reserva.atualizada`, `custom.reserva.cancelada`. Payload de
`reserva.criada`/`atualizada`:
`{codigo, origem:"chatbot", nome, telefone, email, checkin, checkout, adultos, criancas, tipoQuarto, observacoes, reservaPms, pagamento}`
(`reservaPms` = nº da reserva no sistema do hotel; o robô do totem procura a reserva por ele.
`pagamento` = `{forma:"pix", valorCentavos, pagoEm, referencia}` ou `null`).

API (escopo `reservations`):

| Método | Rota |
| --- | --- |
| GET | `/api/bridge/v1/reservations?status=pendente,aguardando_pagamento,confirmada&desde=<ISO>` |
| GET | `/api/bridge/v1/reservations/:codigo` |
| POST | `/api/bridge/v1/reservations/:codigo` `{decision:"approve"|"confirm"|"decline"|"cancel", message?, notifyGuest?, reservaPms?, valorCentavos?, pixId?}` (`approve` exige `valorCentavos`; `confirm` exige `pixId`) |
| PATCH | `/api/bridge/v1/reservations/:codigo` `{reservaPms}` (pendente, aguardando pagamento ou confirmada) |

Ligação com o Hotel Bridge (use os dois juntos):
- **Sincronização (recomendado)**: crie uma API key com escopo `reservations` e configure no Hotel
  Bridge (`CHATBOT_URL`, `CHATBOT_API_KEY`). Ele consulta `?desde=` a cada minuto: funciona sem abrir
  portas e recupera o que foi confirmado enquanto o PC da recepção estava desligado.
- **Webhook (instantâneo)**: webhook de saída para `https://<hotel-bridge>/ingest/bridge`, filtro
  `custom.reserva.*`. Exige endereço HTTPS público (ex.: Cloudflare Tunnel) e tem uma tentativa só.

## 9. Segurança (resumo)

- Ações sensíveis no chat (enviar WhatsApp, executar job, criar automação) exigem **aprovação** do usuário.
- Bridge restrito a contas registradas; convidados não acessam.
- Tokens/API keys: exibidos uma única vez; só o hash fica no banco; revogáveis.
- Credenciais do WhatsApp: AES-256-GCM com `BRIDGE_ENCRYPTION_KEY` (faça backup dessa chave).
- Webhooks de entrada: assinatura HMAC (Meta) ou token na URL (Evolution).
- Webhooks de saída: HMAC + bloqueio de hosts privados em produção (SSRF).
- Rate limit por chave/agente (Redis).

## 10. Deploy

- **Vercel**: funciona (o long-polling do agente usa ~20s por requisição, dentro de `maxDuration=30`).
  Atenção ao custo de invocações com muitos agentes; ajuste o intervalo se necessário.
- **VPS (recomendado para muitos agentes/WhatsApp)**: `pnpm build && pm2 start "pnpm start" --name chatbot`,
  Nginx com SSL na frente (`proxy_read_timeout 60s`). O webhook do WhatsApp precisa de HTTPS público.

Fluxo: código → git → servidor → `pnpm build` (roda migrações) → PM2 reload → Nginx → navegador.

## 11. Limitações conhecidas / próximos passos

- Envio de templates, mídia (imagem/áudio/documento) e botões interativos no WhatsApp.
- Retentativas automáticas de webhooks de saída (hoje: 1 tentativa, 10s de timeout, registrado em log).
- Jobs presos em `running` se o agente cair no meio da execução (não há expiração automática).
- Inbox visual de conversas no painel (hoje: via chat, API ou SDK).
