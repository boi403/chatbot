# Empresa de agentes — software house operada por IA

Cada **projeto do Bridge** pode virar uma **empresa**: uma equipe de agentes de IA com funções
próprias que trabalham sozinhos em ciclos agendados, se coordenam por um quadro de tarefas e
mandam um **relatório semanal** para você (WhatsApp, e-mail e painel).

Painel: **`/bridge/empresa`** (menu lateral → *Empresa · agentes autônomos*).

```
 agendador (a cada 5 min) ──▶ /api/company/cron ──▶ agentes vencidos (com trava)
                                                     │
            ┌──────────── quadro de tarefas ◀────────┤ ferramentas (com classes de risco)
            │  Gerente cria/delega ─▶ acorda o Dev   │   read/internal → roda direto
            │  Dev → review → QA → done              │   act/send      → auto ou aprovação
            └────────────────────────────────────────┘
 computadores (bridge-agent) ◀── comandos nomeados / arquivos
 WhatsApp ◀── atendimento, alertas, avisos de aprovação, relatório
 relatório semanal ──▶ WhatsApp (resumo + link) · e-mail (completo) · painel
```

## 1. Equipe padrão

| Agente | O que faz | Ferramentas com efeito real | Intervalo |
| --- | --- | --- | --- |
| Gerente | Quebra objetivos em tarefas, delega, revisa, destrava | — | 2 h |
| Dev | Lê o projeto, grava arquivos, roda build, entrega para revisão | comando e gravar arquivos (**sem aprovação**) | 1 h |
| QA | Roda testes/build, aprova ou devolve com bug | comando (**sem aprovação**) | 3 h |
| DevOps | Checa URLs e servidores, alerta você se algo cair | comando (**sem aprovação**) | 30 min |
| Atendimento | Lê o WhatsApp, transforma pedidos de clientes em tarefas | enviar WhatsApp (**com aprovação**) | 1 h |
| Analista | Acha gargalos e oportunidades, sugere melhorias | — | 1 dia |

Tudo é editável por agente: instruções, modelo, ferramentas, quais rodam sem aprovação,
intervalo, orçamento de tokens, computador e conta de WhatsApp.

## 2. Como os limites funcionam ("autônomo com limites")

- **Classes de ferramenta**: `read` (ler) e `internal` (tarefas, memória, progresso) rodam sempre.
  `act` (comando/arquivo no computador) e `send` (WhatsApp, webhook) só rodam sozinhas se você
  marcou "sem aprovação" para aquele agente; senão viram um **pedido de aprovação**.
- **Proteção contra prompt injection**: se no ciclo o agente leu texto de terceiros (conversa de
  cliente, eventos externos, página da internet), **qualquer** ação `act`/`send` vai para aprovação,
  mesmo marcada como automática. Tarefas criadas nesse ciclo recebem a marca "origem externa".
- **Comandos do computador são nomeados**: o agente só executa o que está no `agent.config.json`
  do bridge-agent (ex.: `build`, `test`, `git-pull`). Não há shell livre.
- **Aprovação**: aprovar executa a ação **uma única vez** (transição atômica). Pedidos expiram em 72 h.
  Você recebe aviso no WhatsApp com o link (desligável).
- **Orçamento**: teto de tokens por agente e por empresa em janela móvel de 7 dias. Esgotou →
  o agente pula ciclos e tenta de novo em 6 h. Cada ciclo também tem limite de passos e de 8 min.
- **Alertas urgentes** (`escalateToOwner`): no máximo 5 por dia por empresa.
- **Chave geral**: "Desligar tudo" para todos os agentes do projeto imediatamente.
- **Trava por agente**: dois agendadores nunca rodam o mesmo agente ao mesmo tempo.

## 3. Instalação

[PROJETO]
```bash
pnpm db:migrate          # cria as tabelas Company* (migração 0010)
```

Variáveis (veja `.env.example`):

| Variável | Obrigatória | Para quê |
| --- | --- | --- |
| `CRON_SECRET` | sim (para rodar sozinho) | Autentica o agendador. `openssl rand -hex 24` |
| `COMPANY_AI_MODEL` | não | Modelo padrão dos agentes (ex.: `anthropic/claude-haiku-4.5`) |
| `COMPANY_REPORT_MODEL` | não | Modelo do texto do relatório |
| `COMPANY_MAX_AGENTS_PER_TICK` | não | Agentes em paralelo por ciclo (padrão 4) |
| `RESEND_API_KEY`, `REPORT_EMAIL_FROM` | só para e-mail | Envio do relatório via resend.com (domínio verificado) |
| `BRIDGE_PUBLIC_URL` | recomendado | Links no WhatsApp/e-mail apontam para o painel |

