# Deploy em VPS (Docker Compose)

Stack: **Caddy** (HTTPS automático) → **Next.js** (standalone) → **PostgreSQL 16** + **Redis 7**,
com **Evolution API** opcional para WhatsApp. Tudo em containers, com restart automático.

```
Internet ──443──▶ Caddy ──▶ app:3000 (Next.js) ──▶ postgres:5432 / redis:6379   (rede interna)
                    └────▶ evolution:8080 (opcional, outro subdomínio)
```

Só as portas 80/443 ficam públicas. App e Evolution escutam apenas em `127.0.0.1`;
Postgres e Redis não publicam porta nenhuma.

## Requisitos

| Item | Mínimo | Recomendado |
| --- | --- | --- |
| VPS | 2 GB RAM, 1 vCPU, 25 GB | 4 GB RAM, 2 vCPU (com Evolution) |
| SO | Ubuntu 22.04/24.04 | — |
| DNS | Registro **A** do domínio → IP da VPS | Subdomínio separado para a Evolution |
| Chave de IA | `AI_GATEWAY_API_KEY` (vercel.com/ai-gateway) | — |

Com 2 GB de RAM o `setup-vps.sh` cria 2 GB de swap, porque o build do Next consome bastante memória.

## Passo a passo

[VPS/LINUX] Conecte por SSH e clone o projeto:
```bash
ssh usuario@IP_DA_VPS
sudo mkdir -p /opt/chatbot && sudo chown $USER /opt/chatbot
git clone https://github.com/boi403/chatbot.git /opt/chatbot
cd /opt/chatbot
git checkout claude/peaceful-planck-t4uvlk     # ou main, depois do merge
```
Repositório privado: use uma deploy key (`ssh-keygen -t ed25519`, cadastre a chave pública em
GitHub → Settings → Deploy keys, somente leitura) e clone via `git@github.com:...`.

**1. Preparar a VPS** (uma vez): Docker, firewall (22/80/443) e swap.
```bash
sudo bash deploy/setup-vps.sh
# saia e entre de novo no SSH para o grupo docker valer
```

**2. Gerar a configuração** (pergunta domínio, e-mail e chave da IA; gera senhas aleatórias):
```bash
bash deploy/init-env.sh
nano .env.production          # revise; permissão 600, fora do git
```
> Guarde `BRIDGE_ENCRYPTION_KEY` e `AUTH_SECRET` em um cofre de senhas. Sem a primeira,
> as credenciais de WhatsApp salvas ficam ilegíveis.

**3. Apontar o DNS** do domínio (e do subdomínio da Evolution, se usar) para o IP da VPS e conferir:
```bash
dig +short bot.seudominio.com
```

**4. Subir:**
```bash
bash deploy/deploy.sh
```
O script faz git pull → build → migração do banco → sobe os serviços → health check.
O certificado HTTPS é emitido sozinho no primeiro acesso (pode levar até 1 minuto).

**5. Testar:**
```bash
curl https://bot.seudominio.com/ping          # → pong
```
Abra `https://bot.seudominio.com/register`, crie sua conta e acesse `/bridge`.

## Atualizar a versão

```bash
cd /opt/chatbot && bash deploy/deploy.sh
```
Opções: `--no-pull` (rebuild do código local) e `--no-pull --no-build` (só reinicia, por exemplo
depois de editar `.env.production`).

O fluxo completo é: código → git push → `deploy.sh` na VPS (pull → build → migração → restart)
→ Caddy → navegador. `git pull` sozinho **não** atualiza o site: é preciso rodar o `deploy.sh`.

## WhatsApp com a Evolution API (opcional)

Se você informou o domínio da Evolution no `init-env.sh`, ela sobe junto
(`https://evo.seudominio.com`, chave em `EVOLUTION_API_KEY` no `.env.production`).

1. Abra `https://evo.seudominio.com/manager`, entre com a `EVOLUTION_API_KEY`, crie uma instância
   e leia o QR Code com o WhatsApp do número.
2. No painel `/bridge` → WhatsApp → *Evolution API*:
   - URL: `http://evolution:8080` (rede interna do Docker, mais rápido e sem passar pela internet)
   - Instância: o nome criado
   - API key: o valor de `EVOLUTION_API_KEY`
3. Copie a URL de webhook exibida no painel e configure na instância da Evolution
   (eventos `MESSAGES_UPSERT` e `MESSAGES_UPDATE`). Como os dois rodam na mesma VPS, você pode trocar
   `https://bot.seudominio.com` por `http://app:3000` nessa URL (rede interna do Docker), mantendo o `?token=...`.

