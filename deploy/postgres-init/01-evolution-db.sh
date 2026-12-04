#!/bin/sh
# Executado só na PRIMEIRA criação do volume do Postgres.
# Cria o banco separado da Evolution API (fica vazio se você não usar a Evolution).
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
SELECT 'CREATE DATABASE evolution OWNER "$POSTGRES_USER"'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'evolution')\gexec
SQL