### VPS (Docker Compose)
O serviço `scheduler` do `docker-compose.yml` chama `http://app:3000/api/company/cron` a cada 5 min.

[VPS/LINUX]
```bash
nano .env.production            # adicione CRON_SECRET=<openssl rand -hex 24>
bash deploy/deploy.sh           # rebuild + migração + sobe o scheduler
docker compose --env-file .env.production logs -f scheduler
```
(`deploy/init-env.sh` já gera `CRON_SECRET` em instalações novas.)

### Vercel
Cron Jobs a cada 5 min exigem plano Pro. Adicione ao `vercel.json`
`"crons": [{ "path": "/api/company/cron", "schedule": "*/5 * * * *" }]` e defina `CRON_SECRET`
(a Vercel envia `Authorization: Bearer $CRON_SECRET`). Ciclos longos de agentes consomem
tempo de função; para muitos agentes a VPS é mais barata.

## 4. Primeiro uso

1. Bridge → crie o projeto, conecte o **computador** (bridge-agent) e o **WhatsApp**.
2. Empresa → **Montar a software house** → escolha o computador e o WhatsApp → *Criar equipe*.
3. Configurações → **missão** (o que a empresa faz e as prioridades), **seu WhatsApp/e-mail**,
   dia/hora do relatório. Na memória compartilhada, crie a nota `monitoramento` com URLs e
   comandos de status para o DevOps.
4. Crie um objetivo no quadro (ex.: "Lançar site de reservas do hotel") sem responsável:
   o Gerente quebra em tarefas e distribui.
5. **Ligar empresa**. Use *Rodar agora* no Gerente para ver o primeiro ciclo na hora.

### Comandos recomendados no computador do Dev/QA (`agent.config.json`)
```json
"commands": {
  "git-pull":   { "cmd": "git", "args": ["pull", "--ff-only"], "workspace": "site" },
  "git-status": { "cmd": "git", "args": ["status", "--short"], "workspace": "site" },
  "git-diff":   { "cmd": "git", "args": ["diff", "--stat"], "workspace": "site" },
  "install":    { "cmd": "npm", "args": ["ci"], "workspace": "site", "timeoutMs": 600000 },
  "build":      { "cmd": "npm", "args": ["run", "build"], "workspace": "site", "timeoutMs": 600000 },
  "test":       { "cmd": "npm", "args": ["test"], "workspace": "site", "timeoutMs": 600000 },
  "lint":       { "cmd": "npm", "args": ["run", "lint"], "workspace": "site" }
}
```
Recomendação: o workspace do Dev deve ser um **clone separado em uma branch de trabalho**, nunca a
pasta de produção. Deploy fica fora da lista (ou só com aprovação) até você confiar no fluxo.

## 5. Relatório semanal

Gerado no dia/hora configurados (fuso da empresa) com os últimos 7 dias: ciclos, tokens e custo
(quando o AI Gateway informa), tarefas concluídas/abertas/bloqueadas, marcos registrados pelos
agentes, alertas, falhas, aprovações pendentes e um resumo executivo escrito pela IA (se a IA
falhar, o relatório sai só com os dados). Entrega: WhatsApp (resumo + link), e-mail (completo) e
histórico no painel. *Gerar agora* não altera o envio semanal.

## 6. Teste de integração

Roda o fluxo inteiro contra um Postgres **de teste** com modelo simulado (sem gastar tokens):

[PROJETO]
```bash
POSTGRES_URL=postgres://.../chatbot_test pnpm db:migrate
COMPANY_SMOKE=1 POSTGRES_URL=postgres://.../chatbot_test \
  npx tsx --require ./tests/company/server-only-stub.cjs tests/company/company.smoke.mts
```
Cobre: trava do agendador, delegação Gerente→Dev, comando automático, aprovação de gravação,
execução única da aprovação, isolamento entre projetos, taint, orçamento, chave geral e relatório.

## 7. Limitações conhecidas / próximos passos

- O Dev escreve arquivos inteiros via `write_files`; para mudanças grandes, a próxima etapa é
  integrar GitHub (branch + PR revisável) ou delegar a um agente de código no computador.
- Aprovar pelo WhatsApp (responder "sim") ainda não existe: aprovação é no painel.
- Envio de WhatsApp fora da janela de 24 h (Cloud API) exige template aprovado — o relatório pode
  falhar nesse caso; use Evolution API ou e-mail.
- Tokens gastos em um ciclo que falhou no meio não entram no orçamento.
- Orçamento é em tokens; custo em US$ aparece só quando o AI Gateway informa.