Para ativar a Evolution depois do deploy inicial: preencha `EVOLUTION_DOMAIN` no `.env.production`,
crie `deploy/caddy-sites/evolution.caddy` a partir do `.example` (troque o placeholder pelo domínio)
e rode `bash deploy/deploy.sh --no-pull`.

> A versão da imagem está fixada em `evoapicloud/evolution-api:v2.3.7`. Para atualizar, defina
> `EVOLUTION_IMAGE=evoapicloud/evolution-api:<tag>` no `.env.production`
> (tags em hub.docker.com/r/evoapicloud/evolution-api/tags) e rode o deploy.

## Já tenho Nginx na VPS

Use `PROXY=nginx` no `.env.production` (o Caddy não sobe) e:
```bash
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/chatbot
sudo sed -i 's/bot.seudominio.com/SEU_DOMINIO/g' /etc/nginx/sites-available/chatbot
sudo ln -s /etc/nginx/sites-available/chatbot /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d SEU_DOMINIO
```
O app escuta em `127.0.0.1:3000` (altere com `APP_PORT`). A config já desliga o buffering, necessário
para o streaming do chat, e aumenta o timeout para o long-polling dos agentes.

## Backup e restauração

```bash
bash deploy/backup.sh                       # gera deploy/backups/*.sql.gz (chatbot + evolution)
# backup diário às 3h, mantendo 14 dias:
(crontab -l 2>/dev/null; echo "0 3 * * * cd /opt/chatbot && bash deploy/backup.sh >> deploy/backups/backup.log 2>&1") | crontab -

bash deploy/restore.sh deploy/backups/chatbot-AAAAMMDD-HHMMSS.sql.gz   # DESTRUTIVO; pede confirmação
```
Copie os backups para fora da VPS (rclone, S3, outro servidor). Um backup que fica no mesmo
disco não protege contra a perda da VPS.

## Agente na própria VPS

Para o chat executar comandos na VPS (git pull de outros sites, pm2, build), rode o agente
**no host**, não em container:
```bash
sudo apt-get install -y nodejs      # Node 18+ (ou use nvm)
cp packages/bridge-agent/agent.config.example.json packages/bridge-agent/agent.config.json
nano packages/bridge-agent/agent.config.json
sudo cp deploy/bridge-agent.service /etc/systemd/system/
sudo nano /etc/systemd/system/bridge-agent.service   # User, caminhos, BRIDGE_URL, token
sudo systemctl daemon-reload && sudo systemctl enable --now bridge-agent
journalctl -u bridge-agent -f
```
Rode o agente com um usuário sem privilégios de root e libere no config só os comandos
e pastas necessários.

## Operação

```bash
alias dc='docker compose --env-file .env.production --profile caddy --profile evolution'
dc ps                       # status
dc logs -f app              # logs do app (também: caddy, evolution, postgres)
dc restart app
dc exec postgres psql -U chatbot -d chatbot   # console do banco
docker system df            # uso de disco
```
Os logs dos containers são rotacionados (10 MB × 5 arquivos por serviço).

## Diferenças em relação à Vercel (já tratadas no código)

| Item | Vercel | VPS |
| --- | --- | --- |
| BotID (anti-bot) | ativo | desligado no build (`NEXT_PUBLIC_DISABLE_BOTID`); proteção por rate limit no Redis |
| URL pública nos redirects | `request.url` | derivada de `X-Forwarded-Host`/`Proto` (`lib/public-url.ts`) |
| Auth.js | host automático | `AUTH_TRUST_HOST=true` e `AUTH_URL` definidos no compose |
| Upload de arquivos | Vercel Blob | continua no Vercel Blob (`BLOB_READ_WRITE_TOKEN`); sem token o upload fica indisponível |
| Geolocalização no prompt | headers da Vercel | ausente (sem impacto funcional) |

## Problemas comuns

| Sintoma | Causa provável | Verificação |
| --- | --- | --- |
| HTTPS não abre | DNS ainda propagando ou portas 80/443 fechadas no painel do provedor | `dig +short DOMINIO`, `dc logs caddy` |
| `UntrustedHost` no log | `AUTH_URL` diferente do domínio acessado | `DOMAIN` no `.env.production` |
| Chat responde "Oops" | `AI_GATEWAY_API_KEY` ausente ou sem crédito | `dc logs app \| grep -i gateway` |
| Build morre sem mensagem | Falta de memória | `free -h`; o swap é criado pelo `setup-vps.sh` |
| Webhook do WhatsApp com 401 | token/assinatura errados | URL e token exibidos no `/bridge` |
| Agente "offline" | Token revogado ou `BRIDGE_URL` errada | log do agente / `journalctl -u bridge-agent` |
