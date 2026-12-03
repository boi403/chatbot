#!/usr/bin/env bash
# [VPS/LINUX] Backup do Postgres (chatbot + evolution). Mantém os últimos N dias.
#   bash deploy/backup.sh
# Cron diário às 3h:
#   (crontab -l; echo "0 3 * * * cd $PWD && bash deploy/backup.sh >> deploy/backups/backup.log 2>&1") | crontab -
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .env.production; set +a

KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
DIR=deploy/backups
mkdir -p "$DIR"
STAMP=$(date +%Y%m%d-%H%M%S)

for DB in "${POSTGRES_DB:-chatbot}" evolution; do
  if docker compose --env-file .env.production exec -T postgres \
      psql -U "${POSTGRES_USER:-chatbot}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1; then
    FILE="$DIR/$DB-$STAMP.sql.gz"
    docker compose --env-file .env.production exec -T postgres \
      pg_dump -U "${POSTGRES_USER:-chatbot}" -d "$DB" --no-owner | gzip > "$FILE"
    echo "$(date -Iseconds) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"
  fi
done

find "$DIR" -name '*.sql.gz' -mtime +"$KEEP_DAYS" -delete
# Recomendado: copiar $DIR para fora da VPS (rclone, S3, outro servidor).
