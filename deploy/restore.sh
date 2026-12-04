#!/usr/bin/env bash
# [VPS/LINUX] Restaura um backup. DESTRUTIVO: substitui o banco atual.
#   bash deploy/restore.sh deploy/backups/chatbot-20261203-030000.sql.gz
set -euo pipefail
cd "$(dirname "$0")/.."
FILE="${1:?Informe o arquivo .sql.gz}"
set -a; source .env.production; set +a
DB=$(basename "$FILE" | sed -E 's/-[0-9]{8}-[0-9]{6}\.sql\.gz$//')

read -rp "Isto APAGA o banco '$DB' e restaura $FILE. Digite o nome do banco para confirmar: " CONFIRM
[[ "$CONFIRM" == "$DB" ]] || { echo "Cancelado."; exit 1; }

dc() { docker compose --env-file .env.production "$@"; }
dc stop app evolution 2>/dev/null || true
dc exec -T postgres psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE);" -c "CREATE DATABASE \"$DB\" OWNER \"$POSTGRES_USER\";"
gunzip -c "$FILE" | dc exec -T postgres psql -U "$POSTGRES_USER" -d "$DB" -v ON_ERROR_STOP=1 >/dev/null
echo "Restaurado. Subindo serviços: bash deploy/deploy.sh --no-pull"
