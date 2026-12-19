#!/usr/bin/env bash
# [VPS/LINUX] Gera .env.production com segredos aleatórios (não sobrescreve se já existir).
#   bash deploy/init-env.sh
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=.env.production
if [[ -f $ENV_FILE ]]; then
  echo "$ENV_FILE já existe. Edite-o manualmente (nano $ENV_FILE)."
  exit 0
fi

read -rp "Domínio do chatbot (ex.: bot.seudominio.com): " DOMAIN
read -rp "E-mail para o certificado SSL (Let's Encrypt): " ACME_EMAIL
read -rp "Chave do Vercel AI Gateway (AI_GATEWAY_API_KEY, Enter p/ preencher depois): " AI_KEY
read -rp "Usar Evolution API nesta VPS? Domínio dela (ex.: evo.seudominio.com) ou Enter p/ não: " EVOLUTION_DOMAIN

rand() { openssl rand -base64 32 | tr -d '\n'; }
hex() { openssl rand -hex 24; }

umask 077
cat > $ENV_FILE <<ENV
# Gerado por deploy/init-env.sh em $(date -Iseconds). NÃO versionar.
DOMAIN=$DOMAIN
ACME_EMAIL=$ACME_EMAIL

AUTH_SECRET=$(rand)
AI_GATEWAY_API_KEY=$AI_KEY

POSTGRES_USER=chatbot
POSTGRES_DB=chatbot
POSTGRES_PASSWORD=$(hex)

# Guarde uma cópia desta chave fora da VPS: sem ela as credenciais de WhatsApp salvas ficam ilegíveis.
BRIDGE_ENCRYPTION_KEY=$(rand)
BRIDGE_AI_MODEL=
WHATSAPP_GRAPH_VERSION=v23.0

# Empresa de agentes: segredo do agendador (serviço "scheduler" do docker-compose)
CRON_SECRET=$(hex)
COMPANY_AI_MODEL=
COMPANY_MAX_AGENTS_PER_TICK=4
# Relatório por e-mail (opcional): conta em resend.com com domínio verificado
RESEND_API_KEY=
REPORT_EMAIL_FROM=

# Opcional: upload de arquivos no chat usa Vercel Blob (funciona fora da Vercel com token).
BLOB_READ_WRITE_TOKEN=

EVOLUTION_DOMAIN=$EVOLUTION_DOMAIN
EVOLUTION_API_KEY=$(hex)

# Proxy: "caddy" (HTTPS automático) ou "nginx" (você já tem Nginx na VPS)
PROXY=caddy
ENV

if [[ -n $EVOLUTION_DOMAIN ]]; then
  sed "s/EVOLUTION_DOMAIN_PLACEHOLDER/$EVOLUTION_DOMAIN/" deploy/caddy-sites/evolution.caddy.example \
    > deploy/caddy-sites/evolution.caddy
fi

echo "==> $ENV_FILE criado (permissão 600)."
echo "    Aponte o DNS (registro A) de $DOMAIN${EVOLUTION_DOMAIN:+ e $EVOLUTION_DOMAIN} para o IP desta VPS."
echo "    Depois rode: bash deploy/deploy.sh"
